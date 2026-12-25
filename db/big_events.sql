-- Big events: scanning, host pages and HQ stay quick and exact with 100,000+ tickets.

-- 1. The staff check runs once per query, not once per row. Who can read what is unchanged.
alter policy "Hosts and staff read orders" on public.orders using ((select private.is_admin()) or exists (select 1 from public.events e where e.id = orders.event_id and e.host_id = (select auth.uid())));
alter policy "Hosts and staff read tickets" on public.tickets using ((select private.is_admin()) or exists (select 1 from public.events e where e.id = tickets.event_id and e.host_id = (select auth.uid())));
alter policy "Hosts and staff read seats" on public.seats using ((select private.is_admin()) or exists (select 1 from public.events e where e.id = seats.event_id and e.host_id = (select auth.uid())));

-- 2. The latest scans are found by event and time.
create index if not exists tickets_event_in_idx on public.tickets (event_id, checked_in_at) where checked_in_at is not null;
drop index if exists public.tickets_event_checked_idx;

-- 3. The gate counter: one row per event that has been scanned.
create table if not exists private.gate_counts (
  event_id uuid primary key references public.events (id) on delete cascade,
  checked_in int not null, total int not null, counted_at timestamptz not null
) with (fillfactor = 50);
alter table private.gate_counts enable row level security;

-- The true count, from the tickets themselves: every ticket, less those on orders that aren't paid.
create or replace function private.gate_count(p_event uuid, out n_in int, out n_all int)
 language plpgsql stable security definer set search_path to ''
as $function$
declare x_in int; x_all int;
begin
  select count(*) into n_all from public.tickets where event_id = p_event;
  select count(*) into n_in from public.tickets where event_id = p_event and checked_in_at is not null;
  select count(*), count(tk.checked_in_at) into x_all, x_in
    from public.orders o join public.tickets tk on tk.order_id = o.id where o.event_id = p_event and o.status <> 'paid';
  n_all := n_all - x_all; n_in := n_in - x_in;
end $function$;

-- For pages: the counter while it is fresh, otherwise the true count. A scan that lets nobody in takes the counter at any age,
-- so a rush of repeated or wrong codes never sets off a rush of counting.
create or replace function private.gate_read(p_event uuid, p_any_age boolean default false, out n_in int, out n_all int)
 language plpgsql stable security definer set search_path to ''
as $function$
begin
  select c.checked_in, c.total into n_in, n_all from private.gate_counts c
    where c.event_id = p_event and c.total >= 2000 and (p_any_age or c.counted_at > clock_timestamp() - interval '60 seconds');
  if not found then select g.n_in, g.n_all into n_in, n_all from private.gate_count(p_event) g; end if;
end $function$;

-- For each guest let in: add one. About once a minute (and every time at small events) it counts again from the tickets,
-- so new sales show and the counter can never drift. The row is held while counting, so no scan is missed or counted twice.
create or replace function private.gate_add(p_event uuid, out n_in int, out n_all int)
 language plpgsql security definer set search_path to ''
as $function$
declare v_at timestamptz;
begin
  select c.checked_in, c.total, c.counted_at into n_in, n_all, v_at from private.gate_counts c where c.event_id = p_event for update;
  if not found then
    insert into private.gate_counts values (p_event, 0, 0, '-infinity') on conflict do nothing;
    select c.checked_in, c.total, c.counted_at into n_in, n_all, v_at from private.gate_counts c where c.event_id = p_event for update;
  end if;
  if n_all < 2000 or v_at < clock_timestamp() - interval '60 seconds' then
    select g.n_in, g.n_all into n_in, n_all from private.gate_count(p_event) g;
    update private.gate_counts set checked_in = n_in, total = n_all, counted_at = clock_timestamp() where event_id = p_event;
  else
    n_in := n_in + 1;
    update private.gate_counts set checked_in = n_in where event_id = p_event;
  end if;
end $function$;

-- A refund or cancelled order makes the next scan count again.
create or replace function private.gate_recount()
 returns trigger language plpgsql security definer set search_path to ''
as $function$
begin
  update private.gate_counts set counted_at = '-infinity' where event_id = new.event_id and counted_at > '-infinity';
  return new;
end $function$;
drop trigger if exists orders_gate_recount on public.orders;
create trigger orders_gate_recount after update of status on public.orders for each row
  when (old.status = 'paid' and new.status <> 'paid') execute function private.gate_recount();

create or replace function public.check_in_ticket(p_event uuid, p_code text, p_staff_token text default null)
 returns json language plpgsql security definer set search_path to ''
as $function$
declare
  v_staff uuid; v_by text; v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  t record; v_in int; v_total int; v_open boolean; v_res text; v_at timestamptz; v_place text;
