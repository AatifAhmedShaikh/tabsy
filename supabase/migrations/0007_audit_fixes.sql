-- 0007 — health-audit fix batch (18 Dec 2026)
-- 1. revoke_invitation: revoke a single invite link (owner, or its creator).
-- 2. get_invitation_claimables: placeholder names for a valid link holder,
--    so invitees can claim their row instead of joining as a duplicate.
--    Deliberate, documented disclosure: names + member ids only, no
--    balances/contact info; invalid token returns no rows. Removed
--    (deleted) members are never returned.
-- 3. validate_splits: shares weight cap 1000 -> 1000000 so decimal shares
--    (client scales x1000, GCD-reduced) always validate.
-- 4. validate_conversion gains p_skip_market_check; update_expense passes
--    it when currency+rate+source are unchanged, so editing an aged
--    foreign expense cannot fail on rate drift alone.
-- 5. Explicit SELECT grant on fx_rates for authenticated (client reads live
--    rates; RLS policy fx_rates_select already exists from 0001).

grant select on public.fx_rates to authenticated;

drop function public.validate_conversion(uuid, bigint, text, numeric, bigint, text);

create or replace function public.validate_conversion(
  p_group_id uuid,
  p_original_minor bigint,
  p_original_currency text,
  p_rate numeric,
  p_claimed_minor bigint,
  p_rate_source text,
  p_skip_market_check boolean default false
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
  if p_skip_market_check then
    -- Unchanged rate on edit (0007): already justified when first stored;
    -- skip market/locked deviation checks. assert_rate_sane and the exact
    -- convert_minor match below still apply.
    null;
  elsif v_source = 'group_locked' then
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
       or (s ->> 'weight')::bigint > 1000000;
    if v_bad > 0 then
      raise exception 'shares must be between 0 and 1000 (up to 3 decimal places)'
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
    coalesce(p_fx_rate_source, v_expense.fx_rate_source),
    -- 0007: unchanged currency+rate+source keeps its original justification,
    -- so editing an aged expense never fails on rate drift alone.
    p_original_currency = v_expense.original_currency
      and p_fx_rate = v_expense.fx_rate
      and coalesce(p_fx_rate_source, v_expense.fx_rate_source) = v_expense.fx_rate_source);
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

revoke execute on function public.validate_conversion(uuid, bigint, text, numeric, bigint, text, boolean) from public, anon, authenticated;
revoke execute on function public.validate_splits(uuid, text, bigint, jsonb) from public, anon, authenticated;

-- Revoke one invite link. Owner may revoke any; a member may revoke their
-- own. Idempotent: already revoked/expired returns false.
create or replace function public.revoke_invitation(p_invitation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite public.invitations;
  v_member public.group_members;
begin
  select i.* into v_invite
  from public.invitations i
  where i.id = p_invitation_id
  for update;
  if not found then
    raise exception 'invite link not found' using errcode = 'no_data_found';
  end if;
  v_member := public.require_member(v_invite.group_id);
  if v_member.role <> 'owner'
     and v_invite.created_by_member_id <> v_member.id then
    raise exception 'only the owner or the link creator can revoke this invite link'
      using errcode = 'insufficient_privilege';
  end if;
  if v_invite.revoked_at is not null or v_invite.expires_at <= now() then
    return false;
  end if;
  update public.invitations i
  set revoked_at = now()
  where i.id = v_invite.id;
  perform public.log_activity(v_invite.group_id, v_member.id, 'invites_revoked',
    'invitation', v_invite.id, jsonb_build_object('count', 1));
  return true;
end;
$$;

-- Claimable placeholders for whoever holds a valid invite link (see header).
create or replace function public.get_invitation_claimables(p_token text)
returns table (
  member_id uuid,
  display_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select gm.id, gm.display_name
  from public.invitations i
  join public.groups g on g.id = i.group_id
  join public.group_members gm
    on gm.group_id = g.id
   and gm.user_id is null
   and gm.status = 'active'
  where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and i.revoked_at is null
    and i.expires_at > now()
    and i.use_count < i.max_uses
    and g.archived_at is null
  order by gm.joined_at, gm.id
  limit 50;
$$;

revoke execute on function public.revoke_invitation(uuid) from public, anon;
grant execute on function public.revoke_invitation(uuid) to authenticated;
revoke execute on function public.get_invitation_claimables(text) from public;
grant execute on function public.get_invitation_claimables(text) to anon, authenticated;
