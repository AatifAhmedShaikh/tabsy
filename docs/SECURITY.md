# Tabsy security

Tabsy records who owes whom. It never holds, moves or processes money. The
security job is therefore about the ledger: only group members see a group's
data, only authorised members change it, and every change is attributable.

## Model in one paragraph

Row Level Security is enabled on every exposed table and governs reads.
Writes do not go through RLS policies at all: direct `insert`, `update` and
`delete` are revoked from `anon` and `authenticated` on every ledger and
membership table, and all mutations go through `SECURITY DEFINER` Postgres
RPCs that derive the caller from `auth.uid()`, check membership and role,
validate invariants, and write the activity log in the same transaction. The
publishable key is safe to ship to the browser because RLS plus revoked DML
plus RPC checks are the boundary. The secret key exists only in two
server-only modules (account deletion, FX refresh) and never reaches client
code or any `NEXT_PUBLIC_*` variable.

## Read access (RLS)

| Table | Who can select |
|---|---|
| `profiles` | Self, plus anyone sharing an active group (this is what makes a groupmate's UPI ID visible, and nobody else's) |
| `groups` | Active members of the group |
| `group_members` | Active members of the group (including former members' rows, so the ledger can name them) |
| `expenses`, `expense_splits`, `settlements` | Active members of the group |
| `group_fx_rates`, `invitations` | Active members of the group (invite rows hold hashes only) |
| `activity_logs` | Active members of the group |
| `currencies`, `categories`, `fx_rates` | Any signed-in user (reference data; market rates are public) |
| `fx_refresh_state`, `product_events` | Nobody via the client API (RLS on, no policy) |

Mechanics: `is_group_member(group_id)` is a `SECURITY DEFINER` helper so
policies do not recurse into `group_members`' own policy. `auth.uid()` is
wrapped as `(select auth.uid())` so Postgres evaluates it once per query.
Policy columns are indexed. Only `status = 'active'` membership grants
access; left and removed members immediately lose read access while their
ledger rows remain visible to the group as former members.

## Write access (RPC permission matrix)

Every RPC: `SECURITY DEFINER`, `search_path = ''`, schema-qualify everything,
identity from `auth.uid()` (never a parameter), `EXECUTE` revoked from
`public`/`anon` and granted to `authenticated`, except
`get_invitation_preview` which is also granted to `anon`. Internal helpers
(`require_member`, `log_activity`, conversion and split validation) have no
client `EXECUTE` at all.

| RPC | Who | Extra checks |
|---|---|---|
| `create_group` | Any signed-in user | Idempotent on `(created_by, client_request_id)`; creator becomes owner |
| `update_group` | Owner | Currency locked once an expense/settlement exists (row locked; trigger backstops) |
| `archive_group` | Owner | Archived groups reject writes |
| `update_profile` | Self only | Currency must exist; UPI format enforced by table check |
| `record_event` | Any signed-in user | Name allow-list (table check); rate-limited per user; failures dropped silently |
| `create_invitation` | Any active member | Fresh ≥128-bit token, SHA-256 hash stored, plaintext returned once; 7-day expiry, 25 max uses |
| `revoke_invitations` | Owner | Revokes all active links for the group |
| `get_invitation_preview` | **Anonymous** | Returns only group name, emoji, colour, inviter name, member count. Invalid/expired/revoked/exhausted token returns nothing, without revealing whether a group exists |
| `accept_invitation` | Any signed-in user | Invite row locked (use count cannot race past max); idempotent for existing members; optional placeholder claim verified (same group, `user_id is null`, `status = 'active'`, row locked); returning former member reactivated |
| `add_placeholder_member` | Any active member | Name only; no account data collected |
| `rename_member` | Any active member for placeholders; self; owner for others | — |
| `remove_member` | Owner | Allowed with a non-zero balance (debt stays, access ends); owner cannot remove themselves |
| `leave_group` | The member | Zero net balance required (member row locked during check); owner must transfer ownership first |
| `transfer_ownership` | Owner | New owner must be an active member with an account |
| `merge_members` | Owner | Same group; an active account member cannot be merged away; history re-pointed, self-settlements dropped |
| `create_expense` | Any active member | Payer and participants active members; amounts positive and under the cap; shares sum to total; percentage = 10000 bps; share weights 1–1000; currency supported; rate sane; converted amount exactly matches rate; idempotent on `(group_id, client_request_id)` |
| `update_expense` | Creator, payer, or owner | `expected_version` optimistic concurrency (row locked); same validation as create; before/after logged |
| `delete_expense` | Creator, payer, or owner | Soft delete; repeat delete is a no-op |
| `restore_expense` | Creator or owner | — |
| `record_settlement` | Payer or receiver; any active member when the counterparty is a placeholder or former member | Both parties in the group, `from <> to`, conversion validated as for expenses; idempotent |
| `void_settlement` | Either party, whoever recorded it, or owner | Reason stored; voided settlements stop counting, stay in history |
| `set_group_locked_rate` | Any active member | Currency supported, not the group currency, rate within sanity bounds |
| `clear_group_locked_rate` | Owner | — |
| `get_fx_rate` | Any signed-in user | Read-only cross rate from USD-based storage |
| `group_balances`, `group_pair_debts` | Active members | Membership checked inside |

Direct DML is revoked on: `profiles`, `groups`, `group_members`,
`categories`, `expenses`, `expense_splits`, `settlements`, `currencies`,
`fx_rates`, `fx_refresh_state`, `group_fx_rates`, `invitations`,
`activity_logs`, `product_events`. The activity log is therefore append-only
for clients: rows are written by RPCs, and no client role can update or
delete them.

## Invites

Tokens are 192-bit random values (URL-safe base64), stored only as SHA-256
hashes, with expiry, max uses and revocation. Accept attempts are bounded by
the invite row lock and use count. The anonymous preview is the one
unauthenticated surface: it returns minimal data and identical empty results
for every failure mode. Throttling it per IP (platform firewall rules, or a
small counter table keyed by a hashed IP) is defence in depth — tokens are
unguessable, so this guards against scraping cost, not guessing. **Status:
firewall throttling is a deployment task, listed in SETUP.md; it is not in
the migration.**

## Auth

Username + email + password via Supabase Auth (Google sign-in and email
magic-link/code sign-in were both removed; the free-tier mailer's
~2-emails/hour limit made codes fail in practice). Passwords are stored
only by Supabase Auth as salted bcrypt hashes. The app never stores a
password and never hashes one client-side — an unsalted fast hash such
as SHA-256 would be brute-forced in bulk if the table leaked, which is
why credential storage stays with the auth provider. Email confirmation
is off (`mailer_autoconfirm`), minimum password length 8; email is used
only for password resets, which are rate-limited by the mailer.

Usernames (`profiles.username`, migration 0005) are public login
handles: lowercase `[a-z0-9_]{3,20}`, case-insensitive unique index,
reserved names blocked, set once at signup by the `handle_new_user`
trigger from auth metadata, not editable via `update_profile` (direct
table writes are revoked). Log in accepts username or email, so
`email_for_username` and `username_available` are anon-callable RPCs.
**Enumeration trade-off, accepted:** anyone can test whether a username
exists and learn the email behind it. Usernames are public by design
(shown to groupmates), the UI returns one generic "Wrong
username/email or password" error, and Supabase Auth throttles password
attempts; the email mapping is the residual exposure. If abuse appears,
move username resolution behind an Edge Function that attempts the
sign-in server-side and returns only a session, never the email.

Server code verifies identity with `auth.getUser()`, never trusting the
session cookie payload alone. `next` redirects are validated as
relative paths only (no open redirects), and a pending invite is
preserved across redirects.

## Input handling

- Zod validation on every server boundary (Server Actions), plus invariant
  checks inside the RPCs — defence in depth, because the RPCs are reachable
  directly through the Supabase API with a publishable key.
- Length limits on names, descriptions and notes (table checks mirror them).
- User text is rendered as text, never raw HTML.
- UPI IDs are format-validated, shown only to groupmates, percent-encoded
  into `upi://pay` links, and never logged. The same applies to invite
  tokens, emails and amounts: none of them go to analytics or error logs.
- CSV export prefixes cells starting with `=`, `+`, `-` or `@` with an
  apostrophe (formula injection).
- Rate sanity bounds reject non-positive or absurd FX rates server-side; a
  manual rate far from market warns in the UI but is the user's call.

## Headers and platform

Configured in `next.config`: a CSP that still allows what Next.js, Supabase
and the self-hosted fonts need (verify hydration after any change), HSTS,
`X-Content-Type-Options`, `Referrer-Policy`, frame protection. `npm audit`
runs in CI. App routes and `/join/*` are `noindex`.

## Data minimisation, export, deletion

Tabsy collects name, username and email only. Passwords are held by Supabase Auth (bcrypt), never by the app. Placeholder members hold a name only.
Analytics events carry no names, emails, amounts or free text. Users can
export their group data as CSV. Account deletion warns about outstanding
balances, then anonymises: profile deleted, member rows become
`status = 'removed'` with `user_id` null and display name "Deleted user" (so
they can never be claimed as placeholders), ledger rows and balances remain
visible to the group. Deletion runs only in a server-only module using the
secret key.

## Testing obligations

RLS/RPC integration tests against a local Supabase (two users, two groups)
must prove: no cross-group reads or writes; direct DML on ledger tables is
denied; RPCs reject non-members, invalid splits, and expired/revoked/used-up
invites; idempotent retries do not duplicate; version conflicts are reported;
the activity log is append-only; `fx_rates` and `group_fx_rates` cannot be
written directly; expense RPCs reject converted amounts that do not match
the rate; two concurrent claims of one placeholder produce exactly one
winner. Public signups open only after these pass.
