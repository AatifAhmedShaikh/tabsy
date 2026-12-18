-- Tabsy — initial schema (Phase A)
-- ---------------------------------------------------------------------------
-- One settlement currency per group. Expenses and settlements may be entered
-- in any supported currency; the converted amount (group currency, integer
-- minor units) is what balances use, and the FX rate is an immutable snapshot.
--
-- Ledger rows reference group_members.id, never auth user ids, so people
-- without accounts (placeholders) can take part and history survives account
-- deletion.
--
-- Writes: ledger/membership tables are closed to direct client DML. Every
-- write goes through a SECURITY DEFINER RPC at the bottom of this file that
-- derives the caller from auth.uid(), checks membership/role, validates
-- invariants, and writes the activity log in the same transaction.
--
-- Money: integer minor units (bigint) everywhere. No floats. Conversion is
--   converted = floor(original_minor * fx_rate * 10^(group_exp - orig_exp) + 0.5)
-- in exact numeric arithmetic (round half up), matching src/lib/money.

create extension if not exists pgcrypto;

-- ===========================================================================
-- Tables
-- ===========================================================================

create table public.profiles (
  id               uuid primary key references auth.users (id) on delete cascade,
  display_name     text not null default '' check (char_length(display_name) <= 60),
  avatar_emoji     text check (avatar_emoji is null or char_length(avatar_emoji) <= 8),
  avatar_color     text check (avatar_color is null or avatar_color ~ '^#[0-9A-Fa-f]{6}$'),
  -- Visible only to groupmates (RLS below). Never logged.
  upi_id           text check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,}@[A-Za-z]{2,}$'),
  default_currency text not null default 'INR',
  timezone         text not null default 'Asia/Kolkata',
  flags            jsonb not null default '{}'::jsonb,
  deleted_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table public.currencies (
  code     text primary key check (code ~ '^[A-Z]{3}$'),
  name     text not null,
  symbol   text not null,
  exponent smallint not null check (exponent between 0 and 3)
);

create table public.groups (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (char_length(btrim(name)) between 1 and 40),
  emoji             text not null default '🧾' check (char_length(emoji) <= 8),
  created_by        uuid not null references auth.users (id),
  -- One of the eight group colours (see docs/DESIGN.md). Stored as a key so
  -- the palette can be re-tuned in the client without a migration.
  color             text not null default 'mango'
                      check (color in ('mango','chilli','guava','tangerine',
                                       'nimbu','mint','sky','phalsa')),
  type              text not null default 'other'
                      check (type in ('trip','flat','dinner','other')),
  -- Idempotency: a double-tap or network retry returns the same group.
  client_request_id uuid not null,
  -- Settlement currency. Immutable once any expense/settlement exists
  -- (trigger + RPC both enforce this).
  currency          text not null default 'INR' references public.currencies (code),
  archived_at       timestamptz,
  wrapup_prompted_at timestamptz,
  wrapped_up_at     timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (created_by, client_request_id)
);

create table public.group_members (
  id           uuid primary key default gen_random_uuid(),
  group_id     uuid not null references public.groups (id) on delete cascade,
  -- Null = placeholder (added by name, no account yet). Set null on account
  -- deletion so the ledger row survives as "Deleted user" and can never be
  -- claimed (status is forced to 'removed' by the deletion flow).
  user_id      uuid references auth.users (id) on delete set null,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
  role         text not null default 'member' check (role in ('owner','member')),
  status       text not null default 'active' check (status in ('active','left','removed')),
  joined_at    timestamptz not null default now(),
  claimed_at   timestamptz,
  last_seen_at timestamptz
);
-- One membership row per account per group; placeholders are exempt.
create unique index group_members_group_user_key
  on public.group_members (group_id, user_id) where user_id is not null;
create index group_members_group_idx on public.group_members (group_id);
create index group_members_user_idx  on public.group_members (user_id);

create table public.categories (
  id        uuid primary key default gen_random_uuid(),
  key       text not null unique,
  name      text not null,
  emoji     text not null,
  sort_order smallint not null default 0
);

create table public.expenses (
  id                    uuid primary key default gen_random_uuid(),
  group_id              uuid not null references public.groups (id) on delete cascade,
  paid_by_member_id     uuid not null references public.group_members (id),
  -- Value in the group's currency. This is what balances use.
  amount_minor          bigint not null check (amount_minor > 0),
  original_amount_minor bigint not null check (original_amount_minor > 0),
  original_currency     text not null references public.currencies (code),
  fx_rate               numeric(30,14) not null check (fx_rate > 0),
  fx_rate_source        text not null default 'auto'
                          check (fx_rate_source in ('auto','manual','group_locked')),
  fx_rate_date          date,
  description           text not null check (char_length(btrim(description)) between 1 and 120),
  category_id           uuid references public.categories (id),
  expense_date          date not null default current_date,
  note                  text check (note is null or char_length(note) <= 500),
  split_method          text not null default 'equal'
                          check (split_method in ('equal','exact','percentage','shares')),
  created_by_member_id  uuid not null references public.group_members (id),
  version               int not null default 1 check (version >= 1),
  deleted_at            timestamptz,
  deleted_by_member_id  uuid references public.group_members (id),
  client_request_id     uuid not null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (group_id, client_request_id)
);
create index expenses_group_date_idx on public.expenses (group_id, expense_date desc, created_at desc);
create index expenses_payer_idx      on public.expenses (paid_by_member_id);
create index expenses_creator_idx    on public.expenses (created_by_member_id);
create index expenses_category_idx   on public.expenses (category_id);

