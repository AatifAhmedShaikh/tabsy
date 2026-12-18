-- Tabsy product metrics
-- ---------------------------------------------------------------------------
-- Run these in the Supabase SQL editor (service role) or psql against the
-- project database. They read product_events, groups, group_members,
-- expenses, settlements and invitations. No names, emails or amounts leave
-- these queries; everything is counts, rates and medians.
--
-- North star: weekly active groups — groups with at least one expense or
-- settlement in the week. See docs/METRICS.md for definitions.

-- 1. Weekly active groups (north star), last 12 weeks -----------------------
with activity as (
  select group_id, created_at from public.expenses where deleted_at is null
  union all
  select group_id, created_at from public.settlements where status = 'recorded'
)
select date_trunc('week', created_at)::date as week_start,
       count(distinct group_id) as weekly_active_groups,
       count(*) as ledger_events
from activity
where created_at >= now() - interval '12 weeks'
group by 1
order by 1;

-- 2. Activation: % of new groups that reach a second member ----------------
-- A "second member" is any member row beyond the creator, placeholder or
-- account. Reported per creation week for groups at least 7 days old, so
-- recent groups are not unfairly counted as failures.
select date_trunc('week', g.created_at)::date as cohort_week,
       count(*) as groups_created,
       count(*) filter (where member_counts.n >= 2) as reached_second_member,
       round(100.0 * count(*) filter (where member_counts.n >= 2) / count(*), 1)
         as pct_second_member
from public.groups g
join lateral (
  select count(*) as n from public.group_members gm where gm.group_id = g.id
) member_counts on true
where g.created_at < now() - interval '7 days'
group by 1
order by 1;

-- 3. Activation: % of groups with a first expense within 24 hours ----------
select date_trunc('week', g.created_at)::date as cohort_week,
       count(*) as groups_created,
       count(*) filter (
         where first_expense.created_at <= g.created_at + interval '24 hours'
       ) as expense_within_24h,
       round(100.0 * count(*) filter (
         where first_expense.created_at <= g.created_at + interval '24 hours'
       ) / count(*), 1) as pct_expense_within_24h
from public.groups g
left join lateral (
  select min(e.created_at) as created_at
  from public.expenses e
  where e.group_id = g.id and e.deleted_at is null
) first_expense on true
where g.created_at < now() - interval '7 days'
group by 1
order by 1;

-- 4. Fully activated groups (>= 2 members and >= 1 expense within 24h) -----
select count(*) as groups_created,
       count(*) filter (
         where member_counts.n >= 2
           and first_expense.created_at <= g.created_at + interval '24 hours'
       ) as activated,
       round(100.0 * count(*) filter (
         where member_counts.n >= 2
           and first_expense.created_at <= g.created_at + interval '24 hours'
       ) / nullif(count(*), 0), 1) as pct_activated
from public.groups g
join lateral (
  select count(*) as n from public.group_members gm where gm.group_id = g.id
) member_counts on true
left join lateral (
  select min(e.created_at) as created_at
  from public.expenses e
  where e.group_id = g.id and e.deleted_at is null
) first_expense on true
where g.created_at < now() - interval '7 days';

-- 5. Invitation funnel ------------------------------------------------------
-- Links created, total joins through links (use_count), and the event-based
-- funnel. K-factor approximation: joins through invites per group created.
select
  (select count(*) from public.invitations) as invite_links_created,
  (select coalesce(sum(use_count), 0) from public.invitations) as joins_via_invite,
  (select count(*) from public.groups) as groups_created,
  round(
    (select coalesce(sum(use_count), 0)::numeric from public.invitations)
    / nullif((select count(*) from public.groups), 0), 2
  ) as joins_per_group,
  (select count(*) from public.product_events where name = 'invite_shared') as invite_shared_events,
  (select count(*) from public.product_events where name = 'invite_opened') as invite_opened_events,
  (select count(*) from public.product_events where name = 'invite_accepted') as invite_accepted_events;

