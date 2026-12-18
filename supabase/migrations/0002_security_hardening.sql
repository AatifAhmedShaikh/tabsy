-- Tabsy — security hardening (0002)
-- ---------------------------------------------------------------------------
-- Applied on top of 0001_initial_schema.sql. Every function below is a
-- create-or-replace of the 0001 version with the same signature and grants
-- (re-issued at the end for safety), except validate_conversion, which is
-- internal-only (EXECUTE revoked from all client roles in 0001) and gains a
-- rate-source parameter; the old 5-argument version is dropped.
--
-- Fixes, by audit finding:
--
-- H1  FX rates were client-asserted. validate_conversion only checked that
--     the converted amount matched the supplied rate, so a tampered client
--     could record a foreign-currency expense at any rate and move balances
--     arbitrarily. Now, by declared source:
--       group_locked — rate must exactly equal the stored group_fx_rates
--                      rate for that currency (no stored rate, no write).
--       auto         — a market rate must exist in fx_rates and the rate
--                      must be within 2% of it; otherwise the client is
--                      told to enter a manual rate.
--       manual       — within 25% of the market rate when one exists
--                      (any date); unrestricted when none exists yet.
--     Same-currency rate must still be exactly 1. Setting a locked rate is
--     now owner-only (clearing already was).
--
-- H2  Split shares were only checked to sum to the total, so a client could
--     declare an "equal" or "percentage" split while assigning the whole
--     amount to one person. validate_splits now verifies every share is
--     within 1 minor unit of its weight-proportional expected share for
--     equal (weight 1 each), percentage (basis points, each 0..10000,
--     summing to 10000) and shares (weights >= 0, at least one > 0).
--     Exact splits remain sum-checked only: the entered amounts are the
--     definition of that method.
--
-- M1  accept_invitation reactivated any former member, including people the
--     owner had removed. Removed members now get a clear refusal; members
--     who left voluntarily may still rejoin. Accepting into an archived
--     group is also refused (the preview already hid archived groups, but
--     a link issued before archiving still worked).
--
-- M2  Archived groups were only frozen for some writes. update/delete/
--     restore expense, void settlement, rename/remove/merge member (and
--     set/clear locked rate) now refuse on archived groups, joining
--     create expense/settlement, add placeholder and create invitation,
--     which already checked. Leaving, transferring ownership and
--     archiving/unarchiving remain possible.
--
-- M4  record_event accepted any group_id, letting a user attribute
--     analytics events to groups they are not in; such events are now
--     dropped silently (analytics must never break the product).
--     validate_splits caps participants at 200.
--
-- M5  Idempotency replay returned another member's expense/settlement when
--     a client_request_id collided, silently dropping the caller's write.
--     Replay now only returns rows the caller created/recorded; a collision
--     with someone else's row raises a clear error.
--
-- L3  handle_new_user copied the OAuth display name unchecked; a name over
--     60 chars violated the profiles check constraint and broke signup.
--     The name is truncated to 60 chars.
--
-- Also fixed while replacing accept_invitation: 0001 read the plpgsql
-- FOUND flag after an intervening profile lookup, so the claim branch and
-- the fresh-join branch keyed off the wrong query. Membership existence is
-- now captured into a variable immediately.
--
-- Also: create_invitation remains available to any active member (product
-- choice), but active invitations per group are capped at 10; creating an
-- eleventh revokes the oldest active links.
--
-- Activity logging is unchanged from 0001 in every replaced function.

-- ===========================================================================
-- New internal helpers (no client execution; revoked at the end)
-- ===========================================================================

create or replace function public.assert_group_not_archived(p_group_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.groups g
    where g.id = p_group_id and g.archived_at is not null
  ) then
    raise exception 'this group is archived' using errcode = 'check_violation';
  end if;
end;
$$;

-- Latest market cross rate p_from -> p_to from USD-based fx_rates storage,
-- same maths as get_fx_rate but with no auth check and no date bound (any
-- stored rate counts). Returns null when either side has never been stored.
create or replace function public.market_fx_rate(p_from_currency text, p_to_currency text)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from_rate numeric;
  v_to_rate numeric;
begin
  if p_from_currency = p_to_currency then
    return 1::numeric;
  end if;
  if p_from_currency = 'USD' then
    v_from_rate := 1;
  else
    select r.rate into v_from_rate
    from public.fx_rates r
    where r.quote = p_from_currency
    order by r.rate_date desc
    limit 1;
  end if;
  if p_to_currency = 'USD' then
    v_to_rate := 1;
  else
    select r.rate into v_to_rate
    from public.fx_rates r
    where r.quote = p_to_currency
    order by r.rate_date desc
    limit 1;
  end if;
  if v_from_rate is null or v_to_rate is null then
    return null;
  end if;
  return (v_to_rate / v_from_rate)::numeric(30,14);
end;
$$;

-- ===========================================================================
-- L3 — handle_new_user: truncate display name to the 60-char profile limit
-- ===========================================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(
      coalesce(
        nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
        nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
        split_part(coalesce(new.email, ''), '@', 1),
        ''
      ),
      60
    )
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- ===========================================================================
-- H1 — validate_conversion: the rate must be justified by its source
-- ===========================================================================
-- Internal only. The 0001 five-argument version is dropped; all callers
-- (create_expense, update_expense, record_settlement) are replaced below
-- and pass the effective rate source.

