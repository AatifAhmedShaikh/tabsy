# Tabsy design

Tabsy is a shared-expense app for Indian college groups and shared households.
Tagline: **Split the spend. Keep the friendship.**

The design has one job: make it obvious, in about two seconds, who owes whom
and by how much — and make adding an expense feel lighter than opening a
notes app. Everything below serves that.

## Concept: every group has its own colour

A group's colour floods the top of its screen. Groups feel like separate
chats with their own identity, which is how people already think about them
("the Goa group", "the flat group"). That colour block is the one bold,
memorable element of the product. Everything else stays quiet, disciplined
and legible.

Two rules follow from this:

- **Playful in identity, plain on money.** Colour, shape and microcopy carry
  the personality. Amounts, balances and settlement text are calm, literal
  and high-contrast. No jokes on a screen that says what someone owes.
- **Colour never carries money meaning.** Group colours are identity only.
  Owed (green) and Owe (red) are reserved for balances, and they always
  appear with words and an icon, never alone.

Demo and seed content uses realistic Indian names and amounts (Aman, Riya,
Kabir, Meera; chai ₹340, groceries ₹1,840, villa ₹18,500). Never John Doe,
never lorem ipsum, never round placeholder numbers.

## Tokens

### Colour — light

| Token | Value | Use |
|---|---|---|
| Ink | `#14213D` | Text, deep navy. Also text on Mango and on every group colour. |
| Page | `#F2F0EB` | App background (exact value set by Aatif) |
| Surface | `#FFFDF8` | Cards, group tiles |
| Surface 2 | `#EAE6DC` | Inset fills, segmented tracks |
| Sheet | `#FFFDF8` | Sheets and dialogs |
| Input | `#FFFFFF` | Text fields (brightest layer, strong border) |
| Line | `#DDD8CB` | 1px dividers and card borders |
| Line strong | `#C2B9A6` | Input and chip borders |
| Muted | `#4E576B` | Secondary text and placeholders (never faded further) |
| Mango | `#FFB400` | Brand and primary actions, always with Ink text. Never used as text or an icon colour on light surfaces — it fails contrast there. |
| Owed | `#0F6E47` | "You are owed" amounts and markers |
| Owe | `#B93318` | "You owe" amounts, destructive actions |

### Group colours

Chosen at creation; shown as header blocks, avatars and list markers, always
with Ink text.

| Name | Value |
|---|---|
| Mango | `#FFB400` |
| Chilli | `#FF6B57` |
| Guava | `#FF7A9E` |
| Tangerine | `#FF8A3D` |
| Nimbu | `#C6E34B` |
| Mint | `#5FD3B0` |
| Sky | `#6EC3FF` |
| Phalsa | `#B79CFF` |

### Colour — dark

Dark mode is designed, not inverted. Group colour blocks keep their hue with
Ink text. Follows the system setting, with a manual override in You.

| Token | Value |
|---|---|
| Page | `#0C1120` |
| Surface | `#172033` |
| Surface 2 | `#232F49` |
| Sheet | `#1C2740` |
| Input | `#111A2C` (inset, below sheet) |
| Line | `#2C3A57` |
| Line strong | `#43557C` |
| Text | `#F2F4FA` |
| Muted | `#AEB7CA` |
| Owed | `#4FD08F` |
| Owe | `#FF8A75` |

Dark layers visibly: page < card < sheet, inputs inset darker with a strong
border; cards separate by border, not shadow. A quick toggle in the landing,
login and app headers flips light/dark (persisted, honoured before first
paint); the You tab keeps System/Light/Dark.

Every pairing is checked for WCAG AA: 4.5:1 for body text, 3:1 for large
text and UI components. No grey text on tinted fills below AA. Measured
ratios (18 Dec 2026 polish): Ink/Page 14.2 light, 17.1 dark; Muted/Page
6.4 light, 9.3 dark; Muted/Surface 7.1 light, 8.1 dark; placeholder/Input
7.2 light, 8.6 dark; Owed/Surface 6.2 light, 8.3 dark; Owe/Surface 5.8
light, 7.1 dark; Ink/Mango 9.0. Secondary text on group colours is Ink at
85% (worst case Chilli 4.69:1); full Ink on group colours is 5.7:1 or
better. Faded muted placeholders and Ink-at-70% on colour are banned —
both failed AA.

### Type

- **Display and amounts:** Bricolage Grotesque, weights 700–800, slightly
  tight tracking.
- **UI and body:** Figtree, weights 400, 500, 600.
- Loaded with `next/font` (self-hosted, Latin subset, at most two families
  and four font files).