begin
  if p_staff_token is not null then
    v_staff := private.staff_from_token(p_staff_token);
    if v_staff is null then return json_build_object('result', 'signed_out'); end if;
    if not exists (select 1 from public.host_staff_events where staff_id = v_staff and event_id = p_event) then return json_build_object('result', 'not_allowed'); end if;
    select 'staff:' || username into v_by from public.host_staff where id = v_staff;
  elsif private.is_admin() or exists (select 1 from public.events where id = p_event and host_id = (select auth.uid())) then
    v_by := case when exists (select 1 from public.events where id = p_event and host_id = (select auth.uid())) then 'host' else 'ganor' end;
  else
    return json_build_object('result', 'not_allowed');
  end if;

  select private.checkin_open(e.status, e.starts_at, e.ends_at) into v_open from public.events e where e.id = p_event;

  if coalesce(v_open, false) then
    if v_code ~ '^GNR' and char_length(v_code) = 13 then v_code := substr(v_code, 4); end if;
    -- The ticket is locked so two gates can't both let it in; the order is shared so a refund can't slip in between.
    select tk.id, tk.order_id, tk.event_id, tk.checked_in_at, tk.checked_in_by, o.status, o.buyer_name, tt.name as ticket_type
      into t
      from public.tickets tk join public.orders o on o.id = tk.order_id join public.ticket_types tt on tt.id = tk.ticket_type_id
      where tk.code = v_code for update of tk for share of o;
    if not found then v_res := 'not_found';
    elsif t.event_id <> p_event then v_res := 'wrong_event';
    elsif t.status <> 'paid' then v_res := 'not_valid';
    elsif t.checked_in_at is not null then v_res := 'already';
    else
      v_at := now();
      update public.tickets set checked_in_at = v_at, checked_in_by = v_by where id = t.id;
      update public.review_invites set attended = true where order_id = t.order_id;
      v_res := 'ok';
    end if;
  else
    v_res := 'closed';
  end if;

  if v_res in ('ok', 'already') then
    select private.seat_label(fp.plan, s.item, s.seat) into v_place
      from public.seats s join public.floor_plans fp on fp.event_id = s.event_id where s.ticket_id = t.id;
  end if;

  -- Last, because gates share the counter: it is held only for the moment it takes to finish.
  if v_res = 'ok' then select g.n_in, g.n_all into v_in, v_total from private.gate_add(p_event) g;
  else select g.n_in, g.n_all into v_in, v_total from private.gate_read(p_event, true) g; end if;

  return case v_res
    when 'ok' then json_build_object('result', 'ok', 'guest', t.buyer_name, 'ticket_type', t.ticket_type, 'place', v_place, 'at', v_at, 'checked_in', v_in, 'total', v_total)
    when 'already' then json_build_object('result', 'already', 'guest', t.buyer_name, 'ticket_type', t.ticket_type, 'place', v_place, 'at', t.checked_in_at, 'by', t.checked_in_by, 'checked_in', v_in, 'total', v_total)
    when 'not_valid' then json_build_object('result', 'not_valid', 'guest', t.buyer_name, 'ticket_type', t.ticket_type, 'checked_in', v_in, 'total', v_total)
    else json_build_object('result', v_res, 'checked_in', v_in, 'total', v_total)
  end;
end $function$;

create or replace function public.staff_session(p_token text)
 returns json language plpgsql stable security definer set search_path to ''
as $function$
declare v_staff uuid := private.staff_from_token(p_token); v json;
begin
  if v_staff is null then return null; end if;
  select json_build_object(
    'id', s.id, 'username', s.username, 'name', s.display_name, 'host_name', p.display_name, 'host_logo', p.logo_url,
    'events', coalesce((
      select json_agg(json_build_object('id', e.id, 'title', e.title, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'venue', e.venue_name, 'city', e.city,
        'checked_in', g.n_in, 'total', g.n_all) order by e.starts_at)
      from public.host_staff_events se join public.events e on e.id = se.event_id cross join lateral private.gate_read(e.id) g
      where se.staff_id = s.id and private.checkin_open(e.status, e.starts_at, e.ends_at)), '[]'::json)
  ) into v
  from public.host_staff s join public.profiles p on p.id = s.host_id where s.id = v_staff;
  return v;
end $function$;

-- Yes when the caller hosts this event or is Ganor staff.
create or replace function private.can_see_event(p_event uuid)
 returns boolean language sql stable security definer set search_path to ''
as $function$ select exists (select 1 from public.events e where e.id = p_event and (e.host_id = (select auth.uid()) or private.is_admin())) $function$;

create or replace function public.gate_totals(p_event uuid)
 returns json language plpgsql stable security definer set search_path to ''
as $function$
begin
  if not private.can_see_event(p_event) then return null; end if;
  return (select json_build_object('checked_in', g.n_in, 'total', g.n_all) from private.gate_read(p_event) g);
end $function$;

-- 4. Everything the event tools page counts, in one answer: guests, scans by hour, 14 days of sales, the five latest guests.
create or replace function public.event_guest_stats(p_event uuid)
 returns json language plpgsql stable security definer set search_path to '' set work_mem to '16MB'
