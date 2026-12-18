# Changelog

All notable changes to Tabsy are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html) once the first
release ships.

## [Unreleased]

### Fixed

- Exhaustive-test defect batch (migration `0009_defect_fixes.sql`,
  apply before deploying): stray `) : (` text in the Balances settle
  plan; duplicate members blocked by normalised name in create-group,
  add-person, the store and `add_placeholder_member` (surname initial
  still distinguishes same-name people); all 38 database currencies
  offered in every picker (shared searchable `CurrencyPicker`);
  Theme "System" no longer stuck on a previous explicit choice;
  cross-currency netting guidance frozen with progress until all
  offsets are recorded; FAB add-expense sheet names its group and can
  switch groups; repeat-last preserves split weights; void settlement
  needs confirmation; insights bars respond to tap; header Settle up
  defaults to the payment that settles you; 360px group view no
  longer overflows; `merge_members` repoints confirmed-by and
  settle-link references; deleted owners demoted to member.

### Added

- Standout stack (migration `0008_standout_stack.sql`, apply before
  deploying the client):
  - **Settlement confirmation**: settlements recorded by the payer (or
    claimed via settle link) start `pending` and do not count in
    balances until the receiver confirms; receiver can reject.
    Receiver-recorded and placeholder settlements confirm immediately.
    Existing rows migrated `recorded` → `confirmed`.
  - **No-account settle links** (`/settle/[token]`): per-person,
    192-bit hash-only token, 7-day expiry, revocable, max 3 active per
    person. Preview shows only that person's amount to one payee plus
    the payee's handles; "I've paid" creates a pending claim at the
    server-computed amount (idempotent, max 5 claims per link).
  - **Cross-currency netting** in the People tab: one net payment at
    an indicative/live rate plus guided per-group offset records.
  - **Re-split on join**: include a member in past equal-split
    expenses (all/since date), exact largest-remainder recomputation;
    non-equal splits reported as skipped, never rewritten.
  - **Free search + insights**: global expense search; group charts
    (category donut, member bars, time bars) hand-rolled SVG.
  - **Tabsy Recap**: group superlatives and a canvas-rendered
    shareable recap card (Web Share / PNG download).
  - Landing copy: "Unlimited expenses. No ads. No paywall." (true:
    no caps, ads or paid tier exist in the product).

### Fixed

- Health-audit batch (migration `0007_audit_fixes.sql`): `@username`
  login/reset works; live FX rates fetched from `fx_rates` as "auto"
  (indicative fallback is labelled manual), editing a foreign expense
  preserves its original rate/source server- and client-side, rate
  editor always reachable; cross-device password reset via
  `token_hash` callback + confirm-password; honest logout (verified,
  clears account-scoped local data); loading/error states instead of
  empty-state flash; archive confirm + unarchive, archived balances
  called out; invite links reused instead of re-minted, per-link
  revoke; placeholder claiming on join + owner merge UI; landing
  header fits 360px; decimal shares/percentages exact; settlements-only
  groups render; auth double-submit guard; backend vs credential
  errors distinguished; friendly error mapping; removed members
  carried through the client and excluded from new expenses.

### Added

- Venmo and Cash App settlement links for USD groups, alongside UPI
  for INR (migration `0006_payment_handles.sql`:
  `profiles.venmo_username` / `cash_app_tag`, format-checked, visible
  only to groupmates; `update_profile` extended; settlement methods
  `venmo` / `cashapp`). Handles are editable in the You tab and stored
  without their @/$ sigil. The settle sheet shows every applicable
  option for the payee and still asks "did you pay?" — Tabsy never
  claims a payment succeeded. Venmo/Cash App are US-only, USD amounts.

### Changed

- Sign-in is now username + email + password (migration
  `0005_username.sql`: `profiles.username`, case-insensitive unique,
  signup trigger copies it from auth metadata, `username_available` /
  `email_for_username` RPCs for the pre-login form). Log in accepts
  username or email; every credential failure shows one generic error.
  Forgot-password reset link lands on a set-new-password form. You tab
  shows `@username` (fixed for now; display name still editable).
  Passwords are handled by Supabase Auth (salted bcrypt server-side);
  the app never stores or hashes a password.

### Removed

- Email magic-link / 6-digit-code sign-in. The free-tier mailer's
  ~2-emails/hour limit and code-less default template made it fail in
  practice; email is now only used for password resets.

### Added

- People tab (bottom nav is now Home, Activity, +, People, You):
  everyone across your groups with per-currency totals vs you, shared
  groups, WhatsApp remind and quick-add expense. Contact syncing via
  the Contact Picker (Android Chrome) or paste-a-list (iOS), stored
  only on the device; one-tap friend suggestions in create-group and
  add-person flows, recently added first.
