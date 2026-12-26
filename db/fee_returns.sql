-- Cancelled events: guests get everything back, so Ganor sends its fee back to the host. Other refunds: Ganor keeps its fee.
create table private.fee_returns (
  event_id uuid primary key references public.events(id) on delete cascade,
  amount_kobo bigint not null check (amount_kobo > 0),
  returned_at timestamptz not null default now(),
  returned_by uuid
);
alter table private.fee_returns enable row level security;
-- Decided at the moment of the refund: cancelling an event later doesn't change refunds already made.
alter table private.checkouts add column fee_back boolean not null default false;

-- Owed once the host has marked a cancelled event's sale refunded, or when money came in and no ticket could be given.
create function private.fees_owed() returns table (event_id uuid, sales int, owed_kobo bigint)
language sql stable security definer set search_path to '' as $$
  select o.event_id, count(*)::int, sum(c.ganor_kobo) - coalesce((select r.amount_kobo from private.fee_returns r where r.event_id = o.event_id), 0)
  from public.orders o join private.checkouts c on c.order_id = o.id
  where (o.status = 'refunded' and c.fee_back) or (o.status = 'cancelled' and o.paid_at is not null)
  group by o.event_id
$$;

create function public.admin_fees_owed() returns json
language plpgsql stable security definer set search_path to '' as $$
begin
  if not private.hq_can('finance') then raise exception 'Your HQ role can''t see payouts' using errcode = '42501'; end if;
  return (select coalesce(json_agg(json_build_object('event_id', f.event_id, 'event', e.title, 'sales', f.sales, 'owed_kobo', f.owed_kobo,
      'host', p.display_name, 'bank_name', a.bank_name, 'account_number', a.account_number, 'account_name', a.account_name) order by e.starts_at), '[]'::json)
    from private.fees_owed() f join public.events e on e.id = f.event_id left join public.profiles p on p.id = e.host_id left join public.payout_accounts a on a.host_id = e.host_id
    where f.owed_kobo > 0);
end $$;

-- p_kobo is the amount HQ saw and sent. If more has become owed since, only that amount is ticked off.
create function public.admin_fee_returned(p_event uuid, p_kobo bigint) returns void
language plpgsql security definer set search_path to '' as $$
declare v_owed bigint;
begin
  if not private.hq_can('finance') then raise exception 'Your HQ role can''t record payments' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ganor:feeback:' || p_event::text, 0));
  select owed_kobo into v_owed from private.fees_owed() where event_id = p_event;
  if coalesce(v_owed, 0) <= 0 then raise exception 'Nothing is owed for that event'; end if;
  if p_kobo is null or p_kobo <= 0 or p_kobo > v_owed then raise exception 'That amount doesn''t match what''s owed. Refresh and check it.'; end if;
  insert into private.fee_returns as r (event_id, amount_kobo, returned_by) values (p_event, p_kobo, (select auth.uid()))
    on conflict (event_id) do update set amount_kobo = r.amount_kobo + excluded.amount_kobo, returned_at = now(), returned_by = excluded.returned_by;
  insert into private.admin_log (actor, action, target_type, target_id, note) values ((select auth.uid()), 'fee_returned', 'event', p_event, '₦' || to_char(p_kobo / 100, 'FM999,999,999'));
end $$;
revoke all on function private.fees_owed(), public.admin_fees_owed(), public.admin_fee_returned(uuid, bigint) from public, anon, authenticated;
grant execute on function public.admin_fees_owed(), public.admin_fee_returned(uuid, bigint) to authenticated;

-- Three small edits to existing functions; each must find its text, or the whole change is undone.
do $do$
declare d text; n text;
begin
  -- Host sales list: the ticket price on its own, and whether the event was cancelled, to say how much to send back.
  d := pg_get_functiondef('public.host_earnings(integer)'::regprocedure);
  n := replace(d, $q$'refunded', l.status = 'refunded')$q$, $q$'refunded', l.status = 'refunded', 'price', k.price, 'cancelled', e.status = 'cancelled')$q$);
  n := replace(n, $q$else tk.price_kobo end), 0) as share$q$, $q$else tk.price_kobo end), 0) as share, coalesce(sum(tk.price_kobo), 0) as price$q$);
  if n not like '%''price'', k.price%' or n not like '%as share, coalesce(sum(tk.price_kobo), 0) as price%' then raise exception 'host_earnings changed shape'; end if;
  execute n;

  -- Ganor's earnings: a refund keeps its fee unless the event was cancelled.
  d := pg_get_functiondef('public.admin_wallet()'::regprocedure);
  n := replace(d, 'select t.price_kobo, o.status,', $q$select t.price_kobo, case when o.status = 'refunded' and not coalesce(ck.fee_back, false) then 'kept' else o.status::text end as status,$q$);
  n := replace(n, 'join public.orders o on o.id = t.order_id', 'join public.orders o on o.id = t.order_id left join private.checkouts ck on ck.order_id = o.id');
  n := replace(n, $q$sum(fee) filter (where status = 'paid')$q$, $q$sum(fee) filter (where status in ('paid', 'kept'))$q$);
  n := replace(n, $q$sum(fee) filter (where status = 'paid' and this_month)$q$, $q$sum(fee) filter (where status in ('paid', 'kept') and this_month)$q$);
  if n not like '%''kept'' else%' or n not like '%(''paid'', ''kept''))%' or n not like '%(''paid'', ''kept'') and this_month%' or n not like '%left join private.checkouts ck%' then raise exception 'admin_wallet changed shape'; end if;
  execute n;

  d := pg_get_functiondef('public.host_mark_refunded(uuid)'::regprocedure);
  n := replace(d, $q$'total_kobo', o.total_kobo, 'event', e.title)$q$, $q$'total_kobo', o.total_kobo, 'refund_kobo', case when e.status = 'cancelled' then o.total_kobo else (select sum(k.price_kobo) from public.tickets k where k.order_id = o.id) end, 'cancelled', e.status = 'cancelled', 'event', e.title)$q$);
  n := replace(n, 'if not private.event_over(e) then', 'update private.checkouts set fee_back = (e.status = ''cancelled'') where order_id = o.id;
  if not private.event_over(e) then');
  if n not like '%refund_kobo%' or n not like '%set fee_back%' then raise exception 'host_mark_refunded changed shape'; end if;
  execute n;
end $do$;
