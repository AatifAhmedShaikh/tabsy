# Tabsy setup — human checklist

These are the steps code cannot do: creating accounts, clicking through
dashboards, setting DNS records. Work top to bottom. Until step 1 is done
and keys are in `.env.local`, `/app` runs a clearly labelled dev demo on
seed data (no account, nothing saved) — everything builds and deploys, but
auth and shared data need the real project. There is no device-only mode
and no Google sign-in; auth is username + email + password only.

## 1. Supabase project

1. Create a Supabase project. Choose the **Mumbai region (`ap-south-1`)** if
   available — the audience is in India and the Vercel functions run in
   `bom1`.
2. Apply **all eight migrations, in order** (`0001` initial schema, `0002`
   security hardening, `0003` group-balances fix, `0004` account deletion,
   `0005` username sign-in, `0006` payment handles, `0007` audit fixes,
   `0008` standout stack: settlement confirmation, settle links,
   re-split). Apply `0008` before deploying its client — the client
   selects `settlements.source` and treats pending settlements as
   excluded from balances. Preferred, with the
   Supabase CLI: `supabase link --project-ref <ref>` then `supabase db push`.
   Fallback: paste each file in `supabase/migrations/` into the SQL editor
   and run them one at a time, `0001` first — later files replace functions
   from earlier ones, so order matters. Apply them before deploying the
   client: sign-up calls `username_available` (0005) and fails closed
   without it.
3. Note the project URL and publishable key (Project Settings → API).
   That is all the app needs. `SUPABASE_SECRET_KEY` is **not** read by the
   app code and is not required in Vercel or `.env.local` — do not add it
   just because older checklists listed it. (If a future server-only job
   ever needs it, it goes in server env vars only, never client code, and
   never with a `NEXT_PUBLIC_` prefix.)
4. No generated DB types to commit: the client types its rows by hand in
   `src/lib/cloud.ts`.

## 2. Supabase Auth

1. **Username + password sign-in.** Authentication → Providers → Email:
   "Allow new users to sign up" **enabled**, "Confirm email" **disabled**
   (`mailer_autoconfirm = true` — signUp must return a session
   immediately, no confirmation email), minimum password length **8**
   (`password_min_length = 8`). No email codes, no magic links, no OTP
   template to configure. Passwords are stored by Supabase Auth as salted
   bcrypt hashes;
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

## 3. Custom SMTP — before sharing widely

Supabase's built-in email sender has a very low hourly limit (a handful of
emails — about 2/hour). Sign-in does not depend on email at all
(username + password, no codes), so this no longer blocks launch — but
password resets do depend on it, and a locked-out user who cannot get a
reset link is stuck. Set up custom SMTP before sharing widely.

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
   - `NEXT_PUBLIC_SITE_URL` (the production URL; used for the canonical
     URL and OG tags)
   - Nothing else. `SUPABASE_SECRET_KEY` is not read by the app (see
     step 1.3); `RESEND_API_KEY` / `CRON_SECRET` are Phase B placeholders.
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
- [ ] Reopen the invite sheet: the same link is shown again (not re-minted);
      "Create a new link" warns before replacing it; owner revoke stops the
      old link working.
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


### Password reset email template (cross-device)

Set the Reset Password template link to
`{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=recovery`
so reset works when the email is opened on a different device/browser
than the one that requested it. The default `{{ .ConfirmationURL }}`
(PKCE) link only works on the requesting device. Apply migration
`0007_audit_fixes.sql` after `0006`, then `0008_standout_stack.sql`.
