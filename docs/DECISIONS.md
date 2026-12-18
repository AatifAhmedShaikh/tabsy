# Tabsy decisions

Short ADR-style log. Newest last. Where the brief was silent, the option with
the least friction for the user was chosen and recorded here.

## ADR-001 — Local-first demo mode until Supabase keys exist

**Context.** The product must be buildable, reviewable and deployable before
anyone has created a Supabase project, Google OAuth client or SMTP account.
Those are human dashboard steps (SETUP.md) and cannot be done from code.

**Decision.** The app runs in a local-first demo mode when Supabase env vars
are absent: the full product surface works against local data, and the
landing demo uses the real money module. Providing
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` switches
auth and data to Supabase. The schema and RPCs in
`supabase/migrations/0001_initial_schema.sql` are written now, in full, so
connecting the project is a configuration step, not a build step.

**Consequences.** Demo data is not shared between devices and must be
labelled as demo in the UI so nobody mistakes it for their real ledger.
Anything depending on a live database (RLS tests, OTP delivery, invite
previews against real rows) is unverified until keys exist, and milestone
reports must say so.

## ADR-002 — One settlement currency per group

**Context.** Groups spend across currencies (a Dubai trip in AED, settling in
INR), but balances have to be payable. The alternatives are per-currency
unconverted debts (every member owes in several currencies) or converting at
entry time into one group currency.

**Decision.** Each group has one settlement currency (default INR), locked
after the first expense or settlement. Expenses and settlements store the
original amount and currency, an immutable FX rate snapshot, and the
converted amount. Splits, balances and settlement suggestions exist only in
the group currency. History never re-prices when rates move.

**Trade-off.** Every member gets one number to pay or receive, which is what
settling up actually needs. The cost: the app's rate may differ from a
member's real card or cash rate. That is why manual rates and group-locked
trip rates exist — the group can agree on the rate that matches reality, and
everyone converts the same way. Per-currency unconverted debts and changing
group currency after the first expense are Phase C, only if evidence demands
them.

## ADR-003 — ExchangeRate-API open endpoint as the default FX provider

**Context.** Rates must cover the currencies Indian travellers actually use
(AED, THB, IDR, MYR, LKR, NPR, VND…), be readable without exposing a key to
the browser, and be cacheable in our own database.

**Decision.** Hide the provider behind an `ExchangeRateProvider` interface in
`src/lib/fx/`. Default implementation: ExchangeRate-API's open endpoint
(`https://open.er-api.com/v6/latest/USD`). No key, about 160 currencies,
updates once a day, rate-limited, no history. Rates are fetched server-side
into `fx_rates` (lazy refresh, locked and throttled) and read by clients
only through `get_fx_rate`; the browser never calls a third party for rates.
Visible attribution is required: "Rates by Exchange Rate API", linked, in the
rate info popover and footer.

**Before launch.** Verify the provider's current terms, especially for
commercial use. Documented fallback: ExchangeRate-API with a key, or Open
Exchange Rates. Frankfurter/ECB is not acceptable as the only source — about
30 currencies and missing AED, NPR, LKR and VND.

## ADR-004 — Ledger rows reference members, not accounts

**Decision.** `paid_by`, split recipients, settlement parties and activity
actors reference `group_members.id`. `user_id` on a member row is nullable
(placeholder) and `on delete set null` (deleted account). A claimable
placeholder is exactly `user_id is null and status = 'active'`; a deleted
user's row is `status = 'removed'` and can never be claimed.

**Why.** It makes three hard features ordinary: adding friends by name before
they join, keeping former members' debts on the books, and deleting an
account without rewriting the group's history.

## ADR-005 — All writes through RPCs; the split algorithm lives in TypeScript

**Decision.** Direct client DML is revoked on every ledger table. Mutations
go through `SECURITY DEFINER` RPCs that check membership/role and validate
invariants. The split algorithm itself is implemented once, in
`src/lib/money/*`, property-tested with fast-check; the RPC validates that
shares sum to the total, weights are consistent, and the converted amount
matches the rate exactly, rather than re-implementing remainder distribution
in SQL. Shared fixtures cover the boundary.

**Why.** One algorithm implementation means previews and saved results cannot
drift. Invariant checks in the database mean a buggy or tampered client still
cannot write a wrong ledger.

## ADR-006 — Settlement recording without an approval gate

**Decision.** The payer records a settlement and balances update immediately;
the receiver is notified through the activity feed and can void it with a
reason. The receiver may also record a payment they received. Tabsy never
infers or claims payment success — after a UPI deep link it asks "Did you
pay?".

**Why.** An approval gate would add friction to every settlement to guard
against a rare dispute. Voiding gives the receiver control without slowing
down the honest path.

## Conflicts found in the brief, and how they were resolved

Priority rule from the brief: correctness and security (sections 4, 5, 7, 9)
win over features (6), which win over design (8) and growth loops (6.12).