- Currency glyphs ₹ (U+20B9), $, €, £, ¥ and ฿ must be verified in every
  font and weight used; amounts get
  `font-variant-numeric: tabular-nums lining-nums`. If a font fails the
  glyph check, substitute and record it here. *(Verification pending — see
  the QA checklist below.)*
- Scale: 12 / 14 / 16 / 18 / 22 / 28 / 40 / 56. Inputs are at least 16px so
  iOS does not zoom on focus.
- Sentence case everywhere. Body lines under 70 characters.
- Leave room for a Devanagari fallback (Noto Sans Devanagari) later; Hindi
  localisation is Phase C.
- `next/og` images need static TTF/OTF/WOFF files of the weights used
  (Satori does not read WOFF2 and may not handle variable fonts). Check the
  rendered output, including whether emoji render; if they do not, fall back
  to the group colour and the group's initial.

### Shape, space, elevation

- 4px base spacing: 4, 8, 12, 16, 24, 32, 48. Screen padding 20px on mobile.
- Radius follows hierarchy, never one value for everything: bottom sheets
  28px top corners, group header block 32px bottom corners, rows and group
  tiles 16px, inputs and buttons 12–14px, avatars and chips fully round.
- Flat elevation. Content is separated with spacing, 1px Line dividers and
  colour fields, not a shadow under every box. Shadow is allowed only for
  sheets, popovers and the floating add button — one tuned, navy-tinted,
  low-opacity shadow.

### Components

- **Buttons:** primary is Mango fill, Ink text, 52px tall, weight 600, no
  gradient, no trailing arrow; pressed state shifts 1px and darkens.
  Secondary is Ink outline. Destructive is an Owe-coloured text button.
- **Reversible actions** (delete expense, void settlement) use an undo
  toast. **Irreversible ones** (delete account, remove a member who has a
  balance) use a confirmation sheet that states the consequence in plain
  words.
- **Icons:** Lucide only, one stroke width (1.75), sizes 20 and 24. Emoji
  appear only as user-chosen group avatars and expense category markers —
  never in headings, buttons or bullets (the group avatar beside a group
  name is the exception).
- **Avatars:** initials on a soft tint chosen deterministically from the
  member id, Ink text. Placeholders (added by name, no account) use a dashed
  ring and a "not on Tabsy yet" marker. "You" is always labelled "You".
- **Logo:** lowercase "tabsy" wordmark in Bricolage Grotesque 800, plus a
  simple geometric mark — a coin split into a Mango half and an Ink half —
  as SVG. Maskable PWA icons keep the mark inside the safe zone.
- **Motion:** responds to actions only. Balance digits roll when an expense
  is saved, a new expense row slides into the list, a sheet moves with the
  finger. The "all square" moment is a rotated, lowercase "all square" stamp
  that lands in the group header — no confetti. Durations 150–250ms, honour
  `prefers-reduced-motion`. No scroll-triggered or entrance animations.

## Layout

### Mobile (design at 360px first)

Bottom bar: Home, Activity, You, plus a raised central Add button that opens
the add-expense sheet. Safe-area insets, tap targets at least 44px, primary
actions within thumb reach, sheets that move above the keyboard
(`visualViewport`).

### Desktop and tablet

Two panes. A left rail (about 320px) lists groups and the overall position;
the right pane shows the selected group with content capped near 720px. Add
expense opens a centred dialog instead of a sheet. No layout merely stretches
the mobile view.

## Wireframes

### Home

```
┌────────────────────────────────┐
│ tabsy                      (A) │
│                                │
│ You're owed        You owe     │
│ ₹4,280             ₹600        │
│                                │
│ 🏖 Goa Trip            (A)(R)(K)│
│    You're owed ₹4,280          │
│ ────────────────────────────── │
│ 🏠 Flat 402            (A)(M)   │
│    You owe ₹600                │
│    New since your last visit   │
│ ────────────────────────────── │
│ 🍕 Dinner crew         (R)(K)   │
│    All square                  │
│                                │
│ [Home] [Activity] [+] [You]    │
└────────────────────────────────┘
```

"You're owed" and "You owe" are two plain typographic blocks, no cards. They
are never netted against each other — they involve different people. Groups
in more than one currency get one pair per currency; a small labelled
"≈ ₹X total" approximation is allowed, a silent sum is not. Group rows show
the colour marker and emoji, name, overlapping member avatars, and your net
in words, sorted by latest activity. Empty state: one sentence and the
"Start a group" button.

### Group

```
┌────────────────────────────────┐
│██ group colour, 32px bottom ███│
│██ ←   🏖 Goa Trip        ⋯  ███│
│██                           ███│
│██ You're owed                ███│
│██ ₹4,280   (Bricolage 56)   ███│
│██ (A)(R)(K)(M) +2            ███│
│██ [ Add expense ] [Settle up]███│
└────────────────────────────────┘
  Expenses   Balances   Activity      (underlined tabs, not pills)
  Today
  🍕 Dinner at the beach shack  ₹2,400
     Riya paid, you owe ₹600
```

