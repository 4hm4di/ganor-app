-- Applied to live as migration rsvp_rush.
-- 1. The "already on the guest list" check looks the phone number up directly instead of reading every guest.
create index if not exists orders_event_phone_idx on public.orders (event_id, buyer_phone);

-- 2. One network may send 300 RSVPs per event in 10 minutes (was 40): guests on campus, venue or mobile
--    networks often share one address. Changes only that number in rsvp_submit.
do $$
declare v_old text; v_new text;
begin
  v_old := pg_get_functiondef('public.rsvp_submit(text,uuid,uuid,text,text,text,jsonb,boolean,text,text)'::regprocedure);
  v_new := replace(v_old, 'interval ''10 minutes'') >= 40 then', 'interval ''10 minutes'') >= 300 then');
  if v_new = v_old then raise exception 'rsvp_submit: network limit not found, nothing changed'; end if;
  execute v_new;
end $$;
