# Tabsy architecture

Next.js (App Router) + TypeScript + Tailwind on Vercel, Supabase
for Auth, Postgres and Row Level Security. Deployed from GitHub; functions
run in `bom1` (Mumbai), database in `eu-west-1` (Ireland).

## Shape of the system

- **Server Components** for reads, **Server Actions** for mutations, **route
  handlers** only for the auth callback, OG images and cron.
- Every mutation validates input with Zod server-side, verifies identity with
  `auth.getUser()` (never the session cookie payload alone), and calls a
  Postgres RPC. There is no other write path.
- Supabase access goes through `@supabase/ssr` clients; `src/proxy.ts`
  refreshes the session. Server-only modules use `import "server-only"`.
- Env vars are validated with Zod at boot. DB types are generated with
  `supabase gen types` and committed.
- User-facing strings live in one module (English only at launch, structured
  so Hindi can be added later). All money formatting goes through one
  `formatMoney` built on `Intl`; dates render in the user's timezone
  (`profiles.timezone`, captured from the device on first sign-in, default
  `Asia/Kolkata`).

Until Supabase keys are provided, the app runs in a local-first demo mode so
the product can be built, reviewed and deployed end to end; see DECISIONS.md
(ADR-001).

## Data model

Full DDL: `supabase/migrations/0001_initial_schema.sql`. The decisions that
matter:

- **Ledger references point at `group_members.id`, not auth user ids.**
  `paid_by`, split recipients, settlement parties and activity actors are all
  member rows. A member row may have `user_id = null` (a placeholder added by
  name) and survives account deletion (`on delete set null`, status forced
  to `removed`, display name "Deleted user", never claimable). A claimable
  placeholder is exactly `user_id is null and status = 'active'`. A returning
  member's existing row is reactivated instead of duplicated; only
  `status = 'active'` rows grant access to group data.
- **One settlement currency per group** (`groups.currency`, default INR,
  immutable once any expense or settlement exists — enforced by trigger and
  RPC). Expenses and settlements store the original amount and currency, an
  immutable FX rate snapshot, and the converted amount in the group currency.
  Balances only ever use converted amounts. History never re-prices.
- **Money is integer minor units** (`bigint`) everywhere, with the exponent
  from the `currencies` table (2 for INR/USD/EUR, 0 for JPY, 3 for KWD). No
  float arithmetic on money anywhere, in TypeScript or SQL.
- **Idempotency:** `client_request_id` is unique per creator (groups) and per
  group (expenses, settlements). Retries return the existing row.
- **Optimistic concurrency:** `expenses.version`; updates require
  `expected_version` and fail with a friendly conflict.
- **Append-only activity log:** every mutating RPC writes `activity_logs` in
  the same transaction. No client UPDATE or DELETE exists.
- **Analytics:** `product_events` has a fixed name allow-list enforced by a
  check constraint and written only through `record_event`. No names, emails,
  amounts or free text.
- Indexes on every foreign key and every column used in RLS policies.
  Cursor-paginated queries (50 per page) for expenses and activity.

## Server-side contract (Postgres RPCs)

Ledger and membership tables are closed to direct client DML
(`revoke insert, update, delete ... from anon, authenticated`). All writes go
through `SECURITY DEFINER` functions that:

- set `search_path = ''` and schema-qualify everything,
- derive the caller from `auth.uid()`, never from a parameter,
- check membership and role,
- validate invariants,
- write the activity log in the same transaction,
- are idempotent via `client_request_id` where a retry is plausible.

Default `EXECUTE` is revoked from `public`/`anon` on every function, then
granted to `authenticated` only. The single exception is
`get_invitation_preview`, callable by `anon`, returning only group name,
emoji, colour, inviter display name and member count. Internal helpers
(`require_member`, `log_activity`, conversion validation) are not callable by
any client role; they run inside the definer's context.

Any RPC that reads state and then writes based on it — claiming a
placeholder, leaving with a zero balance, locking the group currency, version
checks, invite use counts — locks the rows it depends on
(`select ... for update`) so concurrent calls cannot race.

RPCs: `create_group`, `update_group`, `archive_group`, `update_profile`,
`record_event`, `create_invitation`, `revoke_invitations`,
`get_invitation_preview`, `accept_invitation`, `add_placeholder_member`,
`rename_member`, `remove_member`, `leave_group`, `transfer_ownership`,
`merge_members`, `create_expense`, `update_expense`, `delete_expense`,
`restore_expense`, `record_settlement`, `void_settlement`,
`set_group_locked_rate`, `clear_group_locked_rate`, `get_fx_rate`. Balance
reads: `group_balances`, `group_pair_debts`. The permission matrix is in
SECURITY.md.

