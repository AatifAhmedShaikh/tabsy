# Tabsy product spec

**Split the spend. Keep the friendship.**

Tabsy is an India-first shared-expense web app for college friend groups and
shared households. Responsive, mobile-first, installable as a PWA.

**Hard boundary:** Tabsy records expenses and settlements. It never holds,
moves or processes money, and never claims a payment succeeded.

**Core loop:** create group → invite friends → add expenses → see who owes
whom → settle up.

**North star:** weekly active groups with at least one expense or settlement.
Usage is event-driven (every shared spend), not daily-open. Tabsy is built to
be indispensable whenever a group shares money, not to manufacture daily
opens. No streaks, no leaderboards, no shaming slow payers.

## Principles

- Every screen, field and tap must justify itself. If it does not help
  someone add an expense, understand a balance, or settle, it does not ship
  in v1.
- Playful in the chrome (emoji group avatars, friendly copy, small
  celebrations), precise and calm on every money screen. Clarity beats
  cleverness wherever numbers appear.
- Value before the network exists: friends can be added by name and expenses
  recorded before anyone else has joined.

## Friction budget

| Journey | Target |
|---|---|
| Landing → signed in (username + password) | No email round-trip; account created in one form |
| Signed in → group created and share sheet open | ≤ 2 screens, group name is the only required field |
| Invite link tapped → in the group (already signed in) | 1 tap |
| Invite link tapped → in the group (new user) | ≤ 3 taps after sign-in method chosen |
| Open group → expense saved (typical equal split) | ≤ 4 taps + typing amount and description, under 10 seconds |
| Open group → "I paid" recorded via UPI | ≤ 3 taps |
| Add an expense in a foreign currency | At most 1 extra tap (the currency chip, remembered per group); converted amount shown live |
| Mobile performance (mid-range Android, 4G) | LCP < 2.5s, INP < 200ms, Lighthouse mobile perf and a11y ≥ 90 |

Playwright tests count the steps for the first three journeys.

## Auth and onboarding

- **Username + email + password sign-in.** No device-only entry, no
  email codes. Google sign-in was removed. Create account asks for a
  username (3-20 lowercase letters/numbers/underscores, checked for
  availability), email and password (min 8, show/hide toggle); log in
  accepts username or email. One generic credential error. Forgot
  password emails a reset link (rate-limited sender, copy says so).
- **In-app browsers.** Password sign-in works in embedded webviews
  (Instagram, Facebook, WhatsApp); no OAuth or email redirect is
  involved.
- `next` redirects are validated as relative paths only. A pending invite
  survives any redirect.
- Display name defaults to the username. The device
  timezone is captured once. No required photo, phone, college or
  questionnaire.
- First run, no groups: one screen — group name (+ optional emoji) → create
  → straight to the invite share sheet.

## Groups

Creation is one sheet: group name (required, 1–40 chars), emoji (friendly
random default), optional type chips (Trip, Flat, Dinner, Other), and a
small "Currency: INR" row (tap to change; profile default, else INR). Type
only pre-fills the emoji, category order and first-expense suggestions. A
`client_request_id` is generated when the sheet opens, so a double-tap or
retry cannot create two groups.

On create, Tabsy immediately generates an invite link and opens the share
sheet. The same screen offers optional "Add names now" chips that create
placeholder members, so the creator can record expenses before any friend
has joined. The group page then shows one next action: add the first expense
(type-aware suggestions — Flat: Rent, Wi-Fi, Groceries; Trip: Stay, Travel,
Food; Dinner: one expense prompt), then invite.

- Rename, set emoji, archive. Archived groups are read-only but viewable.
- Roles: `owner` and `member`. Permissions are listed in SECURITY.md.
- Leaving requires a zero net balance; otherwise Tabsy shows what is owed
  with a "settle first" shortcut. The owner must transfer ownership first.
- Removing a member with history keeps them in the ledger as a former
  member. If they still owe or are owed money, the confirmation says so, the
  balance stays visible, and any active member can record a settlement for
  them. Removed members lose access to the group's data.
- Group page: header with your net position, balances summary, expense list
  grouped by day within month sections, floating add-expense button, invite
  button, and a gentle "invite friends" nudge for one-member groups.

## Invitations and joining

- "Share invite" generates a **fresh link each time** (tokens are stored
  hashed, so old links cannot be re-displayed; several links can be active)
  and opens WhatsApp (prefilled friendly message), the Web Share API, and
  copy link. The owner can revoke all active links. Links expire after 7
  days and allow 25 joins by default.