Tabs: Expenses (grouped by day within month sections; each row shows emoji,
description, amount, and a second line like "Riya paid, you owe ₹600"),
Balances, Activity. When the group is fully settled, the header carries the
"all square" stamp. A one-member group shows a gentle "invite friends"
nudge and exactly one next action.

### Add expense (sheet on mobile, dialog on desktop)

```
┌────────────────────────────────┐
│ Add expense                 ✕  │
│                                │
│ [₹ ▾]  2,400                   │  large amount, decimal keypad
│ ≈ ₹4,530 at 1 AED = ₹22.65     │  only when currency differs
│                                │
│ Dinner at the beach shack      │  description
│ (🍕 Food) (🚕 Travel)          │  category chips, after typing
│                                │
│ Paid by you, split equally     │  one tappable summary row
│ among 4                    ›   │
│                                │
│ [        Add expense        ]  │  stays above the keyboard
└────────────────────────────────┘
```

Order: amount with currency chip (defaults to the last currency used in this
group; INR-only users never touch it), live conversion line when the
currency differs, description, then the summary row that expands into payer,
participants, date, category, note and split method. Exact splits show the
live "remaining" amount in the expense's own currency; percentage shows the
live total; invalid states are explained inline in plain language.

### Settle

```
┌────────────────────────────────┐
│ Settle up                   ✕  │
│                                │
│ Aman pays Riya                 │
│ [₹] 1,200                      │  editable, partial allowed
│                                │
│ [ Pay ₹1,200 via UPI ]         │  INR groups, receiver has UPI ID
│ [ Paid in cash ]               │
│ [ I paid another way ]         │
│                                │
│ Paid in another currency ›     │
└────────────────────────────────┘
```

UPI is rupee-only: the UPI button appears only for INR settlements where the
receiver has a UPI ID. Desktop shows a QR code and a copy-UPI-ID button.
After returning from the UPI app, Tabsy asks "Did you pay Riya ₹1,200?" with
"Yes, record it" and "Not yet". Tabsy records payments; it never moves money
and never claims a payment succeeded.

### Other screens, briefly

- **Landing:** the hero is a live, interactive demo group ("Flat 402", four
  friends). The visitor taps a preset (Cab ₹620, Groceries ₹1,840) or types
  an amount, picks who paid, and watches balances and the simplified "who
  pays whom" update using the real money module. Client-side only, nothing
  stored. One primary button: "Start a group". Below the fold, plain rows of
  true statements, no icons, no cards.
- **Sign-in:** a dedicated page with a Log in / Create account toggle.
  Username + password, no email codes, no device-only entry. Leftover
  device groups from before are noticed here and imported after
  sign-in, never deleted silently.
- **People:** everyone across your groups with per-currency totals vs
  you; synced contacts below, stored on the device only.
- **Balances:** each member's net as plain rows with avatar, name and words.
  Then "Simplest way to settle" ("Aman pays Riya ₹1,200"), each line with a
  Settle button when you are involved. A collapsed "Who owes whom" list shows
  raw pair debts so the simplification can be trusted.
- **Invite sheet:** the link, WhatsApp as the primary action, then Share and
  Copy. Shows who has joined and which placeholders are unclaimed.
- **Join page:** group colour block, "Rohan invited you to Goa Trip", member
  avatars, one primary button. After sign-in it joins automatically, or shows
  the "Are you one of these people?" picker.
- **Wrap-up card:** in the group's colour — total spent, each person's paid
  versus share as plain CSS proportional bars (no chart library), payments
  needed, "All settled in N days" once true. Exportable as a 1080×1350 image.
- **You:** name, avatar, UPI ID, theme, export, delete account, sign out.
  Plain list, no hero banner.
- **States:** every screen has designed loading (skeletons shaped like the
  real rows), empty (one sentence, one action), error (what happened and how
  to fix it) and offline (a banner with retry, never a blank screen). 404 and
  "link expired" in the same voice.

## Money display rules

- Bricolage or Figtree with tabular figures, right-aligned in lists. Currency
  symbols smaller than the digits, baseline-aligned.
- Minor units only when non-zero: "₹450", "₹450.50".
- Amounts in the group's currency use its symbol; amounts in any other
  currency always show the ISO code ("AED 200", "USD 35") because symbols
  like $ are ambiguous. INR uses `en-IN` lakh/crore grouping (₹1,23,456.50);
  other currencies use their conventional grouping. One `formatMoney`
  function handles all of it, with tests.
