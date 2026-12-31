-- Axis — keep a report's copy and photos, and a 1.0 edit, when people's work overlaps.
--
-- REPORTS. 0059 used one lock per owner for everything that touches photos. A report
-- about two people needs two of them, and a worker removing many people's photos
-- takes them in any order. If Postgres ended the report's wait to resolve a
-- deadlock, the whole copy was given up and the report marked 'no copy', which is
-- permanent. Now:
--   * a report only shuts out removals. It takes a hold on each owner, in order, and
--     keeps it until it commits. From then on its rows hold the photos (0059's
--     pending_report_photos), so there is no moment at which a photo that the copy
--     names can go. It no longer waits for edits, uploads or account deletions.
--   * a worker never waits. An owner who is busy keeps the photo, which is queued and
--     goes with a later run, a minute apart. The app only ever removes its own
--     user's photos, and waits its turn as before.
--   * if the hold is refused all the same, it is asked for again before anything is
--     read, three times in all. After that the people, listing and messages are saved
--     without it, and the photo list is left to the worker: reports_queue says
--     'photos not listed' with the reason. Only then can an original go before the
--     report commits, and it shows as unavailable.
--   * a list is only ever made under the hold. The alert's own request for photos
--     tries again as soon as the report is in, and so does the hourly run.
--
-- GIVING UP ON COPIES. mod.skip_photo_copies and those retries now take turns on the
-- report's copy, and the retry looks again once it is its turn. What a moderator gave
-- up on is not listed again.
--
-- EDIT REQUESTS from version 1.0 apply to the listing as they are filed. Filing one
-- first locked the seller's profile and then the listing, while deleting the
-- account does it the other way round (0059). The listing now comes first in both.
--
-- Functions and one trigger only: no table, row or grant changes and no signature
-- changes, so the deployed report-alert and photo-cleanup functions work before and
-- after it. supabase/README.md says how to undo it and apply it again.
--
-- Idempotent. Apply after 0062.

-- ---------------------------------------------------------------------------
-- Removals and what holds them off
-- ---------------------------------------------------------------------------
-- Shared, so reports about the same person do not wait for each other. Only
-- defer_photo_delete takes it exclusively. Several owners: in order of their id.
create or replace function private.hold_photos(p_owner text)
  returns void language sql set search_path = '' as $$
  select pg_advisory_xact_lock_shared(hashtextextended('axis:photo-removal:' || p_owner, 0))
$$;
revoke all on function private.hold_photos(text) from public, anon, authenticated;

-- 0059's body, with the second lock, and without waiting when it is not a person
-- asking. The checks come after the locks, in a statement of their own, so that they
-- see what the last holder did.
create or replace function private.defer_photo_delete()
  returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_owner text := split_part(old.name, '/', 1);
  v_photos bigint := hashtextextended('axis:photos:' || v_owner, 0);
  v_removal bigint := hashtextextended('axis:photo-removal:' || v_owner, 0);
  v_busy boolean := false;
begin
  if auth.uid() is not null then
    perform pg_advisory_xact_lock(v_photos);
    perform pg_advisory_xact_lock(v_removal);
  elsif not pg_try_advisory_xact_lock(v_photos) then
    v_busy := true;
  elsif not pg_try_advisory_xact_lock(v_removal) then
    v_busy := true;
  end if;
  if v_busy or private.photo_is_held(old.id) or private.photo_in_use(old.bucket_id, old.name) then
    insert into private.deferred_photo_deletes (object_id) values (old.id) on conflict do nothing;
    return null;
  end if;
  delete from private.deferred_photo_deletes where object_id = old.id;
  return old;
end;
$$;
revoke all on function private.defer_photo_delete() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------
-- True once the list is settled. Anything that fails is noted on the copy and left
-- for the next run. The hold has a block of its own: a failure while listing must not
-- let go of it.
create or replace function private.list_report_photos(p_report uuid)
  returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_listed_at timestamptz;
