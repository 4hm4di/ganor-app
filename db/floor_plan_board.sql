-- An event that went live and has ended is closed for good: hosts can't edit it, move its date or publish it again.
-- Running it again means a new event (and, for RSVP, paying for its plan again). Drafts that never went live can still be fixed.
create or replace function private.event_over(p_event public.events)
 returns boolean
 language sql stable set search_path to ''
as $function$
  select p_event.published_at is not null and coalesce(p_event.ends_at, p_event.starts_at + interval '6 hours') <= now()
$function$;

create or replace function private.ended_event_lock()
 returns trigger
 language plpgsql security definer set search_path to ''
as $function$
declare v_skip text[] := array['updated_at', 'plan_paid_at'];
begin
  if (select auth.role()) is distinct from 'authenticated' or private.hq_can('moderate') then return new; end if;
  -- The date it first went live can't be rewritten: the lock depends on it.
  if old.published_at is not null then new.published_at := old.published_at; end if;
  if private.event_over(old) and (to_jsonb(new) - v_skip) is distinct from (to_jsonb(old) - v_skip) then
    raise exception 'This event has ended, so it can''t be changed. Use Run it again to make a new one.';
  end if;
  -- Once people are in, it has happened: moving the start would turn it into a second event on the same plan.
  if new.starts_at is distinct from old.starts_at
     and exists (select 1 from public.tickets t where t.event_id = old.id and t.checked_in_at is not null) then
    raise exception 'Guests have already checked in, so the start time can''t change. To hold it again, make a new event.';
  end if;
  return new;
end $function$;
drop trigger if exists ended_event_lock on public.events;
create trigger ended_event_lock before update on public.events for each row execute function private.ended_event_lock();

create or replace function private.ended_ticket_lock()
 returns trigger
 language plpgsql security definer set search_path to ''
as $function$
begin
  if (select auth.role()) = 'authenticated' and not private.hq_can('moderate')
     and exists (select 1 from public.events e where e.id = case when tg_op = 'DELETE' then old.event_id else new.event_id end and private.event_over(e)) then
    raise exception 'This event has ended, so its tickets can''t be changed.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $function$;
drop trigger if exists ended_ticket_lock on public.ticket_types;
create trigger ended_ticket_lock before insert or update or delete on public.ticket_types for each row execute function private.ended_ticket_lock();

