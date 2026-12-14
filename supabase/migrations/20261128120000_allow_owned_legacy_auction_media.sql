-- Older objects may be stored under a former auth user UUID. Keep the bucket
-- private, but allow the current owner to read files referenced by their rows.
drop policy if exists auction_media_owned_records_select on storage.objects;

create policy auction_media_owned_records_select
on storage.objects
for select
to authenticated
using (
  bucket_id = 'auction-media'
  and (
    exists (
      select 1
      from public.publication_items pi
      join public.publications p on p.id = pi.publication_id
      where pi.storage_path = storage.objects.name
        and p.owner_id = (select auth.uid())
    )
    or exists (
      select 1
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      where oi.photo_storage_path = storage.objects.name
        and o.owner_id = (select auth.uid())
    )
  )
);
