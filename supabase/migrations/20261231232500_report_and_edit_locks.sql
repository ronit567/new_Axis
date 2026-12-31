-- Axis — keep a report's copy, and a 1.0 edit, when two people's work overlaps.
--
-- REPORTS. 0059 takes the photo locks before it reads what was reported. If
-- Postgres ended that wait to resolve a deadlock, the whole copy was given up and
-- the report was marked 'no copy', which is permanent. Now:
--   * with the locks, nothing changes: the copy and its photo list are made
--     together, and no photo can go in between.
--   * without them the people, listing and messages are saved anyway, and the photo
--     list is left for later. Until it is made, every original the copy names that
--     is still stored is held (0059's pending_report_photos), and reports_queue
--     says 'photos not listed' with the reason.
--   * a list is only ever made under the locks. The alert's own request for photos
--     tries again as soon as the report is in, and so does the hourly run.
--
-- EDIT REQUESTS from version 1.0 apply to the listing as they are filed. Filing one
-- first locked the seller's profile and then the listing, while deleting the
-- account does it the other way round (0059). The listing now comes first in both.
--
-- Functions and one trigger only: no table, row, grant or signature changes, so the
-- deployed report-alert and photo-cleanup functions work before and after it.
--
-- Idempotent. Apply after 0062.

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------
-- True once the list is made. Anything that fails is noted on the copy and left for
-- the next run. The locks have a block of their own: a failure while listing must
-- not let go of them, because a removal running at the same moment has to wait and
-- then find the photos held.
create or replace function private.list_report_photos(p_report uuid)
  returns boolean language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform private.lock_photos(owner)
      from (select distinct split_part(path, '/', 1) as owner
              from public.report_evidence_photos(p_report) order by 1) owners;
  exception when others then
    raise warning 'Report % saved, its photos are not locked yet (%)', p_report, sqlerrm;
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
  v_lock_error text;
begin
  -- Before anything is read: otherwise a photo that the copy names can be taken
  -- off and removed between the reading and the lock. The owners are looked up
  -- again once their locks are held.
  begin
    v_owners := private.report_photo_owners(new.target_user_id, new.target_listing_id);
    loop
      perform private.lock_photos(o) from unnest(v_owners) o;
      v_again := private.report_photo_owners(new.target_user_id, new.target_listing_id);
      exit when v_again <@ v_owners;
      v_owners := v_again;
    end loop;
  exception when others then
    -- Leaving this block lets go of any lock it did get, so whoever was waiting
    -- goes on. Not tried again here: the person filing the report is waiting too.
    v_lock_error := left(sqlstate || ' ' || sqlerrm, 300);
    raise warning 'Report %: photos not locked, copying the rest (%)', new.id, sqlerrm;
  end;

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
         v_lock_error
    from (select 1) one
    left join public.profiles rp on rp.id = new.reporter_id
    left join auth.users      ru on ru.id = new.reporter_id
    left join public.profiles tp on tp.id = new.target_user_id
    left join auth.users      tu on tu.id = new.target_user_id
    left join public.listings l  on l.id = new.target_listing_id;

  if v_lock_error is null then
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
-- whose list is still to be made gets it here first, if the locks can be had.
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
