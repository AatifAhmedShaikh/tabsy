-- Tabsy — self-serve account deletion (0004)
-- ---------------------------------------------------------------------------
-- delete_my_account() removes the caller's account while keeping every
-- group's books intact: ledger rows reference group_members.id, so the
-- member rows survive, anonymised as "Deleted user" with status 'removed'
-- (which also means they can never be claimed via an invite). Balances,
-- expense history and the activity trail therefore stay correct for the
-- people who remain.
--
-- FK audit against 0001 (references to auth.users / profiles):
--   profiles.id            on delete cascade  -> deleted explicitly below
--   groups.created_by      NOT NULL, no action -> relaxed here to
--                          ON DELETE SET NULL (creator attribution is not
--                          worth blocking deletion; membership rows carry
--                          the history)
--   group_members.user_id  on delete set null -> anonymised explicitly
--                          first so display_name/status are forced too
--   product_events.user_id on delete set null -> rows deleted explicitly,
--                          no analytics residue tied to the account
-- Everything else (expenses, splits, settlements, invitations,
-- activity_logs, group_fx_rates) references group_members.id, which
-- survives, so no ledger row is touched.
--
-- Ownership: if the caller owns a group, ownership passes to the
-- longest-standing other active member so the group is never ownerless
-- while people remain in it. Invite links the caller minted are revoked.

alter table public.groups alter column created_by drop not null;

do $$
declare
  v_constraint text;
begin
  select conname into v_constraint
  from pg_constraint
  where conrelid = 'public.groups'::regclass
    and contype = 'f'
    and conkey = array[
      (select attnum from pg_attribute
       where attrelid = 'public.groups'::regclass and attname = 'created_by')
    ];
  if v_constraint is not null then
    execute format('alter table public.groups drop constraint %I', v_constraint);
  end if;
end $$;

alter table public.groups
  add constraint groups_created_by_fkey
  foreign key (created_by) references auth.users (id) on delete set null;

create or replace function public.delete_my_account()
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

  -- Hand ownership of each owned group to the longest-standing other
  -- active member, if one exists.
  update public.group_members gm
  set role = 'owner'
  where gm.id in (
    select distinct on (mine.group_id) other.id
    from public.group_members mine
    join public.group_members other
      on other.group_id = mine.group_id
     and other.id <> mine.id
     and other.status = 'active'
     and other.user_id is not null
    where mine.user_id = v_uid and mine.role = 'owner'
    order by mine.group_id, other.joined_at asc, other.id asc
  );

  -- Invite links minted by this account stop working.
  update public.invitations i
  set revoked_at = now()
  where i.revoked_at is null
    and i.created_by_member_id in (
      select id from public.group_members where user_id = v_uid
    );

  -- Anonymise memberships; the rows (and every ledger entry pointing at
  -- them) survive so group balances and history stay correct.
  update public.group_members
  set status = 'removed',
      display_name = 'Deleted user',
      user_id = null,
      last_seen_at = null
  where user_id = v_uid;

  -- No analytics residue, no profile (name, UPI ID, preferences).
  delete from public.product_events where user_id = v_uid;
  delete from public.profiles where id = v_uid;

  -- The account itself. groups.created_by nulls out via the FK above.
  delete from auth.users where id = v_uid;
  if not found then
    raise exception 'account not found' using errcode = 'no_data_found';
  end if;
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
