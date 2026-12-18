-- 0008 — standout stack: settlement confirmation, no-account settle
-- links, re-split on join.
--
-- Settlement status model (decision, see docs/DECISIONS.md):
--   pending   — payer (or a settle-link holder) claims they paid; the
--               receiver has not confirmed. Does NOT count in balances.
--   confirmed — receiver recorded it, receiver confirmed a pending
--               claim, or the counterparty has no account to confirm
--               with. Counts in balances.
--   voided    — undone or rejected by the receiver. Never counts.
-- Existing 'recorded' rows become 'confirmed' (they were counted under
-- the old model; reclassifying them as pending would move balances).
--
-- Settle links: a member generates a per-person link for a placeholder
-- (no-account) member. The token holder sees ONLY that person's amount
-- owed to one named payee, the payee's payment handles, and an
-- "I've paid" button that creates a PENDING settlement for the payee
-- to confirm. 192-bit token, SHA-256 hash only, 7-day expiry,
-- revocable, max 3 active per person, max 5 claims per link, one
-- outstanding pending claim per link. Amounts are always computed
-- server-side from the ledger; the client never asserts an amount.
--
-- Apply BEFORE deploying the client that selects settlements.status
-- values 'pending'/'confirmed' (the column already exists; old clients
-- treat unknown statuses as not-voided, which would count pending
-- settlements in their local balance maths — deploy promptly after).

-- ===========================================================================
-- 1. Settlement status: recorded -> confirmed, add pending
-- ===========================================================================

alter table public.settlements
  add column if not exists confirmed_at timestamptz,
  add column if not exists confirmed_by_member_id uuid
    references public.group_members (id),
  add column if not exists source text not null default 'app';

do $$
declare
  v_constraint text;
begin
  select conname into v_constraint
  from pg_constraint
  where conrelid = 'public.settlements'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%status%';
  if v_constraint is not null then
    execute format('alter table public.settlements drop constraint %I', v_constraint);
  end if;
end $$;

update public.settlements set status = 'confirmed' where status = 'recorded';

alter table public.settlements
  alter column status set default 'confirmed';

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conname = 'settlements_status_check'
                   and conrelid = 'public.settlements'::regclass) then
    alter table public.settlements
      add constraint settlements_status_check
        check (status in ('pending', 'confirmed', 'voided'));
  end if;
  if not exists (select 1 from pg_constraint
                 where conname = 'settlements_source_check'
                   and conrelid = 'public.settlements'::regclass) then
    alter table public.settlements
      add constraint settlements_source_check
        check (source in ('app', 'settle_link'));
  end if;
end $$;

comment on column public.settlements.status is
  'pending = claimed by payer, awaiting receiver confirmation (excluded '
  'from balances); confirmed = counts in balances; voided = undone or '
  'rejected, never counts.';

create index if not exists settlements_pending_idx
  on public.settlements (group_id) where status = 'pending';

-- ===========================================================================
-- 2. Balances count confirmed settlements only
-- ===========================================================================

-- Internal net for one member, no membership check: callers (settle-link
-- preview/claim) have already authorised via token. Never granted.
create or replace function public.member_net_minor(
  p_group_id uuid,
  p_member_id uuid
)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select sum(e.amount_minor) from public.expenses e
    where e.group_id = p_group_id and e.deleted_at is null
      and e.paid_by_member_id = p_member_id
  ), 0)
  - coalesce((
    select sum(es.share_minor) from public.expense_splits es
    join public.expenses e on e.id = es.expense_id
    where e.group_id = p_group_id and e.deleted_at is null
      and es.member_id = p_member_id
  ), 0)
  + coalesce((
    select sum(s.amount_minor) from public.settlements s
    where s.group_id = p_group_id and s.status = 'confirmed'
      and s.from_member_id = p_member_id
  ), 0)
  - coalesce((
    select sum(s.amount_minor) from public.settlements s
    where s.group_id = p_group_id and s.status = 'confirmed'
      and s.to_member_id = p_member_id
  ), 0);
$$;

revoke execute on function public.member_net_minor(uuid, uuid)
  from public, anon, authenticated;

