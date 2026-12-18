# Tabsy

**Split the spend. Keep the friendship.**

Tabsy is a shared-expense web app for friend groups and shared households in
India. Create a group, add expenses as they happen, see who owes whom, and
settle up — with the payment app you already use (UPI in India; Venmo
and Cash App for USD groups).

Tabsy records expenses and settlements. It never holds, moves or processes
money, and it never claims a payment succeeded. When you tap "Pay via UPI"
(or Venmo / Cash App in a USD group), Tabsy opens that app with the amount
filled in; afterwards it asks whether you paid, and you confirm.

## Screenshots

![Tabsy landing page — "Split the spend. Keep the friendship." with a live interactive demo phone showing the Flat 402 group](docs/screenshots/landing.png)

<table>
  <tr>
    <td align="center" width="25%">
      <img src="docs/screenshots/home.png" alt="Tabsy home: you're owed ₹13,757.25, you owe ₹1,361.69, a WhatsApp reminder nudge for Meera, and groups Flat 402, Goa Trip and Dubai weekend" width="100%">
      <br><strong>Home</strong><br>Where you stand, across every group
    </td>
    <td align="center" width="25%">
      <img src="docs/screenshots/goa-group.png" alt="Goa Trip group with six members: dinner at Thalassa, feni and mixers, a UPI settlement to Aman, breakfast at Artjuna" width="100%">
      <br><strong>A trip group</strong><br>Expenses as they happen
    </td>
    <td align="center" width="25%">
      <img src="docs/screenshots/add-expense.png" alt="Adding an expense: ₹850 for sunset cruise tickets, Fun category, paid by you and split equally among six" width="100%">
      <br><strong>Add expense</strong><br>Amount, description, done
    </td>
    <td align="center" width="25%">
      <img src="docs/screenshots/balances.png" alt="Goa Trip balances in plain words: Aman is owed ₹15,563.31, Riya, Kabir and Meera each owe their share" width="100%">
      <br><strong>Balances</strong><br>Plain words, no spreadsheet
    </td>
  </tr>
  <tr>
    <td align="center" width="25%">
      <img src="docs/screenshots/settle-plan.png" alt="Simplest way to settle: Sana, Meera, Kabir, Riya and you each pay Aman, with a Settle button for your ₹606.69" width="100%">
      <br><strong>Settle up</strong><br>Fewest payments, over UPI
    </td>
    <td align="center" width="25%">
      <img src="docs/screenshots/people.png" alt="People tab: Meera owes you ₹7,928.66 across two groups, Riya owes you, you owe Aman and Zoya; Sana and Farhan are not on Tabsy yet" width="100%">
      <br><strong>People</strong><br>Totals per person, contacts synced
    </td>
    <td align="center" width="25%">
      <img src="docs/screenshots/activity.png" alt="Activity feed across groups: chai and snacks, a Blinkit order, dinner at Thalassa, BigBasket groceries, a UPI payment to Aman" width="100%">
      <br><strong>Activity</strong><br>Every change, on the record
    </td>
    <td align="center" width="25%">
      <img src="docs/screenshots/home-dark.png" alt="Tabsy home in dark mode with the same groups and balances" width="100%">
      <br><strong>Dark mode</strong><br>Same books, after hours
    </td>
  </tr>
</table>

Screenshots use the built-in demo data (a flat, a Goa trip, a Dubai
weekend) so no real person's expenses are shown.

## What it does

- **Groups with their own colour.** A Goa trip, a flat, a dinner crew — each
  group gets a colour and an emoji, so it feels like its own chat.
- **Friends before accounts.** Sync contacts or add people by name and
  start recording expenses before anyone else has joined; the People
  tab totals where you stand with each person across every group. When
  they open an invite link they can claim the name they were added under,
  so their history stays theirs; if they joined as someone new instead,
  the group owner can merge the duplicate rows from the invite sheet.
  Invite links last 7 days and are reused on the device that created
  them instead of re-minted on every share; the owner can revoke them
  from the same sheet.
- **Fast expense entry.** Amount, description, done. Equal split by default;
  exact, percentage and shares when you need them. Payer, participants, date,
  category and note are one tap away, never in the way.