drop function public.validate_conversion(uuid, bigint, text, numeric, bigint);

create or replace function public.validate_conversion(
  p_group_id uuid,
  p_original_minor bigint,
  p_original_currency text,
  p_rate numeric,
  p_claimed_minor bigint,
  p_rate_source text
)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_group_currency text;
  v_ge int;
  v_oe int;
  v_expected bigint;
  v_source text := coalesce(p_rate_source, 'auto');
  v_locked_rate numeric;
  v_market_rate numeric;
begin
  select g.currency into v_group_currency from public.groups g where g.id = p_group_id;
  if v_group_currency is null then
    raise exception 'group not found' using errcode = 'no_data_found';
  end if;
  select c.exponent into v_ge from public.currencies c where c.code = v_group_currency;
  select c.exponent into v_oe from public.currencies c where c.code = p_original_currency;
  if v_oe is null then
    raise exception 'unsupported currency: %', p_original_currency
      using errcode = 'check_violation';
  end if;
  perform public.assert_rate_sane(p_rate);
  if v_source not in ('auto', 'manual', 'group_locked') then
    raise exception 'unknown exchange rate source: %', v_source
      using errcode = 'check_violation';
  end if;
  if p_original_currency = v_group_currency and p_rate <> 1 then
    raise exception 'rate must be exactly 1 for the group currency'
      using errcode = 'check_violation';
  end if;

  -- The rate must be justified by its declared source (H1). A same-currency
  -- amount at rate 1 needs no justification except for group_locked, which
  -- can never legitimately apply to the group currency (no locked rate can
  -- be stored for it), so it falls through to the stored-rate check.
  if v_source = 'group_locked' then
    select r.rate into v_locked_rate
    from public.group_fx_rates r
    where r.group_id = p_group_id and r.currency = p_original_currency;
    if v_locked_rate is null then
      raise exception 'this group has no locked rate for %', p_original_currency
        using errcode = 'check_violation';
    end if;
    if p_rate <> v_locked_rate then
      raise exception 'rate does not match the group locked rate'
        using errcode = 'check_violation';
    end if;
  elsif p_original_currency <> v_group_currency then
    v_market_rate := public.market_fx_rate(p_original_currency, v_group_currency);
    if v_source = 'auto' then
      if v_market_rate is null then
        raise exception 'no market rate is available for % yet; enter a manual rate',
          p_original_currency using errcode = 'check_violation';
      end if;
      if abs(p_rate - v_market_rate) > v_market_rate * 0.02 then
        raise exception 'rate is too far from the market rate; enter a manual rate if it is correct'
          using errcode = 'check_violation';
      end if;
    else -- manual
      if v_market_rate is not null
         and abs(p_rate - v_market_rate) > v_market_rate * 0.25 then
        raise exception 'manual rate is too far from the market rate; check the rate and try again'
          using errcode = 'check_violation';
      end if;
    end if;
  end if;

  v_expected := public.convert_minor(p_original_minor, p_rate, v_ge, v_oe);
  if v_expected <> p_claimed_minor then
    raise exception 'converted amount does not match the rate'
      using errcode = 'check_violation';
  end if;
  -- Cap: 10,000,000 major units of the group currency.
  if p_claimed_minor > 10000000::bigint * power(10::numeric, v_ge::numeric)::bigint then
    raise exception 'amount is above the maximum' using errcode = 'check_violation';
  end if;
  return v_expected;
end;
$$;

-- ===========================================================================
-- H2 + M4 — validate_splits: shares must match their weights
-- ===========================================================================
-- p_splits: jsonb array of {"member_id": uuid, "share_minor": bigint,
-- "weight": bigint|null}. For equal, weight is ignored (1 each); for
-- percentage, weight is basis points (each 0..10000, total 10000); for
-- shares, weight >= 0 with at least one > 0 (max 1000 each, as in 0001);
-- for exact, the entered amounts are authoritative and only the sum is
-- checked. Every non-exact share must be within 1 minor unit of
-- amount * weight / total_weight (the client's largest-remainder rounding
-- is always within that bound).

