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

1. **Username + password sign-in.** Authentication → Providers → Email:
   "Allow new users to sign up" **enabled**, "Confirm email" **disabled**
   (`mailer_autoconfirm = true` — signUp must return a session
   immediately, no confirmation email), minimum password length **8**
   (`password_min_length = 8`). Apply migration
   `supabase/migrations/0005_username.sql` before deploying the client:
   the signup form calls `username_available` and fails closed without
   it. Passwords are stored by Supabase Auth as salted bcrypt hashes;
   the app never stores or hashes a password (no client-side SHA-256 —
   see DECISIONS.md #13).
2. Authentication → URL Configuration:
   - Site URL: the production domain (set it once step 4 gives you one;
     `http://localhost:3000` until then).
   - Redirect URLs: production domain, the Vercel preview wildcard
     (`https://*-<your-team>.vercel.app/**`), and `http://localhost:3000`.
3. **Google sign-in was removed**, so there is no OAuth client to
   configure. Leave the Google provider disabled in Supabase.
4. **Password-reset email template:** Authentication → Email Templates →
   "Reset Password". This is the only auth email Tabsy sends now (no
   magic links, no codes). The link returns through `/auth/callback` to
   `/login?setpassword=1`. Suggested subject: "Reset your Tabsy
   password". Keep the body short and put the link near the top.

## 3. Custom SMTP — do not skip this

Supabase's built-in email sender has a very low hourly limit (a handful of
emails — about 2/hour). Sign-in no longer depends on email, but
password resets do, and a locked-out user who cannot get a reset link
is stuck. Custom SMTP is still required before sharing widely.

1. Pick a sender (Resend is the planned Phase B provider and works here too;
   any SMTP provider is fine).
2. Verify a sending domain: add the SPF, DKIM (and ideally DMARC) DNS
   records the provider gives you, and wait for verification.
3. Supabase → Project Settings → Auth → SMTP Settings: enter host, port,
   username, password and the from-address on your verified domain.
4. Send yourself a test password-reset email and check it lands in the inbox, not spam.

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
- [ ] Create an account (username + email + password) and land in the
      app with no email step; log out; log back in with the username,
      then again with the email; wrong password shows the generic error.
- [ ] Forgot password: reset link arrives, set a new password, log in
      with it.
- [ ] Open an invite link from inside WhatsApp; sign-in completes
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
- [ ] Confirm auth config still matches step 2.1 (signups on, confirm-email off, min password 8).