- Never a bare negative number. Words: "you owe", "owes you", "All square".
  Colour reinforces, never carries meaning alone. Zero is Ink, not green.
- Never truncate an amount with an ellipsis. Wrap, or scale the type down
  with `clamp`.

## Voice

Sentence case, plain verbs, active voice, specific over clever. A button
names the action and the same name carries through the flow: "Add expense"
→ toast "Expense added" with "Undo". Empty states invite action ("No
expenses yet. Add the first one."). Errors explain and fix, and don't
apologise ("Couldn't save the expense. Your connection dropped. Try
again."). Money screens are literal. Light humour only in celebratory and
empty moments; sparing Hinglish (for example "sab barabar" on the all-square
stamp) is allowed there, never on amounts or errors, and never leaning on
stereotypes.

Default WhatsApp texts, editable before sending:

- Invite: "Join Goa Trip on Tabsy so we can split costs: <link>"
- Nudge: "Hey Aman, you owe ₹450 for Goa Trip. You can pay and mark it here: <link>"
- Wrap-up share: "Goa Trip: ₹42,300 across 6 people. 4 payments settle everything."

Banned copy: seamless, effortless, supercharge, unlock, revolutionise,
all-in-one.

## Anti-template self-review

A design review fails if any of these are present. For each, what Tabsy does
instead — and the "would this look the same for any expense app?" check.

- **Cream/beige background, serif display, terracotta accent.** No. Page is
  a cool `#F3F4F7`, display is Bricolage Grotesque, accent is Mango with Ink
  text. Mango + deep navy + per-group colour blocks is specific to this
  product, not a template palette.
- **Near-black background with a single neon accent.** No. Dark mode is a
  deep navy (`#0C1120`) with the same group colours and money colours.
- **Purple/indigo gradients, gradient text, glassmorphism, glow.** None.
  Flat colour fields only. Phalsa exists as a group colour, never as a
  gradient.
- **Unthemed shadcn defaults (zinc palette, default radius, default font).**
  Every component is themed to the tokens above; radius follows hierarchy,
  not one default value.
- **Grids of identical rounded cards, icon-in-a-circle feature rows, card
  inside a card.** Cards are only for things that are objects (a group tile).
  Everything else is a list with dividers and whitespace. The landing page's
  below-the-fold statements are plain rows without icons.
- **Tracked-out ALL-CAPS labels, eyebrow label above every heading,
  middle-dot meta strings, spaced em-dash labels, monospace for small data
  labels, "→" appended to buttons, one accented word in a headline.** None.
  Headlines are plain sentences; meta information is written as a sentence
  ("Riya paid, you owe ₹600").
- **Emoji in headings, buttons or bullets.** Only user-chosen group avatars
  and category markers.
- **Stock illustrations, 3D blobs, gradient meshes, mascots, fake
  testimonials, fake user counts, press logos, "trusted by" strips.** None.
  The landing hero is the working product in miniature, which no template
  can fake.
- **Generic copy.** Banned words listed under Voice.
- **Fade-and-slide-up section entrances, hover lift on every card.** Motion
  responds to actions only.
- **Grey text on tinted fills below AA.** Checked per pairing.

Reality check per screen: the group colour flood, UPI-first settle sheet,
WhatsApp-native invite and nudge, lakh/crore grouping, placeholder friends
added by name, and the all-square stamp are choices for Indian friend
groups. A generic expense app would not make them.

## Design QA process

1. Tokens, themed components and a `/design` style-tile route (noindex,
   disabled in production) showing type scale, colours, buttons, inputs,
   avatars, rows, sheets and all states in light and dark.
2. A seed script with realistic demo data, used for screenshots and the
   landing demo.
3. At each milestone end, Playwright screenshots of every screen built so
   far at 360×800, 390×844, 768×1024 and 1280×800, in light and dark.
   Review against the anti-template rules and money display rules, list
   defects, fix, re-shoot. Then remove one decoration that does not earn
   its place. Screenshots live under `docs/design-qa/`.
4. Accessibility: WCAG 2.1 AA, visible focus, labelled inputs, `aria-live`
   for toasts, full keyboard support on desktop, never colour-only meaning,
   `prefers-reduced-motion` respected. `@axe-core/playwright` checks on key
   screens.
5. Performance budget (mid-range Android, 4G): LCP under 2.5s, INP under
   200ms, Lighthouse mobile performance and accessibility at least 90.
   Server-rendered data, small client JS, `next/font`, `next/image`,
   Suspense streaming, `bom1` function region, bundle-size budget in CI.
   Financial data is never served stale: dynamic rendering and
   `revalidatePath` after mutations; refetch on focus/visibility instead of
   realtime subscriptions.