create or replace function public.group_balances(p_group_id uuid)
returns table (member_id uuid, net_minor bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_member(p_group_id);
  return query
  select gm.id, public.member_net_minor(p_group_id, gm.id)
  from public.group_members gm
  where gm.group_id = p_group_id;
end;
$$;

create or replace function public.group_pair_debts(p_group_id uuid)
returns table (debtor_member_id uuid, creditor_member_id uuid, amount_minor bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_member(p_group_id);
  return query
  with flows as (
    select es.member_id as from_id, e.paid_by_member_id as to_id,
           es.share_minor as amount
    from public.expense_splits es
    join public.expenses e on e.id = es.expense_id
    where e.group_id = p_group_id and e.deleted_at is null
      and es.member_id <> e.paid_by_member_id and es.share_minor > 0
    union all
    -- only a confirmed settlement cancels pairwise debt
    select s.to_member_id as from_id, s.from_member_id as to_id,
           s.amount_minor as amount
    from public.settlements s
    where s.group_id = p_group_id and s.status = 'confirmed'
  ),
  netted as (
    select least(f.from_id, f.to_id) as a,
           greatest(f.from_id, f.to_id) as b,
           sum(case when f.from_id = least(f.from_id, f.to_id)
                    then f.amount else -f.amount end) as net
    from flows f
    group by least(f.from_id, f.to_id), greatest(f.from_id, f.to_id)
  )
  select case when n.net > 0 then n.a else n.b end,
         case when n.net > 0 then n.b else n.a end,
         abs(n.net)::bigint
  from netted n
  where n.net <> 0;
end;
$$;

-- ===========================================================================
-- 3. record_settlement: pending until the receiver confirms
-- ===========================================================================
-- Same as 0002, plus status: pending iff the receiver has an active
-- account AND the caller is not the receiver. Receiver-recorded
-- settlements and settlements to placeholders/former members confirm
-- immediately (nobody exists who could confirm them).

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
  v_status text;
begin
  v_caller := public.require_member(p_group_id);
  perform public.assert_group_not_archived(p_group_id);
  if p_client_request_id is null then
    raise exception 'client_request_id is required' using errcode = 'check_violation';
  end if;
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

  select gm.* into v_from from public.group_members gm
  where gm.id = p_from_member_id and gm.group_id = p_group_id;
  select gm.* into v_to from public.group_members gm
  where gm.id = p_to_member_id and gm.group_id = p_group_id;
  if v_from.id is null or v_to.id is null then
    raise exception 'both people must be members of this group'
      using errcode = 'check_violation';
  end if;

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

  v_status := case
    when v_to.user_id is not null and v_to.status = 'active'
         and v_caller.id <> v_to.id
    then 'pending'
    else 'confirmed'
  end;

  insert into public.settlements (
    group_id, from_member_id, to_member_id, amount_minor,
    original_amount_minor, original_currency, fx_rate, fx_rate_source,
    fx_rate_date, settled_on, method, note, status, recorded_by_member_id,
    client_request_id
  ) values (
    p_group_id, p_from_member_id, p_to_member_id, p_amount_minor,
    p_original_amount_minor, p_original_currency, p_fx_rate,
    coalesce(p_fx_rate_source, 'auto'), p_fx_rate_date,
    coalesce(p_settled_on, current_date), coalesce(p_method, 'other'),
    nullif(btrim(coalesce(p_note, '')), ''), v_status, v_caller.id,
    p_client_request_id
  )
  on conflict (group_id, client_request_id) do nothing
  returning id into v_settlement_id;

  if v_settlement_id is null then
    select s.id, s.recorded_by_member_id into v_settlement_id, v_existing_recorder
    from public.settlements s
    where s.group_id = p_group_id and s.client_request_id = p_client_request_id;
    if v_existing_recorder is distinct from v_caller.id then
      raise exception 'this client_request_id was already used by another member; generate a new one and try again'
        using errcode = 'unique_violation';
    end if;
    return v_settlement_id;
  end if;

  perform public.log_activity(p_group_id, v_caller.id,
    case when v_status = 'pending'
         then 'settlement_pending' else 'settlement_recorded' end,
    'settlement', v_settlement_id,
    jsonb_build_object('method', coalesce(p_method, 'other'),
                       'status', v_status));
  return v_settlement_id;
end;
$$;

-- ===========================================================================
-- 4. Confirm / reject a pending settlement (receiver only)
-- ===========================================================================

create or replace function public.confirm_settlement(p_settlement_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settlement public.settlements;
  v_caller public.group_members;
begin
  select s.* into v_settlement from public.settlements s
  where s.id = p_settlement_id for update;
  if not found then
    raise exception 'settlement not found' using errcode = 'no_data_found';
  end if;
  v_caller := public.require_member(v_settlement.group_id);
  perform public.assert_group_not_archived(v_settlement.group_id);
  if v_caller.id <> v_settlement.to_member_id then
    raise exception 'only the person who received the money can confirm it'
      using errcode = 'insufficient_privilege';
  end if;
  if v_settlement.status = 'confirmed' then
    return; -- idempotent double-tap
  end if;
  if v_settlement.status <> 'pending' then
    raise exception 'this settlement was voided and cannot be confirmed'
      using errcode = 'check_violation';
  end if;
  update public.settlements s
  set status = 'confirmed', confirmed_at = now(),
      confirmed_by_member_id = v_caller.id
  where s.id = p_settlement_id;
  perform public.log_activity(v_settlement.group_id, v_caller.id,
    'settlement_confirmed', 'settlement', p_settlement_id, '{}'::jsonb);
end;
$$;

create or replace function public.reject_settlement(
  p_settlement_id uuid,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settlement public.settlements;
  v_caller public.group_members;
begin
  select s.* into v_settlement from public.settlements s
  where s.id = p_settlement_id for update;
  if not found then
    raise exception 'settlement not found' using errcode = 'no_data_found';
  end if;
  v_caller := public.require_member(v_settlement.group_id);
  perform public.assert_group_not_archived(v_settlement.group_id);
  if v_caller.id <> v_settlement.to_member_id then
    raise exception 'only the person who was meant to receive the money can reject it'
      using errcode = 'insufficient_privilege';
  end if;
  if v_settlement.status = 'voided' then
    return;
  end if;
  if v_settlement.status <> 'pending' then
    raise exception 'only a pending settlement can be rejected; void a confirmed one instead'
      using errcode = 'check_violation';
  end if;
  update public.settlements s
  set status = 'voided', voided_by_member_id = v_caller.id,
      void_reason = coalesce(nullif(btrim(coalesce(p_reason, '')), ''),
                             'rejected by receiver')
  where s.id = p_settlement_id;
  perform public.log_activity(v_settlement.group_id, v_caller.id,
    'settlement_rejected', 'settlement', p_settlement_id,
    jsonb_build_object('reason',
      nullif(btrim(coalesce(p_reason, '')), '')));
end;
$$;

-- ===========================================================================
-- 5. No-account settle links
-- ===========================================================================

create table if not exists public.settle_links (
  id                   uuid primary key default gen_random_uuid(),
  group_id             uuid not null references public.groups (id) on delete cascade,
  -- The placeholder (no-account) member who owes.
  member_id            uuid not null references public.group_members (id) on delete cascade,
  -- The one named payee this link settles towards.
  to_member_id         uuid not null references public.group_members (id) on delete cascade,
  -- SHA-256 hex of a 192-bit random token; plaintext returned once.
  token_hash           text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by_member_id uuid not null references public.group_members (id),
  expires_at           timestamptz not null default (now() + interval '7 days'),
  revoked_at           timestamptz,
  claim_count          int not null default 0 check (claim_count >= 0),
  last_claimed_at      timestamptz,
  created_at           timestamptz not null default now(),
  check (member_id <> to_member_id)
);
create index if not exists settle_links_group_idx
  on public.settle_links (group_id);
create index if not exists settle_links_member_idx
  on public.settle_links (member_id)
  where revoked_at is null;

alter table public.settle_links enable row level security;

-- Members can see link metadata (to revoke); hashes only, never tokens.
drop policy if exists settle_links_select on public.settle_links;
create policy settle_links_select on public.settle_links
  for select to authenticated
  using (public.is_group_member(group_id));

revoke insert, update, delete on public.settle_links from anon, authenticated;

alter table public.settlements
  add column if not exists settle_link_id uuid
    references public.settle_links (id) on delete set null;

-- Amount a settle link currently asks for: what the member owes overall,
-- capped at what the payee is owed overall. Zero when either side is
-- square or the direction has flipped. Internal; never granted.
create or replace function public.settle_link_amount(
  p_group_id uuid,
  p_member_id uuid,
  p_to_member_id uuid
)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0, least(
    -public.member_net_minor(p_group_id, p_member_id),
    public.member_net_minor(p_group_id, p_to_member_id)
  ));
$$;

revoke execute on function public.settle_link_amount(uuid, uuid, uuid)
  from public, anon, authenticated;

create or replace function public.create_settle_link(
  p_group_id uuid,
  p_member_id uuid,
  p_to_member_id uuid default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.group_members;
  v_member public.group_members;
  v_payee public.group_members;
  v_token text;
  v_active int;
begin
  v_caller := public.require_member(p_group_id);
  perform public.assert_group_not_archived(p_group_id);

  select gm.* into v_member from public.group_members gm
  where gm.id = p_member_id and gm.group_id = p_group_id;
  if v_member.id is null then
    raise exception 'that person is not in this group'
      using errcode = 'check_violation';
  end if;
  if v_member.user_id is not null then
    raise exception 'they have a Tabsy account, so they can settle in the app — settle links are for people without one'
      using errcode = 'check_violation';
  end if;
  if v_member.status <> 'active' then
    raise exception 'that person is no longer in this group'
      using errcode = 'check_violation';
  end if;

  select gm.* into v_payee from public.group_members gm
  where gm.id = coalesce(p_to_member_id, v_caller.id)
    and gm.group_id = p_group_id;
  if v_payee.id is null or v_payee.status <> 'active'
     or v_payee.user_id is null then
    raise exception 'the person being paid must be an active member with a Tabsy account'
      using errcode = 'check_violation';
  end if;
  if v_payee.id = v_member.id then
    raise exception 'a settle link needs two different people'
      using errcode = 'check_violation';
  end if;
  if public.settle_link_amount(p_group_id, v_member.id, v_payee.id) <= 0 then
    raise exception 'there is nothing to settle between them right now'
      using errcode = 'check_violation';
  end if;

  select count(*) into v_active
  from public.settle_links sl
  where sl.member_id = v_member.id
    and sl.revoked_at is null and sl.expires_at > now();
  if v_active >= 3 then
    raise exception 'they already have 3 active settle links; revoke one first'
      using errcode = 'check_violation';
  end if;

  v_token := replace(replace(replace(
    encode(extensions.gen_random_bytes(24), 'base64'), '+', '-'), '/', '_'), '=', '');
  insert into public.settle_links
    (group_id, member_id, to_member_id, token_hash, created_by_member_id)
  values (p_group_id, v_member.id, v_payee.id,
          encode(extensions.digest(v_token, 'sha256'), 'hex'), v_caller.id);
  perform public.log_activity(p_group_id, v_caller.id,
    'settle_link_created', 'settle_link', null,
    jsonb_build_object('member_id', v_member.id,
                       'to_member_id', v_payee.id));
  return v_token;
end;
$$;

create or replace function public.revoke_settle_link(p_link_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.settle_links;
  v_caller public.group_members;
begin
  select sl.* into v_link from public.settle_links sl
  where sl.id = p_link_id for update;
  if not found then
    raise exception 'settle link not found' using errcode = 'no_data_found';
  end if;
  v_caller := public.require_member(v_link.group_id);
  if v_caller.id <> v_link.created_by_member_id
     and v_caller.role <> 'owner' then
    raise exception 'only whoever created the link, or the owner, can revoke it'
      using errcode = 'insufficient_privilege';
  end if;
  if v_link.revoked_at is not null then
    return;
  end if;
  update public.settle_links set revoked_at = now() where id = p_link_id;
  perform public.log_activity(v_link.group_id, v_caller.id,
    'settle_link_revoked', 'settle_link', p_link_id, '{}'::jsonb);
end;
$$;

-- Public preview for /settle/<token>, callable before sign-in. Returns
-- ONLY: group label, the owing person's name, the one payee's name and
-- payment handles, the server-computed amount, and claim state. No
-- other members, balances or expenses. Invalid/expired/revoked tokens
-- return no row, indistinguishable from each other.
create or replace function public.get_settle_link_preview(p_token text)
returns table (
  group_name text,
  group_emoji text,
  group_color text,
  currency text,
  member_name text,
  payee_name text,
  amount_minor bigint,
  payee_upi_id text,
  payee_venmo_username text,
  payee_cash_app_tag text,
  claim_status text,
  expires_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select g.name, g.emoji, g.color, g.currency,
         member.display_name,
         coalesce(nullif(btrim(p.display_name), ''), payee.display_name),
         public.settle_link_amount(sl.group_id, sl.member_id, sl.to_member_id),
         p.upi_id, p.venmo_username, p.cash_app_tag,
         case
           when exists (
             select 1 from public.settlements s
             where s.settle_link_id = sl.id and s.status = 'pending'
           ) then 'pending'
           when public.settle_link_amount(sl.group_id, sl.member_id,
                                          sl.to_member_id) <= 0
             then 'square'
           else 'open'
         end,
         sl.expires_at
  from public.settle_links sl
  join public.groups g on g.id = sl.group_id
  join public.group_members member on member.id = sl.member_id
  join public.group_members payee on payee.id = sl.to_member_id
  left join public.profiles p on p.id = payee.user_id
  where sl.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and sl.revoked_at is null
    and sl.expires_at > now()
    and g.archived_at is null
    and member.status = 'active'
    and member.user_id is null
    and payee.status = 'active';
$$;

-- "I've paid" from a settle link. Creates a PENDING settlement at the
-- server-computed amount; the payee confirms in the app before it
-- counts. Idempotent while a claim is outstanding: repeat taps return
-- the same pending claim instead of stacking duplicates.
create or replace function public.claim_settlement(
  p_token text,
  p_method text default 'other'
)
returns table (settlement_id uuid, status text, amount_minor bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.settle_links;
  v_group public.groups;
  v_amount bigint;
  v_existing public.settlements;
  v_id uuid;
begin
  select sl.* into v_link from public.settle_links sl
  where sl.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
  for update;
  if not found or v_link.revoked_at is not null
     or v_link.expires_at <= now() then
    raise exception 'this settle link is no longer valid'
      using errcode = 'check_violation';
  end if;
  select g.* into v_group from public.groups g where g.id = v_link.group_id;
  if v_group.archived_at is not null then
    raise exception 'this settle link is no longer valid'
      using errcode = 'check_violation';
  end if;
  if p_method is null
     or p_method not in ('upi', 'venmo', 'cashapp', 'cash', 'bank', 'other') then
    raise exception 'unknown payment method' using errcode = 'check_violation';
  end if;

  select s.* into v_existing from public.settlements s
  where s.settle_link_id = v_link.id and s.status = 'pending'
  order by s.created_at desc
  limit 1;
  if found then
    return query select v_existing.id, v_existing.status,
                        v_existing.amount_minor;
    return;
  end if;

  if v_link.claim_count >= 5 then
    raise exception 'this link has been used too many times; ask for a fresh one'
      using errcode = 'check_violation';
  end if;

  v_amount := public.settle_link_amount(
    v_link.group_id, v_link.member_id, v_link.to_member_id);
  if v_amount <= 0 then
    raise exception 'there is nothing left to settle'
      using errcode = 'check_violation';
  end if;

  insert into public.settlements (
    group_id, from_member_id, to_member_id, amount_minor,
    original_amount_minor, original_currency, fx_rate, fx_rate_source,
    settled_on, method, note, status, source, settle_link_id,
    recorded_by_member_id, client_request_id
  ) values (
    v_link.group_id, v_link.member_id, v_link.to_member_id, v_amount,
    v_amount, v_group.currency, 1, 'auto',
    current_date, p_method, 'Claimed via settle link', 'pending',
    'settle_link', v_link.id, v_link.created_by_member_id,
    gen_random_uuid()
  )
  returning id into v_id;

  update public.settle_links
  set claim_count = claim_count + 1, last_claimed_at = now()
  where id = v_link.id;

  perform public.log_activity(v_link.group_id, v_link.member_id,
    'settlement_claimed', 'settlement', v_id,
    jsonb_build_object('method', p_method, 'via', 'settle_link'));

  return query select v_id, 'pending'::text, v_amount;
end;
$$;

-- ===========================================================================
-- 6. Re-split on join: include a member in past equal-split expenses
-- ===========================================================================
-- Only equal splits are touched. Exact/percentage/shares expenses in
-- range where the member is absent are counted as skipped, never
-- rewritten. Shares recompute exactly: base = amount / n, the first
-- (amount mod n) participants in join order get one extra minor unit —
-- the same allocation src/lib/money/split.ts uses.

create or replace function public.resplit_equal_expenses(
  p_group_id uuid,
  p_member_id uuid,
  p_since date default null
)
returns table (resplit_count int, skipped_count int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.group_members;
  v_member public.group_members;
  v_expense record;
  v_participants uuid[];
  v_n int;
  v_base bigint;
  v_remainder bigint;
  v_resplit int := 0;
  v_skipped int := 0;
begin
  v_caller := public.require_member(p_group_id);
  perform public.assert_group_not_archived(p_group_id);

  select gm.* into v_member from public.group_members gm
  where gm.id = p_member_id and gm.group_id = p_group_id;
  if v_member.id is null or v_member.status <> 'active' then
    raise exception 'that person is not an active member of this group'
      using errcode = 'check_violation';
  end if;

  select count(*)::int into v_skipped
  from public.expenses e
  where e.group_id = p_group_id
    and e.deleted_at is null
    and e.split_method <> 'equal'
    and (p_since is null or e.expense_date >= p_since)
    and not exists (
      select 1 from public.expense_splits es
      where es.expense_id = e.id and es.member_id = p_member_id
    );

  for v_expense in
    select e.id, e.amount_minor
    from public.expenses e
    where e.group_id = p_group_id
      and e.deleted_at is null
      and e.split_method = 'equal'
      and (p_since is null or e.expense_date >= p_since)
      and not exists (
        select 1 from public.expense_splits es
        where es.expense_id = e.id and es.member_id = p_member_id
      )
    order by e.expense_date, e.created_at
    for update of e
  loop
    select array_agg(es.member_id order by gm.joined_at, gm.id)
      into v_participants
    from public.expense_splits es
    join public.group_members gm on gm.id = es.member_id
    where es.expense_id = v_expense.id;
    -- The joining member goes last, matching their join order.
    v_participants := coalesce(v_participants, '{}'::uuid[]) || p_member_id;
    v_n := array_length(v_participants, 1);
    v_base := v_expense.amount_minor / v_n;
    v_remainder := v_expense.amount_minor % v_n;

    insert into public.expense_splits (expense_id, member_id, share_minor, weight)
    values (v_expense.id, p_member_id, 0, null)
    on conflict (expense_id, member_id) do nothing;

    update public.expense_splits es
    set share_minor = v_base
          + case when array_position(v_participants, es.member_id)
                      <= v_remainder then 1 else 0 end,
        weight = null
    where es.expense_id = v_expense.id;

    update public.expenses e
    set version = e.version + 1, updated_at = now()
    where e.id = v_expense.id;

    v_resplit := v_resplit + 1;
  end loop;

  if v_resplit > 0 then
    perform public.log_activity(p_group_id, v_caller.id,
      'expenses_resplit', 'group_member', p_member_id,
      jsonb_build_object('resplit_count', v_resplit,
                         'skipped_count', v_skipped,
                         'since', p_since));
  end if;

  return query select v_resplit, v_skipped;
end;
$$;

-- ===========================================================================
-- Grants
-- ===========================================================================

revoke execute on function
  public.confirm_settlement(uuid),
  public.reject_settlement(uuid, text),
  public.create_settle_link(uuid, uuid, uuid),
  public.revoke_settle_link(uuid),
  public.resplit_equal_expenses(uuid, uuid, date)
from public, anon;

grant execute on function
  public.confirm_settlement(uuid),
  public.reject_settlement(uuid, text),
  public.create_settle_link(uuid, uuid, uuid),
  public.revoke_settle_link(uuid),
  public.resplit_equal_expenses(uuid, uuid, date)
to authenticated;

-- The two anon exceptions, like get_invitation_preview: token-gated,
-- minimum disclosure, amount computed server-side. Throttle per-IP at
-- the platform firewall (defence in depth; tokens are 192-bit).
revoke execute on function
  public.get_settle_link_preview(text),
  public.claim_settlement(text, text)
from public;
grant execute on function
  public.get_settle_link_preview(text),
  public.claim_settlement(text, text)
to anon, authenticated;