1. **Net balance sign.** An earlier spec had settlement signs reversed. The
   brief's section 7 formula is authoritative:
   `net = paid − shares + settlements paid − settlements received`.
   `PRODUCT_SPEC.md` and `group_balances` both use it.
2. **"Invite link tapped → in the group in 1 tap" vs placeholder claiming.**
   Claiming asks "Are you one of these people?", which is an extra tap. The
   friction target applies when there is nothing to claim; when placeholders
   exist, one extra tap that preserves history is worth it, and "I'm someone
   new" keeps the path short.
3. **Anonymous invite preview vs abuse throttling.** The preview must work
   before sign-in (feature), but an unauthenticated endpoint needs throttling
   (security). Resolution: minimal data, identical empty responses for every
   failure, unguessable tokens in the database; per-IP throttling is a
   platform/firewall task recorded in SETUP.md and SECURITY.md rather than
   fake in-database throttling.
4. **Fresh invite link every time vs re-sharing.** Hash-only storage means an
   old link cannot be re-displayed, so "Share invite" always mints a new one
   and several links can be active. The owner revokes all of them at once.
   Accepted as the secure default.
5. **Group colour as identity vs money colour meaning.** Eight bright group
   colours could be mistaken for balance signals. Resolution in DESIGN.md:
   group colours are identity only; Owed/Owe are reserved for money and
   always paired with words.
6. **Wrap-up prompt timing vs "no manufactured urgency".** The 5-days-quiet
   wrap-up prompt is a growth loop that could read as nagging. It is prompted
   once per group (`wrapup_prompted_at`), only for groups with at least 3
   expenses, and never repeats.
7. **Currencies seeded vs provider coverage.** The brief says seed every
   currency the rate provider supports (~160); the migration seeds the ~38
   most relevant to the launch audience, including every currency named in
   the brief. The refresh module must upsert any further provider currencies
   before storing their rates, or the seed list must be extended before
   launch. Recorded here so it is a decision, not an oversight: a currency
   with no stored rate already falls back to a required manual rate, so the
   failure mode is graceful.
8. **`fx_rates` readable by clients vs "read only through `get_fx_rate`".**
   The brief says clients read rates through the RPC. The migration also
   grants `select` on `fx_rates` to authenticated users (market rates are
   public data, and it keeps debugging simple), while the app itself uses
   the RPC. If strictness is preferred, drop the `fx_rates_select` policy —
   nothing else depends on it.

9. **Auth/sync wiring: one store, two modes.** The demo store and the cloud
   account share the same `TabsyState` shape and component tree. Signed out
   (or unconfigured) the store is localStorage + seed data, labelled as a
   demo; signing in swaps the whole state for RLS-scoped rows fetched by
   `src/lib/cloud.ts` — demo groups are never uploaded or merged. Cloud
   writes apply optimistically, call the RPC, then refetch so ids, expense
   versions and activity are server truth; a failed write rolls back to the
   pre-write snapshot and toasts the server's message. Group creation and
   placeholder adds wait for the real row instead of using a temporary id,
   because the caller opens the group/invite sheet immediately. Profile
   edits coalesce (800 ms debounce) into one `update_profile` call, and an
   in-progress UPI ID is held back until it passes validation. Invite
   previews expose no member names to anonymous callers (by design in the
   RPC), so placeholder claiming from the join page is not offered; a
   joiner gets a fresh membership and the group merges history afterwards.

10. **Four-page structure; demo leaves the app.** The product is `/`
    (landing + live demo), `/login` (dedicated sign-in), `/app` (real app
    only) and everything else (You-tab settings, join, legal). The earlier
    dual-mode app — demo data behind a banner for signed-out visitors —
    blurred what was real; now a configured build never seeds `/app`:
    signed out redirects to `/login?next=…` (deep-link params preserved),
    sign-out returns to `/login`, and seed data survives only in the
    landing demo and unconfigured local builds, labelled dev demo. The
    store exposes `authChecked` so the gate never flashes demo or empty
    states while the session resolves. (Email link/code sign-in from
    this era was later replaced by username + password — see 13.)