as $function$
declare e public.events; v_end date; v json; v_latest json; v_scans json; n_in int; n_all int;
begin
  if not private.can_see_event(p_event) then return null; end if;
  select * into e from public.events where id = p_event;
  v_end := (least(now(), coalesce(e.ends_at, e.starts_at) + interval '1 day') at time zone 'Africa/Lagos')::date;
  -- Every guest once, grouped by the day they got the ticket and the hour they came in.
  with g as materialized (
    select (coalesce(o.paid_at, tk.created_at) at time zone interval '1 hour')::date as d, tk.checked_in_at is not null as came,
      extract(hour from tk.checked_in_at at time zone interval '1 hour')::int as h, count(*) as n
    from public.orders o join public.tickets tk on tk.order_id = o.id
    where o.event_id = p_event and tk.event_id = p_event and o.status = 'paid' group by 1, 2, 3)
  select (select coalesce(sum(n), 0) from g), (select coalesce(sum(n), 0) from g where came),
    (select coalesce(json_agg(json_build_object('hour', q.h, 'count', q.n) order by q.h), '[]'::json) from (select h, sum(n) as n from g where came group by h) q),
    (select json_agg(json_build_object('day', x.d::date, 'count', coalesce(q.n, 0)) order by x.d)
      from generate_series(v_end - 13, v_end, interval '1 day') x(d) left join (select d, sum(n) as n from g group by d) q on q.d = x.d::date)
    into n_all, n_in, v_scans, v;
  -- Latest in first; until five are in, the newest guests fill the rest.
  with a as (select tk.id, tk.checked_in_at, tk.created_at, o.buyer_name, tt.name
      from public.tickets tk join public.orders o on o.id = tk.order_id and o.status = 'paid' join public.ticket_types tt on tt.id = tk.ticket_type_id
      where tk.event_id = p_event and tk.checked_in_at is not null order by tk.checked_in_at desc limit 5),
    b as (select tk.id, tk.checked_in_at, tk.created_at, o.buyer_name, tt.name
      from public.tickets tk join public.orders o on o.id = tk.order_id and o.status = 'paid' join public.ticket_types tt on tt.id = tk.ticket_type_id
      where n_in < 5 and tk.event_id = p_event and tk.checked_in_at is null order by tk.created_at desc limit 5)
  select coalesce(json_agg(json_build_object('name', buyer_name, 'ticket', name, 'in', checked_in_at is not null) order by checked_in_at desc nulls last, created_at desc), '[]'::json) into v_latest
    from (select * from (select * from a union all select * from b) u order by checked_in_at desc nulls last, created_at desc limit 5) l;
  return json_build_object('guests', n_all, 'checked_in', n_in, 'daily', v, 'scans', v_scans, 'latest', v_latest);
end $function$;

-- 5. A slice of the guest list, for the downloads. Ticket ids are random, so equal slices of the id range hold about equal numbers.
create or replace function public.guest_rows(p_event uuid, p_from uuid, p_to uuid default null)
 returns json language plpgsql stable security definer set search_path to ''
as $function$
begin
  if not private.can_see_event(p_event) then raise exception 'We couldn''t find that event'; end if;
  return (select coalesce(json_agg(json_build_object('c', tk.code, 'in', tk.checked_in_at, 'o', tk.order_id, 't', tk.ticket_type_id, 'n', o.buyer_name, 'p', o.buyer_phone, 'e', o.buyer_email,
      'a', nullif(o.answers, '{}'::jsonb), 'i', s.item, 's', s.seat)), '[]'::json)
    from public.tickets tk join public.orders o on o.id = tk.order_id left join public.seats s on s.ticket_id = tk.id
    where tk.event_id = p_event and tk.id >= p_from and (p_to is null or tk.id < p_to) and o.status = 'paid');
end $function$;

-- 6. Seating: everyone who has a seat, and up to p_wait waiting guests of each ticket type. "total" counts them all.
create or replace function public.seating_guests(p_event uuid, p_wait int default 2500, p_find text default null)
 returns json language plpgsql stable security definer set search_path to '' set work_mem to '16MB'
as $function$
declare v_find text := nullif(lower(btrim(coalesce(p_find, ''))), ''); v_n int := least(greatest(coalesce(p_wait, 2500), 0), 6000); v json;
begin
  if not private.can_see_event(p_event) then raise exception 'We couldn''t find that event'; end if;
  if v_find is not null then
    select json_agg(json_build_object('id', q.id, 'name', q.buyer_name, 'tt', q.tt, 'order', q.ord, 'in', q.in, 'item', q.item, 'seat', q.seat) order by lower(q.buyer_name), q.id) into v from (
      select tk.id, o.buyer_name, tk.ticket_type_id as tt, left(tk.order_id::text, 8) as ord, tk.checked_in_at is not null as in, s.item, s.seat
      from public.orders o join public.tickets tk on tk.order_id = o.id left join public.seats s on s.ticket_id = tk.id
      where o.event_id = p_event and o.status = 'paid' and strpos(lower(o.buyer_name), v_find) > 0 order by lower(o.buyer_name), tk.id limit 60) q;
    return json_build_object('guests', coalesce(v, '[]'::json));
  end if;
  select json_agg(json_build_object('id', q.id, 'name', q.buyer_name, 'tt', q.tt, 'order', q.ord, 'in', q.in, 'item', q.item, 'seat', q.seat) order by lower(q.buyer_name), q.created_at, q.id) into v from (
    select tk.id, o.buyer_name, tk.ticket_type_id as tt, left(tk.order_id::text, 8) as ord, tk.checked_in_at is not null as in, s.item, s.seat, tk.created_at
      from public.seats s join public.tickets tk on tk.id = s.ticket_id join public.orders o on o.id = tk.order_id
      where s.event_id = p_event and o.status = 'paid'
    union all
    select w.* from public.ticket_types tt cross join lateral (
      select tk.id, o.buyer_name, tk.ticket_type_id, left(tk.order_id::text, 8), tk.checked_in_at is not null, null::text, null::int, tk.created_at
      from public.tickets tk join public.orders o on o.id = tk.order_id
      where tk.event_id = p_event and tk.ticket_type_id = tt.id and o.status = 'paid' and not exists (select 1 from public.seats s where s.ticket_id = tk.id)
      order by lower(o.buyer_name), tk.created_at, tk.id limit v_n) w
    where tt.event_id = p_event) q;
  return json_build_object('guests', coalesce(v, '[]'::json), 'total', (select g.n_all from private.gate_count(p_event) g));