-- 6. Median time from expense to settlement --------------------------------
-- Approximation: for each recorded settlement, days since the most recent
-- expense in the same group before it. There is no per-expense settlement
-- link in the model, so treat this as a group-level settling speed signal,
-- not an exact per-debt measure.
select percentile_cont(0.5) within group (
         order by extract(epoch from (s.created_at - prev_expense.created_at)) / 86400.0
       ) as median_days_expense_to_settlement,
       count(*) as settlements_measured
from public.settlements s
join lateral (
  select max(e.created_at) as created_at
  from public.expenses e
  where e.group_id = s.group_id
    and e.deleted_at is null
    and e.created_at <= s.created_at
) prev_expense on prev_expense.created_at is not null
where s.status = 'recorded';

-- 7. Debts settled within 7 / 30 days (group level) -------------------------
-- Share of groups whose balances returned to all-zero within 7 and 30 days
-- of their last expense. Computed from the wrap-up definition: days from
-- last expense to the settlement that zeroed every balance. This query is a
-- simpler proxy: groups with no open balance today, bucketed by how long
-- after the last expense the final settlement landed.
with group_state as (
  select g.id,
         max(e.created_at) as last_expense_at,
         max(s.created_at) as last_settlement_at
  from public.groups g
  left join public.expenses e on e.group_id = g.id and e.deleted_at is null
  left join public.settlements s on s.group_id = g.id and s.status = 'recorded'
  group by g.id
  having count(e.id) > 0
)
select count(*) as groups_with_expenses,
       count(*) filter (
         where last_settlement_at is not null
           and last_settlement_at - last_expense_at <= interval '7 days'
       ) as last_settlement_within_7d,
       count(*) filter (
         where last_settlement_at is not null
           and last_settlement_at - last_expense_at <= interval '30 days'
       ) as last_settlement_within_30d
from group_state;

-- 8. Retention: weekly active groups at weeks 1 / 4 / 8 after creation -----
with activity as (
  select group_id, created_at from public.expenses where deleted_at is null
  union all
  select group_id, created_at from public.settlements where status = 'recorded'
),
cohorts as (
  select g.id, g.created_at,
         exists (select 1 from activity a where a.group_id = g.id
                 and a.created_at >= g.created_at + interval '7 days'
                 and a.created_at <  g.created_at + interval '14 days') as active_w1,
         exists (select 1 from activity a where a.group_id = g.id
                 and a.created_at >= g.created_at + interval '28 days'
                 and a.created_at <  g.created_at + interval '35 days') as active_w4,
         exists (select 1 from activity a where a.group_id = g.id
                 and a.created_at >= g.created_at + interval '56 days'
                 and a.created_at <  g.created_at + interval '63 days') as active_w8
  from public.groups g
)
select count(*) as groups_created,
       round(100.0 * count(*) filter (where active_w1) / nullif(count(*), 0), 1) as pct_active_week_1,
       round(100.0 * count(*) filter (where active_w4) / nullif(count(*), 0), 1) as pct_active_week_4,
       round(100.0 * count(*) filter (where active_w8) / nullif(count(*), 0), 1) as pct_active_week_8
from cohorts;

-- 9. Users in two or more groups (cross-group seeding signal) ---------------
select count(*) as users_with_groups,
       count(*) filter (where group_counts.n >= 2) as users_in_2plus_groups,
       round(100.0 * count(*) filter (where group_counts.n >= 2)
             / nullif(count(*), 0), 1) as pct_in_2plus_groups
from (
  select gm.user_id, count(distinct gm.group_id) as n
  from public.group_members gm
  where gm.user_id is not null and gm.status = 'active'
  group by gm.user_id
) group_counts;

-- 10. Average expenses per active group (last 28 days) ----------------------
select round(avg(expense_counts.n), 1) as avg_expenses_per_active_group,
       count(*) as active_groups
from (
  select e.group_id, count(*) as n
  from public.expenses e
  where e.deleted_at is null and e.created_at >= now() - interval '28 days'
  group by e.group_id
) expense_counts;

-- 11. Event counts, last 28 days --------------------------------------------
select name, count(*) as events, count(distinct user_id) as users
from public.product_events
where created_at >= now() - interval '28 days'
group by name
order by events desc;