### The split-algorithm boundary

The split **algorithm** lives in one TypeScript module (`src/lib/money/*`),
used by UI previews and server actions, property-tested with fast-check. The
RPC enforces invariants and does not re-implement the algorithm: caller is an
active member; payer and every participant are active members; amounts are
positive; split shares sum to the total exactly; percentage weights total
10000 bps; share weights are positive integers; the currency is supported;
the rate is positive and within sanity bounds; and `amount_minor` exactly
equals the deterministic conversion of the original amount at `fx_rate`.
Shared fixtures cover the boundary between the two implementations.

## Money rules (canonical)

Implemented as pure TypeScript in `src/lib/money/*`.

- **Units:** integer minor units; exponent from `currencies`. In TypeScript,
  every multiplication or division on money uses `BigInt` (total × weight can
  exceed the safe integer range) and converts back only at the boundary. User
  input is parsed from a decimal string to minor units without floats,
  rejecting more decimals than the currency allows. Percentages are integer
  basis points (10000 = 100%); input allows up to two decimals of a percent.
- **Stable order:** participants are ordered by member join order, then id.
  Remainders and ties use this order, so previews and server results match.
- **Equal:** base = floor(total / n); the first (total mod n) participants
  get one extra minor unit. ₹100.00 ÷ 3 → 3334, 3333, 3333.
- **Exact:** each share entered manually; the sum must equal the total. In a
  foreign currency, exact amounts are entered in the original currency and
  treated as weights to allocate the converted total by largest remainder.
- **Percentage:** basis points total exactly 10000. Share =
  floor(total × bps / 10000); leftover minor units by largest fractional
  remainder, ties by stable order.
- **Shares:** positive integer weights (at most 1,000 per person). Share =
  floor(total × weight / sumWeights); leftover by largest fractional
  remainder, ties by stable order.
- **Net balance** per member = paid − assigned shares + settlements paid −
  settlements received, excluding deleted expenses and voided settlements.
  Positive = is owed, negative = owes. Nets sum to zero per group.
- **Settlement suggestions:** split creditors and debtors, sort by
  outstanding amount (stable tiebreak), repeatedly match the largest debtor
  with the largest creditor, transfer the smaller outstanding amount, repeat
  until all balances are zero. Described as a valid simplified plan, never
  as "optimal". Includes members of any status with a non-zero balance.
- **Pairwise debts** (`group_pair_debts`): each participant other than the
  payer owes the payer their share; recorded settlements reduce the matching
  pair; net per unordered pair. Informational, not the settlement plan.

Required properties (fast-check): split shares always sum to the total and
are non-negative; balances always sum to zero; applying all suggested
settlements zeroes every balance; split and suggestion results are
deterministic for the same input.

## Multi-currency

- **Model:** one settlement currency per group; all splits, balances and
  suggestions in that currency. Each expense stores original amount and
  currency, the rate used (immutable snapshot) and the converted amount.
  Trade-off in DECISIONS.md (ADR-002).
- **Conversion:**
  `converted_minor = round_half_up(original_minor × rate × 10^(group_exponent − original_exponent))`,
  in exact arithmetic. In TypeScript the rate is scaled to an integer
  (rate × 10^14) and computed with `BigInt`: with
  `n = original_minor × rate_scaled × 10^max(0, ge − oe)` and
  `d = 10^14 × 10^max(0, oe − ge)`, the result is `(2n + d) / (2d)` by
  integer division. In Postgres, `numeric` and `floor(x + 0.5)`. Stored rates
  keep up to 14 decimal places (tiny-value currencies such as VND need them);
  user-typed rates accept up to 6. The RPC recomputes and requires an exact
  match.
- **Splitting:** split the converted total, so shares sum to it exactly.
- **Effective rate for a new expense, in priority order:** a manual rate
  typed by the user; the group-locked rate for that currency; the stored
  market rate for the expense date (else the latest, marked approximate). The
  source is saved in `fx_rate_source`. On edit the stored rate is kept unless
  the user changes the currency or taps "Update rate".
- **Rate storage:** `fx_rates` holds USD-based rates; a cross rate A → B is
  `rate(USD→B) / rate(USD→A)` in exact decimal. Clients read only through
  `get_fx_rate`. Nothing a client sends enters `fx_rates` or
  `group_fx_rates` except through the locked-rate RPCs.
- **Provider:** behind an `ExchangeRateProvider` interface in `src/lib/fx/`.
  Default: ExchangeRate-API's open endpoint
  (`https://open.er-api.com/v6/latest/USD`) — no key, about 160 currencies,
  daily updates, visible attribution required ("Rates by Exchange Rate API",
  linked, in the rate info popover and footer), rate-limited, no history.
  Verify current terms, especially commercial use, before launch; a keyed
  provider is the documented fallback. Frankfurter/ECB alone is not enough
  (about 30 currencies, lacks AED, NPR, LKR, VND). See ADR-003.
