-- 0006_payment_handles.sql
-- Venmo and Cash App settlement handles, alongside the existing UPI ID.
--
-- UPI settles INR groups; Venmo/Cash App settle USD groups (both are
-- US-only payment apps). Handles are stored canonically without their
-- sigil (Venmo username without "@", cashtag without "$") and, like
-- upi_id, are visible only to groupmates via the existing profiles RLS.
-- Tabsy still never moves money: the client builds a payment link and
-- asks "did you pay?" afterwards, exactly as with UPI.
--
-- Apply BEFORE deploying the client that selects these columns. The
-- client retries profile selects without them if they are missing, and
-- update_profile's new parameters have defaults, so an early deploy
-- degrades to "no Venmo/Cash App options" rather than breaking.

alter table public.profiles
  add column if not exists venmo_username text,
  add column if not exists cash_app_tag text;

comment on column public.profiles.venmo_username is
  'Venmo username without @, [A-Za-z0-9][A-Za-z0-9_-]{4,15}. '
  'Visible only to groupmates (RLS). Never logged.';
comment on column public.profiles.cash_app_tag is
  'Cash App cashtag without $, [A-Za-z0-9][A-Za-z0-9_]{0,19}. '
  'Visible only to groupmates (RLS). Never logged.';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_venmo_username_format'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_venmo_username_format
      check (venmo_username is null
             or venmo_username ~ '^[A-Za-z0-9][A-Za-z0-9_-]{4,15}$');
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_cash_app_tag_format'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_cash_app_tag_format
      check (cash_app_tag is null
             or cash_app_tag ~ '^[A-Za-z0-9][A-Za-z0-9_]{0,19}$');
  end if;
end $$;

-- Settlements can now record how a USD payment was made. The 0001 check
-- was inline, so find it by definition rather than assuming its name.
do $$
declare
  v_constraint text;
begin
  select conname into v_constraint
  from pg_constraint
  where conrelid = 'public.settlements'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%method%'
    and pg_get_constraintdef(oid) like '%upi%';
  if v_constraint is not null then
    execute format('alter table public.settlements drop constraint %I', v_constraint);
  end if;
end $$;
alter table public.settlements
  add constraint settlements_method_check
  check (method in ('upi', 'venmo', 'cashapp', 'cash', 'bank', 'other'));

-- update_profile gains the two handles. The old 7-argument signature is
-- dropped so PostgREST never has to guess between overloads; the new
-- parameters default to null ("leave as is"), empty string clears.
drop function if exists public.update_profile(text, text, text, text, text, text, jsonb);

create function public.update_profile(
  p_display_name text default null,
  p_avatar_emoji text default null,
  p_avatar_color text default null,
  p_upi_id text default null,
  p_default_currency text default null,
  p_timezone text default null,
  p_flags jsonb default null,
  p_venmo_username text default null,
  p_cash_app_tag text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = 'insufficient_privilege';
  end if;
  if p_default_currency is not null
     and not exists (select 1 from public.currencies c where c.code = p_default_currency) then
    raise exception 'unsupported currency: %', p_default_currency
      using errcode = 'check_violation';
  end if;
  update public.profiles p set
    display_name = coalesce(nullif(btrim(p_display_name), ''), p.display_name),
    avatar_emoji = case when p_avatar_emoji is null then p.avatar_emoji
                        else nullif(btrim(p_avatar_emoji), '') end,
    avatar_color = case when p_avatar_color is null then p.avatar_color
                        else nullif(btrim(p_avatar_color), '') end,
    upi_id = case when p_upi_id is null then p.upi_id
                  else nullif(lower(btrim(p_upi_id)), '') end,
    -- Strip a pasted sigil so "@name" / "$tag" store canonically.
    venmo_username = case when p_venmo_username is null then p.venmo_username
                          else nullif(regexp_replace(btrim(p_venmo_username), '^@', ''), '') end,
    cash_app_tag = case when p_cash_app_tag is null then p.cash_app_tag
                        else nullif(regexp_replace(btrim(p_cash_app_tag), '^\$', ''), '') end,
    default_currency = coalesce(p_default_currency, p.default_currency),
    timezone = coalesce(nullif(btrim(p_timezone), ''), p.timezone),
    flags = case when p_flags is null then p.flags else p.flags || p_flags end
  where p.id = v_uid and p.deleted_at is null;
  if not found then
    raise exception 'profile not found' using errcode = 'no_data_found';
  end if;
end;
$$;

revoke all on function
  public.update_profile(text, text, text, text, text, text, jsonb, text, text)
from public, anon;
grant execute on function
  public.update_profile(text, text, text, text, text, text, jsonb, text, text)
to authenticated;
