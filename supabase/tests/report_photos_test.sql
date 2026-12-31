-- The seller closes the listing while the report alert is still queued.
begin;
create function pg_temp.uid(n int) returns uuid language sql immutable as $$
  select ('ae550001-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
insert into auth.users (id, email, created_at, email_confirmed_at)
select pg_temp.uid(n), 'photo' || n || '@uwo.ca', now(), now() from generate_series(1, 2) n;
insert into public.profiles (id, name)
select pg_temp.uid(n), 'Student ' || n from generate_series(1, 2) n;
insert into storage.objects (bucket_id, name)
values ('listing-images', pg_temp.uid(1) || '/' || pg_temp.uid(3) || '/0.jpg');
insert into public.listings (id, seller_id, title, image_urls)
values (pg_temp.uid(3), pg_temp.uid(1), 'Lamp',
  array[coalesce((select value from private.settings where key = 'storage_base'), 'http://127.0.0.1:54321')
    || '/storage/v1/object/public/listing-images/' || pg_temp.uid(1) || '/' || pg_temp.uid(3) || '/0.jpg']);
insert into public.reports (id, reporter_id, target_type, target_listing_id, reason)
values (pg_temp.uid(4), pg_temp.uid(2), 'listing', pg_temp.uid(3), 'other');
do $$
declare
  photos text[];
  source uuid;
begin
  select image_urls into photos from public.listings where id = pg_temp.uid(3);
  select object_id into strict source from private.report_photos where report_id = pg_temp.uid(4);
  update public.listings set image_urls = '{}' where id = pg_temp.uid(3);
  if not exists (select 1 from private.deferred_photo_deletes where object_id = source) then
    raise exception 'Retire a photo removed by an edit after delivery';
  end if;
  update public.listings set image_urls = photos where id = pg_temp.uid(3);
  if exists (select 1 from private.removable_photos where id = source) then
    raise exception 'Keep a photo used again by the listing';
  end if;
  -- A worker that read its list before the photo came back, after the copy was
  -- made: the removal itself has to leave the photo alone.
  insert into storage.objects (bucket_id, name)
    select 'evidence', destination from private.report_photos where object_id = source;
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects where id = source;
  if not exists (select 1 from storage.objects where id = source) then
    raise exception 'A late removal took a photo that is in use again';
  end if;
  -- The same for a photo nobody queued: the app removing what it thinks is unused.
  delete from private.deferred_photo_deletes where object_id = source;
  delete from storage.objects where id = source;
  if not exists (select 1 from storage.objects where id = source)
     or not exists (select 1 from private.deferred_photo_deletes where object_id = source) then
    raise exception 'A photo in use must be kept and queued, whoever removes it';
  end if;
  delete from storage.objects where bucket_id = 'evidence' and name like pg_temp.uid(4) || '/%';
  perform set_config('storage.allow_delete_query', 'false', true);
end;
$$;
delete from public.listings where id = pg_temp.uid(3);

do $$
begin
  if not exists (
    select 1 from public.report_evidence_photos(pg_temp.uid(4)) p
    join storage.objects o on o.bucket_id = p.bucket and o.name = p.path
  ) and not exists (
    select 1 from public.reports_queue where id = pg_temp.uid(4) and photos_saved = 1
  ) then
    raise exception 'Retain the reported photo through delivery of the alert';
  end if;
end;
$$;
do $$
declare
  dest text;
begin
  select destination into strict dest from public.next_report_photos(pg_temp.uid(4));
  if not private.photo_is_held((select id from storage.objects where bucket_id = 'listing-images'
      and name = pg_temp.uid(1) || '/' || pg_temp.uid(3) || '/0.jpg')) then
    raise exception 'Keep the source until delivery';
  end if;
  insert into storage.objects (bucket_id, name) values ('evidence', dest);
  if not exists (select 1 from public.released_report_photos()
                 where path = pg_temp.uid(1) || '/' || pg_temp.uid(3) || '/0.jpg') then
    raise exception 'Release the original after delivery';
  end if;
  if exists (select 1 from public.next_report_photos(pg_temp.uid(4))) then
    raise exception 'Skip completed work';
  end if;
end;
$$;
select 'ALL REPORT PHOTO TESTS PASSED';
rollback;