end $function$;

-- 7. Host overview and activity: each ticket is read once. Only the caller's own events are counted.
create or replace function public.host_stats(p_days integer default 30)
 returns json language plpgsql stable security definer set search_path to '' set work_mem to '16MB'
as $function$
declare
  v_days int := least(greatest(coalesce(p_days, 30), 7), 365);
  v_host uuid := (select auth.uid());
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_from date := v_today - (v_days - 1);
  v_prev date := v_from - v_days;
  v_ev uuid[];
begin
  if v_host is null then return null; end if;
  v_ev := array(select e.id from public.events e where e.host_id = v_host);
  return (
    -- Tickets grouped by price and day first, so the fee is worked out per group. Lagos is always UTC+1.
    with g as materialized (
      select tk.event_id, tk.price_kobo, (coalesce(o.paid_at, o.created_at) at time zone interval '1 hour')::date as sold_day, (tk.checked_in_at at time zone interval '1 hour')::date as in_day, count(*) as n
      from public.orders o join public.tickets tk on tk.order_id = o.id
      where o.event_id = any (v_ev) and tk.event_id = any (v_ev) and o.status = 'paid' group by 1, 2, 3, 4
    ),
    sold as (
      select g.sold_day as d, sum(g.n) as n, sum(g.n * case when g.price_kobo <= 0 then 0
          when e.fee_mode = 'absorb' then greatest(g.price_kobo - private.ganor_fee_kobo(g.price_kobo), 0) else g.price_kobo end) as take
      from g join public.events e on e.id = g.event_id group by 1),
    ins as (select in_day as d, sum(n) as n from g where in_day is not null group by 1),
    ord as (select (coalesce(o.paid_at, o.created_at) at time zone interval '1 hour')::date as d, count(*) as n from public.orders o where o.event_id = any (v_ev) and o.status = 'paid' group by 1),
    days as (select generate_series(v_from, v_today, interval '1 day')::date as day)
    select json_build_object(
      'days', v_days,
      'series', (select json_agg(json_build_object('day', d.day, 'tickets', coalesce(s.n, 0), 'take_home', coalesce(s.take, 0), 'checkins', coalesce(i.n, 0)) order by d.day)
                 from days d left join sold s on s.d = d.day left join ins i on i.d = d.day),
      'current', json_build_object('tickets', (select coalesce(sum(n), 0) from sold where d >= v_from), 'orders', (select coalesce(sum(n), 0) from ord where d >= v_from),
                 'take_home', (select coalesce(sum(take), 0) from sold where d >= v_from), 'checkins', (select coalesce(sum(n), 0) from ins where d >= v_from)),
      'previous', json_build_object('tickets', (select coalesce(sum(n), 0) from sold where d >= v_prev and d < v_from), 'orders', (select coalesce(sum(n), 0) from ord where d >= v_prev and d < v_from),
                 'take_home', (select coalesce(sum(take), 0) from sold where d >= v_prev and d < v_from), 'checkins', (select coalesce(sum(n), 0) from ins where d >= v_prev and d < v_from)),
      'all_time', json_build_object('tickets', (select coalesce(sum(n), 0) from sold), 'take_home', (select coalesce(sum(take), 0) from sold), 'checkins', (select coalesce(sum(n), 0) from ins))
    )
  );
end $function$;

create or replace function public.host_health(p_days integer default 30)
 returns json language plpgsql stable security definer set search_path to '' set work_mem to '16MB'
as $function$
declare
  v_host uuid := (select auth.uid());
  n int := least(greatest(coalesce(p_days, 30), 7), 365);
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_ev uuid[];
begin
  if v_host is null then return null; end if;
  v_ev := array(select e.id from public.events e where e.host_id = v_host);
  return (
    with t as materialized (
      select tk.event_id, (coalesce(o.paid_at, o.created_at) at time zone interval '1 hour')::date as d, count(*) as tickets, count(tk.checked_in_at) as checked_in
      from public.orders o join public.tickets tk on tk.order_id = o.id
      where o.event_id = any (v_ev) and tk.event_id = any (v_ev) and o.status = 'paid' group by 1, 2
    ),
    per as (select event_id, sum(tickets) as tickets, sum(checked_in) as checked_in from t group by event_id),
    sold as (select d, sum(tickets) as tickets from t group by d),
    ended as (
      select e.id, e.title, coalesce(e.ends_at, e.starts_at) as end_at from public.events e
      where e.host_id = v_host and e.status <> 'cancelled' and coalesce(e.ends_at, e.starts_at) < now()
    )
    select json_build_object(
      'events', (select coalesce(json_agg(json_build_object('event_id', event_id, 'tickets', tickets, 'checked_in', checked_in)), '[]'::json) from per),
      'daily', (select json_agg(json_build_object('day', d.day, 'tickets', coalesce(s.tickets, 0)) order by d.day)
                from (select generate_series(v_today - 34, v_today, interval '1 day')::date as day) d left join sold s on s.d = d.day),
      'showup', json_build_object(
        'cur', (select json_build_object('tickets', coalesce(sum(p.tickets), 0), 'checked_in', coalesce(sum(p.checked_in), 0), 'events', count(p.event_id))
                from ended x left join per p on p.event_id = x.id where x.end_at >= now() - make_interval(days => n)),
        'prev', (select json_build_object('tickets', coalesce(sum(p.tickets), 0), 'checked_in', coalesce(sum(p.checked_in), 0), 'events', count(p.event_id))
                 from ended x left join per p on p.event_id = x.id where x.end_at >= now() - make_interval(days => 2 * n) and x.end_at < now() - make_interval(days => n))),
      'last_ended', (select json_build_object('event_id', x.id, 'title', x.title, 'end_at', x.end_at, 'tickets', coalesce(p.tickets, 0), 'checked_in', coalesce(p.checked_in, 0))
                     from ended x left join per p on p.event_id = x.id order by x.end_at desc limit 1)
    )
  );