- **Spend in any currency.** On a trip abroad, enter expenses in AED or THB.
  Tabsy converts them into the group's settlement currency (INR by default) at
  a rate you can see and override, and remembers the currency so the next
  expense needs no extra taps. Groups can also lock a trip rate so everyone
  converts the same way.
- **Balances you can check.** Each person's net position in plain words, a
  simplified "who pays whom" plan, and the raw pair-by-pair debts underneath
  it so the simplification can be trusted.
- **Settle up in one tap.** Pay the exact amount through a UPI deep link
  (or a QR code on desktop) in INR groups, or Venmo / Cash App links in
  USD groups. Record cash and bank payments too, and nudge whoever owes
  you on WhatsApp with the amount already written. A settlement the
  payer records stays **pending** until the receiver confirms it —
  balances never move on one person's say-so.
- **No-account settle links.** Friends who never joined get a link that
  shows only what they owe one person, with that person's payment
  handles. They pay in their own app, tap "I've paid", and the receiver
  confirms in Tabsy. No download, no account, 7-day expiry, revocable.
- **Cross-currency netting.** Owe each other in two groups in different
  currencies? The People tab nets it to one payment at an indicative
  rate, with guided per-group offset records so every group's books
  still zero exactly.
- **Re-split on join.** Someone joins late? Include them in past
  equal-split expenses (all, or since a date) with exact recomputation;
  exact/percentage/shares splits are never rewritten.
- **Search and insights, free.** Global expense search by description,
  person, group or amount; per-group charts for category, member and
  time. Unlimited expenses, no ads, no paywall — search and charts are
  not a subscription here.
- **Tabsy Recap.** Group superlatives (The Bank, The Ghost, Fastest
  Settler…) and a shareable recap card image when the group settles.
- **An audit trail.** Every expense, edit, settlement and membership change
  lands in the group's activity feed, with before/after for edits.
- **Installable.** Tabsy is a PWA. Add it to your home screen and long-press
  for "Add expense".

Sign-in is username + email + password (Supabase Auth; passwords are
bcrypt-hashed server-side, never stored by the app). No email codes.
Sync your contacts once and adding friends to a group is one tap.

## Status

The product is four pages. `/` explains what Tabsy is, the problem it
solves and how to use it, with a live interactive demo (made-up data,
nothing saved). `/login` is the dedicated sign-in page — log in with
username or email plus password, or create an account with a username;
no email codes. `/app` is the real app only (Home, Activity, +, People,
You): signed out it
redirects to `/login`, signed in every read is RLS-scoped to your
memberships and every write goes through the Postgres RPCs in
`supabase/migrations`. Everything else — profile and settings in the You
tab, `/join/[token]` invites, `/settle/[token]` no-account settle
links, privacy and terms — hangs off those.
Seed/demo data appears only in the landing demo and in local builds with
no Supabase keys (clearly labelled dev demo); it is never uploaded.

## Stack