11. **Device-only mode; CSP pinned, nonce deferred.** "Continue on this
    device" is a third mode beside cloud and demo: the user's own empty
    start (never seed data) under its own localStorage key
    (`tabsy-device-state-v1`) plus a persisted choice flag, fully
    functional locally, labelled not-backed-up/friends-can't-see-it.
    Invite links are not minted in device mode — the sheet explains
    invites need an account instead of faking a link. Signing in leaves
    device data untouched; the app offers one-tap import (groups,
    placeholders, expenses, settlements replayed through the RPCs,
    imported group ids remembered so retries can't duplicate) and
    signing out restores the device groups. Cloud data is never written
    to device storage. UPI pay links work in device mode only to a valid
    VPA the user typed in. Leak fixes in the same pass: configured
    builds render only `get_invitation_preview` data on `/join/*`
    (query-string preview is dev-only, closing the phishing canvas),
    `Referrer-Policy: no-referrer` on `/join/*`, WhatsApp nudges link
    `/app` without the group UUID, and CSP `connect-src` is pinned to
    the one Supabase project (third-party FX host removed; rates come
    from our database). Nonce-based CSP to drop script `'unsafe-inline'`
    is deferred: it needs per-request nonces through the proxy plus
    verification that Next hydration, the OG route and static pages all
    still work — worth doing, not worth rushing alongside mode changes.

12. **Device-only entry removed; contacts stay local.** Sign-in is the
    only entry (email link/code); `/app` signed out redirects to
    `/login`. Groups left over from device-only mode are never deleted
    silently: the login page notices them, sign-in offers the existing
    one-tap import, and the You tab can delete the device copies.
    Contact syncing (People tab, add-friend suggestions) stores picked
    or pasted contacts in localStorage only — no `contacts` table
    (migration 0005 later went to usernames, see 13). Phone numbers of people who never joined Tabsy do
    not belong on our servers, and a server copy would need its own
    consent, retention and deletion story. Trade-off: contacts do not
    sync across the user's own devices in v1; revisit only with a
    clear need. Contact Picker API is Android Chrome only; iOS Safari
    gets paste-a-list and manual add, with honest copy. People identity
    across groups is the normalised name (surname initials separate
    same-name friends). Light page background is `#F2F0EB` exactly
    (Aatif's call); adjacent surface/line tokens retuned to match,
    contrast re-verified AA.

13. **Username + password sign-in; no client-side hashing.** Email
    magic-link/code sign-in failed in practice: Supabase's free-tier
    built-in mailer allows ~2 emails/hour and the default template
    contains no code, so sign-in depended on the scarcest resource in
    the system. Sign-in is now username + email + password via Supabase
    Auth with `mailer_autoconfirm` on (no confirmation email) and
    `password_min_length = 8`; email is only used for password resets.
    Aatif asked for passwords "encoded with SHA-256" in our database —
    deliberately not done: SHA-256 is a fast, unsalted hash, so a leaked
    table would crack in bulk, and rolling our own credential store
    would also mean owning reset, throttling and breach response.
    Supabase Auth stores salted bcrypt hashes server-side; the app
    never sees a stored password. Usernames live on `profiles`
    (migration 0005): lowercase `[a-z0-9_]{3,20}`, case-insensitive
    unique index, reserved names blocked, copied from auth metadata by
    the signup trigger, fixed once chosen (display name stays
    editable). Log in accepts username or email; resolving a username
    needs the anon-callable `email_for_username` RPC, which makes
    username→email enumerable — accepted trade-off, documented in
    SECURITY.md, with a generic "Wrong username/email or password"
    error so the UI never confirms which half failed. The one
    pre-existing account has `username = null` and logs in with email.

14. **Payment rails follow the group's currency: UPI for INR, Venmo /
    Cash App for USD.** Competitors' settlement integrations stop at
    their home border (Venmo US-only, nothing for UPI), so Tabsy meets
    each group where it already pays. Handles live on `profiles` next
    to `upi_id` (migration 0006), stored canonically without @/$,
    format-checked in client, RPC and table constraint, visible only
    to groupmates under the existing RLS. Links are the apps' public
    URL schemes (`venmo.com/<user>?txn=pay&amount=&note=`,
    `cash.app/$<tag>/<amount>`; Cash App takes no note). The settle
    sheet shows every option the payee has saved for that currency and
    keeps the "did you pay?" confirmation — a link opening is never
    treated as payment success. The client tolerates 0006 not being
    applied yet (profile selects retry without the new columns), but
    the migration should still land before the client deploy.

15. **Settlements need the receiver's confirmation; no-account friends
    settle by link.** A payer-recorded settlement is a claim, not a
    fact: it stays `pending` and out of balances until the receiver
    confirms (or rejects). Receiver-recorded settlements and those
    involving placeholders confirm immediately — nobody exists who
    could confirm them. This closes the unilateral-settlement hole
    (audit H4) without slowing the common "they paid me, I record it"
    path. The same pending state powers settle links: a placeholder
    member's link (`/settle/<token>`, 192-bit, hash-only, 7 days,
    revocable, max 3 active, max 5 claims, one outstanding claim)
    shows only their amount to one named payee and that payee's
    handles; "I've paid" creates a pending settlement at the
    server-computed amount. The token holder can never move a balance
    alone, see other members, or assert an amount. Cross-currency
    netting is a suggestion layer only: one net cash payment at an
    indicative rate plus per-group offset records, so group ledgers
    stay exact and Tabsy never asserts an FX rate as truth. Re-split
    on join touches equal splits only. Search, insights and recap are
    free — the category's paywalls (daily caps, ads, paid search/
    charts) are the competitor shortcoming Tabsy positions against.