-- Floor plan board: the host draws floors, areas, tables and rows, then seats guests.
-- Kept in tables of their own, so RSVP and checkout never read or lock them.
create table if not exists public.floor_plans (
  event_id uuid primary key references public.events(id) on delete cascade,
  plan jsonb not null,
  shown boolean not null default false,
  updated_at timestamptz not null default now()
);
create table if not exists public.seats (
  ticket_id uuid primary key references public.tickets(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  item text not null,
  seat int not null check (seat between 1 and 1040),
  unique (event_id, item, seat)
);
alter table public.floor_plans enable row level security;
alter table public.seats enable row level security;
revoke all on public.floor_plans, public.seats from anon, authenticated;
grant select on public.floor_plans to anon, authenticated;
grant select on public.seats to authenticated;

-- Every place people can sit, with how many seats it has.
create or replace function private.floor_items(p_plan jsonb)
 returns table (id text, level text, kind text, name text, seats int, per_row int)
 language sql immutable set search_path to ''
as $function$
  select i->>'id', l->>'name', i->>'k', i->>'name',
    case i->>'k' when 'table' then (i->>'seats')::int when 'rows' then (i->>'rows')::int * (i->>'seats')::int else 0 end,
    (i->>'seats')::int
  from jsonb_array_elements(p_plan->'levels') l, jsonb_array_elements(l->'items') i
$function$;

create or replace function private.floor_ok(p_plan jsonb)
 returns boolean
 language plpgsql immutable set search_path to ''
as $function$
declare l jsonb; i jsonb; n int := 0; w numeric; h numeric;
begin
  if jsonb_typeof(p_plan) <> 'object' or p_plan->>'v' <> '1' or octet_length(p_plan::text) > 200000 then return false; end if;
  if jsonb_array_length(p_plan->'levels') not between 1 and 6 then return false; end if;
  for l in select * from jsonb_array_elements(p_plan->'levels') loop
    if not coalesce(l->>'id' ~ '^[a-z0-9]{4,12}$' and char_length(l->>'name') between 1 and 30, false) then return false; end if;
    w := (l->>'w')::numeric; h := (l->>'h')::numeric;
    if not coalesce(w between 600 and 3200 and h between 400 and 2400, false) then return false; end if;
    for i in select * from jsonb_array_elements(l->'items') loop
      n := n + 1;
      if n > 700 then return false; end if;
      if not coalesce(i->>'id' ~ '^[a-z0-9]{4,12}$' and char_length(i->>'name') <= 30
        and (i->>'x')::numeric between 0 and w and (i->>'y')::numeric between 0 and h
        and (i->>'tt' is null or i->>'tt' ~ '^[0-9a-f-]{36}$'), false) then return false; end if;
      case i->>'k'
        when 'table' then
          if not coalesce(i->>'shape' in ('round','long') and (i->>'seats')::int between 1 and 24, false) then return false; end if;
        when 'rows' then
          if not coalesce((i->>'rows')::int between 1 and 26 and (i->>'seats')::int between 1 and 40, false) then return false; end if;
        when 'zone', 'mark' then
          if not coalesce((i->>'w')::numeric between 40 and w and (i->>'h')::numeric between 30 and h, false) then return false; end if;
        else return false;
      end case;
    end loop;
  end loop;
  return (select count(*) = count(distinct f.id) from private.floor_items(p_plan) f);
exception when others then return false;
end $function$;
alter table public.floor_plans drop constraint if exists floor_plans_ok;
alter table public.floor_plans add constraint floor_plans_ok check (private.floor_ok(plan));

-- "Balcony · Table 5 · Seat 3" or "Left block · Row B · Seat 7". The floor is named only when there is more than one.
create or replace function private.seat_label(p_plan jsonb, p_item text, p_seat int)
 returns text
 language sql immutable set search_path to ''
as $function$
  select concat_ws(' · ',
    case when jsonb_array_length(p_plan->'levels') > 1 then f.level end,
    case when f.kind = 'table' and f.name ~ '^[0-9]+[A-Za-z]?$' then 'Table ' || f.name else nullif(f.name, '') end,
    case when f.kind = 'rows' then 'Row ' || chr(65 + (p_seat - 1) / f.per_row) end,
    'Seat ' || case when f.kind = 'rows' then (p_seat - 1) % f.per_row + 1 else p_seat end)
  from private.floor_items(p_plan) f where f.id = p_item
$function$;

-- The same, in parts, for the guest's ticket: floor, table or section, row, seat.
create or replace function private.seat_parts(p_plan jsonb, p_item text, p_seat int)
 returns json
 language sql immutable set search_path to ''
as $function$
  select json_build_object(
    'floor', case when jsonb_array_length(p_plan->'levels') > 1 then f.level end,
    'table', case when f.kind = 'table' then f.name end,
    'section', case when f.kind = 'rows' then nullif(f.name, '') end,
    'row', case when f.kind = 'rows' then chr(65 + (p_seat - 1) / f.per_row) end,
    'seat', case when f.kind = 'rows' then (p_seat - 1) % f.per_row + 1 else p_seat end)
  from private.floor_items(p_plan) f where f.id = p_item
$function$;

-- Paid-ticket events, and RSVP events whose paid plan is confirmed.
create or replace function private.floor_open(p_event public.events)
 returns boolean
 language sql stable set search_path to ''
as $function$
  select p_event.status = 'published' and (p_event.event_kind <> 'rsvp' or (coalesce(p_event.rsvp_plan, 'free') <> 'free' and p_event.plan_paid_at is not null))
$function$;

drop policy if exists "Read shown plans, own, or all for staff" on public.floor_plans;
create policy "Read shown plans, own, or all for staff" on public.floor_plans for select to anon, authenticated
  using (exists (select 1 from public.events e where e.id = floor_plans.event_id
    and (e.host_id = (select auth.uid()) or private.is_admin() or (floor_plans.shown and private.floor_open(e)))));
drop policy if exists "Hosts and staff read seats" on public.seats;
create policy "Hosts and staff read seats" on public.seats for select to authenticated
  using (private.is_admin() or exists (select 1 from public.events e where e.id = seats.event_id and e.host_id = (select auth.uid())));

create or replace function public.save_floor_plan(p_event uuid, p_plan jsonb, p_shown boolean)
 returns json
 language plpgsql security definer set search_path to ''
as $function$
declare e public.events; v_gone int := 0;
begin
  select * into e from public.events where id = p_event and host_id = (select auth.uid());
  if e.id is null then raise exception 'We couldn''t find that event'; end if;
  if private.event_over(e) then raise exception 'This event has ended, so its floor plan can''t be changed'; end if;
  if p_plan is null then
    delete from public.seats where event_id = p_event;
    get diagnostics v_gone = row_count;
    delete from public.floor_plans where event_id = p_event;
    return json_build_object('unseated', v_gone);
  end if;
  if e.event_kind = 'rsvp' and coalesce(e.rsvp_plan, 'free') = 'free' then raise exception 'Floor plans come with Basic and higher RSVP plans'; end if;
  if not private.floor_ok(p_plan) then raise exception 'That floor plan couldn''t be saved'; end if;
  insert into public.floor_plans (event_id, plan, shown) values (p_event, p_plan, coalesce(p_shown, false))
    on conflict (event_id) do update set plan = excluded.plan, shown = excluded.shown, updated_at = now();
  -- Guests whose table or seat no longer exists go back to "not seated".
  delete from public.seats s where s.event_id = p_event
    and not exists (select 1 from private.floor_items(p_plan) f where f.id = s.item and s.seat <= f.seats);
  get diagnostics v_gone = row_count;
  return json_build_object('unseated', v_gone);
end $function$;

-- p_moves: [{"t": ticket id, "i": table or rows id (null = take the seat away), "s": seat number}]
create or replace function public.seat_guests(p_event uuid, p_moves jsonb)
 returns json
 language plpgsql security definer set search_path to ''
as $function$
declare v_plan jsonb; v_want int; v_done int;
begin
  if not exists (select 1 from public.events e where e.id = p_event and e.host_id = (select auth.uid())) then raise exception 'We couldn''t find that event'; end if;
  if exists (select 1 from public.events e where e.id = p_event and private.event_over(e)) then raise exception 'This event has ended, so seats can''t be changed'; end if;
  -- One seating change at a time per event; nothing else waits on this row.
  select plan into v_plan from public.floor_plans where event_id = p_event for update;
  if v_plan is null then raise exception 'Save the floor plan first'; end if;
  if jsonb_typeof(p_moves) <> 'array' or jsonb_array_length(p_moves) > 6000 then raise exception 'Too many seats at once'; end if;
  delete from public.seats s using jsonb_array_elements(p_moves) m where s.event_id = p_event and s.ticket_id = (m->>'t')::uuid;
  select count(*) into v_want from jsonb_array_elements(p_moves) m where m->>'i' is not null;
  begin
    insert into public.seats (ticket_id, event_id, item, seat)
      select tk.id, p_event, f.id, (m->>'s')::int
      from jsonb_array_elements(p_moves) m
      join public.tickets tk on tk.id = (m->>'t')::uuid and tk.event_id = p_event
      join public.orders o on o.id = tk.order_id and o.status = 'paid'
      join private.floor_items(v_plan) f on f.id = m->>'i' and (m->>'s')::int between 1 and f.seats;
    get diagnostics v_done = row_count;
  exception when unique_violation then
    raise exception 'Someone is already in that seat';
  end;
  if v_done <> v_want then raise exception 'A guest or seat has changed since you opened this page'; end if;
  return json_build_object('seated', v_done);
end $function$;

-- Every paid guest with their seat, in one JSON answer (a plain select stops at 1,000 rows).
create or replace function public.floor_guests(p_event uuid)
 returns json
 language plpgsql stable security definer set search_path to ''
as $function$
begin
  if not exists (select 1 from public.events e where e.id = p_event and (e.host_id = (select auth.uid()) or private.is_admin())) then
    raise exception 'We couldn''t find that event';
  end if;
  return (select coalesce(json_agg(json_build_object('id', tk.id, 'name', o.buyer_name, 'tt', tk.ticket_type_id, 'order', left(tk.order_id::text, 8),
      'in', tk.checked_in_at is not null, 'item', s.item, 'seat', s.seat) order by lower(o.buyer_name), tk.created_at, tk.id), '[]'::json)
    from public.tickets tk join public.orders o on o.id = tk.order_id left join public.seats s on s.ticket_id = tk.id
    where tk.event_id = p_event and o.status = 'paid');
end $function$;

-- A refunded or cancelled order gives its seats back.
create or replace function private.free_seats()
 returns trigger
 language plpgsql security definer set search_path to ''
as $function$
begin
  delete from public.seats s using public.tickets tk where tk.order_id = new.id and s.ticket_id = tk.id;
  return new;
end $function$;
drop trigger if exists orders_free_seats on public.orders;
create trigger orders_free_seats after update of status on public.orders for each row
  when (old.status = 'paid' and new.status <> 'paid') execute function private.free_seats();

revoke all on function public.save_floor_plan(uuid, jsonb, boolean), public.seat_guests(uuid, jsonb), public.floor_guests(uuid) from public, anon;
grant execute on function public.save_floor_plan(uuid, jsonb, boolean), public.seat_guests(uuid, jsonb), public.floor_guests(uuid) to authenticated;
-- The guest's ticket says where they sit, once the host shows seats to guests.
create or replace function public.ticket_view(p_token text)
 returns json
 language sql stable security definer set search_path to ''
as $function$
  select json_build_object(
    'name', o.buyer_name,
    'status', o.status,
    'event', json_build_object('title', e.title, 'slug', e.slug, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
      'venue_name', e.venue_name, 'venue_address', e.venue_address, 'city', e.city, 'status', e.status, 'cover_url', e.cover_url),
    'host', (select p.display_name from public.profiles p where p.id = e.host_id),
    'dp', e.dp_frame is not null and e.status = 'published'
          and (e.event_kind = 'paid' or (e.rsvp_plan <> 'free' and e.plan_paid_at is not null)),
    'ref', upper(left(o.id::text, 8)),
    'tickets', (select coalesce(json_agg(json_build_object('code', k.code, 'type', tt.name, 'checked_in', k.checked_in_at is not null,
                  'place', case when s.item is not null and fp.plan is not null then private.seat_parts(fp.plan, s.item, s.seat) end,
                  -- No chair of their own: name the area kept for this ticket type, if there is one.
                  'area', case when s.item is null and fp.plan is not null then (
                    select string_agg(distinct nullif(i->>'name', ''), ', ') from jsonb_array_elements(fp.plan->'levels') l, jsonb_array_elements(l->'items') i
                    where i->>'k' = 'zone' and i->>'tt' = k.ticket_type_id::text) end) order by k.created_at), '[]'::json)
                from public.tickets k left join public.ticket_types tt on tt.id = k.ticket_type_id left join public.seats s on s.ticket_id = k.id where k.order_id = o.id))
  from public.orders o join public.events e on e.id = o.event_id
  left join public.floor_plans fp on fp.event_id = e.id and fp.shown and private.floor_open(e)
  where p_token ~ '^[0-9a-f]{32}$' and o.view_token = p_token and o.status in ('paid','refunded')
$function$;

-- The scanner says where the guest sits.
create or replace function public.check_in_ticket(p_event uuid, p_code text, p_staff_token text default null::text)
 returns json
 language plpgsql
 security definer
 set search_path to ''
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
    -- Only the ticket row is locked; the counts below are read after the update.
    select tk.id, tk.order_id, tk.event_id, tk.checked_in_at, tk.checked_in_by, o.status, o.buyer_name, tt.name as ticket_type
      into t
      from public.tickets tk join public.orders o on o.id = tk.order_id join public.ticket_types tt on tt.id = tk.ticket_type_id
      where tk.code = v_code for update of tk;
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

  -- Count every ticket, then take away the few on orders that aren't paid.
  -- Both big counts read only an index; the unpaid set is small.
  select count(*) into v_total from public.tickets where event_id = p_event;
  select count(*) into v_in from public.tickets where event_id = p_event and checked_in_at is not null;
  select v_total - count(*), v_in - count(*) filter (where tk.checked_in_at is not null) into v_total, v_in
    from public.orders o join public.tickets tk on tk.order_id = o.id
    where o.event_id = p_event and o.status <> 'paid';

  if v_res in ('ok', 'already') then
    select private.seat_label(fp.plan, s.item, s.seat) into v_place
      from public.seats s join public.floor_plans fp on fp.event_id = s.event_id where s.ticket_id = t.id;
  end if;

  return case v_res
    when 'ok' then json_build_object('result', 'ok', 'guest', t.buyer_name, 'ticket_type', t.ticket_type, 'place', v_place, 'at', v_at, 'checked_in', v_in, 'total', v_total)
    when 'already' then json_build_object('result', 'already', 'guest', t.buyer_name, 'ticket_type', t.ticket_type, 'place', v_place, 'at', t.checked_in_at, 'by', t.checked_in_by, 'checked_in', v_in, 'total', v_total)
    when 'not_valid' then json_build_object('result', 'not_valid', 'guest', t.buyer_name, 'ticket_type', t.ticket_type, 'checked_in', v_in, 'total', v_total)
    else json_build_object('result', v_res, 'checked_in', v_in, 'total', v_total)
  end;
end $function$;
