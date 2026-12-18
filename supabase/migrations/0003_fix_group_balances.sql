-- group_balances declared net_minor bigint but sum(bigint) is numeric in
-- Postgres, so every call failed with a result-type mismatch. Found by the
-- first live RLS/RPC integration test (18 Dec 2026). Cast the result.
-- group_pair_debts already casts and is unaffected.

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
         (coalesce(paid.total, 0) - coalesce(shares.total, 0)
           + coalesce(sent.total, 0) - coalesce(received.total, 0))::bigint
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