- [Next.js](https://nextjs.org) (App Router) + TypeScript, Tailwind CSS,
  Lucide icons, Bricolage Grotesque + Figtree
- [Supabase](https://supabase.com) — Auth (username + password),
  Postgres, Row Level Security
- Zod for validation, Vitest + fast-check for tests, Playwright for E2E
- Deployed on Vercel (functions in `bom1`), database in Supabase `eu-west-1` (Ireland)

Two design decisions shape the codebase:

1. **All writes go through Postgres RPCs.** Ledger tables are closed to
   direct client writes; `SECURITY DEFINER` functions check membership and
   role, validate the money invariants, and write the activity log in the same
   transaction. The split algorithm itself lives once, in `src/lib/money`,
   property-tested; the database verifies its results rather than
   re-implementing it.
2. **Ledger rows reference group members, not accounts.** That is what lets
   placeholders, former members and deleted accounts keep their place in the
   books without rewriting history.

Money is integer minor units everywhere — paise for INR — with `BigInt`
arithmetic in TypeScript and `numeric` in Postgres. No floats touch an amount.

## Running locally

```bash
npm install
cp .env.example .env.local   # fill in your Supabase keys (see below)
npm run dev
```

Open http://localhost:3000.

Without Supabase keys `/app` runs a clearly labelled dev demo on seed
data so the full surface can be reviewed locally; `/login` explains that
sign-in is not connected. With keys configured (production), `/app`
requires sign-in and shows only real account data.

### Environment variables

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key (safe in the browser; RLS is the boundary) |
| `NEXT_PUBLIC_SITE_URL` | Canonical site URL for invite links and OG images |

That is all the app reads. There is no required server secret:
`SUPABASE_SECRET_KEY` is **not** used by the app code (account deletion is
the `delete_my_account` RPC, FX rates are fetched without a key) — do not
add it to Vercel just because older docs listed it. If a future server job
needs it, it stays server-only and never gets a `NEXT_PUBLIC_` prefix.
`RESEND_API_KEY` / `CRON_SECRET` in `.env.example` are Phase B placeholders,
also not required.

### Database

The schema is eight migrations, applied in order:

| Migration | What it adds |
|---|---|
| `0001_initial_schema.sql` | Tables, RLS, RPCs (groups, expenses, settlements, invitations, placeholder claiming, `merge_members`) |
| `0002_security_hardening.sql` | Hardened RPCs; invite links capped at 10 active per group, oldest auto-revoked |
| `0003_fix_group_balances.sql` | `group_balances` result-type fix |
| `0004_delete_account.sql` | Self-serve account deletion (`delete_my_account`) |
| `0005_username.sql` | Username + password sign-in (replaces email codes / magic links) |
| `0006_payment_handles.sql` | Venmo and Cash App settlement handles alongside UPI |
| `0007_audit_fixes.sql` | Health-audit fixes (FX, invites, claiming, auth) |
| `0008_standout_stack.sql` | Settlement confirmation, no-account settle links, re-split on join |

With the Supabase CLI linked to your project:

```bash
supabase db push   # applies 0001-0008 in order
```

Apply all eight before deploying the client — sign-up calls
`username_available` (0005) and fails closed without it, and the
standout-stack client selects `settlements.source` (0008). There are no
generated DB types to commit; the client types its RPC/table rows by hand
in `src/lib/cloud.ts`.

`docs/SETUP.md` is the full checklist for the parts code cannot do: creating
the Supabase project, username/password auth settings, custom SMTP (only
password-reset email depends on it — sign-in sends no email), and Vercel
configuration.

### Tests

```bash
npx tsc --noEmit    # typecheck
npm run lint
npm test            # Vitest unit + fast-check property tests
npm run build
```

Money logic is covered by property tests: split shares always sum to the
total, balances always sum to zero, applying the suggested settlements zeroes
every balance, and currency conversion round-trips within one minor unit —
including zero-decimal (JPY) and three-decimal (KWD) currencies.

## Project structure

```
src/
  app/            Routes: landing, login, app, join, OG images
  components/     UI, themed to the tokens in docs/DESIGN.md
  lib/
    money/        Parsing, formatting, splits, FX conversion, balances,
                  settlement suggestions — pure and property-tested
    fx-rates.ts   Exchange-rate fetching
    supabase/     Browser/server clients (@supabase/ssr)
  proxy.ts        Session refresh
supabase/
  migrations/     Schema, RLS policies, RPCs
  analytics/      Metric queries (see docs/METRICS.md)
docs/             Product spec, architecture, design, security, setup,
                  metrics, decisions
```

## Documentation

- [Product spec](docs/PRODUCT_SPEC.md) — what Tabsy does and deliberately
  does not do
- [Architecture](docs/ARCHITECTURE.md) — data model, RPC contract, money and
  multi-currency rules
- [Design](docs/DESIGN.md) — tokens, layout, wireframes, voice
- [Security](docs/SECURITY.md) — RLS and the RPC permission matrix
- [Setup](docs/SETUP.md) — the human checklist: Supabase, SMTP, Vercel
- [Metrics](docs/METRICS.md) — north star, events, definitions
- [Decisions](docs/DECISIONS.md) — ADR log and known trade-offs

## Deployment

Import the repo into Vercel, add the env vars above, set the function region
to `bom1`, and add the production domain to Supabase's redirect URLs.
Sign-ups stay enabled with confirm-email off (username + password returns a
session immediately; see `docs/SETUP.md` step 2). The full sequence,
including the phone smoke test, is in [docs/SETUP.md](docs/SETUP.md).

Exchange rates by [Exchange Rate API](https://www.exchangerate-api.com).