- Frictionless expense entry: repeat-last-expense, recent description
  chips, last payer/split/participants remembered per group, and a
  Home settle nudge for whoever owes you most.

### Removed

- "Continue on this device" entry. Sign-in is the only way in;
  leftover device groups are noticed on the login page and can be
  imported after sign-in or deleted from the You tab — never deleted
  silently.

### Changed

- Light page background is now `#F2F0EB` exactly, with surface/line
  tokens retuned to match (contrast re-verified AA).

### Added

- Haptic feedback (Vibration API) for major actions: nav taps, saves,
  settlement success and the ALL SQUARE moment, errors, toggles, and
  landing widget interactions. On/off switch in the You tab
  (`tabsy-haptics`, default on); `prefers-reduced-motion` disables it.
  iOS Safari has no Vibration API, so it degrades silently there.

### Changed

- Light/dark UI polish: warm-paper light theme, layered navy dark theme
  (page < card < sheet, inset inputs), AA contrast fixes (secondary text
  on group colours, placeholders, muted text), quick theme toggle in
  landing/login/app headers, 44px touch targets, themed toasts, and the
  bottom-nav centre button now sits dead centre.

### Removed

- Google sign-in. Entry is email link/code only; no OAuth client
  to configure.

### Added

- Persistent login: sessions persist and auto-refresh; returning users
  see "Continue as <name>" on the landing header and `/login`, with a
  confirmed Log out in the You tab. Expired sessions land on `/login`
  with an explanation.
- Self-serve account deletion (migration `0004_delete_account.sql`):
  type DELETE in the You tab; profile, credentials and minted invite
  links are deleted, memberships anonymised to "Deleted user" so group
  ledgers stay correct, ownership handed to the longest-standing member.
- Device-only entry: "Continue on this device" on `/login` starts the
  user's own empty groups stored only in this browser (separate storage
  key, never seed data), labelled not backed up and invisible to
  friends. Full local functionality; invite links explain they need an
  account instead of faking one; signing in keeps device groups intact
  and offers one-tap import into the account; UPI pay works to a valid
  ID the user entered.

### Security

- Join page renders only `get_invitation_preview` data in configured
  builds (query-string preview text is dev-only), `Referrer-Policy:
  no-referrer` on `/join/*`, WhatsApp nudges no longer carry the group
  UUID, and CSP `connect-src` is pinned to the Supabase project with
  the third-party FX host removed.

### Changed

- Restructured into four pages: `/` landing (what it is, the problem, how
  to use it, live demo), `/login` dedicated sign-in (Google + email
  link/code, `?next=` respected), `/app` real app only — signed out
  redirects to `/login`, demo data lives only in the landing demo (seed
  data remains for unconfigured local builds, labelled dev demo), and
  empty states now placeholder what belongs in each tab. Join links send
  signed-out visitors through `/login?next=/join/<token>` and back.

### Added

- Auth and cloud sync: sign-in sheet (6-digit email OTP and Google OAuth),
  session tracking in the store, and a cloud data layer (`src/lib/cloud.ts`)
  that maps RLS-scoped Supabase rows onto the existing app state and sends
  every mutation through the RPCs with optimistic apply, refetch, and
  rollback-with-toast on failure. Signed out stays a clearly labelled demo;
  signed in shows only the account's real groups. Invite links are real
  `create_invitation` tokens in cloud mode, and `/join/[token]` resolves
  `get_invitation_preview`, prompts for sign-in, and accepts the invitation.

- Initial database schema (`supabase/migrations/0001_initial_schema.sql`):
  profiles, groups, group members (including placeholders without accounts),
  expenses and splits, settlements, currencies, FX rates and group-locked trip
  rates, invitations, append-only activity log, and allow-listed product
  events.
- Row Level Security on every table, with direct client writes revoked on all
  ledger tables. Every mutation goes through a `SECURITY DEFINER` RPC that
  checks membership and role, validates money invariants (including exact
  FX conversion), is idempotent where retries are plausible, and writes the
  activity log in the same transaction.
- Balance functions `group_balances` and `group_pair_debts`.
- Product documentation: product spec, architecture, design system, security
  model and permission matrix, metrics, human setup checklist, and the
  decisions log.
- Analytics queries for weekly active groups, activation, invite funnel,
  settling speed and retention (`supabase/analytics/metrics.sql`).
- CI workflow: typecheck, lint, unit tests, build and `npm audit`.