create table public.expense_splits (
  expense_id  uuid not null references public.expenses (id) on delete cascade,
  member_id   uuid not null references public.group_members (id),
  -- Group currency. Sum per expense must equal expenses.amount_minor
  -- (enforced by the expense RPCs; there is no direct DML path).
  share_minor bigint not null check (share_minor >= 0),
  -- Basis points (percentage), share count (shares), entered original-currency
  -- minor units (exact); null for equal.
  weight      bigint check (weight is null or weight >= 0),
  primary key (expense_id, member_id)
);
create index expense_splits_member_idx on public.expense_splits (member_id);

create table public.settlements (
  id                    uuid primary key default gen_random_uuid(),
  group_id              uuid not null references public.groups (id) on delete cascade,
  from_member_id        uuid not null references public.group_members (id),
  to_member_id          uuid not null references public.group_members (id),
  amount_minor          bigint not null check (amount_minor > 0),
  original_amount_minor bigint not null check (original_amount_minor > 0),
  original_currency     text not null references public.currencies (code),
  fx_rate               numeric(30,14) not null check (fx_rate > 0),
  fx_rate_source        text not null default 'auto'
                          check (fx_rate_source in ('auto','manual','group_locked')),
  fx_rate_date          date,
  settled_on            date not null default current_date,
  method                text not null default 'upi'
                          check (method in ('upi','cash','bank','other')),
  note                  text check (note is null or char_length(note) <= 500),
  status                text not null default 'recorded'
                          check (status in ('recorded','voided')),
  recorded_by_member_id uuid not null references public.group_members (id),
  voided_by_member_id   uuid references public.group_members (id),
  void_reason           text check (void_reason is null or char_length(void_reason) <= 200),
  client_request_id     uuid not null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (from_member_id <> to_member_id),
  unique (group_id, client_request_id)
);
create index settlements_group_idx on public.settlements (group_id, settled_on desc);
create index settlements_from_idx  on public.settlements (from_member_id);
create index settlements_to_idx    on public.settlements (to_member_id);

-- USD-based market rates, one row per quote currency per day. Written only by
-- the server-only refresh module (secret key); clients read via get_fx_rate.
create table public.fx_rates (
  quote      text not null references public.currencies (code),
  rate       numeric(30,14) not null check (rate > 0), -- USD -> quote
  provider   text not null,
  rate_date  date not null,
  fetched_at timestamptz not null default now(),
  primary key (quote, rate_date)
);

-- Serialises/throttles provider refreshes (one at a time, max one success per
-- 24h, 30-minute back-off after a failure).
create table public.fx_refresh_state (
  provider        text primary key,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  locked_until    timestamptz
);

-- Locked "trip rates": every member converts a currency the same way.
-- Applies to new expenses only; existing rows never re-price.
create table public.group_fx_rates (
  group_id         uuid not null references public.groups (id) on delete cascade,
  currency         text not null references public.currencies (code),
  rate             numeric(30,14) not null check (rate > 0), -- currency -> group currency
  set_by_member_id uuid not null references public.group_members (id),
  set_at           timestamptz not null default now(),
  primary key (group_id, currency)
);

create table public.invitations (
  id                   uuid primary key default gen_random_uuid(),
  group_id             uuid not null references public.groups (id) on delete cascade,
  -- SHA-256 hex of a >=128-bit random token. The plaintext is returned once
  -- by create_invitation and never stored.
  token_hash           text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by_member_id uuid not null references public.group_members (id),
  expires_at           timestamptz not null default (now() + interval '7 days'),
  revoked_at           timestamptz,
  max_uses             int not null default 25 check (max_uses > 0),
  use_count            int not null default 0 check (use_count >= 0),
  created_at           timestamptz not null default now()
);
create index invitations_group_idx on public.invitations (group_id);

-- Append-only audit trail / activity feed. No client UPDATE or DELETE, ever.
create table public.activity_logs (
  id              uuid primary key default gen_random_uuid(),
  group_id        uuid not null references public.groups (id) on delete cascade,
  actor_member_id uuid references public.group_members (id),
  type            text not null,
  entity_type     text,
  entity_id       uuid,
  payload         jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);
create index activity_logs_group_idx on public.activity_logs (group_id, created_at desc);
create index activity_logs_actor_idx on public.activity_logs (actor_member_id);

