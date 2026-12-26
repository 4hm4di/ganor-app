-- Host marketing consent (Profile page). Off unless the host ticks it. Keeps what they agreed to and when.
create table public.host_marketing (
  host_id uuid primary key references public.profiles(id) on delete cascade,
  email_ok boolean not null,
  wording text not null check (char_length(wording) <= 40),
  granted_at timestamptz,
  withdrawn_at timestamptz
);
alter table public.host_marketing enable row level security;
revoke all on public.host_marketing from anon, authenticated;
grant select on public.host_marketing to authenticated;
create policy "Own marketing choice: read" on public.host_marketing for select to authenticated
  using ((select auth.uid()) = host_id or private.is_admin());

create function public.set_marketing_consent(p_ok boolean, p_wording text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_host uuid := (select auth.uid());
begin
  if v_host is null or not exists (select 1 from public.profiles where id = v_host) then raise exception 'Sign in again'; end if;
  if p_ok is null then raise exception 'Choose yes or no'; end if;
  insert into public.host_marketing as m (host_id, email_ok, wording, granted_at)
    values (v_host, p_ok, left(coalesce(p_wording, ''), 40), case when p_ok then now() end)
  on conflict (host_id) do update set
    email_ok = excluded.email_ok,
    wording = excluded.wording,
    granted_at = case when excluded.email_ok and not m.email_ok then now() else m.granted_at end,
    withdrawn_at = case when excluded.email_ok then null when m.email_ok then now() else m.withdrawn_at end;
end $$;
revoke all on function public.set_marketing_consent(boolean, text) from public, anon;
grant execute on function public.set_marketing_consent(boolean, text) to authenticated;