begin
  -- One at a time for each report, with mod.skip_photo_copies. Whoever waited here
  -- sees what the other one decided. A refusal costs this report its turn and not the
  -- rest of the hourly run.
  begin
    select photos_listed_at into v_listed_at from private.report_evidence
     where report_id = p_report for update;
    if not found then return false; end if;
    if v_listed_at is not null then return true; end if;
  exception when others then
    raise warning 'Report %: its copy is in use (%)', p_report, sqlerrm;
    return false;
  end;

  begin
    perform private.hold_photos(owner)
      from (select distinct split_part(path, '/', 1) as owner
              from public.report_evidence_photos(p_report) order by 1) owners;
  exception when others then
    raise warning 'Report % saved, its photos are not held yet (%)', p_report, sqlerrm;
    update private.report_evidence set photos_error = left(sqlstate || ' ' || sqlerrm, 300)
     where report_id = p_report;
    return false;
  end;
  begin
    perform private.queue_report_photos(p_report);
    return true;
  exception when others then
    raise warning 'Report % saved, its photos are not listed yet (%)', p_report, sqlerrm;
    update private.report_evidence set photos_error = left(sqlstate || ' ' || sqlerrm, 300)
     where report_id = p_report;
    return false;
  end;
end;
$$;
revoke all on function private.list_report_photos(uuid) from public, anon, authenticated;

create or replace function public.capture_report_evidence()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_owners     text[];
  v_again      text[];
  v_hold_error text;
begin
  -- Before anything is read, and until the report commits: otherwise a photo that the
  -- copy names can be taken off and removed in between. The owners are looked up again
  -- once they are held.
  for attempt in 1..3 loop
    begin
      v_hold_error := null;
      v_owners := private.report_photo_owners(new.target_user_id, new.target_listing_id);
      loop
        perform private.hold_photos(o) from unnest(v_owners) o;
        v_again := private.report_photo_owners(new.target_user_id, new.target_listing_id);
        exit when v_again <@ v_owners;
        v_owners := v_again;
      end loop;
      exit;
    exception
      -- Leaving this block lets go of any hold it did get, so whoever was waiting goes
      -- on. The next attempt starts with the first owner again.
      when deadlock_detected then
        v_hold_error := left(sqlstate || ' ' || sqlerrm, 300);
      when others then
        v_hold_error := left(sqlstate || ' ' || sqlerrm, 300);
        exit;
    end;
  end loop;
  if v_hold_error is not null then
    raise warning 'Report %: photos not held, copying the rest (%)', new.id, v_hold_error;
  end if;

  insert into private.report_evidence (
    report_id, reporter_id, reporter_name, reporter_email,
    target_user_id, target_name, target_email, target_profile,
    listing_id, listing, messages, photos_error)
  select new.id,
         new.reporter_id, rp.name, ru.email,
         new.target_user_id, tp.name, tu.email, to_jsonb(tp),
         new.target_listing_id, to_jsonb(l),
         (select jsonb_agg(to_jsonb(recent) order by (new.target_type = 'chat' and recent.listing_id is not distinct from new.target_listing_id) desc, recent.created_at, recent.id)
            from (select m.id, m.listing_id, m.sender_id, left(m.body, 4000) as body, m.reply_to_id, m.created_at
                    from public.messages m
                   where (m.sender_id = new.reporter_id and m.receiver_id = new.target_user_id)
                      or (m.sender_id = new.target_user_id and m.receiver_id = new.reporter_id)
                   order by (new.target_type = 'chat' and m.listing_id is not distinct from new.target_listing_id) desc,
                            m.created_at desc, m.id desc
                   limit 100) recent),
         v_hold_error
    from (select 1) one
    left join public.profiles rp on rp.id = new.reporter_id
    left join auth.users      ru on ru.id = new.reporter_id
    left join public.profiles tp on tp.id = new.target_user_id
    left join auth.users      tu on tu.id = new.target_user_id
    left join public.listings l  on l.id = new.target_listing_id;

  if v_hold_error is null then
    perform private.list_report_photos(new.id);
  end if;
  begin
    perform private.purge_closed_reports();
  exception when others then
    raise warning 'Report cleanup deferred (%)', sqlerrm;
  end;
  return new;
exception
  -- As in 0043: nothing that happens around a report may cost the report.
  when others then
    raise warning 'capture_report_evidence: report % kept without a copy (%)', new.id, sqlerrm;
    begin
      update public.reports set capture_error = left(sqlstate || ' ' || sqlerrm, 300) where id = new.id;
    exception when others then
      null;   -- the missing copy itself still shows in reports_queue
    end;
    return new;
end;
$$;
revoke all on function public.capture_report_evidence() from public, anon, authenticated;