-- Privacy-safe product analytics: fixed allow-list, no names/emails/amounts.
create table public.product_events (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (name in (
               'group_created','invite_shared','invite_opened','member_joined',
               'expense_created','settlement_recorded','group_type_selected',
               'placeholder_added','invite_accepted','wrapup_shared',
               'second_group_created','nudge_sent','install_prompt_shown',
               'install_accepted')),
  group_id   uuid references public.groups (id) on delete set null,
  user_id    uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index product_events_name_idx  on public.product_events (name, created_at desc);
create index product_events_group_idx on public.product_events (group_id);
create index product_events_user_idx  on public.product_events (user_id, created_at desc);

create index groups_created_by_idx on public.groups (created_by);
create index profiles_default_currency_idx on public.profiles (default_currency);

-- ===========================================================================
-- Seed data
-- ===========================================================================

insert into public.currencies (code, name, symbol, exponent) values
  ('INR','Indian rupee','₹',2),
  ('USD','US dollar','$',2),
  ('EUR','Euro','€',2),
  ('GBP','British pound','£',2),
  ('AED','UAE dirham','د.إ',2),
  ('SGD','Singapore dollar','S$',2),
  ('THB','Thai baht','฿',2),
  ('IDR','Indonesian rupiah','Rp',2),
  ('MYR','Malaysian ringgit','RM',2),
  ('JPY','Japanese yen','¥',0),
  ('KWD','Kuwaiti dinar','د.ك',3),
  ('LKR','Sri Lankan rupee','Rs',2),
  ('NPR','Nepalese rupee','Rs',2),
  ('VND','Vietnamese dong','₫',0),
  ('AUD','Australian dollar','A$',2),
  ('CAD','Canadian dollar','C$',2),
  ('CHF','Swiss franc','CHF',2),
  ('CNY','Chinese yuan','¥',2),
  ('HKD','Hong Kong dollar','HK$',2),
  ('KRW','South Korean won','₩',0),
  ('NZD','New Zealand dollar','NZ$',2),
  ('SAR','Saudi riyal','ر.س',2),
  ('QAR','Qatari riyal','ر.ق',2),
  ('BDT','Bangladeshi taka','৳',2),
  ('PKR','Pakistani rupee','Rs',2),
  ('MVR','Maldivian rufiyaa','Rf',2),
  ('ZAR','South African rand','R',2),
  ('BRL','Brazilian real','R$',2),
  ('MXN','Mexican peso','Mex$',2),
  ('TRY','Turkish lira','₺',2),
  ('PLN','Polish zloty','zł',2),
  ('SEK','Swedish krona','kr',2),
  ('NOK','Norwegian krone','kr',2),
  ('DKK','Danish krone','kr',2),
  ('PHP','Philippine peso','₱',2),
  ('TWD','New Taiwan dollar','NT$',2),
  ('OMR','Omani rial','ر.ع.',3),
  ('BHD','Bahraini dinar','د.ب',3)
on conflict (code) do nothing;

insert into public.categories (key, name, emoji, sort_order) values
  ('food','Food','🍕',1),
  ('travel','Travel','🚕',2),
  ('stay','Stay','🏨',3),
  ('groceries','Groceries','🛒',4),
  ('rent','Rent','🏠',5),
  ('utilities','Utilities','💡',6),
  ('fun','Fun','🎉',7),
  ('other','Other','🧾',8)
on conflict (key) do nothing;

-- ===========================================================================
-- Triggers
-- ===========================================================================

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_touch  before update on public.profiles
  for each row execute function public.touch_updated_at();
create trigger groups_touch    before update on public.groups
  for each row execute function public.touch_updated_at();
create trigger expenses_touch  before update on public.expenses
  for each row execute function public.touch_updated_at();
create trigger settlements_touch before update on public.settlements
  for each row execute function public.touch_updated_at();

-- Create the profile row when an auth user signs up (Google or email OTP).
-- Display name is prefilled from provider metadata or the email prefix; the
-- client captures the device timezone on first sign-in via update_profile.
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
    coalesce(
      nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
      split_part(coalesce(new.email, ''), '@', 1),
      ''
    )
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- A group's settlement currency is immutable once money has been recorded.
-- Changing it would mean re-pricing the ledger, which v1 does not do.
create or replace function public.guard_group_currency()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.currency is distinct from old.currency then
    if exists (select 1 from public.expenses e where e.group_id = old.id)
       or exists (select 1 from public.settlements s where s.group_id = old.id) then
      raise exception 'group currency cannot change after the first expense or settlement'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

create trigger groups_currency_guard
  before update of currency on public.groups
  for each row execute function public.guard_group_currency();

-- ===========================================================================
-- Internal helpers (not callable by clients)
-- ===========================================================================

-- SECURITY DEFINER so RLS policies can use it without recursing into
-- group_members' own policy. Only active members grant access.
create or replace function public.is_group_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members gm
    where gm.group_id = p_group_id
      and gm.user_id = (select auth.uid())
      and gm.status = 'active'
  );
$$;

-- The caller's active member row in a group, or an exception. Every mutating
-- RPC starts here; identity always comes from auth.uid(), never a parameter.
create or replace function public.require_member(p_group_id uuid)
returns public.group_members
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member public.group_members;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = 'insufficient_privilege';
  end if;
  select gm.* into v_member
  from public.group_members gm
  where gm.group_id = p_group_id
    and gm.user_id = (select auth.uid())
    and gm.status = 'active';
  if not found then
    raise exception 'not a member of this group' using errcode = 'insufficient_privilege';
  end if;
  return v_member;
end;
$$;