- **Refresh:** lazy and cached. A server-only module (secret key) refreshes
  `fx_rates` when the newest rate is older than 24 hours at the moment a
  foreign-currency expense is entered. One refresh at a time (lock through
  `fx_refresh_state`), at most one successful provider fetch per 24 hours,
  30-minute back-off after a failure. A daily Vercel Cron route protected by
  `CRON_SECRET` may be added for reliability. On failure: last stored rate
  with a "rate from <date>" label, or a required manual rate if none exists.
- **Settlements:** suggestions are always in the group currency. A settlement
  paid in another currency stores original amount, currency and rate, and
  credits the converted amount.
- **Display:** never add amounts of different currencies silently.
  Cross-group dashboard totals are per currency, with an optional small
  "≈ ₹X total" labelled as an approximation from the latest rates.
- **Properties (fast-check):** conversion is deterministic; round-trip error
  stays within one minor unit; converted shares sum to the converted total;
  exponent-0 (JPY) and exponent-3 (KWD) currencies never produce fractional
  minor units.

## Auth

Supabase Auth: username + email + password (Google sign-in and email
magic-link/code sign-in were removed; the free-tier mailer limit made
codes unreliable). `mailer_autoconfirm` is on, so signUp returns a
session with no confirmation email; passwords are bcrypt-hashed by
Supabase Auth, never stored or hashed by the app. Usernames live on
`profiles` (migration 0005), claimed by the signup trigger from auth
metadata; the pre-login form uses the anon-callable
`username_available` / `email_for_username` RPCs (enumeration trade-off
in SECURITY.md). Password reset is the only auth email. `next`
redirects are relative paths only; pending invites survive redirects.

## Security posture

Summary; details and the permission matrix in SECURITY.md.

- RLS on every exposed table; members read only their groups' data; profiles
  visible to self and groupmates; `is_group_member` is a `SECURITY DEFINER`
  helper to avoid recursive policies; `auth.uid()` wrapped as
  `(select auth.uid())`; policy columns indexed.
- The secret key (`SUPABASE_SECRET_KEY`) is used only by the account-deletion
  and FX-refresh modules, both server-only, never `NEXT_PUBLIC_*`.
- Invite tokens: ≥128-bit random, SHA-256 hashed at rest, expiry, max uses,
  revocation. The anonymous preview returns minimal data; throttling is
  defence in depth (platform firewall rules, or a counter table keyed by a
  hashed IP).
- Zod on every server boundary, length limits, safe rendering of user text
  (no raw HTML), UPI ID format validation. Tokens, UPI IDs, emails and
  amounts are never logged to analytics or error logs.
- Headers in `next.config`: CSP that still allows Next.js, Supabase and the
  self-hosted fonts (verify hydration), HSTS, `X-Content-Type-Options`,
  `Referrer-Policy`, frame protection. `npm audit` in CI.

## Testing and CI

- **Unit (Vitest):** money parsing/formatting (en-IN, per-currency
  exponents), FX conversion and rounding, rate selection priority, all four
  split modes, remainder rules, balances, settlement suggestions, UPI link
  builder, invite-token handling, redirect validation, plus the fast-check
  properties above.
- **Database/RLS integration:** against a local Supabase with at least two
  users in two groups — no cross-group reads or writes, direct DML denied,
  RPCs reject non-members, invalid splits and expired/revoked/used-up
  invites, idempotent retries do not duplicate, version conflicts are
  reported, activity log is append-only, `fx_rates` and `group_fx_rates`
  cannot be written directly, expense RPCs reject converted amounts that do
  not match the rate.
- **E2E (Playwright, mobile viewport):** invite → sign in → join → add
  expense → see balance → record settlement → all square, plus friction
  step-count assertions. `@axe-core/playwright` on key screens.
- **CI (GitHub Actions):** typecheck, lint, unit tests, build, `npm audit`;
  E2E and RLS tests where the environment supports them. Anything that does
  not run in CI is listed in the milestone report.

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | client + server | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | client + server | Publishable (anon) key; RLS is the boundary |
| `NEXT_PUBLIC_SITE_URL` | client + server | Canonical site URL for links and OG images |
| `SUPABASE_SECRET_KEY` | server only | Account deletion and FX refresh modules only |
| `RESEND_API_KEY` | server only, Phase B | Notification email |
| `CRON_SECRET` | server only, Phase B | Protects cron routes |

See `.env.example`. Setup steps for the human are in SETUP.md.