-- Request this report's batch first, or rotate through outstanding work. A report
-- whose list is still to be made gets it here first, if the hold can be had.
create or replace function public.next_report_photos(p_report_id uuid default null)
  returns table (bucket text, path text, destination text)
  language sql security definer set search_path = '' as $$
  select private.list_report_photos(e.report_id) from private.report_evidence e
   where e.report_id = p_report_id and e.photos_listed_at is null;

  with batch as (
    select j.report_id, j.object_id from private.report_photos j
    join private.pending_report_photos p using (report_id, object_id)
    where p_report_id is null or j.report_id = p_report_id
    order by j.last_attempt nulls first, j.report_id, j.object_id
    limit 16 for update of j skip locked
  ), attempted as (
    update private.report_photos j set last_attempt = clock_timestamp(), attempts = j.attempts + 1
    from batch b where j.report_id = b.report_id and j.object_id = b.object_id
    returning j.object_id, j.destination
  )
  select o.bucket_id, o.name, a.destination from attempted a join storage.objects o on o.id = a.object_id;
$$;
revoke all on function public.next_report_photos(uuid) from public, anon, authenticated;
grant execute on function public.next_report_photos(uuid) to service_role;

-- 0060's body, taking its turn with list_report_photos first.
create or replace function mod.skip_photo_copies(p_report uuid, p_by text, p_note text)
  returns text
  language plpgsql
  set search_path = ''
as $$
declare
  v_skipped integer;
begin
  perform mod.assert_report(p_report);
  perform 1 from private.report_evidence where report_id = p_report for update;
  delete from private.report_photos j using private.pending_report_photos p
   where p.report_id = p_report and j.report_id = p.report_id and j.object_id = p.object_id;
  get diagnostics v_skipped = row_count;
  -- What is left is held only because the list was never worked out.
  v_skipped := v_skipped + (select count(*) from private.pending_report_photos where report_id = p_report);
  update private.report_evidence
     set photos_listed_at = now(),
         photos_expected = (select count(*) from public.report_evidence_photos(p_report))
   where report_id = p_report and photos_listed_at is null;
  if v_skipped = 0 then
    raise exception 'no photo copies are waiting for report %', p_report;
  end if;
  insert into mod.actions (by_whom, action, report_id, note, details)
  values (p_by, 'skip_photo_copies', p_report, p_note, jsonb_build_object('photos', v_skipped));
  perform private.request_photo_cleanup();
  return format('Gave up on %s photo copy(ies).', v_skipped);
end;
$$;
revoke all on function mod.skip_photo_copies(uuid, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Edit requests from version 1.0
-- ---------------------------------------------------------------------------
-- BEFORE the insert, so ahead of the foreign key checks that lock the profile. Only
-- the caller's own listing: anything else is for row level security to refuse.
create or replace function private.lock_edited_listing()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and new.requester_id is distinct from auth.uid() then
    return new;
  end if;
  perform 1 from public.listings l
   where l.id = new.listing_id and l.seller_id = new.requester_id
     for no key update;
  return new;
end;
$$;
revoke all on function private.lock_edited_listing() from public, anon, authenticated;

drop trigger if exists axis_lock_edited_listing on public.listing_edit_requests;
create trigger axis_lock_edited_listing
  before insert on public.listing_edit_requests
  for each row when (new.status = 'pending')
  execute function private.lock_edited_listing();

-- 0062's body, with every listing it will change locked first and in the order an
-- account deletion uses. One seller can have several requests waiting.
create or replace function private.apply_pending_edits()
  returns void language plpgsql set search_path = '' as $$
declare
  r record;
begin
  perform 1 from public.listings l
   where exists (select 1 from public.listing_edit_requests q
                  where q.listing_id = l.id and q.status = 'pending')
   order by l.id for no key update;

  for r in select id from public.listing_edit_requests where status = 'pending' order by created_at, id loop
    begin
      perform public.apply_listing_edit(r.id);
    exception
      when check_violation or raise_exception then
        -- Only the listing validators can decline an edit. A database error
        -- should roll back the whole run so that a retry sees the same request.
        if sqlerrm not in (
          'A title needs between 1 and 200 characters.',
          'That category isn''t available.',
          'A listing can have up to 8 photos.',
          'Photos must be uploaded through Axis. Please add them again.',
          'One of these photos is no longer available. Please add it again.',
          'This listing contains language that isn''t allowed on Axis. Please reword it and try again.'
        ) then
          raise;
        end if;
        raise warning 'edit request % not applied: %', r.id, sqlerrm;
        update public.listing_edit_requests set status = 'rejected', reviewed_at = now() where id = r.id;
    end;
  end loop;
end;
$$;
revoke all on function private.apply_pending_edits() from public, anon, authenticated;