create or replace function public.validate_splits(
  p_group_id uuid,
  p_split_method text,
  p_amount_minor bigint,
  p_splits jsonb
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count int;
  v_sum bigint;
  v_weight_sum bigint;
  v_total_weight bigint;
  v_bad int;
begin
  if p_splits is null or jsonb_typeof(p_splits) <> 'array'
     or jsonb_array_length(p_splits) = 0 then
    raise exception 'an expense needs at least one participant'
      using errcode = 'check_violation';
  end if;
  if jsonb_array_length(p_splits) > 200 then
    raise exception 'an expense can have at most 200 participants'
      using errcode = 'check_violation';
  end if;
  if p_split_method is null
     or p_split_method not in ('equal', 'exact', 'percentage', 'shares') then
    raise exception 'unknown split method: %', coalesce(p_split_method, '(none)')
      using errcode = 'check_violation';
  end if;

  select count(*), coalesce(sum((s ->> 'share_minor')::bigint), 0),
         coalesce(sum((s ->> 'weight')::bigint), 0)
  into v_count, v_sum, v_weight_sum
  from jsonb_array_elements(p_splits) s;

  if v_sum <> p_amount_minor then
    raise exception 'split shares must add up to the total'
      using errcode = 'check_violation';
  end if;

  -- Every participant is an active member of this group, listed once, with
  -- a present, non-negative share.
  select count(*) into v_bad
  from jsonb_array_elements(p_splits) s
  where not exists (
    select 1 from public.group_members gm
    where gm.id = (s ->> 'member_id')::uuid
      and gm.group_id = p_group_id
      and gm.status = 'active'
  ) or (s ->> 'share_minor') is null
    or (s ->> 'share_minor')::bigint < 0;
  if v_bad > 0 then
    raise exception 'every participant must be an active member of this group'
      using errcode = 'check_violation';
  end if;
  if (select count(distinct s ->> 'member_id') from jsonb_array_elements(p_splits) s) <> v_count then
    raise exception 'a participant is listed twice' using errcode = 'check_violation';
  end if;

  if p_split_method = 'percentage' then
    select count(*) into v_bad
    from jsonb_array_elements(p_splits) s
    where (s ->> 'weight') is null
       or (s ->> 'weight')::bigint < 0
       or (s ->> 'weight')::bigint > 10000;
    if v_bad > 0 then
      raise exception 'each percentage must be between 0 and 100'
        using errcode = 'check_violation';
    end if;
    if v_weight_sum <> 10000 then
      raise exception 'percentages must add up to 100' using errcode = 'check_violation';
    end if;
  end if;

  if p_split_method = 'shares' then
    select count(*) into v_bad
    from jsonb_array_elements(p_splits) s
    where (s ->> 'weight') is null
       or (s ->> 'weight')::bigint < 0
       or (s ->> 'weight')::bigint > 1000;
    if v_bad > 0 then
      raise exception 'shares must be whole numbers between 0 and 1000'
        using errcode = 'check_violation';
    end if;
    if v_weight_sum < 1 then
      raise exception 'at least one person needs a share'
        using errcode = 'check_violation';
    end if;
  end if;

  -- H2: each share within 1 minor unit of its weight-proportional share.
  -- Compared cross-multiplied in exact numeric arithmetic:
  --   |share - amount * w / total| <= 1
  --   <=> |share * total - amount * w| <= total
  if p_split_method <> 'exact' then
    v_total_weight := case p_split_method
      when 'equal' then v_count::bigint
      when 'percentage' then 10000::bigint
      else v_weight_sum
    end;
    select count(*) into v_bad
    from jsonb_array_elements(p_splits) s
    where abs(
      (s ->> 'share_minor')::numeric * v_total_weight::numeric
      - p_amount_minor::numeric
        * (case when p_split_method = 'equal' then 1::numeric
                else (s ->> 'weight')::numeric end)
    ) > v_total_weight::numeric;
    if v_bad > 0 then
      raise exception 'split shares do not match the split method'
        using errcode = 'check_violation';
    end if;
  end if;
end;
$$;

-- ===========================================================================
-- M4 — record_event: no attributing events to groups you are not in
-- ===========================================================================

create or replace function public.record_event(p_name text, p_group_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_recent int;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = 'insufficient_privilege';
  end if;
  -- Events naming a group are only accepted from its active members;
  -- anything else is dropped silently, like the rate limit below.
  if p_group_id is not null and not exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group_id
      and gm.user_id = v_uid
      and gm.status = 'active'
  ) then
    return;
  end if;
  select count(*) into v_recent
  from public.product_events pe
  where pe.user_id = v_uid and pe.created_at > now() - interval '1 minute';
  if v_recent >= 60 then
    return; -- drop silently; analytics must never break the product
  end if;
  insert into public.product_events (name, group_id, user_id)
  values (p_name, p_group_id, v_uid);
exception
  when check_violation then
    return; -- unknown event name: ignore rather than error the caller
end;
$$;

-- ===========================================================================
-- Invitation cap — at most 10 active links per group, oldest revoked
-- ===========================================================================
-- Any active member may still create invitations (product choice). The
-- group row is locked so concurrent creates cannot race past the cap.

create or replace function public.create_invitation(p_group_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.group_members;
  v_token text;
begin
  v_member := public.require_member(p_group_id);
  -- Lock the group row: serialises invitation creation for the cap below
  -- and makes the archived check race-free.
  perform 1 from public.groups g where g.id = p_group_id for update;
  perform public.assert_group_not_archived(p_group_id);
  -- 192 bits of randomness, URL-safe base64 without padding.
  v_token := replace(replace(replace(
    encode(extensions.gen_random_bytes(24), 'base64'), '+', '-'), '/', '_'), '=', '');
  insert into public.invitations (group_id, token_hash, created_by_member_id)
  values (
    p_group_id,
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    v_member.id
  );
  -- Cap active links at 10: revoke the oldest beyond the newest ten.
  -- Active = not revoked, not expired, uses remaining.
  update public.invitations i
  set revoked_at = now()
  where i.id in (
    select old.id
    from public.invitations old
    where old.group_id = p_group_id
      and old.revoked_at is null
      and old.expires_at > now()
      and old.use_count < old.max_uses
    order by old.created_at desc, old.id desc
    offset 10
  );
  perform public.log_activity(p_group_id, v_member.id, 'invite_created', 'invitation', null, '{}'::jsonb);
  return v_token;
end;
$$;

-- ===========================================================================
-- M1 — accept_invitation: removed members stay removed
-- ===========================================================================
-- Idempotent for existing active members. p_claim_member_id optionally
-- claims a placeholder (user_id null, active) so its history becomes the
-- joiner's. A member who left may rejoin; a member the owner removed may
-- not reactivate themselves with an invite link.

create or replace function public.accept_invitation(
  p_token text,
  p_claim_member_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_invite public.invitations;
  v_existing public.group_members;
  v_has_existing boolean;
  v_placeholder public.group_members;
  v_display_name text;
  v_member_id uuid;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = 'insufficient_privilege';
  end if;

  -- Lock the invite row so use_count cannot race past max_uses.
  select i.* into v_invite
  from public.invitations i
  where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
  for update;
  if not found or v_invite.revoked_at is not null
     or v_invite.expires_at <= now() or v_invite.use_count >= v_invite.max_uses then
    raise exception 'this invite link is no longer valid' using errcode = 'check_violation';
  end if;

  -- Already a member: just go to the group (no use consumed, no claim).
  select gm.* into v_existing
  from public.group_members gm
  where gm.group_id = v_invite.group_id and gm.user_id = v_uid
  for update;
  -- Capture now: later selects (profile lookup) overwrite FOUND. 0001 read
  -- FOUND after the profile select, which broke claiming and fresh joins.
  v_has_existing := found;
  if v_has_existing and v_existing.status = 'active' then
    return v_invite.group_id;
  end if;

  -- M1: removal is the owner's decision; an invite link cannot undo it.
  if v_has_existing and v_existing.status = 'removed' then
    raise exception 'you were removed from this group; ask the owner to re-invite you'
      using errcode = 'insufficient_privilege';
  end if;

  perform public.assert_group_not_archived(v_invite.group_id);

  select p.display_name into v_display_name from public.profiles p where p.id = v_uid;

  if p_claim_member_id is not null then
    if v_has_existing then
      raise exception 'you already have a membership in this group; ask the owner to merge'
        using errcode = 'check_violation';
    end if;
    -- Lock the placeholder so two people cannot claim it at once. A deleted
    -- user's row (status 'removed') is never claimable.
    select gm.* into v_placeholder
    from public.group_members gm
    where gm.id = p_claim_member_id
      and gm.group_id = v_invite.group_id
      and gm.user_id is null
      and gm.status = 'active'
    for update;
    if not found then
      raise exception 'that person has already been claimed or is not in this group'
        using errcode = 'check_violation';
    end if;
    update public.group_members gm
    set user_id = v_uid,
        claimed_at = now(),
        display_name = coalesce(nullif(btrim(v_display_name), ''), gm.display_name)
    where gm.id = v_placeholder.id;
    v_member_id := v_placeholder.id;
    perform public.log_activity(v_invite.group_id, v_member_id, 'member_claimed',
      'group_member', v_member_id, '{}'::jsonb);
  elsif v_has_existing then
    -- Returning former member who left voluntarily: reactivate the row.
    -- (Status 'removed' was refused above; the only other status is 'left'.)
    update public.group_members gm
    set status = 'active', last_seen_at = now()
    where gm.id = v_existing.id;
    v_member_id := v_existing.id;
    perform public.log_activity(v_invite.group_id, v_member_id, 'member_joined',
      'group_member', v_member_id, jsonb_build_object('returning', true));
  else
    insert into public.group_members (group_id, user_id, display_name, role, status)
    values (v_invite.group_id, v_uid,
            coalesce(nullif(btrim(v_display_name), ''), 'Member'), 'member', 'active')
    returning id into v_member_id;
    perform public.log_activity(v_invite.group_id, v_member_id, 'member_joined',
      'group_member', v_member_id, '{}'::jsonb);
  end if;

  update public.invitations i set use_count = i.use_count + 1 where i.id = v_invite.id;
  return v_invite.group_id;
end;
$$;

-- ===========================================================================
-- M2 — archived freeze for membership writes
-- ===========================================================================
-- (add_placeholder_member and create_invitation already refused archived
-- groups in 0001; create_invitation is replaced above for the link cap.)

create or replace function public.rename_member(p_member_id uuid, p_display_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.group_members;
  v_caller public.group_members;
begin
  select gm.* into v_target from public.group_members gm where gm.id = p_member_id;
  if not found then
    raise exception 'member not found' using errcode = 'no_data_found';
  end if;
  v_caller := public.require_member(v_target.group_id);
  perform public.assert_group_not_archived(v_target.group_id);
  if v_target.user_id is not null and v_target.user_id <> (select auth.uid())
     and v_caller.role <> 'owner' then
    raise exception 'only the owner can rename another member'
      using errcode = 'insufficient_privilege';
  end if;
  update public.group_members gm
  set display_name = btrim(p_display_name)
  where gm.id = p_member_id;
  perform public.log_activity(v_target.group_id, v_caller.id, 'member_renamed',
    'group_member', p_member_id, jsonb_build_object('display_name', btrim(p_display_name)));
end;
$$;

create or replace function public.remove_member(p_member_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.group_members;
  v_caller public.group_members;
begin
  select gm.* into v_target from public.group_members gm where gm.id = p_member_id for update;
  if not found then
    raise exception 'member not found' using errcode = 'no_data_found';
  end if;
  v_caller := public.require_member(v_target.group_id);
  perform public.assert_group_not_archived(v_target.group_id);
  if v_caller.role <> 'owner' then
    raise exception 'only the owner can remove members'
      using errcode = 'insufficient_privilege';
  end if;
  if v_target.id = v_caller.id then
    raise exception 'the owner cannot remove themselves; transfer ownership first'
      using errcode = 'check_violation';
  end if;
  update public.group_members gm set status = 'removed' where gm.id = p_member_id;
  perform public.log_activity(v_target.group_id, v_caller.id, 'member_removed',
    'group_member', p_member_id, '{}'::jsonb);
end;
$$;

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

-- ===========================================================================
-- Expenses — H1 source-aware conversion, M2 archived freeze, M5 idempotency
-- ===========================================================================

create or replace function public.create_expense(
  p_group_id uuid,
  p_paid_by_member_id uuid,
  p_amount_minor bigint,
  p_original_amount_minor bigint,
  p_original_currency text,
  p_fx_rate numeric,
  p_fx_rate_source text,
  p_fx_rate_date date,
  p_description text,
  p_category_id uuid,
  p_expense_date date,
  p_note text,
  p_split_method text,
  p_splits jsonb,
  p_client_request_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.group_members;
  v_expense_id uuid;
  v_existing_creator uuid;
begin
  v_caller := public.require_member(p_group_id);
  perform public.assert_group_not_archived(p_group_id);
  if p_client_request_id is null then
    raise exception 'client_request_id is required' using errcode = 'check_violation';
  end if;

  -- Idempotent retry: only the creator gets their own row back (M5). A
  -- client_request_id already used by another member is an error, never a
  -- silently dropped write.
  select e.id, e.created_by_member_id into v_expense_id, v_existing_creator
  from public.expenses e
  where e.group_id = p_group_id and e.client_request_id = p_client_request_id;
  if v_expense_id is not null then
    if v_existing_creator <> v_caller.id then
      raise exception 'this client_request_id was already used by another member; generate a new one and try again'
        using errcode = 'unique_violation';
    end if;
    return v_expense_id;
  end if;

  if p_amount_minor <= 0 or p_original_amount_minor <= 0 then
    raise exception 'amount must be more than zero' using errcode = 'check_violation';
  end if;
  if not exists (
    select 1 from public.group_members gm
    where gm.id = p_paid_by_member_id and gm.group_id = p_group_id and gm.status = 'active'
  ) then
    raise exception 'the payer must be an active member of this group'
      using errcode = 'check_violation';
  end if;
  perform public.validate_conversion(p_group_id, p_original_amount_minor,
    p_original_currency, p_fx_rate, p_amount_minor,
    coalesce(p_fx_rate_source, 'auto'));
  perform public.validate_splits(p_group_id,
    coalesce(p_split_method, 'equal'), p_amount_minor, p_splits);

  insert into public.expenses (
    group_id, paid_by_member_id, amount_minor, original_amount_minor,
    original_currency, fx_rate, fx_rate_source, fx_rate_date, description,
    category_id, expense_date, note, split_method, created_by_member_id,
    client_request_id
  ) values (
    p_group_id, p_paid_by_member_id, p_amount_minor, p_original_amount_minor,
    p_original_currency, p_fx_rate, coalesce(p_fx_rate_source, 'auto'),
    p_fx_rate_date, btrim(p_description), p_category_id,
    coalesce(p_expense_date, current_date), nullif(btrim(coalesce(p_note, '')), ''),
    coalesce(p_split_method, 'equal'), v_caller.id, p_client_request_id
  )
  on conflict (group_id, client_request_id) do nothing
  returning id into v_expense_id;

  if v_expense_id is null then
    -- Lost a concurrent race with the same request id (M5 rules apply).
    select e.id, e.created_by_member_id into v_expense_id, v_existing_creator
    from public.expenses e
    where e.group_id = p_group_id and e.client_request_id = p_client_request_id;
    if v_existing_creator is distinct from v_caller.id then
      raise exception 'this client_request_id was already used by another member; generate a new one and try again'
        using errcode = 'unique_violation';
    end if;
    return v_expense_id;
  end if;

  insert into public.expense_splits (expense_id, member_id, share_minor, weight)
  select v_expense_id, (s ->> 'member_id')::uuid,
         (s ->> 'share_minor')::bigint, (s ->> 'weight')::bigint
  from jsonb_array_elements(p_splits) s;

  perform public.log_activity(p_group_id, v_caller.id, 'expense_created', 'expense',
    v_expense_id, jsonb_build_object('description', btrim(p_description)));
  return v_expense_id;
end;
$$;

create or replace function public.update_expense(
  p_expense_id uuid,
  p_expected_version int,
  p_paid_by_member_id uuid,
  p_amount_minor bigint,
  p_original_amount_minor bigint,
  p_original_currency text,
  p_fx_rate numeric,
  p_fx_rate_source text,
  p_fx_rate_date date,
  p_description text,
  p_category_id uuid,
  p_expense_date date,
  p_note text,
  p_split_method text,
  p_splits jsonb
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expense public.expenses;
  v_caller public.group_members;
  v_before jsonb;
begin
  select e.* into v_expense from public.expenses e where e.id = p_expense_id for update;
  if not found then
    raise exception 'expense not found' using errcode = 'no_data_found';
  end if;
  v_caller := public.require_member(v_expense.group_id);
  perform public.assert_group_not_archived(v_expense.group_id);
  if v_caller.id <> v_expense.created_by_member_id
     and v_caller.id <> v_expense.paid_by_member_id
     and v_caller.role <> 'owner' then
    raise exception 'only the creator, the payer or the owner can edit this expense'
      using errcode = 'insufficient_privilege';
  end if;
  if v_expense.deleted_at is not null then
    raise exception 'this expense was deleted' using errcode = 'check_violation';
  end if;
  if v_expense.version <> p_expected_version then
    raise exception 'someone else changed this expense; refresh and try again'
      using errcode = 'serialization_failure';
  end if;
  if p_amount_minor <= 0 or p_original_amount_minor <= 0 then
    raise exception 'amount must be more than zero' using errcode = 'check_violation';
  end if;
  if not exists (
    select 1 from public.group_members gm
    where gm.id = p_paid_by_member_id and gm.group_id = v_expense.group_id
      and gm.status = 'active'
  ) then
    raise exception 'the payer must be an active member of this group'
      using errcode = 'check_violation';
  end if;
  -- Validate against the effective source/method (null means "keep stored").
  perform public.validate_conversion(v_expense.group_id, p_original_amount_minor,
    p_original_currency, p_fx_rate, p_amount_minor,
    coalesce(p_fx_rate_source, v_expense.fx_rate_source));
  perform public.validate_splits(v_expense.group_id,
    coalesce(p_split_method, v_expense.split_method), p_amount_minor, p_splits);

  v_before := jsonb_build_object(
    'description', v_expense.description,
    'amount_minor', v_expense.amount_minor,
    'original_amount_minor', v_expense.original_amount_minor,
    'original_currency', v_expense.original_currency,
    'paid_by_member_id', v_expense.paid_by_member_id,
    'expense_date', v_expense.expense_date,
    'split_method', v_expense.split_method,
    'version', v_expense.version
  );

  update public.expenses e set
    paid_by_member_id = p_paid_by_member_id,
    amount_minor = p_amount_minor,
    original_amount_minor = p_original_amount_minor,
    original_currency = p_original_currency,
    fx_rate = p_fx_rate,
    fx_rate_source = coalesce(p_fx_rate_source, e.fx_rate_source),
    fx_rate_date = p_fx_rate_date,
    description = btrim(p_description),
    category_id = p_category_id,
    expense_date = coalesce(p_expense_date, e.expense_date),
    note = nullif(btrim(coalesce(p_note, '')), ''),
    split_method = coalesce(p_split_method, e.split_method),
    version = e.version + 1
  where e.id = p_expense_id;

  delete from public.expense_splits es where es.expense_id = p_expense_id;
  insert into public.expense_splits (expense_id, member_id, share_minor, weight)
  select p_expense_id, (s ->> 'member_id')::uuid,
         (s ->> 'share_minor')::bigint, (s ->> 'weight')::bigint
  from jsonb_array_elements(p_splits) s;

  perform public.log_activity(v_expense.group_id, v_caller.id, 'expense_updated',
    'expense', p_expense_id,
    jsonb_build_object('before', v_before, 'after', jsonb_build_object(
      'description', btrim(p_description),
      'amount_minor', p_amount_minor,
      'original_amount_minor', p_original_amount_minor,
      'original_currency', p_original_currency,
      'paid_by_member_id', p_paid_by_member_id,
      'expense_date', p_expense_date,
      'split_method', p_split_method,
      'version', v_expense.version + 1
    )));
  return v_expense.version + 1;
end;
$$;

create or replace function public.delete_expense(p_expense_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expense public.expenses;
  v_caller public.group_members;
begin
  select e.* into v_expense from public.expenses e where e.id = p_expense_id for update;
  if not found then
    raise exception 'expense not found' using errcode = 'no_data_found';
  end if;
  v_caller := public.require_member(v_expense.group_id);
  perform public.assert_group_not_archived(v_expense.group_id);
  if v_caller.id <> v_expense.created_by_member_id
     and v_caller.id <> v_expense.paid_by_member_id
     and v_caller.role <> 'owner' then
    raise exception 'only the creator, the payer or the owner can delete this expense'
      using errcode = 'insufficient_privilege';
  end if;
  if v_expense.deleted_at is not null then
    return; -- already deleted; deleting again is a no-op
  end if;
  update public.expenses e
  set deleted_at = now(), deleted_by_member_id = v_caller.id, version = e.version + 1
  where e.id = p_expense_id;
  perform public.log_activity(v_expense.group_id, v_caller.id, 'expense_deleted',
    'expense', p_expense_id, jsonb_build_object('description', v_expense.description));
end;
$$;

create or replace function public.restore_expense(p_expense_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expense public.expenses;
  v_caller public.group_members;
begin
  select e.* into v_expense from public.expenses e where e.id = p_expense_id for update;
  if not found then
    raise exception 'expense not found' using errcode = 'no_data_found';
  end if;
  v_caller := public.require_member(v_expense.group_id);
  perform public.assert_group_not_archived(v_expense.group_id);
  if v_caller.id <> v_expense.created_by_member_id and v_caller.role <> 'owner' then
    raise exception 'only the creator or the owner can restore this expense'
      using errcode = 'insufficient_privilege';
  end if;
  if v_expense.deleted_at is null then
    return;
  end if;
  update public.expenses e
  set deleted_at = null, deleted_by_member_id = null, version = e.version + 1
  where e.id = p_expense_id;
  perform public.log_activity(v_expense.group_id, v_caller.id, 'expense_restored',
    'expense', p_expense_id, jsonb_build_object('description', v_expense.description));
end;
$$;

-- ===========================================================================
-- Settlements — H1 source-aware conversion, M2 archived freeze, M5 replay
-- ===========================================================================

create or replace function public.record_settlement(
  p_group_id uuid,
  p_from_member_id uuid,
  p_to_member_id uuid,
  p_amount_minor bigint,
  p_original_amount_minor bigint,
  p_original_currency text,
  p_fx_rate numeric,
  p_fx_rate_source text,
  p_fx_rate_date date,
  p_settled_on date,
  p_method text,
  p_note text,
  p_client_request_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.group_members;
  v_from public.group_members;
  v_to public.group_members;
  v_settlement_id uuid;
  v_existing_recorder uuid;
begin
  v_caller := public.require_member(p_group_id);
  perform public.assert_group_not_archived(p_group_id);
  if p_client_request_id is null then
    raise exception 'client_request_id is required' using errcode = 'check_violation';
  end if;
  -- Idempotent retry: only the recorder gets their own row back (M5).
  select s.id, s.recorded_by_member_id into v_settlement_id, v_existing_recorder
  from public.settlements s
  where s.group_id = p_group_id and s.client_request_id = p_client_request_id;
  if v_settlement_id is not null then
    if v_existing_recorder <> v_caller.id then
      raise exception 'this client_request_id was already used by another member; generate a new one and try again'
        using errcode = 'unique_violation';
    end if;
    return v_settlement_id;
  end if;
  if p_from_member_id = p_to_member_id then
    raise exception 'a settlement needs two different people'
      using errcode = 'check_violation';
  end if;
  if p_amount_minor <= 0 or p_original_amount_minor <= 0 then
    raise exception 'amount must be more than zero' using errcode = 'check_violation';
  end if;

  -- Both parties belong to this group. Former members and placeholders are
  -- allowed: their debts stay on the books and can still be settled.
  select gm.* into v_from from public.group_members gm
  where gm.id = p_from_member_id and gm.group_id = p_group_id;
  select gm.* into v_to from public.group_members gm
  where gm.id = p_to_member_id and gm.group_id = p_group_id;
  if v_from.id is null or v_to.id is null then
    raise exception 'both people must be members of this group'
      using errcode = 'check_violation';
  end if;

  -- Recorded by the payer or the receiver. When the counterparty has no
  -- account (placeholder) or has left, any active member may record it.
  if v_caller.id <> p_from_member_id and v_caller.id <> p_to_member_id then
    if not ((v_from.user_id is null or v_from.status <> 'active')
            or (v_to.user_id is null or v_to.status <> 'active')) then
      raise exception 'only the payer or the receiver can record this settlement'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  perform public.validate_conversion(p_group_id, p_original_amount_minor,
    p_original_currency, p_fx_rate, p_amount_minor,
    coalesce(p_fx_rate_source, 'auto'));

  insert into public.settlements (
    group_id, from_member_id, to_member_id, amount_minor,
    original_amount_minor, original_currency, fx_rate, fx_rate_source,
    fx_rate_date, settled_on, method, note, recorded_by_member_id,
    client_request_id
  ) values (
    p_group_id, p_from_member_id, p_to_member_id, p_amount_minor,
    p_original_amount_minor, p_original_currency, p_fx_rate,
    coalesce(p_fx_rate_source, 'auto'), p_fx_rate_date,
    coalesce(p_settled_on, current_date), coalesce(p_method, 'other'),
    nullif(btrim(coalesce(p_note, '')), ''), v_caller.id, p_client_request_id
  )
  on conflict (group_id, client_request_id) do nothing
  returning id into v_settlement_id;

  if v_settlement_id is null then
    -- Lost a concurrent race with the same request id (M5 rules apply).
    select s.id, s.recorded_by_member_id into v_settlement_id, v_existing_recorder
    from public.settlements s
    where s.group_id = p_group_id and s.client_request_id = p_client_request_id;
    if v_existing_recorder is distinct from v_caller.id then
      raise exception 'this client_request_id was already used by another member; generate a new one and try again'
        using errcode = 'unique_violation';
    end if;
    return v_settlement_id;
  end if;

  perform public.log_activity(p_group_id, v_caller.id, 'settlement_recorded',
    'settlement', v_settlement_id, jsonb_build_object('method', coalesce(p_method, 'other')));
  return v_settlement_id;
end;
$$;

create or replace function public.void_settlement(p_settlement_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settlement public.settlements;
  v_caller public.group_members;
begin
  select s.* into v_settlement from public.settlements s where s.id = p_settlement_id for update;
  if not found then
    raise exception 'settlement not found' using errcode = 'no_data_found';
  end if;
  v_caller := public.require_member(v_settlement.group_id);
  perform public.assert_group_not_archived(v_settlement.group_id);
  if v_caller.id <> v_settlement.from_member_id
     and v_caller.id <> v_settlement.to_member_id
     and v_caller.id <> v_settlement.recorded_by_member_id
     and v_caller.role <> 'owner' then
    raise exception 'only the people involved, whoever recorded it, or the owner can void this'
      using errcode = 'insufficient_privilege';
  end if;
  if v_settlement.status = 'voided' then
    return;
  end if;
  update public.settlements s
  set status = 'voided', voided_by_member_id = v_caller.id,
      void_reason = nullif(btrim(coalesce(p_reason, '')), '')
  where s.id = p_settlement_id;
  perform public.log_activity(v_settlement.group_id, v_caller.id, 'settlement_voided',
    'settlement', p_settlement_id,
    jsonb_build_object('reason', nullif(btrim(coalesce(p_reason, '')), '')));
end;
$$;

-- ===========================================================================
-- H1 — locked trip rates are owner-only to set (clearing already was)
-- ===========================================================================
-- Applies to new expenses only; existing rows never re-price. The owner is
-- trusted to choose the trip rate, but no other member can move it.

create or replace function public.set_group_locked_rate(
  p_group_id uuid,
  p_currency text,
  p_rate numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.group_members;
  v_group_currency text;
begin
  v_caller := public.require_member(p_group_id);
  perform public.assert_group_not_archived(p_group_id);
  if v_caller.role <> 'owner' then
    raise exception 'only the owner can set a locked rate'
      using errcode = 'insufficient_privilege';
  end if;
  select g.currency into v_group_currency from public.groups g where g.id = p_group_id;
  if p_currency = v_group_currency then
    raise exception 'the group currency does not need a locked rate'
      using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.currencies c where c.code = p_currency) then
    raise exception 'unsupported currency: %', p_currency using errcode = 'check_violation';
  end if;
  perform public.assert_rate_sane(p_rate);
  insert into public.group_fx_rates (group_id, currency, rate, set_by_member_id, set_at)
  values (p_group_id, p_currency, p_rate, v_caller.id, now())
  on conflict (group_id, currency) do update
    set rate = excluded.rate, set_by_member_id = excluded.set_by_member_id, set_at = now();
  perform public.log_activity(p_group_id, v_caller.id, 'group_rate_locked',
    'group_fx_rate', null, jsonb_build_object('currency', p_currency));
end;
$$;

create or replace function public.clear_group_locked_rate(p_group_id uuid, p_currency text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.group_members;
begin
  v_caller := public.require_member(p_group_id);
  perform public.assert_group_not_archived(p_group_id);
  if v_caller.role <> 'owner' then
    raise exception 'only the owner can clear a locked rate'
      using errcode = 'insufficient_privilege';
  end if;
  delete from public.group_fx_rates r
  where r.group_id = p_group_id and r.currency = p_currency;
  perform public.log_activity(p_group_id, v_caller.id, 'group_rate_cleared',
    'group_fx_rate', null, jsonb_build_object('currency', p_currency));
end;
$$;

-- ===========================================================================
-- Function privileges
-- ===========================================================================
-- create-or-replace preserves existing grants; they are re-issued here so
-- this file is self-contained. The new internal helpers and the new
-- validate_conversion signature get no client execution at all.

revoke execute on function
  public.assert_group_not_archived(uuid),
  public.market_fx_rate(text, text),
  public.validate_conversion(uuid, bigint, text, numeric, bigint, text),
  public.validate_splits(uuid, text, bigint, jsonb),
  public.handle_new_user()
from public, anon, authenticated;

revoke execute on function
  public.record_event(text, uuid),
  public.create_invitation(uuid),
  public.accept_invitation(text, uuid),
  public.rename_member(uuid, text),
  public.remove_member(uuid),
  public.merge_members(uuid, uuid),
  public.create_expense(uuid, uuid, bigint, bigint, text, numeric, text, date, text, uuid, date, text, text, jsonb, uuid),
  public.update_expense(uuid, int, uuid, bigint, bigint, text, numeric, text, date, text, uuid, date, text, text, jsonb),
  public.delete_expense(uuid),
  public.restore_expense(uuid),
  public.record_settlement(uuid, uuid, uuid, bigint, bigint, text, numeric, text, date, date, text, text, uuid),
  public.void_settlement(uuid, text),
  public.set_group_locked_rate(uuid, text, numeric),
  public.clear_group_locked_rate(uuid, text)
from public, anon;

grant execute on function
  public.record_event(text, uuid),
  public.create_invitation(uuid),
  public.accept_invitation(text, uuid),
  public.rename_member(uuid, text),
  public.remove_member(uuid),
  public.merge_members(uuid, uuid),
  public.create_expense(uuid, uuid, bigint, bigint, text, numeric, text, date, text, uuid, date, text, text, jsonb, uuid),
  public.update_expense(uuid, int, uuid, bigint, bigint, text, numeric, text, date, text, uuid, date, text, text, jsonb),
  public.delete_expense(uuid),
  public.restore_expense(uuid),
  public.record_settlement(uuid, uuid, uuid, bigint, bigint, text, numeric, text, date, date, text, text, uuid),
  public.void_settlement(uuid, text),
  public.set_group_locked_rate(uuid, text, numeric),
  public.clear_group_locked_rate(uuid, text)
to authenticated;
