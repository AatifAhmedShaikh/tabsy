-- 0005_username.sql
-- Username + password sign-in replaces email magic links/codes.
--
-- Why: Supabase's free-tier built-in mailer allows only ~2 emails/hour and
-- the default template carries no code, so OTP sign-in failed in practice.
-- Passwords are handled entirely by Supabase Auth, which stores them as
-- salted bcrypt hashes server-side. The app never sees or stores a
-- password, and deliberately does NOT hash passwords client-side (an
-- unsalted fast hash like SHA-256 is trivially brute-forced if leaked).
--
-- This migration only adds the username to profiles, teaches the signup
-- trigger to copy it from auth metadata, and adds the two pre-login
-- lookups the login form needs. Auth config (mailer_autoconfirm = true,
-- password_min_length = 8) is set in the Supabase dashboard/API, not SQL.

-- ---------------------------------------------------------------------------
-- profiles.username: nullable (the one pre-existing account has none and
-- keeps logging in with email), lowercase, 3-20 chars of [a-z0-9_].
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists username text;

comment on column public.profiles.username is
  'Login handle, lowercase [a-z0-9_]{3,20}, unique case-insensitively. '
  'Set once at signup from auth metadata; not editable via update_profile.';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_username_format'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_username_format
      check (username is null or username ~ '^[a-z0-9_]{3,20}$');
  end if;
end $$;

-- Case-insensitive uniqueness. Stored values are already lowercase (check
-- constraint), so this also guards any future writer that forgets.
create unique index if not exists profiles_username_lower_key
  on public.profiles (lower(username))
  where username is not null;

-- ---------------------------------------------------------------------------
-- Reserved names can never be claimed (impersonation / route confusion).
-- Mirrored in src/lib/username.ts for instant client feedback; this list
-- is the authority because username_available() checks it server-side.
-- ---------------------------------------------------------------------------
create or replace function public.is_reserved_username(p_username text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select lower(btrim(coalesce(p_username, ''))) = any (array[
    'admin', 'administrator', 'tabsy', 'support', 'help', 'root',
    'system', 'deleted', 'deleted_user', 'you', 'me', 'null',
    'undefined', 'login', 'signup', 'join', 'app', 'api', 'www',
    'official', 'team', 'mod', 'moderator', 'owner', 'everyone', 'all'
  ]);
$$;

revoke all on function public.is_reserved_username(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Signup trigger: copy username + display name from auth metadata.
-- signUp passes options.data = { username, display_name }. An invalid or
-- reserved username in metadata (direct API signup bypassing the form)
-- becomes null rather than failing the whole signup; the form pre-checks
-- availability, so a unique-violation here means a genuine race and is
-- allowed to abort signup — the client re-checks and reports "taken".
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text := lower(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')));
begin
  if v_username !~ '^[a-z0-9_]{3,20}$'
     or public.is_reserved_username(v_username) then
    v_username := null;
  end if;

  insert into public.profiles (id, display_name, username)
  values (
    new.id,
    left(
      coalesce(
        nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
        nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
        nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
        v_username,
        split_part(coalesce(new.email, ''), '@', 1),
        ''
      ),
      60
    ),
    v_username
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- Trigger itself already exists from 0001 (on_auth_user_created).

-- ---------------------------------------------------------------------------
-- Pre-login lookups. Both are callable by anon because the login form
-- needs them before a session exists.
--
-- Enumeration trade-off (documented in docs/SECURITY.md): anyone can test
-- whether a username exists and learn the email behind it. That is the
-- unavoidable cost of "log in with username" without a custom auth
-- server. Mitigations: the UI never reveals which half was wrong
-- ("Wrong username/email or password"), Supabase Auth rate-limits
-- password attempts, and usernames are public handles by design (shown
-- to groupmates), so existence itself is not secret. The email mapping
-- is the sensitive part; revisit if abuse appears (e.g. move resolution
-- behind an Edge Function that returns a session, never the email).
-- ---------------------------------------------------------------------------
create or replace function public.username_available(p_username text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    lower(btrim(coalesce(p_username, ''))) ~ '^[a-z0-9_]{3,20}$'
    and not public.is_reserved_username(p_username)
    and not exists (
      select 1
      from public.profiles p
      where lower(p.username) = lower(btrim(p_username))
    );
$$;

revoke all on function public.username_available(text) from public;
grant execute on function public.username_available(text) to anon, authenticated;

create or replace function public.email_for_username(p_username text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select u.email
  from public.profiles p
  join auth.users u on u.id = p.id
  where lower(p.username) = lower(btrim(coalesce(p_username, '')))
    and p.deleted_at is null
  limit 1;
$$;

revoke all on function public.email_for_username(text) from public;
grant execute on function public.email_for_username(text) to anon, authenticated;
