-- 0009 — exhaustive-test defect fixes (database side).
--
-- 1. merge_members repoints the references 0008 added
--    (settlements.confirmed_by_member_id, settle_links member/payee/
--    creator). Without this, merging a member who had confirmed a
--    settlement or had settle links failed on the FK when the source
--    row was deleted — or silently cascade-deleted their links.
-- 2. delete_my_account demotes the anonymised rows from 'owner' to
--    'member' and revokes settle links created by / paying the
--    deleted account.
-- 3. add_placeholder_member rejects a normalised-name duplicate of an
--    active member in the same group ("  priya  sharma " = "Priya
--    Sharma"). Exact normalised duplicates only: a different person
--    with the same name joins as "Priya S" and does not collide.
--    No unique index: pre-existing duplicate rows (created before
--    this guard) must not make the migration fail; the function
--    guard plus a per-group advisory lock closes the race for new
--    rows. create_group itself only adds the creator; placeholder
--    names go through add_placeholder_member, so they are covered.
--
-- Apply before deploying the matching client (client guards are
-- friendly-error only; the server guard is the real one).

create or replace function public.merge_members(p_source_member_id uuid, p_target_member_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source public.group_members;
  v_target public.group_members;
  v_caller public.group_members;
begin
  if p_source_member_id = p_target_member_id then
    raise exception 'cannot merge a member into themselves' using errcode = 'check_violation';
  end if;
  select gm.* into v_source from public.group_members gm where gm.id = p_source_member_id for update;
  select gm.* into v_target from public.group_members gm where gm.id = p_target_member_id for update;
  if v_source.id is null or v_target.id is null then
    raise exception 'member not found' using errcode = 'no_data_found';
  end if;
  if v_source.group_id <> v_target.group_id then
    raise exception 'members are in different groups' using errcode = 'check_violation';
  end if;
  v_caller := public.require_member(v_source.group_id);
  perform public.assert_group_not_archived(v_source.group_id);
  if v_caller.role <> 'owner' then
    raise exception 'only the owner can merge members'
      using errcode = 'insufficient_privilege';
  end if;
  if v_source.user_id is not null and v_source.status = 'active' then
    raise exception 'an active member with an account cannot be merged away'
      using errcode = 'check_violation';
  end if;

  update public.expenses e set paid_by_member_id = p_target_member_id
    where e.paid_by_member_id = p_source_member_id;
  update public.expenses e set created_by_member_id = p_target_member_id
    where e.created_by_member_id = p_source_member_id;
  update public.expenses e set deleted_by_member_id = p_target_member_id
    where e.deleted_by_member_id = p_source_member_id;
  -- Splits: combine shares where both rows took part in the same expense.
  update public.expense_splits es
  set share_minor = es.share_minor + src.share_minor
  from public.expense_splits src
  where src.member_id = p_source_member_id
    and es.expense_id = src.expense_id
    and es.member_id = p_target_member_id;
  delete from public.expense_splits es
  where es.member_id = p_source_member_id
    and exists (select 1 from public.expense_splits t
                where t.expense_id = es.expense_id and t.member_id = p_target_member_id);
  update public.expense_splits es set member_id = p_target_member_id
    where es.member_id = p_source_member_id;
  -- Settlements between the two rows become self-settlements: drop them,
  -- they net to zero anyway. Others are re-pointed.
  delete from public.settlements s
  where (s.from_member_id = p_source_member_id and s.to_member_id = p_target_member_id)
     or (s.from_member_id = p_target_member_id and s.to_member_id = p_source_member_id);
  update public.settlements s set from_member_id = p_target_member_id
    where s.from_member_id = p_source_member_id;
  update public.settlements s set to_member_id = p_target_member_id
    where s.to_member_id = p_source_member_id;
  update public.settlements s set recorded_by_member_id = p_target_member_id
    where s.recorded_by_member_id = p_source_member_id;
  update public.settlements s set voided_by_member_id = p_target_member_id
    where s.voided_by_member_id = p_source_member_id;
  update public.settlements s set confirmed_by_member_id = p_target_member_id
    where s.confirmed_by_member_id = p_source_member_id;
  -- Settle links (0008): links between the two rows would become
  -- self-links (member = payee, check violation) — delete them; the
  -- merged person no longer owes themselves. Repoint the rest.
  delete from public.settle_links sl
  where (sl.member_id = p_source_member_id and sl.to_member_id = p_target_member_id)
     or (sl.member_id = p_target_member_id and sl.to_member_id = p_source_member_id);
  update public.settle_links sl set member_id = p_target_member_id
    where sl.member_id = p_source_member_id;
  update public.settle_links sl set to_member_id = p_target_member_id
    where sl.to_member_id = p_source_member_id;
  update public.settle_links sl set created_by_member_id = p_target_member_id
    where sl.created_by_member_id = p_source_member_id;
  update public.invitations i set created_by_member_id = p_target_member_id
    where i.created_by_member_id = p_source_member_id;
  update public.group_fx_rates r set set_by_member_id = p_target_member_id
    where r.set_by_member_id = p_source_member_id;
  update public.activity_logs a set actor_member_id = p_target_member_id
    where a.actor_member_id = p_source_member_id;

  delete from public.group_members gm where gm.id = p_source_member_id;
  perform public.log_activity(v_source.group_id, v_caller.id, 'members_merged',
    'group_member', p_target_member_id,
    jsonb_build_object('merged_from_name', v_source.display_name));
end;
$$;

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

  -- Settle links this account created, or that pay this account, stop
  -- working: the payee handles behind them are being deleted.
  update public.settle_links sl
  set revoked_at = now()
  where sl.revoked_at is null
    and (sl.created_by_member_id in (
           select id from public.group_members where user_id = v_uid)
         or sl.to_member_id in (
           select id from public.group_members where user_id = v_uid));

  -- Anonymise memberships; the rows (and every ledger entry pointing at
  -- them) survive so group balances and history stay correct. Role is
  -- demoted too: a deleted owner must not remain 'owner' on the books
  -- (ownership was handed over above where someone remained).
  update public.group_members
  set status = 'removed',
      role = 'member',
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

create or replace function public.add_placeholder_member(p_group_id uuid, p_display_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.group_members;
  v_id uuid;
  v_name text := regexp_replace(btrim(p_display_name), '\s+', ' ', 'g');
begin
  v_member := public.require_member(p_group_id);
  if exists (select 1 from public.groups g where g.id = p_group_id and g.archived_at is not null) then
    raise exception 'this group is archived' using errcode = 'check_violation';
  end if;
  if v_name = '' then
    raise exception 'a name is required' using errcode = 'check_violation';
  end if;
  -- Serialise placeholder adds per group so two concurrent adds of the
  -- same normalised name cannot both pass the duplicate check.
  perform pg_advisory_xact_lock(hashtext('tabsy-placeholder:' || p_group_id::text));
  if exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group_id
      and gm.status = 'active'
      and lower(regexp_replace(btrim(gm.display_name), '\s+', ' ', 'g')) = lower(v_name)
  ) then
    raise exception '% is already in this group. If it is a different person with the same name, add a surname initial to tell them apart.', v_name
      using errcode = 'unique_violation';
  end if;
  insert into public.group_members (group_id, user_id, display_name, role, status)
  values (p_group_id, null, v_name, 'member', 'active')
  returning id into v_id;
  perform public.log_activity(p_group_id, v_member.id, 'placeholder_added', 'group_member', v_id,
    jsonb_build_object('display_name', v_name));
  return v_id;
end;
$$;
