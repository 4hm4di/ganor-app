-- Saved pictures stay small, whatever sends them.
update storage.buckets set file_size_limit = 1048576 where id = 'event-banners';
update storage.buckets set file_size_limit = 524288 where id = 'host-logos';

-- Deleting a file needs permission to read it first. Without this, replaced pictures were never removed.
drop policy if exists "Hosts read own images" on storage.objects;
create policy "Hosts read own images" on storage.objects for select to authenticated
  using (bucket_id = any (array['event-banners', 'host-logos']) and (storage.foldername(name))[1] = (select auth.uid())::text);
