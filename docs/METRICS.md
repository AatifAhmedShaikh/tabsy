# Tabsy metrics

Tabsy is event-driven: people open it when money is spent together, not every
day. The metrics below measure whether groups form, activate, settle and come
back for the next shared spend — not daily opens. There are no streaks and no
engagement bait to measure.

Queries live in `supabase/analytics/metrics.sql` and run in the Supabase SQL
editor. No admin UI in v1.

## North star

**Weekly active groups:** groups with at least one expense or settlement in
the week. Query 1 in `metrics.sql`.

## Events

First-party only, stored in `product_events` through the allow-listed
`record_event` RPC. The allow-list is exactly these names, enforced by a
table check constraint. Events carry an optional group id and user id —
never names, emails, amounts or free text.

| Event | Fired when |
|---|---|
| `group_created` | A group is created |
| `group_type_selected` | A type chip (Trip/Flat/Dinner/Other) is chosen at creation |
| `placeholder_added` | A friend is added by name |
| `invite_shared` | The share sheet is used (WhatsApp, Web Share, copy) |
| `invite_opened` | A `/join/[token]` page is viewed |
| `invite_accepted` | Someone joins through an invite |
| `member_joined` | A member joins a group by any path |
| `expense_created` | An expense is saved |
| `settlement_recorded` | A settlement is recorded |
| `wrapup_shared` | A wrap-up card is shared |
| `second_group_created` | A user creates their second group |
| `nudge_sent` | A WhatsApp nudge is opened |
| `install_prompt_shown` | The PWA install hint is shown |
| `install_accepted` | The PWA is installed from the hint |

Vercel Web Analytics may be added for page views only.

## Definitions and where they are measured

- **Activation:** a group with at least 2 members and at least 1 expense
  within 24 hours of creation. Queries 2–4 (second member, first expense
  within 24h, both). Cohorts exclude groups younger than 7 days so recent
  groups are not counted as failures.
- **Invites per group / invite → join rate / K-factor:** links created,
  joins through links (`invitations.use_count`), joins per group created,
  and the shared → opened → accepted event funnel. Query 5. Note that
  `use_count` counts joins, including placeholder claims and returning
  members; the event funnel is the cleaner acceptance signal.
- **Retention:** weekly active groups at weeks 1, 4 and 8 after creation
  (query 8). Per-user D1/D7/D30 can be derived from `product_events` the
  same way when needed.
- **Users in ≥ 2 groups:** the cross-group seeding signal — households are
  the retention anchor, so a trip user starting a flat group matters.
  Query 9.
- **Average expenses per active group** (28 days). Query 10.
- **Settling speed:** median days from expense to settlement (query 6) and
  the share of groups whose final settlement lands within 7 / 30 days of the
  last expense (query 7). Both are group-level proxies: the model has no
  per-expense settlement link, so these measure how fast a group's books
  close, not the age of an individual debt. Say so when quoting them.
- **Nudge → settlement conversion:** `nudge_sent` events followed by a
  `settlement_recorded` in the same group within 7 days. Derivable from
  `product_events`; add the query when nudge volume justifies it.
- **Event volume** (28 days): query 11, for sanity-checking instrumentation.

## How to use these

Run retention experiments only after Gate A, one change at a time, and judge
them on weekly active groups and activation — not on opens. Households
(rent, utilities, groceries) should retain; trips spike and fade once
settled, so segment by group type before concluding anything from a blended
number. If a metric cannot be computed without collecting names, emails or
amounts, it does not get computed.