end $function$;

-- 8. Earnings: totals per event over every sale, and the latest p_latest sales.
create or replace function public.host_earnings(p_latest integer default 100)
 returns json language plpgsql stable security definer set search_path to '' set work_mem to '16MB'
as $function$
declare v_host uuid := (select auth.uid()); v_month timestamptz := date_trunc('month', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'; v_ev uuid[];
begin
  if v_host is null then return null; end if;
  v_ev := array(select e.id from public.events e where e.host_id = v_host and exists (select 1 from public.ticket_types tt where tt.event_id = e.id and (tt.price_kobo > 0 or tt.sold > 0)));
  return (
    with g as materialized (
      select tk.event_id, tk.price_kobo, o.status, coalesce(o.paid_at, o.created_at) >= v_month as this_month, count(*) as n
      from public.orders o join public.tickets tk on tk.order_id = o.id
      where o.event_id = any (v_ev) and tk.event_id = any (v_ev) and o.status in ('paid', 'refunded') and tk.price_kobo > 0 group by 1, 2, 3, 4
    ),
    f as (select g.*, g.n * private.ganor_fee_kobo(g.price_kobo) as fee,
        g.n * case when e.fee_mode = 'absorb' then greatest(g.price_kobo - private.ganor_fee_kobo(g.price_kobo), 0) else g.price_kobo end as share
      from g join public.events e on e.id = g.event_id),
    ev as (select event_id, coalesce(sum(n) filter (where status = 'paid'), 0) as tickets, coalesce(sum(fee) filter (where status = 'paid'), 0) as fees, coalesce(sum(share) filter (where status = 'paid'), 0) as take,
        coalesce(sum(share) filter (where status = 'paid' and this_month), 0) as month, coalesce(sum(share) filter (where status = 'refunded'), 0) as refunds from f group by event_id),
    od as (select o.event_id, count(*) as sales, coalesce(sum(o.total_kobo) filter (where o.status = 'paid'), 0) as paid from public.orders o
      where o.event_id = any (v_ev) and o.status in ('paid', 'refunded') and o.total_kobo > 0 group by 1)
    select json_build_object(
      'count', (select coalesce(sum(sales), 0) from od), 'tickets', (select coalesce(sum(tickets), 0) from ev), 'takeHome', (select coalesce(sum(take), 0) from ev),
      'month', (select coalesce(sum(month), 0) from ev), 'fees', (select coalesce(sum(fees), 0) from ev), 'refunded', (select coalesce(sum(refunds), 0) from ev),
      'events', (select coalesce(json_agg(json_build_object('id', e.id, 'title', e.title, 'starts_at', e.starts_at, 'tickets', ev.tickets, 'sales', coalesce(od.paid, 0), 'fees', ev.fees, 'refunds', ev.refunds, 'take', ev.take)
                   order by ev.take desc, e.starts_at desc), '[]'::json) from ev join public.events e on e.id = ev.event_id left join od on od.event_id = ev.event_id),
      'sales', (select coalesce(json_agg(json_build_object('id', l.id, 'at', coalesce(l.paid_at, l.created_at), 'buyer', l.buyer_name, 'event', e.title, 'count', k.n, 'paid', l.total_kobo, 'share', k.share, 'refunded', l.status = 'refunded') order by l.created_at desc), '[]'::json)
                from (select o.* from public.orders o where o.event_id = any (v_ev) and o.status in ('paid', 'refunded') and o.total_kobo > 0 order by o.created_at desc limit least(greatest(coalesce(p_latest, 100), 0), 100)) l
                join public.events e on e.id = l.event_id
                cross join lateral (select count(*) as n, coalesce(sum(case when e.fee_mode = 'absorb' then greatest(tk.price_kobo - private.ganor_fee_kobo(tk.price_kobo), 0) else tk.price_kobo end), 0) as share
                  from public.tickets tk where tk.order_id = l.id and tk.price_kobo > 0) k)
    )
  );
end $function$;

-- 9. HQ pages: each ticket is read once.
create or replace function public.admin_daily(p_days integer default 14)
 returns table(day date, hosts integer, events integer, tickets integer, checkins integer)
 language plpgsql stable security definer set search_path to '' set work_mem to '16MB'
as $function$
declare
  v_days int := least(greatest(coalesce(p_days, 14), 1), 90);
  v_from date := (now() at time zone 'Africa/Lagos')::date - (v_days - 1);
  v_t0 timestamptz := v_from::timestamp at time zone 'Africa/Lagos';
begin
  if not private.is_admin() then raise exception 'Only Ganor staff' using errcode = '42501'; end if;
  return query
  with h as (select (p.created_at at time zone 'Africa/Lagos')::date as d, count(*)::int as n from public.profiles p where p.created_at >= v_t0 group by 1),
  e as (select (x.created_at at time zone 'Africa/Lagos')::date as d, count(*)::int as n from public.events x where x.created_at >= v_t0 group by 1),
  s as (select (coalesce(o.paid_at, o.created_at) at time zone 'Africa/Lagos')::date as d, count(*)::int as n
        from public.orders o join public.tickets t on t.order_id = o.id where o.status = 'paid' and coalesce(o.paid_at, o.created_at) >= v_t0 group by 1),
  c as (select (t.checked_in_at at time zone 'Africa/Lagos')::date as d, count(*)::int as n from public.tickets t where t.checked_in_at >= v_t0 group by 1)
  select x.g::date, coalesce(h.n, 0), coalesce(e.n, 0), coalesce(s.n, 0), coalesce(c.n, 0)
  from generate_series(v_from, v_from + (v_days - 1), interval '1 day') x(g)
    left join h on h.d = x.g::date left join e on e.d = x.g::date left join s on s.d = x.g::date left join c on c.d = x.g::date
  order by 1;
end $function$;

create or replace function public.admin_hosts()
 returns table(id uuid, display_name text, email text, joined_at timestamp with time zone, last_sign_in_at timestamp with time zone, events integer, published integer, tickets_sold integer, gate_accounts integer, suspended boolean, suspend_reason text, is_staff boolean, terms_version text)
 language plpgsql stable security definer set search_path to '' set work_mem to '16MB'
as $function$
begin
  if not private.is_admin() then raise exception 'Only Ganor staff' using errcode = '42501'; end if;
  return query
  with k as (select t.event_id, count(*) as n from public.tickets t join public.orders o on o.id = t.order_id where o.status = 'paid' group by 1),
  ev as (select e.host_id, count(*)::int as n, (count(*) filter (where e.status = 'published'))::int as pub, coalesce(sum(k.n), 0)::int as sold
         from public.events e left join k on k.event_id = e.id group by 1)
  select p.id, p.display_name, case when private.hq_can('contacts') then u.email::text end, p.created_at, u.last_sign_in_at,
    coalesce(ev.n, 0), coalesce(ev.pub, 0), coalesce(ev.sold, 0),
    (select count(*)::int from public.host_staff s where s.host_id = p.id),
    s.host_id is not null, s.reason,
    exists (select 1 from private.admins a where a.user_id = p.id),
    (select max(t.version) from private.terms_acceptances t where t.user_id = p.id)
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join private.suspensions s on s.host_id = p.id
  left join ev on ev.host_id = p.id
  where not exists (select 1 from private.admins x where x.user_id = p.id and x.username is not null)
  order by p.created_at desc, p.id;
end $function$;

create or replace function public.admin_payouts()
 returns table(host_id uuid, host_name text, account_type text, business_name text, bank_name text, account_number text, account_name text, settlement_email text, settlement_phone text, status text, status_note text, updated_at timestamp with time zone, paid_events integer, gross_kobo bigint, tickets_sold integer)
 language plpgsql stable security definer set search_path to '' set work_mem to '16MB'
as $function$
begin
  if not private.hq_can('finance') then raise exception 'Your HQ role can''t see payouts' using errcode = '42501'; end if;
  return query
  with pe as (select e.id, e.host_id from public.events e where exists (select 1 from public.ticket_types t where t.event_id = e.id and t.price_kobo > 0)),
  pc as (select pe.host_id, count(*)::int as n from pe group by 1),
  g as (select e.host_id, sum(o.total_kobo)::bigint as n from public.orders o join public.events e on e.id = o.event_id where o.status = 'paid' group by 1),
  k as (select e.host_id, count(*)::int as n from public.tickets t join public.orders o on o.id = t.order_id join public.events e on e.id = t.event_id where o.status = 'paid' and t.price_kobo > 0 group by 1)
  select p.id, p.display_name, a.account_type, a.business_name, a.bank_name, a.account_number, a.account_name,
    a.settlement_email, a.settlement_phone, coalesce(a.status, 'missing'), a.status_note, a.updated_at,
    coalesce(pc.n, 0), coalesce(g.n, 0)::bigint, coalesce(k.n, 0)
  from public.profiles p
  left join public.payout_accounts a on a.host_id = p.id
  left join pc on pc.host_id = p.id left join g on g.host_id = p.id left join k on k.host_id = p.id
  where not exists (select 1 from private.admins x where x.user_id = p.id and x.username is not null)
    and (a.host_id is not null or pc.host_id is not null)
  order by (coalesce(a.status,'missing') = 'pending') desc, (a.host_id is null) desc, p.display_name, p.id;
end $function$;

-- The HQ wallet: fees worked out per price, not per ticket.
create or replace function public.admin_wallet()
 returns json language plpgsql stable security definer set search_path to '' set work_mem to '16MB'
as $function$
declare
  v_month timestamptz := date_trunc('month', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  v json;
begin
  if coalesce((select private.hq_role()), '') <> 'owner' then raise exception 'Only the HQ owner can see the Ganor wallet' using errcode = '42501'; end if;
  with g as (
    select q.*, private.ganor_fee_kobo(q.price_kobo) * q.n as fee, q.price_kobo * q.n as gross from (
      select t.price_kobo, o.status, coalesce(o.paid_at, o.created_at) >= v_month as this_month, count(*) as n
      from public.tickets t join public.orders o on o.id = t.order_id
      where t.price_kobo > 0 and o.status in ('paid', 'refunded') group by 1, 2, 3) q)
  select json_build_object(
    'fees_kobo', coalesce(sum(fee) filter (where status = 'paid'), 0),
    'fees_month_kobo', coalesce(sum(fee) filter (where status = 'paid' and this_month), 0),
    'paid_tickets', coalesce(sum(n) filter (where status = 'paid'), 0),
    'gross_kobo', coalesce(sum(gross) filter (where status = 'paid'), 0),
    'refunded_fees_kobo', coalesce(sum(fee) filter (where status = 'refunded'), 0),
    'plans', coalesce((select json_agg(json_build_object('plan', e.rsvp_plan, 'paid_at', e.plan_paid_at))
                       from public.events e where e.event_kind = 'rsvp' and e.rsvp_plan <> 'free' and e.plan_paid_at is not null), '[]'::json),
    'month_start', v_month
  ) into v from g;
  return v;
end $function$;

-- Ratings page: order, consent, link and rating counts for events that started since p_since.
create or replace function public.admin_rating_counts(p_since timestamptz)
 returns table(event_id uuid, orders integer, agreed integer, links integer, ratings integer)
 language plpgsql stable security definer set search_path to ''
as $function$
begin
  if not private.is_admin() then raise exception 'Only Ganor staff' using errcode = '42501'; end if;
  return query
  select e.id, coalesce(o.n, 0)::int, coalesce(o.a, 0)::int, (select count(*)::int from public.review_invites i where i.event_id = e.id), (select count(*)::int from public.event_reviews r where r.event_id = e.id)
  from public.events e left join lateral (select count(*) as n, count(*) filter (where x.rating_consent) as a from public.orders x where x.event_id = e.id and x.status = 'paid' and x.total_kobo > 0) o on true
  where e.status = 'published' and e.starts_at >= p_since and e.starts_at < now();
end $function$;

create or replace function public.admin_activity(p_days integer DEFAULT 7)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET work_mem TO '16MB'
AS $function$
declare
  n int := least(greatest(coalesce(p_days, 7), 1), 90);
  t1 timestamptz := now();
  t0 timestamptz := now() - make_interval(days => n);
  tp timestamptz := now() - make_interval(days => 2 * n);
begin
  if not private.is_admin() then raise exception 'Only Ganor staff' using errcode = '42501'; end if;
  return (
  with hosts as (
    select p.id, p.display_name, p.created_at, p.contact_whatsapp, p.contact_phone from public.profiles p
    where not exists (select 1 from private.admins a where a.user_id = p.id)
  ),
  -- One line per event with guests; everything about tickets below comes from it.
  pe as materialized (
    select g.*, e.host_id, e.city, e.category, e.status, coalesce(e.ends_at, e.starts_at) as end_at
    from (select t.event_id, count(*) as tn, count(t.checked_in_at) as n_in, min(o.at) as first_at, max(o.at) as last_at,
            count(*) filter (where o.at >= t0) as since_n, count(*) filter (where o.at >= t0 and o.at < t1) as cur_n, count(*) filter (where o.at >= tp and o.at < t0) as prev_n
          from (select x.id, coalesce(x.paid_at, x.created_at) as at from public.orders x where x.status = 'paid') o join public.tickets t on t.order_id = o.id
          group by t.event_id) g join public.events e on e.id = g.event_id
  ),
  acts as (
    select host_id, created_at as at from public.events
    union all select host_id, published_at from public.events where published_at is not null
    union all select host_id, created_at from public.host_staff
    union all select host_id, created_at from public.payout_accounts
  ),
  win as (select * from (values ('cur', t0, t1), ('prev', tp, t0)) v(k, a, b)),
  k as (
    select w.k,
      (select count(distinct x.host_id) from (select host_id from acts where at >= w.a and at < w.b
         union all select host_id from pe where case w.k when 'cur' then cur_n else prev_n end > 0) x join hosts h on h.id = x.host_id) as active_hosts,
      (select count(*) from hosts h where h.created_at >= w.a and h.created_at < w.b) as new_hosts,
      (select count(*) from hosts h where h.created_at >= w.a and h.created_at < w.b
         and exists (select 1 from public.events e where e.host_id = h.id and e.published_at is not null)) as activated,
      (select count(*) from public.events e where e.published_at >= w.a and e.published_at < w.b) as events_published,
      (select coalesce(sum(case w.k when 'cur' then cur_n else prev_n end), 0) from pe) as tickets,
      (select coalesce(sum(o.total_kobo), 0) from public.orders o where o.status = 'paid' and coalesce(o.paid_at, o.created_at) >= w.a and coalesce(o.paid_at, o.created_at) < w.b) as gross_kobo,
      (select coalesce(sum(tn), 0) from pe where status <> 'cancelled' and end_at >= w.a and end_at < w.b) as ended_tickets,
      (select coalesce(sum(n_in), 0) from pe where status <> 'cancelled' and end_at >= w.a and end_at < w.b) as ended_checkins,
      (select count(*) from public.events e where e.status = 'cancelled' and e.updated_at >= w.a and e.updated_at < w.b) as cancelled,
      (select count(*) from public.orders o where o.status = 'refunded' and o.refunded_at >= w.a and o.refunded_at < w.b) as refunds
    from win w
  )
  select json_build_object(
    'days', n,
    'kpis', (select json_object_agg(k.k, json_build_object('active_hosts', active_hosts, 'new_hosts', new_hosts, 'activated', activated, 'events_published', events_published,
              'tickets', tickets, 'gross_kobo', gross_kobo, 'ended_tickets', ended_tickets, 'ended_checkins', ended_checkins, 'cancelled', cancelled, 'refunds', refunds)) from k),
    'funnel', (select json_build_object(
        'signed_up', count(*),
        'contact', count(*) filter (where h.contact_whatsapp is not null or h.contact_phone is not null),
        'created', count(*) filter (where exists (select 1 from public.events e where e.host_id = h.id)),
        'published', count(*) filter (where exists (select 1 from public.events e where e.host_id = h.id and e.published_at is not null)),
        'first_guest', count(*) filter (where exists (select 1 from pe where pe.host_id = h.id)),
        'payout', count(*) filter (where exists (select 1 from public.payout_accounts pa where pa.host_id = h.id)))
      from hosts h where h.created_at >= t0),
    'by_city', (select coalesce(json_agg(c), '[]'::json) from (
        select * from (
          select coalesce(nullif(e.city, ''), 'Other') as name, count(distinct e.id) filter (where e.published_at >= t0) as events,
            (select coalesce(sum(since_n), 0) from pe where pe.city = e.city) as tickets
          from public.events e group by 1, e.city) x
        where x.events > 0 or x.tickets > 0 order by x.tickets desc, x.events desc limit 8) c),
    'by_category', (select coalesce(json_agg(c), '[]'::json) from (
        select * from (
          select coalesce(nullif(e.category, ''), 'Other') as name, count(distinct e.id) filter (where e.published_at >= t0) as events,
            (select coalesce(sum(since_n), 0) from pe where pe.category = e.category) as tickets
          from public.events e group by 1, e.category) x
        where x.events > 0 or x.tickets > 0 order by x.tickets desc, x.events desc limit 8) c),
    'feed', (select coalesce(json_agg(f order by f.at desc), '[]'::json) from (
        select * from (
          select 'signed_up' as kind, h.created_at as at, h.id as host_id, h.display_name as host, null::uuid as event_id, null::text as event, null::text as slug from hosts h
          union all select 'event_created', e.created_at, e.host_id, h.display_name, e.id, e.title, e.slug from public.events e join hosts h on h.id = e.host_id
          union all select 'event_published', e.published_at, e.host_id, h.display_name, e.id, e.title, e.slug from public.events e join hosts h on h.id = e.host_id where e.published_at is not null
          union all select case when exists (select 1 from public.event_hq_notes q where q.event_id = e.id) then 'event_cancelled_hq' else 'event_cancelled' end,
                    e.updated_at, e.host_id, h.display_name, e.id, e.title, e.slug from public.events e join hosts h on h.id = e.host_id where e.status = 'cancelled'
          union all select 'first_guest', m.at, e.host_id, h.display_name, e.id, e.title, e.slug
                    from (select event_id, first_at as at from pe) m join public.events e on e.id = m.event_id join hosts h on h.id = e.host_id
          union all select 'payout_added', pa.created_at, pa.host_id, h.display_name, null, null, null from public.payout_accounts pa join hosts h on h.id = pa.host_id
          union all select 'gate_added', s.created_at, s.host_id, h.display_name, null, s.display_name, null from public.host_staff s join hosts h on h.id = s.host_id
        ) all_acts where at <= t1 order by at desc limit 30) f),
    'stuck_drafts', (select coalesce(json_agg(d order by d.since), '[]'::json) from (
        select h.id as host_id, h.display_name as host, min(e.created_at) as since, count(*) as drafts,
          (array_agg(e.title order by e.created_at))[1] as title
        from hosts h join public.events e on e.host_id = h.id and e.status = 'draft' and e.created_at < now() - interval '7 days'
        where not exists (select 1 from public.events p where p.host_id = h.id and p.published_at is not null)
        group by h.id, h.display_name order by min(e.created_at) limit 10) d),
    'gone_quiet', (select coalesce(json_agg(q order by q.last_at), '[]'::json) from (
        select h.id as host_id, h.display_name as host, max(x.at) as last_at
        from hosts h join (select host_id, at from acts union all select host_id, last_at from pe) x on x.host_id = h.id
        where exists (select 1 from public.events e where e.host_id = h.id and e.published_at is not null)
          and not exists (select 1 from public.events e where e.host_id = h.id and e.status = 'published' and coalesce(e.ends_at, e.starts_at) > now())
        group by h.id, h.display_name having max(x.at) < now() - interval '30 days' order by max(x.at) limit 10) q)
  ));
end $function$;

-- 10. One ticket type can hold up to 1,000,000.
alter table public.ticket_types drop constraint if exists ticket_types_quantity_check;
alter table public.ticket_types add constraint ticket_types_quantity_check check (quantity > 0 and quantity <= 1000000);

-- Who can call what: nothing new for signed-out visitors.
revoke all on function private.gate_count(uuid), private.gate_read(uuid, boolean), private.gate_add(uuid), private.gate_recount(), private.can_see_event(uuid) from public;
revoke all on function public.gate_totals(uuid), public.event_guest_stats(uuid), public.guest_rows(uuid, uuid, uuid), public.seating_guests(uuid, int, text), public.host_earnings(integer), public.admin_rating_counts(timestamptz) from public, anon;
grant execute on function public.gate_totals(uuid), public.event_guest_stats(uuid), public.guest_rows(uuid, uuid, uuid), public.seating_guests(uuid, int, text), public.host_earnings(integer), public.admin_rating_counts(timestamptz) to authenticated;
revoke all on private.gate_counts from public, anon, authenticated;
analyze public.tickets;
