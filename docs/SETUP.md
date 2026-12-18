# Tabsy setup — human checklist

These are the steps code cannot do: creating accounts, clicking through
dashboards, setting DNS records. Work top to bottom. Until step 1 is done
and keys are in `.env.local`, the app runs in local-first demo mode (see
DECISIONS.md, ADR-001) — everything builds and deploys, but auth and shared
data need the real project.

## 1. Supabase project

1. Create a Supabase project. Choose the **Mumbai region (`ap-south-1`)** if
   available — the audience is in India and the Vercel functions run in
   `bom1`.
2. Apply the migration. Preferred, with the Supabase CLI:
   `supabase link --project-ref <ref>` then `supabase db push`.
   Fallback: paste `supabase/migrations/0001_initial_schema.sql` into the SQL
   editor and run it once, whole.
3. Generate DB types and commit them:
   `supabase gen types typescript --linked > src/lib/database.types.ts`
   (adjust the path to wherever the code expects it).
4. Note the project URL, publishable key and secret key
   (Project Settings → API). The secret key goes only into server env vars,
   never into client code.

## 2. Supabase Auth

1. **Keep public signups off** for now: Authentication → Providers → Email →
   "Allow new users to sign up" disabled. It stays off until the RPC/RLS
   tests pass and the Launch Readiness Report is clean. Create test accounts
   from the dashboard in the meantime.
2. Authentication → URL Configuration:
   - Site URL: the production domain (set it once step 4 gives you one;
     `http://localhost:3000` until then).
   - Redirect URLs: production domain, the Vercel preview wildcard
     (`https://*-<your-team>.vercel.app/**`), and `http://localhost:3000`.
3. **Google sign-in was removed** (email + device-only entry only), so
   there is no OAuth client to configure. Leave the Google provider
   disabled in Supabase.
4. **Email OTP template:** Authentication → Email Templates → "Magic Link"
   (and "Confirm signup" if present). The email must contain the 6-digit
   code, i.e. include `{{ .Token }}` in the body, not only the link. Tabsy
   has no passwords and no email-link round-trip; the code is typed in-app.
   Suggested subject: "Your Tabsy code". Keep the body short and put the code
   near the top.

## 3. Custom SMTP — do not skip this

Supabase's built-in email sender has a very low hourly limit (a handful of
emails). OTP login will break as soon as a few friends sign up together,
which is exactly the moment Tabsy is supposed to work.

1. Pick a sender (Resend is the planned Phase B provider and works here too;
   any SMTP provider is fine).
2. Verify a sending domain: add the SPF, DKIM (and ideally DMARC) DNS
   records the provider gives you, and wait for verification.
3. Supabase → Project Settings → Auth → SMTP Settings: enter host, port,
   username, password and the from-address on your verified domain.
4. Send yourself a test OTP and check it lands in the inbox, not spam.

## 4. Vercel

1. Import the GitHub repo into Vercel.
2. Add env vars (Production and Preview):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `NEXT_PUBLIC_SITE_URL` (the production URL)
   - `SUPABASE_SECRET_KEY` (server-only; do not prefix with `NEXT_PUBLIC_`)
   - Phase B only: `RESEND_API_KEY`, `CRON_SECRET`.
3. Set the function region to **`bom1`** (Project Settings → Functions).
4. Add the production domain. Then go back to Supabase (step 2.2) and add it
   to Site URL and redirect URLs, and update `NEXT_PUBLIC_SITE_URL`.
5. Consider a firewall rule throttling `/join/*` preview traffic per IP
   (defence in depth; see SECURITY.md).

## 5. Things to know before launch

- **Supabase free projects pause after about a week of inactivity.** A paused
  project means login and data are down until someone unpauses it. Fine for
  development, not for real users — plan the paid tier before inviting
  anyone you care about.
- **Vercel Hobby is for non-commercial use.** Plan to upgrade before
  monetising.
- **Back up the database before applying risky migrations** (Supabase →
  Database → Backups, or `pg_dump`).
- **ExchangeRate-API terms:** the default FX provider's open endpoint
  requires visible attribution ("Rates by Exchange Rate API", linked, in the
  rate info popover and footer). Verify its current terms, especially for
  commercial use, before launch; a keyed provider is the fallback
  (DECISIONS.md, ADR-003).
- **Legal drafts** (privacy, terms, grievance/contact) need review for
  India's DPDP Act before public signups open.

## 6. Smoke test on the deployed URL

Run through this on a real phone, not only a desktop browser:

- [ ] Landing page loads fast; the demo group updates balances as you tap.
- [ ] Sign in with email OTP (code arrives); sign out; continue on this
      device and confirm groups stay local.
- [ ] Open an invite link from inside WhatsApp; email sign-in completes
      and returns to the invite.
- [ ] Create a group, share the invite to WhatsApp, check the preview card
      (group name, emoji, inviter) renders.
- [ ] Join from a second account; claim a placeholder; history is intact.
- [ ] Add an expense in INR and one in AED; the conversion line, split and
      balances look right.
- [ ] Settle via UPI on Android and on iOS: the right app opens with the
      right amount; back in Tabsy, "Did you pay?" records it. Desktop shows
      the QR code.
- [ ] Install the PWA (Android prompt after the first expense; iOS
      instructions), long-press the icon, "Add expense" shortcut works.
- [ ] Dark mode, 360px width, keyboard open over the add-expense sheet:
      nothing is hidden or overlapping.
- [ ] Only then: enable public signups in Supabase (step 2.1).