create or replace function public.log_activity(
  p_group_id uuid,
  p_actor_member_id uuid,
  p_type text,
  p_entity_type text,
  p_entity_id uuid,
  p_payload jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.activity_logs (group_id, actor_member_id, type, entity_type, entity_id, payload)
  values (p_group_id, p_actor_member_id, p_type, p_entity_type, p_entity_id, coalesce(p_payload, '{}'::jsonb));
$$;

-- Deterministic conversion, shared with src/lib/money (same fixtures).
-- converted = floor(original_minor * rate * 10^(ge - oe) + 0.5), exact numeric.
create or replace function public.convert_minor(
  p_original_minor bigint,
  p_rate numeric,
  p_group_exponent int,
  p_original_exponent int
)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select floor(
    p_original_minor::numeric * p_rate
      * power(10::numeric, (p_group_exponent - p_original_exponent)::numeric)
    + 0.5
  )::bigint;
$$;

-- Sanity bounds for any client-supplied rate. Catches typos like 2265 for
-- 22.65 in the common cases without blocking real currencies (VND-scale
-- rates are tiny, KWD-scale rates are large, both are inside this range).
create or replace function public.assert_rate_sane(p_rate numeric)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_rate is null or p_rate <= 0 or p_rate < 0.0000000001 or p_rate > 10000000 then
    raise exception 'exchange rate is out of range' using errcode = 'check_violation';
  end if;
end;
$$;

-- Validates a currency conversion claim and returns the group-currency amount.
-- The client computes the same value for its preview; the RPC recomputes and
-- requires an exact match so a buggy or tampered client cannot write a wrong
-- ledger amount.
create or replace function public.validate_conversion(
  p_group_id uuid,
  p_original_minor bigint,
  p_original_currency text,
  p_rate numeric,
  p_claimed_minor bigint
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
  if p_original_currency = v_group_currency and p_rate <> 1 then
    raise exception 'rate must be exactly 1 for the group currency'
      using errcode = 'check_violation';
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
-- Balances
-- ===========================================================================
-- Net per member = paid - assigned shares + settlements paid - settlements
-- received. Positive = is owed, negative = owes. Deleted expenses and voided
-- settlements are excluded. Nets in a group always sum to zero.
-- Includes former members (left/removed) who still have a balance.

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
  select gm.id,
         coalesce(paid.total, 0) - coalesce(shares.total, 0)
           + coalesce(sent.total, 0) - coalesce(received.total, 0)
  from public.group_members gm
  left join (
    select e.paid_by_member_id as mid, sum(e.amount_minor) as total
    from public.expenses e
    where e.group_id = p_group_id and e.deleted_at is null
    group by e.paid_by_member_id
  ) paid on paid.mid = gm.id
  left join (
    select es.member_id as mid, sum(es.share_minor) as total
    from public.expense_splits es
    join public.expenses e on e.id = es.expense_id
    where e.group_id = p_group_id and e.deleted_at is null
    group by es.member_id
  ) shares on shares.mid = gm.id
  left join (
    select s.from_member_id as mid, sum(s.amount_minor) as total
    from public.settlements s
    where s.group_id = p_group_id and s.status = 'recorded'
    group by s.from_member_id
  ) sent on sent.mid = gm.id
  left join (
    select s.to_member_id as mid, sum(s.amount_minor) as total
    from public.settlements s
    where s.group_id = p_group_id and s.status = 'recorded'
    group by s.to_member_id
  ) received on received.mid = gm.id
  where gm.group_id = p_group_id;
end;
$$;

-- Raw pairwise debts (informational; not the settlement plan). For each
-- expense, every participant other than the payer owes the payer their share;
-- recorded settlements reduce the matching pair. One row per unordered pair
-- with a non-zero net: debtor owes creditor amount_minor.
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
    -- participant -> payer
    select es.member_id as from_id, e.paid_by_member_id as to_id,
           es.share_minor as amount
    from public.expense_splits es
    join public.expenses e on e.id = es.expense_id
    where e.group_id = p_group_id and e.deleted_at is null
      and es.member_id <> e.paid_by_member_id and es.share_minor > 0
    union all
    -- a recorded settlement cancels debt in the opposite direction
    select s.to_member_id as from_id, s.from_member_id as to_id,
           s.amount_minor as amount
    from public.settlements s
    where s.group_id = p_group_id and s.status = 'recorded'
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
-- Row level security
-- ===========================================================================
-- Reads: members see their own groups' data. Writes: none directly; the RPCs
-- below are the only path (revokes at the end of this section).

alter table public.profiles       enable row level security;
alter table public.groups         enable row level security;
alter table public.group_members  enable row level security;
alter table public.categories     enable row level security;
alter table public.expenses       enable row level security;
alter table public.expense_splits enable row level security;
alter table public.settlements    enable row level security;
alter table public.currencies     enable row level security;
alter table public.fx_rates       enable row level security;
alter table public.fx_refresh_state enable row level security;
alter table public.group_fx_rates enable row level security;
alter table public.invitations    enable row level security;
alter table public.activity_logs  enable row level security;
alter table public.product_events enable row level security;

-- Profiles: self, plus anyone you share an active group with (that is what
-- makes a groupmate's UPI ID visible, and nobody else's).
create policy profiles_select on public.profiles
  for select to authenticated
  using (
    id = (select auth.uid())
    or exists (
      select 1
      from public.group_members mine
      join public.group_members theirs on theirs.group_id = mine.group_id
      where mine.user_id = (select auth.uid())
        and mine.status = 'active'
        and theirs.user_id = public.profiles.id
        and theirs.status = 'active'
    )
  );

create policy groups_select on public.groups
  for select to authenticated
  using (public.is_group_member(id));

create policy group_members_select on public.group_members
  for select to authenticated
  using (public.is_group_member(group_id));

create policy expenses_select on public.expenses
  for select to authenticated
  using (public.is_group_member(group_id));

create policy expense_splits_select on public.expense_splits
  for select to authenticated
  using (exists (
    select 1 from public.expenses e
    where e.id = expense_splits.expense_id
      and public.is_group_member(e.group_id)
  ));

create policy settlements_select on public.settlements
  for select to authenticated
  using (public.is_group_member(group_id));

create policy group_fx_rates_select on public.group_fx_rates
  for select to authenticated
  using (public.is_group_member(group_id));

-- Invite rows (hashes only) are visible to members so the owner can see and
-- revoke active links. The plaintext token is never stored.
create policy invitations_select on public.invitations
  for select to authenticated
  using (public.is_group_member(group_id));

create policy activity_logs_select on public.activity_logs
  for select to authenticated
  using (public.is_group_member(group_id));

-- Reference data is readable by anyone signed in. fx_rates is read through
-- get_fx_rate in the app; direct select is harmless (public market data) but
-- kept authenticated-only.
create policy currencies_select on public.currencies
  for select to authenticated using (true);
create policy categories_select on public.categories
  for select to authenticated using (true);
create policy fx_rates_select on public.fx_rates
  for select to authenticated using (true);

-- fx_refresh_state and product_events: no client policies at all. RLS with no
-- policy means no client access; the server-only modules use the secret key.

-- Close every ledger/membership table to direct client writes.
revoke insert, update, delete on
  public.profiles, public.groups, public.group_members, public.categories,
  public.expenses, public.expense_splits, public.settlements,
  public.currencies, public.fx_rates, public.fx_refresh_state,
  public.group_fx_rates, public.invitations, public.activity_logs,
  public.product_events
from anon, authenticated;

-- ===========================================================================
-- RPCs — groups, profile, invitations, membership
-- ===========================================================================
-- Every function: SECURITY DEFINER, search_path = '', schema-qualified,
-- caller derived from auth.uid(), EXECUTE revoked from public/anon and
-- granted to authenticated only (get_invitation_preview is the exception).
-- Functions that read-then-write lock the rows they depend on.

create or replace function public.create_group(
  p_name text,
  p_emoji text,
  p_color text,
  p_type text,
  p_currency text,
  p_client_request_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_group_id uuid;
  v_member_id uuid;
  v_display_name text;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = 'insufficient_privilege';
  end if;
  if p_client_request_id is null then
    raise exception 'client_request_id is required' using errcode = 'check_violation';
  end if;

  -- Idempotent retry: same creator + request id returns the same group.
  select g.id into v_group_id
  from public.groups g
  where g.created_by = v_uid and g.client_request_id = p_client_request_id;
  if v_group_id is not null then
    return v_group_id;
  end if;

  select p.display_name into v_display_name from public.profiles p where p.id = v_uid;

  insert into public.groups (name, emoji, created_by, color, type, currency, client_request_id)
  values (
    btrim(p_name),
    coalesce(nullif(btrim(p_emoji), ''), '🧾'),
    v_uid,
    coalesce(p_color, 'mango'),
    coalesce(p_type, 'other'),
    coalesce(p_currency, 'INR'),
    p_client_request_id
  )
  on conflict (created_by, client_request_id) do nothing
  returning id into v_group_id;

  if v_group_id is null then
    -- Lost a concurrent race with the same request id.
    select g.id into v_group_id
    from public.groups g
    where g.created_by = v_uid and g.client_request_id = p_client_request_id;
    return v_group_id;
  end if;

  insert into public.group_members (group_id, user_id, display_name, role, status)
  values (v_group_id, v_uid, coalesce(nullif(btrim(v_display_name), ''), 'You'), 'owner', 'active')
  returning id into v_member_id;

  perform public.log_activity(v_group_id, v_member_id, 'group_created', 'group', v_group_id,
    jsonb_build_object('name', btrim(p_name), 'type', coalesce(p_type, 'other')));
  return v_group_id;
end;
$$;

create or replace function public.update_group(
  p_group_id uuid,
  p_name text default null,
  p_emoji text default null,
  p_color text default null,
  p_currency text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.group_members;
  v_group public.groups;
begin
  v_member := public.require_member(p_group_id);
  if v_member.role <> 'owner' then
    raise exception 'only the owner can change group settings'
      using errcode = 'insufficient_privilege';
  end if;
  -- Lock so a first expense cannot slip in while the currency changes.
  select g.* into v_group from public.groups g where g.id = p_group_id for update;
  if v_group.archived_at is not null then
    raise exception 'this group is archived' using errcode = 'check_violation';
  end if;
  if p_currency is not null and p_currency <> v_group.currency then
    if exists (select 1 from public.expenses e where e.group_id = p_group_id)
       or exists (select 1 from public.settlements s where s.group_id = p_group_id) then
      raise exception 'group currency cannot change after the first expense or settlement'
        using errcode = 'check_violation';
    end if;
  end if;
  update public.groups g set
    name = coalesce(nullif(btrim(p_name), ''), g.name),
    emoji = coalesce(nullif(btrim(p_emoji), ''), g.emoji),
    color = coalesce(p_color, g.color),
    currency = coalesce(p_currency, g.currency)
  where g.id = p_group_id;
  perform public.log_activity(p_group_id, v_member.id, 'group_updated', 'group', p_group_id, '{}'::jsonb);
end;
$$;

create or replace function public.archive_group(p_group_id uuid, p_archive boolean default true)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.group_members;
begin
  v_member := public.require_member(p_group_id);
  if v_member.role <> 'owner' then
    raise exception 'only the owner can archive the group'
      using errcode = 'insufficient_privilege';
  end if;
  update public.groups g
  set archived_at = case when p_archive then now() else null end
  where g.id = p_group_id;
  perform public.log_activity(p_group_id, v_member.id,
    case when p_archive then 'group_archived' else 'group_unarchived' end,
    'group', p_group_id, '{}'::jsonb);
end;
$$;

-- The only way a user changes their own profile. Null means "leave as is";
-- pass an empty string to clear upi_id / avatar fields.
create or replace function public.update_profile(
  p_display_name text default null,
  p_avatar_emoji text default null,
  p_avatar_color text default null,
  p_upi_id text default null,
  p_default_currency text default null,
  p_timezone text default null,
  p_flags jsonb default null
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
    default_currency = coalesce(p_default_currency, p.default_currency),
    timezone = coalesce(nullif(btrim(p_timezone), ''), p.timezone),
    flags = case when p_flags is null then p.flags else p.flags || p_flags end
  where p.id = v_uid and p.deleted_at is null;
  if not found then
    raise exception 'profile not found' using errcode = 'no_data_found';
  end if;
end;
$$;

-- Allow-listed, amount-free analytics. Rate-limited per user as a cheap
-- abuse guard (the table check constraint enforces the allow-list too).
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

-- Fresh link every time. Returns the plaintext token once; only its SHA-256
-- hash is stored, so old links can never be re-displayed.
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
  if exists (select 1 from public.groups g where g.id = p_group_id and g.archived_at is not null) then
    raise exception 'this group is archived' using errcode = 'check_violation';
  end if;
  -- 192 bits of randomness, URL-safe base64 without padding.
  v_token := replace(replace(replace(
    encode(extensions.gen_random_bytes(24), 'base64'), '+', '-'), '/', '_'), '=', '');
  insert into public.invitations (group_id, token_hash, created_by_member_id)
  values (
    p_group_id,
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    v_member.id
  );
  perform public.log_activity(p_group_id, v_member.id, 'invite_created', 'invitation', null, '{}'::jsonb);
  return v_token;
end;
$$;

create or replace function public.revoke_invitations(p_group_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.group_members;
  v_count int;
begin
  v_member := public.require_member(p_group_id);
  if v_member.role <> 'owner' then
    raise exception 'only the owner can revoke invite links'
      using errcode = 'insufficient_privilege';
  end if;
  update public.invitations i
  set revoked_at = now()
  where i.group_id = p_group_id and i.revoked_at is null and i.expires_at > now();
  get diagnostics v_count = row_count;
  perform public.log_activity(p_group_id, v_member.id, 'invites_revoked', 'invitation', null,
    jsonb_build_object('count', v_count));
  return v_count;
end;
$$;

-- Public preview for /join/[token], callable before sign-in. Returns the
-- minimum needed to render the page; an invalid/expired/revoked/exhausted
-- token returns no row, without revealing whether the group exists.
-- Throttling is defence in depth (tokens are unguessable): enforce per-IP
-- limits at the platform firewall; see docs/SECURITY.md.
create or replace function public.get_invitation_preview(p_token text)
returns table (
  group_id uuid,
  group_name text,
  group_emoji text,
  group_color text,
  inviter_name text,
  member_count int
)
language sql
stable
security definer
set search_path = ''
as $$
  select g.id, g.name, g.emoji, g.color,
         coalesce(nullif(btrim(p.display_name), ''), creator.display_name),
         (select count(*)::int from public.group_members gm
          where gm.group_id = g.id and gm.status = 'active')
  from public.invitations i
  join public.groups g on g.id = i.group_id
  join public.group_members creator on creator.id = i.created_by_member_id
  left join public.profiles p on p.id = creator.user_id
  where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and i.revoked_at is null
    and i.expires_at > now()
    and i.use_count < i.max_uses
    and g.archived_at is null;
$$;

-- Join a group from an invite link. Idempotent for existing members.
-- p_claim_member_id optionally claims a placeholder (user_id null, active)
-- so its history becomes the joiner's. A returning former member's row is
-- reactivated rather than duplicated.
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
  if found and v_existing.status = 'active' then
    return v_invite.group_id;
  end if;

  select p.display_name into v_display_name from public.profiles p where p.id = v_uid;

  if p_claim_member_id is not null then
    if found then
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
  elsif found then
    -- Returning former member: reactivate the existing row.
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

create or replace function public.add_placeholder_member(p_group_id uuid, p_display_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.group_members;
  v_id uuid;
begin
  v_member := public.require_member(p_group_id);
  if exists (select 1 from public.groups g where g.id = p_group_id and g.archived_at is not null) then
    raise exception 'this group is archived' using errcode = 'check_violation';
  end if;
  insert into public.group_members (group_id, user_id, display_name, role, status)
  values (p_group_id, null, btrim(p_display_name), 'member', 'active')
  returning id into v_id;
  perform public.log_activity(p_group_id, v_member.id, 'placeholder_added', 'group_member', v_id,
    jsonb_build_object('display_name', btrim(p_display_name)));
  return v_id;
end;
$$;

-- Rename a placeholder (any active member) or yourself. Account members are
-- shown by their profile name, so renaming them here only updates the label
-- kept for if they later leave or delete their account.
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

-- Owner only. Allowed with a non-zero balance: the debt stays on the books,
-- the member loses access, and any active member can still record a
-- settlement for them. The UI confirmation must say so.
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

-- Leave only at a zero balance; the owner must transfer ownership first.
create or replace function public.leave_group(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.group_members;
  v_net bigint;
begin
  v_member := public.require_member(p_group_id);
  -- Lock the member row so a concurrent expense cannot change the balance
  -- between the check and the update.
  perform 1 from public.group_members gm where gm.id = v_member.id for update;
  if v_member.role = 'owner' then
    raise exception 'transfer ownership before leaving' using errcode = 'check_violation';
  end if;
  select b.net_minor into v_net
  from public.group_balances(p_group_id) b
  where b.member_id = v_member.id;
  if coalesce(v_net, 0) <> 0 then
    raise exception 'settle your balance before leaving' using errcode = 'check_violation';
  end if;
  update public.group_members gm set status = 'left' where gm.id = v_member.id;
  perform public.log_activity(p_group_id, v_member.id, 'member_left',
    'group_member', v_member.id, '{}'::jsonb);
end;
$$;

create or replace function public.transfer_ownership(p_group_id uuid, p_new_owner_member_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.group_members;
  v_target public.group_members;
begin
  v_caller := public.require_member(p_group_id);
  if v_caller.role <> 'owner' then
    raise exception 'only the owner can transfer ownership'
      using errcode = 'insufficient_privilege';
  end if;
  select gm.* into v_target
  from public.group_members gm
  where gm.id = p_new_owner_member_id and gm.group_id = p_group_id
  for update;
  if not found or v_target.status <> 'active' or v_target.user_id is null then
    raise exception 'the new owner must be an active member with an account'
      using errcode = 'check_violation';
  end if;
  update public.group_members gm set role = 'member' where gm.id = v_caller.id;
  update public.group_members gm set role = 'owner' where gm.id = v_target.id;
  perform public.log_activity(p_group_id, v_caller.id, 'ownership_transferred',
    'group_member', v_target.id, '{}'::jsonb);
end;
$$;

-- Owner only. Folds a placeholder's (or former member's) history into another
-- member row, for when someone joined as a new person instead of claiming.
-- The source row is removed; the target keeps its identity and role.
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
-- RPCs — expenses
-- ===========================================================================
-- The split algorithm lives in src/lib/money (one implementation, property
-- tested). These RPCs enforce the invariants around it: active members only,
-- shares sum to the total exactly, weights are consistent with the method,
-- and the converted amount matches the rate to the minor unit.
--
-- p_splits: jsonb array of {"member_id": uuid, "share_minor": bigint,
-- "weight": bigint|null}. For percentage, weight is basis points and must
-- total 10000; for shares, positive integers (max 1000 each); for exact,
-- the entered original-currency minor units.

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
  v_bad int;
begin
  if p_splits is null or jsonb_typeof(p_splits) <> 'array'
     or jsonb_array_length(p_splits) = 0 then
    raise exception 'an expense needs at least one participant'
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

  -- Every participant is an active member of this group, listed once.
  select count(*) into v_bad
  from jsonb_array_elements(p_splits) s
  where not exists (
    select 1 from public.group_members gm
    where gm.id = (s ->> 'member_id')::uuid
      and gm.group_id = p_group_id
      and gm.status = 'active'
  ) or (s ->> 'share_minor')::bigint < 0;
  if v_bad > 0 then
    raise exception 'every participant must be an active member of this group'
      using errcode = 'check_violation';
  end if;
  if (select count(distinct s ->> 'member_id') from jsonb_array_elements(p_splits) s) <> v_count then
    raise exception 'a participant is listed twice' using errcode = 'check_violation';
  end if;

  if p_split_method = 'percentage' and v_weight_sum <> 10000 then
    raise exception 'percentages must add up to 100' using errcode = 'check_violation';
  end if;
  if p_split_method = 'shares' then
    select count(*) into v_bad
    from jsonb_array_elements(p_splits) s
    where coalesce((s ->> 'weight')::bigint, 0) < 1
       or (s ->> 'weight')::bigint > 1000;
    if v_bad > 0 then
      raise exception 'shares must be whole numbers between 1 and 1000'
        using errcode = 'check_violation';
    end if;
  end if;
end;
$$;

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
begin
  v_caller := public.require_member(p_group_id);
  if exists (select 1 from public.groups g where g.id = p_group_id and g.archived_at is not null) then
    raise exception 'this group is archived' using errcode = 'check_violation';
  end if;
  if p_client_request_id is null then
    raise exception 'client_request_id is required' using errcode = 'check_violation';
  end if;

  -- Idempotent retry.
  select e.id into v_expense_id
  from public.expenses e
  where e.group_id = p_group_id and e.client_request_id = p_client_request_id;
  if v_expense_id is not null then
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
    p_original_currency, p_fx_rate, p_amount_minor);
  perform public.validate_splits(p_group_id, p_split_method, p_amount_minor, p_splits);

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
    select e.id into v_expense_id
    from public.expenses e
    where e.group_id = p_group_id and e.client_request_id = p_client_request_id;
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

-- Full replacement of the editable fields, guarded by optimistic concurrency.
-- The stored FX rate is kept unless the caller sends a new one (currency
-- change or "update rate" in the UI); either way conversion is re-validated.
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
  perform public.validate_conversion(v_expense.group_id, p_original_amount_minor,
    p_original_currency, p_fx_rate, p_amount_minor);
  perform public.validate_splits(v_expense.group_id, p_split_method, p_amount_minor, p_splits);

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

-- Soft delete. The UI offers an undo toast; restore_expense is the undo.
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
-- RPCs — settlements
-- ===========================================================================
-- Tabsy records payments; it never moves money and never claims a payment
-- succeeded. The payer (or receiver, e.g. for cash) records it, balances
-- update immediately, and the receiver can void it with a reason.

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
begin
  v_caller := public.require_member(p_group_id);
  if exists (select 1 from public.groups g where g.id = p_group_id and g.archived_at is not null) then
    raise exception 'this group is archived' using errcode = 'check_violation';
  end if;
  if p_client_request_id is null then
    raise exception 'client_request_id is required' using errcode = 'check_violation';
  end if;
  select s.id into v_settlement_id
  from public.settlements s
  where s.group_id = p_group_id and s.client_request_id = p_client_request_id;
  if v_settlement_id is not null then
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
    p_original_currency, p_fx_rate, p_amount_minor);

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
    select s.id into v_settlement_id
    from public.settlements s
    where s.group_id = p_group_id and s.client_request_id = p_client_request_id;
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
-- RPCs — FX rates
-- ===========================================================================

-- Cross rate from USD-based storage: rate(A -> B) = rate(USD -> B) / rate(USD -> A).
-- Uses the rate for p_on_date when present, else the latest available.
-- Returns no row when either side is missing (the UI then asks for a manual
-- rate). Read-only; clients can never write fx_rates.
create or replace function public.get_fx_rate(
  p_from_currency text,
  p_to_currency text,
  p_on_date date default null
)
returns table (rate numeric, rate_date date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from_rate numeric;
  v_from_date date;
  v_to_rate numeric;
  v_to_date date;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = 'insufficient_privilege';
  end if;
  if p_from_currency = p_to_currency then
    return query select 1::numeric, coalesce(p_on_date, current_date);
    return;
  end if;
  if p_from_currency = 'USD' then
    v_from_rate := 1; v_from_date := coalesce(p_on_date, current_date);
  else
    select r.rate, r.rate_date into v_from_rate, v_from_date
    from public.fx_rates r
    where r.quote = p_from_currency
      and (p_on_date is null or r.rate_date <= p_on_date)
    order by r.rate_date desc
    limit 1;
  end if;
  if p_to_currency = 'USD' then
    v_to_rate := 1; v_to_date := coalesce(p_on_date, current_date);
  else
    select r.rate, r.rate_date into v_to_rate, v_to_date
    from public.fx_rates r
    where r.quote = p_to_currency
      and (p_on_date is null or r.rate_date <= p_on_date)
    order by r.rate_date desc
    limit 1;
  end if;
  if v_from_rate is null or v_to_rate is null then
    return;
  end if;
  return query select (v_to_rate / v_from_rate)::numeric(30,14),
                      least(v_from_date, v_to_date);
end;
$$;

-- Locked trip rate: any active member can set one (it is offered right after
-- entering a manual rate); the owner can clear it. Applies to new expenses
-- only.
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
-- Internal helpers: no client execution at all.
revoke execute on function
  public.require_member(uuid),
  public.log_activity(uuid, uuid, text, text, uuid, jsonb),
  public.convert_minor(bigint, numeric, int, int),
  public.assert_rate_sane(numeric),
  public.validate_conversion(uuid, bigint, text, numeric, bigint),
  public.validate_splits(uuid, text, bigint, jsonb),
  public.handle_new_user(),
  public.guard_group_currency(),
  public.touch_updated_at()
from public, anon, authenticated;

-- is_group_member is used inside RLS policies, so authenticated needs it.
revoke execute on function public.is_group_member(uuid) from public, anon;
grant execute on function public.is_group_member(uuid) to authenticated;

revoke execute on function
  public.group_balances(uuid),
  public.group_pair_debts(uuid),
  public.create_group(text, text, text, text, text, uuid),
  public.update_group(uuid, text, text, text, text),
  public.archive_group(uuid, boolean),
  public.update_profile(text, text, text, text, text, text, jsonb),
  public.record_event(text, uuid),
  public.create_invitation(uuid),
  public.revoke_invitations(uuid),
  public.accept_invitation(text, uuid),
  public.add_placeholder_member(uuid, text),
  public.rename_member(uuid, text),
  public.remove_member(uuid),
  public.leave_group(uuid),
  public.transfer_ownership(uuid, uuid),
  public.merge_members(uuid, uuid),
  public.create_expense(uuid, uuid, bigint, bigint, text, numeric, text, date, text, uuid, date, text, text, jsonb, uuid),
  public.update_expense(uuid, int, uuid, bigint, bigint, text, numeric, text, date, text, uuid, date, text, text, jsonb),
  public.delete_expense(uuid),
  public.restore_expense(uuid),
  public.record_settlement(uuid, uuid, uuid, bigint, bigint, text, numeric, text, date, date, text, text, uuid),
  public.void_settlement(uuid, text),
  public.set_group_locked_rate(uuid, text, numeric),
  public.clear_group_locked_rate(uuid, text),
  public.get_fx_rate(text, text, date)
from public, anon;

grant execute on function
  public.group_balances(uuid),
  public.group_pair_debts(uuid),
  public.create_group(text, text, text, text, text, uuid),
  public.update_group(uuid, text, text, text, text),
  public.archive_group(uuid, boolean),
  public.update_profile(text, text, text, text, text, text, jsonb),
  public.record_event(text, uuid),
  public.create_invitation(uuid),
  public.revoke_invitations(uuid),
  public.accept_invitation(text, uuid),
  public.add_placeholder_member(uuid, text),
  public.rename_member(uuid, text),
  public.remove_member(uuid),
  public.leave_group(uuid),
  public.transfer_ownership(uuid, uuid),
  public.merge_members(uuid, uuid),
  public.create_expense(uuid, uuid, bigint, bigint, text, numeric, text, date, text, uuid, date, text, text, jsonb, uuid),
  public.update_expense(uuid, int, uuid, bigint, bigint, text, numeric, text, date, text, uuid, date, text, text, jsonb),
  public.delete_expense(uuid),
  public.restore_expense(uuid),
  public.record_settlement(uuid, uuid, uuid, bigint, bigint, text, numeric, text, date, date, text, text, uuid),
  public.void_settlement(uuid, text),
  public.set_group_locked_rate(uuid, text, numeric),
  public.clear_group_locked_rate(uuid, text),
  public.get_fx_rate(text, text, date)
to authenticated;

-- The one anonymous entry point: minimal invite preview for /join/[token].
revoke execute on function public.get_invitation_preview(text) from public;
grant execute on function public.get_invitation_preview(text) to anon, authenticated;