- `/join/[token]` is public and `noindex`. It shows the preview ("Rohan
  invited you to Goa Trip", "4 members") **before** sign-in, with one primary
  button. After sign-in it auto-joins and lands in the group. States handled:
  already a member (go straight to the group), expired, revoked, used up,
  invalid token (friendly, without revealing whether a group exists), signed
  in as a different account (offer switch).
- **Placeholder claiming:** if the group has unclaimed placeholders, the join
  flow asks "Are you one of these people?" with a picker plus "I'm someone
  new". Claiming attaches the account to the placeholder row, preserving its
  history. Someone who is already an active member is not offered claiming;
  the owner can merge members instead.
- Each invite gets an Open Graph image so WhatsApp previews look right,
  exposing only group name, emoji and inviter name.

## Placeholder members

Anyone in a group can add a friend by name, no account needed. Placeholders
appear everywhere real members do, with a subtle "not on Tabsy yet" marker
and a "Nudge on WhatsApp" action that shares the invite link. Duplicate
display names within a group are disambiguated in the UI.

All ledger references point at `group_members.id`, not auth user ids. That
single decision is what makes placeholders, former members and deleted
accounts work without rewriting history.

## Expenses

Add expense (bottom sheet on mobile, dialog on desktop): amount (large,
`inputMode="decimal"`, currency chip prefix, at least 16px to avoid iOS
zoom, decimals limited to the currency's exponent) → description → done.
Defaults: payer is me, participants are all active members, equal split,
date is today in the user's timezone, category optional (auto-suggested from
description keywords, never blocking). "Select all / none" for participants.

More options (collapsed): payer, date, category, note, split method (equal,
exact, percentage, shares). Exact shows the live "remaining" amount in the
expense's own currency; percentage shows the live total; invalid states are
explained inline in plain language.

- Edit by the creator, the payer or the owner. Delete is soft, with an undo
  toast (about 8 seconds) and restore via the activity feed for creator or
  owner. Edits use optimistic concurrency (`version`) and are logged with
  before/after.
- The unsaved form is kept in `localStorage` so an interrupted entry
  survives; last-used group and payer are remembered.
- A `client_request_id` per form open makes double-submit harmless.
- Rejected or warned: zero or negative amounts, amount above the cap
  (10,000,000 major units of the group currency), a split where only the
  payer participates (no effect), no participants, a payer who is not an
  active member.

### Currencies

- Every group has one **settlement currency** (default INR, or the profile
  default), set at creation and locked after the first expense or
  settlement.
- Any member can enter an expense in any supported currency. The currency
  chip lists currencies recently used in this group first, then popular ones
  for India (USD, EUR, GBP, AED, SGD, THB, IDR, MYR, JPY, LKR, NPR), then
  search across all. The last currency used in a group is remembered, so a
  trip abroad stays on AED with no extra taps. INR-only users never touch
  the chip.
- When the entered currency differs from the group's, one live line shows
  under the amount: "≈ ₹4,530 at 1 AED = ₹22.65, today's rate". Tapping it
  lets the user type their own rate, because the real card or cash rate
  usually differs. The converted amount is what gets split and tracked; the
  original stays visible.
- **Trip rates:** after someone enters a manual rate, Tabsy offers "Use this
  rate for all AED expenses in this group". The locked rate is shown to every
  member, so everyone converts the same way. It applies to new expenses only;
  existing expenses never change. The owner can clear it.
- Rates come from Tabsy's own database, never fetched by the browser from a
  third party. If no rate is available, a manual rate is required ("Enter a
  rate to save"). A rate older than 72 hours shows "rate from <date>".
- A manual rate more than 20% from the market rate warns, but does not
  block. The server rejects non-positive or absurd rates.
- Expense rows show the group-currency amount, with the original beneath it
  ("AED 200 at 22.65").

## Balances

- Home: "You're owed" (sum of your positive group balances) and "You owe"
  (sum of your negative ones), per currency, never netted against each other
  because they involve different people. Then the group list, each with your
  net position and last activity.
- Group balances: each member's net, with text and icon plus colour (never
  colour alone) — "owes", "is owed", "all square". A per-pair "who owes
  whom" view sits next to the simplified settlement plan so users can see
  the raw debts and trust the simplification.
- Balances are per group. No cross-group netting in v1.

### Net balance formula (canonical)

```
net = amount paid − assigned expense shares
    + settlements paid − settlements received
```

Deleted expenses and voided settlements are excluded. Positive means the
member is owed; negative means they owe. Nets in a group always sum to
zero. (An earlier draft of this spec had the settlement signs reversed; the
formula above is correct — if A owes B ₹100 and pays it, A's net returns to
zero.)

## Settle up

- Suggested transfers come from the settlement algorithm (ARCHITECTURE.md).
  A payer can also record any amount; partial settlements are allowed. Who
  may record or void is defined in SECURITY.md.
- **Pay via UPI:** when the settlement is in INR (UPI is rupee-only) and the
  receiver has a UPI ID, show "Pay ₹450 via UPI" using a `upi://pay` deep
  link (percent-encoded, VPA format validated, never logged). On desktop,
  show a QR code and a copy-UPI-ID button. Always show "I paid another way"
  and "Paid in cash". After returning from the UPI app, ask "Did you pay?"
  and let the user record it. **Never infer or claim payment success.** For
  non-INR groups, or a settlement paid in another currency, offer cash, bank
  transfer and other, plus a rate field.
- **Recording:** the payer records, balances update immediately. The
  receiver sees it in the activity feed and can void it with a reason
  ("didn't receive this"); the receiver may also record a payment they
  received (cash). Voided settlements stop counting and stay visible in
  history. No approval gate; the receiver keeps control through voiding.
- **All settled:** the "all square" stamp in the group header
  (reduced-motion aware).
- "Nudge on WhatsApp" on any amount someone owes you, with a polite
  prefilled message and the amount. For a placeholder debtor, the nudge
  includes their invite link.

## Activity feed

Per-group chronological feed: expense added/edited/deleted/restored,
settlement recorded/voided, member joined/left/removed/claimed, invite
created. Shows who and when; edits show what changed. It doubles as the
audit trail. The Activity tab shows the same events across all of the user's
groups, newest first, with unseen ones marked; opening a group updates
`last_seen_at` for that member. The dashboard shows "New since your last
visit" (expenses involving you, payments to you).

## Profile and settings

Display name, avatar emoji/colour, UPI ID (optional, visible only to
groupmates), theme (system/light/dark), sign out, default currency for new
groups (default INR), export my group data (CSV per group, including
original amounts, currencies and rates), delete account. CSV cells beginning
with `=`, `+`, `-` or `@` are prefixed with an apostrophe to prevent formula
injection.

**Delete account:** warn about outstanding balances, then anonymise.
Member rows become `status = 'removed'`, `user_id` null, "Deleted user", so
they can never be claimed as a placeholder; ledger rows remain and their
balances stay visible to the group. Implemented only in a server-only module
using the secret key.

## Legal and trust

Privacy policy, terms and a grievance/contact section, clearly marked as
drafts needing legal review (India's DPDP Act).
One line of consent text at sign-in ("By continuing you agree to the Terms
and Privacy Policy"), no tracking-heavy banners. Landing page per
DESIGN.md. Proper metadata, sitemap, robots; app routes and `/join/*` are
`noindex`.

## PWA

Manifest with name, theme colour, 192/512 and maskable icons,
`apple-touch-icon`, standalone display, and an "Add expense" shortcut
(long-press opens quick add with the last-used group preselected). The
install hint appears only after the first successful expense (Chromium
`beforeinstallprompt`; short instructions for iOS Safari). No service-worker
caching of financial data; a minimal service worker only if installability
requires it.

## Activation, retention, referral

Usage frequency is event-driven, not daily-open. Households (rent,
utilities, groceries) are the retention anchor; trips are the acquisition
spike that fades once settled, so trip users are steered toward also
starting a household group.

- **Activation (first 24 hours):** group types pre-fill suggestions;
  placeholders at creation; an empty group shows exactly one next action.
  Activation means a group with at least 2 members and at least 1 expense
  within 24 hours.
- **Habit loop:** a real spend is the trigger; adding it takes under 10
  seconds; balances update instantly ("You're owed ₹X"). Open balances are
  the reason to return: the dashboard always shows who owes you, each with a
  one-tap WhatsApp nudge.
- **Invite loop:** group creation → share sheet is the primary growth path.
  Optimised with the preview page, one-tap join, a strong OG card and a
  WhatsApp-native message.
- **Settle loop:** "Nudge on WhatsApp" and "Pay via UPI" put a Tabsy link in
  front of the debtor.
- **Wrap-up loop:** a group with at least 3 expenses and no activity for 5
  days is prompted once, or the owner taps "Trip's over". The wrap-up card
  shows total spent, spend per person, transfers needed, and "All settled in
  N days" once true. Shareable as an image with Tabsy branding and a link,
  plus a "Start a Flat group" call to action.
- **Cross-group seeding:** after a user's first "all square" moment (once
  only), offer "Got another group that splits bills? Start one in 10
  seconds", with a different group type preselected.
- **Install loop:** install hint after the first successful expense, never
  on first load or at join.
- All sharing is user-initiated. Tabsy never sends WhatsApp messages itself;
  it opens the share sheet with prefilled text.
- **Never:** contact-list import, auto-sent messages, referral credits,
  public leaderboards, shaming slow payers, streaks, fake urgency,
  pre-checked share boxes, guilt copy.

## Not in Phase A

Forced profile fields; push-permission prompts; per-currency
unconverted debts; changing a group's currency after the first expense;
re-pricing old expenses at new rates; admin role beyond owner; realtime
subscriptions (refetch on focus/visibility instead); charts; recurring
expenses; AI entry; OCR; notifications beyond auth emails; global friends
list; in-app chat; comments/likes; streaks, leaderboards, contact-list
import, auto-sent messages, referral rewards; gamification beyond the "all
settled" moment and the wrap-up card; payment processing of any kind; cookie
banners; forced app-install interstitials.

Phase B (after repeat usage): email notifications via Resend with
preferences and one-click unsubscribe (immediate for payments recorded to
you or voided; a batched daily digest for expenses; reminder caps — one
digest per day, one settle reminder per debt per week, never about anything
already settled), recurring expenses, an analytics page, expense search,
receipt attachments, error monitoring.

Phase C (deferred until evidence justifies it): AI natural-language entry,
receipt OCR, any payment initiation or money movement, per-currency
unconverted debts, changing group currency after the first expense, multiple
payers per expense, cross-group netting, native apps, Hindi localisation,
advanced analytics.
