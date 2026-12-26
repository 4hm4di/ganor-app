-- Security audit, 26 December 2026: paid-plan and free-limit bypasses, private links, drafts, uploads and
-- Applied to live as migration audit_fixes.
-- unused permissions. Nothing changes for hosts who use the app normally.

-- 1. An event keeps its kind, and an unpaid plan can't go live by being created already published.
CREATE OR REPLACE FUNCTION private.lock_rsvp_plan()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.role()) = 'authenticated' and not private.hq_can('finance') then
    if tg_op = 'INSERT' then
      new.plan_paid_at := null;
      if new.status = 'published' and new.event_kind = 'rsvp' and new.rsvp_plan <> 'free' then
        raise exception 'Pay for the RSVP plan before publishing';
      end if;
    else
      -- Paid-ticket and RSVP events have different limits, so one can't be turned into the other.
      if new.event_kind is distinct from old.event_kind then
        raise exception 'An event can''t change between free RSVP and paid tickets. Make a new event instead.';
      end if;
      if new.plan_paid_at is distinct from old.plan_paid_at then new.plan_paid_at := old.plan_paid_at; end if;
      if old.plan_paid_at is not null and new.rsvp_plan is distinct from old.rsvp_plan then new.rsvp_plan := old.rsvp_plan; end if;
      if new.status = 'published' and old.status is distinct from 'published' and new.event_kind = 'rsvp' and new.rsvp_plan <> 'free' and new.plan_paid_at is null then
        raise exception 'Pay for the RSVP plan before publishing';
      end if;
    end if;
  end if;
  return new;
end $function$;

