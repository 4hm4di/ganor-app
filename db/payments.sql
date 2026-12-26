-- Ticket and plan payments through Paystack.
-- The server starts a checkout, Paystack takes the money, and the database issues tickets only after the server has
-- confirmed the payment with Paystack. Every function that moves an order needs the server key.

-- ---------- Test or live ----------
-- In test mode only the listed hosts can sell or pay, so nobody else's guests ever meet a test checkout.
create table private.pay_setup (
  one boolean primary key default true check (one),
  mode text not null default 'test' check (mode in ('test', 'live')),
  testers uuid[] not null default '{}'
);
insert into private.pay_setup (testers) values ('{}');

create function private.pay_open_for(p_host uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from private.pay_setup s where s.mode = 'live' or p_host = any (s.testers))
$$;

create function private.server_key_ok(p_key text) returns boolean
language sql stable security definer set search_path to '' as $$
  select p_key is not null and exists (select 1 from private.app_keys k where k.name = 'rsvp' and k.key_hash = extensions.digest(p_key, 'sha256'))
$$;

create or replace function private.paid_sales_open(p_host uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select p_host is not null
    and exists (select 1 from public.payout_accounts a
                where a.host_id = p_host and a.status = 'verified' and a.paystack_subaccount_code is not null)
    and private.pay_open_for(p_host)
    and not private.is_suspended(p_host)
$$;

-- New bank details need a new check and a new payout link.
create or replace function private.payout_reset() returns trigger
language plpgsql set search_path to '' as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and (select auth.role()) = 'authenticated' and not private.hq_can('finance')
     and (new.bank_code, new.account_number, new.account_name, new.business_name) is distinct from (old.bank_code, old.account_number, old.account_name, old.business_name) then
    new.status := 'pending'; new.verified_at := null; new.status_note := null; new.paystack_subaccount_code := null;
  end if;
  return new;
end $$;

-- ---------- What's being bought ----------
create table private.checkouts (
  order_id uuid primary key references public.orders(id) on delete cascade,
  hold_until timestamptz not null,
  ganor_kobo integer not null check (ganor_kobo >= 0),
  mode text not null check (mode in ('test', 'live'))
);
create table private.order_items (
  order_id uuid not null references public.orders(id) on delete cascade,
  ticket_type_id uuid not null references public.ticket_types(id) on delete restrict,
  qty integer not null check (qty between 1 and 50),
  price_kobo integer not null check (price_kobo > 0),
  primary key (order_id, ticket_type_id)
);
create index order_items_type_idx on private.order_items (ticket_type_id);
create index orders_pending_idx on public.orders (event_id, created_at) where status = 'pending';

create table private.plan_payments (
  reference text primary key,
  event_id uuid not null references public.events(id) on delete cascade,
  plan text not null,
  amount_kobo bigint not null check (amount_kobo > 0),
  mode text not null check (mode in ('test', 'live')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index plan_payments_event_idx on private.plan_payments (event_id);
alter table private.pay_setup enable row level security;
alter table private.checkouts enable row level security;
alter table private.order_items enable row level security;
alter table private.plan_payments enable row level security;

-- Same prices as src/lib/plans.ts.
create function private.rsvp_price_kobo(p_plan text) returns bigint
language sql immutable set search_path to '' as $$
  select case p_plan when 'basic' then 5000000 when 'standard' then 10000000 when 'pro' then 17500000 when 'premium' then 25000000 end::bigint
$$;

-- Places being held for guests who are paying right now.
create function private.held(p_type uuid, p_except uuid default null) returns integer
language sql stable security definer set search_path to '' as $$
  select coalesce(sum(i.qty), 0)::int from private.order_items i
    join private.checkouts c on c.order_id = i.order_id join public.orders o on o.id = i.order_id
    where i.ticket_type_id = p_type and o.status = 'pending' and c.hold_until > now() and (p_except is null or o.id <> p_except)
$$;

-- ---------- Start a ticket checkout ----------
create function public.checkout_start(p_key text, p_mode text, p_event uuid, p_items jsonb, p_name text, p_phone text, p_email text, p_device text, p_net text)
returns json language plpgsql security definer set search_path to '' as $$
declare
  e public.events; t public.ticket_types; i record; v_phone text; v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_dev text := nullif(left(btrim(coalesce(p_device, '')), 64), ''); v_net text := nullif(left(btrim(coalesce(p_net, '')), 64), '');
  v_order uuid := gen_random_uuid(); v_ref text := 'GNR-' || upper(encode(extensions.gen_random_bytes(12), 'hex'));
  v_total bigint := 0; v_ganor bigint := 0; v_n int := 0; v_left int; v_sub text;
begin
  if not private.server_key_ok(p_key) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_mode is distinct from (select mode from private.pay_setup) then raise exception 'Payments are paused for a moment. Try again later.'; end if;
  select * into e from public.events where id = p_event;
  if e.id is null or e.status <> 'published' or e.event_kind <> 'paid' then raise exception 'This event isn''t selling tickets'; end if;
  if coalesce(e.ends_at, e.starts_at + interval '6 hours') < now() then raise exception 'This event has ended'; end if;
  if not private.paid_sales_open(e.host_id) then raise exception 'Tickets for this event aren''t on sale yet'; end if;
  if length(btrim(coalesce(p_name, ''))) not between 2 and 80 then raise exception 'Enter your name'; end if;
  v_phone := private.normalize_ng_phone(p_phone);
  if v_phone is null then raise exception 'Enter a Nigerian phone number, like 0803 123 4567'; end if;
  if v_email is null or length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter your email. Your receipt goes there.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 40 then raise exception 'Choose at least one ticket'; end if;

  -- One phone or network can't keep tickets away from everyone else by starting checkouts it never pays for.
  if (v_dev is not null and (select count(*) from public.orders o where o.event_id = p_event and o.device_key = v_dev and o.status = 'pending' and o.created_at > now() - interval '30 minutes') >= 8)
     or (v_net is not null and (select count(*) from public.orders o where o.event_id = p_event and o.net_key = v_net and o.status = 'pending' and o.created_at > now() - interval '10 minutes') >= 60) then
    raise exception 'Too many checkouts were started and not paid. Try again later.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('ganor:buy:' || p_event::text, 0));
  -- Starting again lets go of what the same phone was holding here. The old payment page still works while there are places.
  update private.checkouts c set hold_until = now() from public.orders o
    where o.id = c.order_id and o.event_id = p_event and o.buyer_phone = v_phone and o.status = 'pending' and c.hold_until > now();
  -- Unpaid checkouts are forgotten after a week.
  delete from public.orders where id in (select o.id from public.orders o where o.event_id = p_event and o.status = 'pending' and o.created_at < now() - interval '7 days' limit 100);

  insert into public.orders (id, event_id, buyer_name, buyer_phone, buyer_email, status, total_kobo, paystack_reference, device_key, net_key)
    values (v_order, p_event, btrim(p_name), v_phone, v_email, 'pending', 0, v_ref, v_dev, v_net);
  for i in select (x->>'id')::uuid as id, sum((x->>'qty')::int)::int as qty from jsonb_array_elements(p_items) x group by 1 order by 1 loop
    if coalesce(i.qty, 0) = 0 then continue; end if;
    select * into t from public.ticket_types where id = i.id and event_id = p_event;
    if t.id is null or not t.on_sale or t.price_kobo <= 0 then raise exception 'That ticket isn''t on sale'; end if;
    if i.qty < 1 or i.qty > t.max_per_order then raise exception 'You can buy up to % of % at a time', t.max_per_order, t.name; end if;
    v_left := t.quantity - t.sold - private.held(t.id);
    if v_left <= 0 then
      if t.sold >= t.quantity then raise exception '% is sold out', t.name; end if;
      raise exception 'The last % tickets are being paid for right now. Try again in a few minutes.', t.name;
    end if;
    if i.qty > v_left then raise exception 'Only % left for %', v_left, t.name; end if;
    insert into private.order_items (order_id, ticket_type_id, qty, price_kobo) values (v_order, t.id, i.qty, t.price_kobo);
    v_n := v_n + i.qty;
    v_ganor := v_ganor + i.qty * private.ganor_fee_kobo(t.price_kobo);
    v_total := v_total + i.qty * (t.price_kobo + case when e.fee_mode = 'absorb' then 0 else private.ganor_fee_kobo(t.price_kobo) end);
  end loop;
  if v_n = 0 then raise exception 'Choose at least one ticket'; end if;
  if v_n > 50 then raise exception 'You can buy up to 50 tickets at a time'; end if;
  if v_total > 500000000 then raise exception 'That''s a big order. Buy it in smaller parts, or message the host.'; end if;

  update public.orders set total_kobo = v_total where id = v_order;
  insert into private.checkouts (order_id, hold_until, ganor_kobo, mode) values (v_order, now() + interval '20 minutes', v_ganor, p_mode);
  select paystack_subaccount_code into v_sub from public.payout_accounts where host_id = e.host_id;
  return json_build_object('reference', v_ref, 'total_kobo', v_total, 'ganor_kobo', v_ganor, 'subaccount', v_sub, 'email', v_email, 'title', e.title, 'slug', e.slug, 'tickets', v_n);
end $$;

-- ---------- Start a plan checkout ----------
create function public.plan_checkout_start(p_key text, p_mode text, p_event uuid) returns json
language plpgsql security definer set search_path to '' as $$
declare e public.events; v_amount bigint; v_ref text := 'GNP-' || upper(encode(extensions.gen_random_bytes(12), 'hex'));
begin
  if not private.server_key_ok(p_key) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_mode is distinct from (select mode from private.pay_setup) then raise exception 'Payments are paused for a moment. Try again later.'; end if;
  select * into e from public.events where id = p_event and host_id = (select auth.uid());
  if e.id is null or e.event_kind <> 'rsvp' then raise exception 'We couldn''t find that event'; end if;
  if not private.pay_open_for(e.host_id) or private.is_suspended(e.host_id) then raise exception 'Online plan payments aren''t open yet'; end if;
  if e.status = 'cancelled' or private.event_over(e) then raise exception 'This event is over, so its plan can''t be paid for'; end if;
  if e.plan_paid_at is not null then raise exception 'This plan is already paid'; end if;
  v_amount := private.rsvp_price_kobo(e.rsvp_plan);
  if v_amount is null then raise exception 'The Free plan has nothing to pay'; end if;
  if (select count(*) from private.plan_payments p where p.event_id = p_event and p.created_at > now() - interval '1 hour') >= 20 then raise exception 'Too many tries. Try again later.'; end if;
  delete from private.plan_payments where event_id = p_event and paid_at is null and created_at < now() - interval '30 days';
  insert into private.plan_payments (reference, event_id, plan, amount_kobo, mode) values (v_ref, p_event, e.rsvp_plan, v_amount, p_mode);
  return json_build_object('reference', v_ref, 'total_kobo', v_amount, 'plan', e.rsvp_plan, 'title', e.title);
end $$;

-- ---------- Money received ----------
-- Called by the server once Paystack confirms the charge (webhook or the guest coming back, whichever is first).
-- Answers 'paid' exactly once per reference, so the ticket email goes out once.
create or replace function public.paystack_charge_success(p_key text, p_reference text, p_amount_kobo bigint, p_currency text)
returns text language plpgsql security definer set search_path to '' as $$
declare
  o public.orders; e public.events; p private.plan_payments; i record;
  v_ref text := left(btrim(coalesce(p_reference, '')), 120); v_out text; v_live boolean; v_ok boolean;
begin
  if not private.server_key_ok(p_key) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if v_ref = '' then raise exception 'Missing reference'; end if;

  select * into p from private.plan_payments where reference = v_ref for update;
  if p.reference is not null then
    select * into e from public.events where id = p.event_id for update;
    v_out := case
      when p.paid_at is not null then 'already_paid'
      when p_amount_kobo is distinct from p.amount_kobo or upper(coalesce(p_currency, '')) <> 'NGN' then 'amount_mismatch'
      when e.plan_paid_at is not null then 'plan_paid_twice'
      when e.status = 'cancelled' then 'event_cancelled'
      else 'paid' end;
    if v_out not in ('already_paid', 'amount_mismatch') then update private.plan_payments set paid_at = now() where reference = v_ref; end if;
    -- The host gets the plan they paid for, even if they switched plans in another tab meanwhile.
    if v_out = 'paid' then update public.events set rsvp_plan = p.plan, plan_paid_at = now() where id = p.event_id; end if;
  else
    select * into o from public.orders where paystack_reference = v_ref;
    if o.id is not null then
      perform pg_advisory_xact_lock(hashtextextended('ganor:buy:' || o.event_id::text, 0));
      select * into o from public.orders where id = o.id for update;
      select * into e from public.events where id = o.event_id;
    end if;
    v_out := case
      when o.id is null then 'unknown_reference'
      when o.status in ('paid', 'refunded') or o.paid_at is not null then 'already_paid'
      when o.status <> 'pending' then 'not_pending'
      when p_amount_kobo is distinct from o.total_kobo::bigint or upper(coalesce(p_currency, '')) <> 'NGN' then 'amount_mismatch'
      when e.status = 'cancelled' then 'event_cancelled'
      else 'paid' end;
    if v_out = 'paid' then
      -- Paid within the hold: the places are theirs. Paid later: only if there are still places nobody else is holding.
      select c.hold_until > now() into v_live from private.checkouts c where c.order_id = o.id;
      select count(*) > 0 and bool_and(t.sold + x.qty + case when coalesce(v_live, false) then 0 else private.held(t.id, o.id) end <= t.quantity) into v_ok
        from private.order_items x join public.ticket_types t on t.id = x.ticket_type_id where x.order_id = o.id;
      if not coalesce(v_ok, false) then v_out := 'sold_out'; end if;
    end if;
    if v_out = 'paid' then
      update public.orders set status = 'paid', paid_at = now() where id = o.id;
      perform set_config('ganor.allow_sold', 'on', true);
      for i in select * from private.order_items where order_id = o.id loop
        insert into public.tickets (order_id, event_id, ticket_type_id, price_kobo) select o.id, o.event_id, i.ticket_type_id, i.price_kobo from generate_series(1, i.qty);
        update public.ticket_types set sold = sold + i.qty where id = i.ticket_type_id;
      end loop;
      perform set_config('ganor.allow_sold', '', true);
    elsif v_out in ('sold_out', 'event_cancelled') then
      -- Money came in but there's no ticket to give: HQ sees it and the guest is told they're owed a refund.
      update public.orders set status = 'cancelled', paid_at = now() where id = o.id;
    end if;
  end if;
  insert into private.paystack_events (reference, kind, amount_kobo, currency, outcome) values (v_ref, 'charge.success', p_amount_kobo, left(coalesce(p_currency, ''), 8), v_out);
  return v_out;
end $$;

-- Disputes and Paystack refunds, kept for HQ to act on.
create function public.paystack_note(p_key text, p_reference text, p_kind text, p_amount_kobo bigint) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not private.server_key_ok(p_key) then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into private.paystack_events (reference, kind, amount_kobo, currency, outcome) values (left(coalesce(p_reference, '?'), 120), left(p_kind, 60), p_amount_kobo, 'NGN', 'noted');
end $$;

-- What the page a guest comes back to needs. The reference is long and random, and only the server can ask.
create function public.checkout_result(p_key text, p_reference text) returns json
language plpgsql stable security definer set search_path to '' as $$
begin
  if not private.server_key_ok(p_key) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce(
    (select json_build_object('kind', 'tickets', 'status', o.status, 'received', o.paid_at is not null, 'total_kobo', o.total_kobo, 'name', o.buyer_name, 'phone', o.buyer_phone, 'email', o.buyer_email,
        'view_token', case when o.status = 'paid' then o.view_token end,
        'event', json_build_object('title', e.title, 'slug', e.slug, 'starts_at', e.starts_at, 'venue', e.venue_name || ', ' || e.city),
        'host_whatsapp', (select h.contact_whatsapp from public.profiles h where h.id = e.host_id),
        'items', (select coalesce(json_agg(json_build_object('name', t.name, 'qty', x.qty) order by t.sort_order), '[]'::json) from private.order_items x join public.ticket_types t on t.id = x.ticket_type_id where x.order_id = o.id),
        'codes', (select coalesce(json_agg(k.code order by k.created_at), '[]'::json) from public.tickets k where k.order_id = o.id))
      from public.orders o join public.events e on e.id = o.event_id where o.paystack_reference = p_reference),
    (select json_build_object('kind', 'plan', 'status', case when p.paid_at is null then 'pending' when e.plan_paid_at is not null then 'paid' else 'cancelled' end, 'received', p.paid_at is not null,
        'total_kobo', p.amount_kobo, 'event_id', e.id, 'event', json_build_object('title', e.title, 'slug', e.slug, 'starts_at', e.starts_at, 'venue', e.venue_name || ', ' || e.city))
      from private.plan_payments p join public.events e on e.id = p.event_id where p.reference = p_reference));
end $$;

-- ---------- Host: refunded ----------
-- The host sends the money back themselves, then marks it here: the ticket stops working and the place reopens.
create function public.host_mark_refunded(p_order uuid) returns json
language plpgsql security definer set search_path to '' as $$
declare o public.orders; e public.events;
begin
  select x.* into o from public.orders x join public.events ev on ev.id = x.event_id where x.id = p_order and ev.host_id = (select auth.uid());
  if o.id is null then raise exception 'We couldn''t find that sale'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ganor:buy:' || o.event_id::text, 0));
  select * into o from public.orders where id = p_order for update;
  select * into e from public.events where id = o.event_id;
  if o.status = 'refunded' then raise exception 'This sale is already marked refunded'; end if;
  if o.status <> 'paid' or o.total_kobo <= 0 then raise exception 'Only paid tickets can be marked refunded'; end if;
  if exists (select 1 from public.tickets k where k.order_id = o.id and k.checked_in_at is not null) then
    raise exception 'A ticket in this sale has already been used at the gate, so it can''t be marked refunded';
  end if;
  update public.orders set status = 'refunded', refunded_at = now() where id = o.id;
  if not private.event_over(e) then
    perform set_config('ganor.allow_sold', 'on', true);
    update public.ticket_types t set sold = greatest(t.sold - k.n, 0) from (select ticket_type_id, count(*)::int n from public.tickets where order_id = o.id group by 1) k where t.id = k.ticket_type_id;
    perform set_config('ganor.allow_sold', '', true);
  end if;
  return json_build_object('email', o.buyer_email, 'name', o.buyer_name, 'total_kobo', o.total_kobo, 'event', e.title);
end $$;

-- ---------- HQ ----------
create function public.admin_pay_state() returns json
language plpgsql stable security definer set search_path to '' as $$
begin
  if not private.hq_can('finance') then raise exception 'Your HQ role can''t see payouts' using errcode = '42501'; end if;
  return (select json_build_object('mode', s.mode, 'testers', s.testers,
    'issues', (select coalesce(json_agg(x order by x.at desc), '[]'::json) from (
      select pe.reference, pe.kind, pe.outcome, pe.amount_kobo, pe.received_at as at, o.buyer_name as buyer, o.buyer_phone as phone, ev.title as event
      from private.paystack_events pe
      left join public.orders o on o.paystack_reference = pe.reference
      left join private.plan_payments pp on pp.reference = pe.reference
      left join public.events ev on ev.id = coalesce(o.event_id, pp.event_id)
      where pe.received_at > now() - interval '90 days' and (pe.outcome in ('sold_out', 'event_cancelled', 'amount_mismatch', 'plan_paid_twice', 'not_pending') or pe.kind like 'charge.dispute%')
      order by pe.received_at desc limit 50) x)) from private.pay_setup s);
end $$;

-- HQ links a checked payout account to its Paystack subaccount. Refused if the details changed while Paystack was answering.
create function public.admin_link_payout(p_key text, p_mode text, p_host uuid, p_code text, p_bank_code text, p_account text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not private.hq_can('finance') then raise exception 'Your HQ role can''t change payouts' using errcode = '42501'; end if;
  if not private.server_key_ok(p_key) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_mode is distinct from (select mode from private.pay_setup) then raise exception 'The Paystack key is for the wrong mode'; end if;
  if not private.pay_open_for(p_host) then raise exception 'Payments are in test mode, and this host isn''t on the test list'; end if;
  if coalesce(p_code, '') !~ '^ACCT_[A-Za-z0-9]{6,40}$' then raise exception 'Paystack didn''t return a payout code'; end if;
  update public.payout_accounts set paystack_subaccount_code = p_code where host_id = p_host and status = 'verified' and bank_code = p_bank_code and account_number = p_account;
  if not found then raise exception 'The payout details changed. Check them again, then connect.'; end if;
  insert into private.admin_log (actor, action, target_type, target_id, note) values ((select auth.uid()), 'payout_connected', 'user', p_host, p_mode);
end $$;

revoke all on function private.pay_open_for(uuid), private.server_key_ok(text), private.rsvp_price_kobo(text), private.held(uuid, uuid) from public, anon, authenticated;
revoke all on function public.checkout_start(text, text, uuid, jsonb, text, text, text, text, text), public.plan_checkout_start(text, text, uuid), public.paystack_note(text, text, text, bigint), public.checkout_result(text, text),
  public.host_mark_refunded(uuid), public.admin_pay_state(), public.admin_link_payout(text, text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.checkout_start(text, text, uuid, jsonb, text, text, text, text, text), public.paystack_note(text, text, text, bigint), public.checkout_result(text, text) to anon;
grant execute on function public.plan_checkout_start(text, text, uuid), public.host_mark_refunded(uuid), public.admin_pay_state(), public.admin_link_payout(text, text, uuid, text, text, text) to authenticated;

-- Whether the signed-in host can pay for a plan online yet.
create function public.my_pay_state() returns json
language sql stable security definer set search_path to '' as $$
  select json_build_object('mode', s.mode, 'open', private.pay_open_for((select auth.uid()))) from private.pay_setup s where (select auth.uid()) is not null
$$;
revoke all on function public.my_pay_state() from public, anon;
grant execute on function public.my_pay_state() to authenticated;