-- 2. "One free event at a time" also counts live events waiting for a plan payment.
CREATE OR REPLACE FUNCTION private.free_rsvp_state(p_host uuid, p_exclude uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with month_start as (
    select (date_trunc('month', now() at time zone 'Africa/Lagos')) at time zone 'Africa/Lagos' as t
  ), active as (
    select e.id, e.title from public.events e
    where e.host_id = p_host and e.event_kind = 'rsvp' and e.status <> 'cancelled'
      -- A live event that picked a bigger plan is still on the free one until the plan is paid.
      and (e.rsvp_plan = 'free' or (e.status = 'published' and e.plan_paid_at is null))
      and coalesce(e.ends_at, e.starts_at + interval '6 hours') > now()
      and (p_exclude is null or e.id <> p_exclude)
    order by e.starts_at limit 1
  ), used as (
    select count(*)::int n from private.free_rsvp_log l, month_start m
    where l.host_id = p_host and l.created_at >= m.t and (p_exclude is null or l.event_id <> p_exclude)
  )
  select json_build_object(
    'limit', 2,
    'used', (select n from used),
    'active', (select json_build_object('id', id, 'title', title) from active),
    'resets_on', ((select t from month_start) + interval '1 month')::date,
    'can_create', (select n from used) < 2 and not exists (select 1 from active)
  )
$function$;

-- 3. RSVPs only for RSVP events (so the plan limit always applies), and at most 3 ticket emails a day to one address.
create index if not exists orders_email_recent_idx on public.orders (buyer_email, created_at) where buyer_email is not null;
CREATE OR REPLACE FUNCTION public.rsvp_submit(p_key text, p_event uuid, p_ticket_type uuid, p_name text, p_phone text, p_email text, p_answers jsonb, p_consent boolean, p_device text, p_net text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e public.events; t public.ticket_types; v_phone text; v_email text := nullif(lower(btrim(coalesce(p_email,''))), '');
  f jsonb; v_key text; v_val text; v_clean jsonb := '{}'::jsonb; v_order uuid; v_code text; v_ticket uuid; v_view text;
  v_dev text := nullif(left(btrim(coalesce(p_device,'')),64),''); v_net text := nullif(left(btrim(coalesce(p_net,'')),64),'');
  v_left boolean; v_mail text;
begin
  if p_key is null or not exists (select 1 from private.app_keys k where k.name = 'rsvp' and k.key_hash = extensions.digest(p_key, 'sha256')) then
    raise exception 'Please RSVP on the event page';
  end if;
  select * into e from public.events where id = p_event;
  if e.id is null or e.status <> 'published' or private.is_suspended(e.host_id) then raise exception 'This event isn''t taking RSVPs'; end if;
  if coalesce(e.ends_at, e.starts_at + interval '6 hours') < now() then raise exception 'This event has ended'; end if;
  if length(btrim(coalesce(p_name,''))) not between 2 and 80 then raise exception 'Enter your name'; end if;
  v_phone := private.normalize_ng_phone(p_phone);
  if v_phone is null then raise exception 'Enter a Nigerian phone number, like 0803 123 4567'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Check the email address'; end if;

  -- Read without a lock; the real "is there a place" check is the UPDATE at the end.
  select * into t from public.ticket_types where id = p_ticket_type and event_id = p_event;
  if t.id is null or e.event_kind <> 'rsvp' or t.price_kobo <> 0 or not t.on_sale then raise exception 'That option isn''t open'; end if;

  -- Already registered comes before "full", so a returning guest gets the right answer.
  if exists (select 1 from public.orders o where o.event_id = p_event and o.buyer_phone = v_phone and o.status in ('paid','pending')) then
    raise exception 'You''re already on the guest list with this number. Open the ticket link you saved, or ask the host to resend it.';
  end if;
  if t.sold >= t.quantity then raise exception 'Sorry, this option is full'; end if;
  if v_dev is not null and (select count(*) from public.orders o where o.event_id = p_event and o.device_key = v_dev and o.status = 'paid') >= 4 then
    raise exception 'This phone has already registered 4 guests for this event. Each guest should RSVP on their own phone.';
  end if;
  if v_net is not null and (select count(*) from public.orders o where o.event_id = p_event and o.net_key = v_net and o.created_at > now() - interval '10 minutes') >= 300 then
    raise exception 'Too many RSVPs from your network just now. Wait a few minutes and try again.';
  end if;

  for f in select * from jsonb_array_elements(e.rsvp_fields) loop
    v_key := f->>'key';
    if v_key = 'email' then
      if coalesce((f->>'required')::boolean, false) and v_email is null then raise exception 'Enter your email'; end if;
      continue;
    end if;
    v_val := left(btrim(coalesce(p_answers->>v_key, '')), 200);
    if coalesce((f->>'required')::boolean, false) and v_val = '' then raise exception '% is required', f->>'label'; end if;
    if v_val <> '' and f->>'type' = 'select' and not (f->'options' ? v_val) then raise exception 'Pick an option for %', f->>'label'; end if;
    if v_val <> '' then v_clean := v_clean || jsonb_build_object(v_key, v_val); end if;
  end loop;

  -- Ticket emails: at most 3 a day to one address, so RSVPs can't be used to flood someone's inbox.
  if v_email is not null and (select count(*) from public.orders o where o.buyer_email = v_email and o.created_at > now() - interval '24 hours') < 3 then
    v_mail := v_email;
  end if;

  insert into public.orders (event_id, buyer_name, buyer_phone, buyer_email, status, total_kobo, paid_at, answers, rating_consent, device_key, net_key)
    values (p_event, btrim(p_name), v_phone, v_email, 'paid', 0, now(), v_clean, coalesce(p_consent,false), v_dev, v_net)
    returning id, view_token into v_order, v_view;
  insert into public.tickets (order_id, event_id, ticket_type_id, price_kobo) values (v_order, p_event, t.id, 0)
    returning id, code into v_ticket, v_code;

  -- Locks from here to commit only. Anything raised below undoes the inserts above.
  if e.event_kind = 'rsvp' then
    perform pg_advisory_xact_lock(hashtextextended('ganor:rsvp:' || p_event::text, 0));
  end if;
  perform set_config('ganor.allow_sold', 'on', true);
  update public.ticket_types set sold = sold + 1 where id = t.id and sold < quantity
    returning true into v_left;
  perform set_config('ganor.allow_sold', '', true);
  if v_left is null then raise exception 'Sorry, this option is full'; end if;
  if e.event_kind = 'rsvp' and (select coalesce(sum(x.sold), 0) from public.ticket_types x where x.event_id = p_event and x.price_kobo = 0) > private.rsvp_cap(case when e.plan_paid_at is null then 'free' else e.rsvp_plan end) then
    raise exception 'This event is full. The host can open more places.';
  end if;

  return json_build_object('code', v_code, 'ticket_type', t.name, 'event', e.title, 'starts_at', e.starts_at,
    'view_token', v_view, 'phone', v_phone, 'email', v_mail, 'venue', e.venue_name || ', ' || e.city);
end $function$;

-- 4. Private events get a link that can't be guessed, made the first time they go live.
create or replace function private.private_event_link()
 returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if new.status = 'published' and new.visibility = 'private' and (tg_op = 'INSERT' or old.published_at is null)
     and new.slug !~ '-[0-9a-f]{16}$' then
    new.slug := btrim(left(regexp_replace(new.slug, '-[a-z0-9]{4}$', ''), 60), '-') || '-' || encode(extensions.gen_random_bytes(8), 'hex');
  end if;
  return new;
end $function$;
drop trigger if exists private_event_link on public.events;
create trigger private_event_link before insert or update of status, visibility on public.events for each row execute function private.private_event_link();

-- 5. Room for real use, not for filling the database: 50 drafts, 40 new events a day, 40 ticket types an event, 200 pictures.
create or replace function private.host_event_limits()
 returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if (select auth.role()) is distinct from 'authenticated' or private.hq_can('moderate') then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('ganor:events:' || new.host_id::text, 0));
  if (select count(*) from public.events e where e.host_id = new.host_id and e.status = 'draft') >= 50 then
    raise exception 'You have 50 drafts. Delete some you don''t need, or try again later.';
  end if;
  if (select count(*) from public.events e where e.host_id = new.host_id and e.created_at > now() - interval '24 hours') >= 40 then
    raise exception 'That''s a lot of new events for one day. Try again later.';
  end if;
  return new;
end $function$;
drop trigger if exists host_event_limits on public.events;
create trigger host_event_limits before insert on public.events for each row execute function private.host_event_limits();

create or replace function private.ticket_type_limit()
 returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if (select auth.role()) = 'authenticated' and (select count(*) from public.ticket_types t where t.event_id = new.event_id) >= 40 then
    raise exception 'An event can have up to 40 ticket types.';
  end if;
  return new;
end $function$;
drop trigger if exists ticket_type_limit on public.ticket_types;
create trigger ticket_type_limit before insert on public.ticket_types for each row execute function private.ticket_type_limit();

create or replace function private.can_upload_image()
 returns boolean language sql stable security definer set search_path to '' as $function$
  select (select auth.uid()) is not null and (select count(*) from storage.objects o
    where o.bucket_id in ('event-banners', 'host-logos') and o.name like (select auth.uid())::text || '/%') < 200
$function$;
revoke all on function private.can_upload_image() from public;
grant execute on function private.can_upload_image() to authenticated;
drop policy if exists "Hosts upload own images" on storage.objects;
create policy "Hosts upload own images" on storage.objects for insert to authenticated
  with check (bucket_id = any (array['event-banners', 'host-logos']) and (storage.foldername(name))[1] = ((select auth.uid()))::text and (select private.can_upload_image()));
revoke all on function private.private_event_link(), private.host_event_limits(), private.ticket_type_limit() from public;

-- 6. Permissions nobody uses. Row rules already blocked these; now the doors are gone too.
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
revoke insert, update, delete on public.orders, public.tickets, public.messaging_consents, public.messaging_suppressions, public.review_invites, public.host_review_summary from authenticated;
revoke insert, delete on public.profiles from authenticated;
revoke delete on public.host_contacts, public.review_reports from authenticated;
grant insert (review_id, reason) on public.review_reports to anon;
alter default privileges in schema public revoke truncate, references, trigger on tables from anon, authenticated;
alter default privileges in schema public revoke insert, update, delete on tables from anon;
do $$ begin
  if current_setting('server_version_num')::int >= 170000 then
    execute 'revoke maintain on all tables in schema public from anon, authenticated';
    execute 'alter default privileges in schema public revoke maintain on tables from anon, authenticated';
  end if;
end $$;
drop function if exists public.floor_guests(uuid);
