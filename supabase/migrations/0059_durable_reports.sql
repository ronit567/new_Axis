-- Axis — 0059: a report keeps its own record of what was reported.
--
-- Reports retain their contents when a listing or account is removed.
--   * private.report_evidence holds a copy, taken when the report is filed: who
--     reported whom, the listing as it was, and the latest messages between the
--     two people.
--   * the links on public.reports become ON DELETE SET NULL. 0011's
--     reports_target_present has to go with that change: nulling the last link
--     would violate it, and the listing or account delete would then fail. The
--     same rule is applied on insert instead, by normalise_report().
--   * the listing's photos are copied to a private `evidence` bucket by the
--     report-alert function, since SQL cannot copy a stored file. The folder is
--     the report id.
--
-- It also adds an optional note, four reasons (scam, threat, explicit,
-- underage), and settles who a report is about: for a listing report the server
-- fills in the seller, and a chat report has to be about someone the reporter
-- really has a conversation with, or it is recorded as a report about that
-- person.
--
-- RETENTION. A closed report and its evidence are deleted 180 days after it was
-- closed. Hourly maintenance and new reports both run the cleanup.
-- The alert function copies and retires files through the Storage API.
--
-- REMOVING A PHOTO always goes through the Storage API, because deleting the row
-- in SQL leaves the stored file behind. private.deferred_photo_deletes is the
-- queue. A photo leaves it once no report is waiting for a copy and nothing
-- shows it any more. A trigger on storage.objects checks both at the moment of
-- every removal, whoever asked: a worker, the app or the dashboard. A photo that
-- has to stay is kept and queued, and goes when it is free.
--
-- WHEN A COPY FAILS the report is still filed, and reports_queue.evidence_status
-- says what is missing. The list of photos can be rebuilt from the saved copy and
-- is retried, and until that works the photos named in the copy are held too. A
-- copy that was never saved cannot be rebuilt: the listing and messages may have
-- changed since, so it stays marked as missing.
--
-- Every reason and column version 1.0 sends is still accepted.
--
-- Idempotent. Apply after 0058. Deploy the matching report-alert function in the
-- same step for the photo copies.

-- ---------------------------------------------------------------------------
-- public.reports
-- ---------------------------------------------------------------------------
alter table public.reports
  add column if not exists note            text,
  add column if not exists resolved_at     timestamptz,
  add column if not exists resolution_note text,
  -- Why the copy was not saved. Not granted to clients.
  add column if not exists capture_error   text;

alter table public.reports alter column reporter_id drop not null;
alter table public.reports
  drop constraint if exists reports_target_present,
  drop constraint if exists reports_reporter_id_fkey,
  drop constraint if exists reports_target_user_id_fkey,
  drop constraint if exists reports_target_listing_id_fkey,
  drop constraint if exists reports_reason_check,
  drop constraint if exists reports_note_length;
alter table public.reports
  add constraint reports_reporter_id_fkey
    foreign key (reporter_id) references public.profiles (id) on delete set null,
  add constraint reports_target_user_id_fkey
    foreign key (target_user_id) references public.profiles (id) on delete set null,
  add constraint reports_target_listing_id_fkey
    foreign key (target_listing_id) references public.listings (id) on delete set null,
  -- Keep in step with ReportReason in src/types/index.ts.
  add constraint reports_reason_check check (reason in (
    'spam', 'prohibited_item', 'harassment', 'other',
    'scam', 'threat', 'explicit', 'underage')),
  add constraint reports_note_length check (length(note) <= 500);

grant insert (note) on public.reports to authenticated;

-- A reporter can read their own reports (0011), but not what the moderator wrote
-- down when closing one.
revoke select on public.reports from anon, authenticated;
grant select (id, reporter_id, target_type, target_user_id, target_listing_id,
              reason, note, status, created_at, resolved_at)
  on public.reports to authenticated;

-- Reports closed before this migration have no closing time on record. Count
-- their retention from today rather than deleting them on the next insert.
update public.reports set resolved_at = now()
 where status in ('resolved', 'dismissed') and resolved_at is null;

create or replace function public.stamp_report_resolved()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.status in ('resolved', 'dismissed') then
    new.resolved_at := coalesce(old.resolved_at, now());
  else
    new.resolved_at := null;
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_report_resolved() from public, anon, authenticated;

drop trigger if exists trg_reports_stamp_resolved on public.reports;
create trigger trg_reports_stamp_resolved
  before update of status on public.reports
  for each row execute function public.stamp_report_resolved();

-- ---------------------------------------------------------------------------
-- The copy. No foreign key to people or listings, on purpose: it has to outlive
-- them. private is not an exposed schema; read it from the SQL editor.
-- ---------------------------------------------------------------------------
create table if not exists private.report_evidence (
  report_id       uuid primary key references public.reports (id) on delete cascade,
  captured_at     timestamptz not null default now(),
  reporter_id     uuid,
  reporter_name   text,
  reporter_email  text,
  target_user_id  uuid,
  target_name     text,
  target_email    text,
  target_profile  jsonb,
  listing_id      uuid,
  listing         jsonb,
  messages        jsonb
);

alter table private.report_evidence
  add column if not exists original_target_user_id uuid,
  add column if not exists target_mismatch boolean not null default false,
  -- Null until the photo list has been worked out. Zero expected photos and a
  -- list that failed are different things.
  add column if not exists photos_listed_at timestamptz,
  add column if not exists photos_expected integer,
  add column if not exists photos_error text;

comment on table private.report_evidence is
  'What was reported, as it was when the report was filed. Deleted with its report, 180 days after the report is closed.';

revoke all on private.report_evidence from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Before the insert: who is this about?
-- Named to sort before trg_reports_rate_limit, whose duplicate check compares
-- the values this function settles on.
-- ---------------------------------------------------------------------------
create or replace function public.normalise_report()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if auth.uid() is not null and new.reporter_id is distinct from auth.uid() then
    return new;   -- not the caller's own report; row level security refuses it
  end if;

  new.note := nullif(btrim(new.note), '');

  if new.target_type = 'listing' and new.target_listing_id is not null then
    select l.seller_id into new.target_user_id
      from public.listings l where l.id = new.target_listing_id;
    if not found then
      raise exception 'This listing is no longer available. You can report the seller from their profile instead.';
    end if;
  elsif new.target_type = 'listing' or new.target_user_id is null then
    raise exception 'A report needs to say what it is about.' using errcode = 'check_violation';
  else
    -- Context only: a listing that belongs to neither person says nothing about
    -- this report.
    if new.target_listing_id is not null and not exists (
      select 1 from public.listings l
       where l.id = new.target_listing_id
         and l.seller_id in (new.reporter_id, new.target_user_id)
    ) then
      new.target_listing_id := null;
    end if;
    -- A chat can be opened, and reported, before anything has been said in it.
    -- Keep the report, but as one about the person.
    if new.target_type = 'chat' and not exists (
      select 1 from public.messages m
       where (m.sender_id = new.reporter_id and m.receiver_id = new.target_user_id)
          or (m.sender_id = new.target_user_id and m.receiver_id = new.reporter_id)
    ) then
      new.target_type := 'user';
    end if;
  end if;

  if new.target_user_id = new.reporter_id then
    raise exception 'You can''t report yourself.';
  end if;

  return new;
end;
$$;
revoke all on function public.normalise_report() from public, anon, authenticated;

drop trigger if exists trg_reports_a_normalise on public.reports;
create trigger trg_reports_a_normalise
  before insert on public.reports
  for each row execute function public.normalise_report();

-- ---------------------------------------------------------------------------
-- 0036/0046's limits, one insert at a time per reporter. A second report about
-- the same thing is still refused while the first is open, except that something
-- more serious can always be added to an earlier, milder report.
-- ---------------------------------------------------------------------------
create or replace function public.enforce_report_rate_limit()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if auth.uid() is not null and new.reporter_id is distinct from auth.uid() then
    return new;   -- not the caller's own report; row level security refuses it
  end if;

  perform pg_advisory_xact_lock(hashtextextended('axis:report:' || new.reporter_id, 0));

  if (select count(*) from public.reports
       where reporter_id = new.reporter_id
         and created_at > now() - interval '1 day') >= 20 then
    raise exception 'You have filed too many reports today. If something urgent needs attention, email axis.app@outlook.com.';
  end if;

  if exists (
    select 1 from public.reports r
     where r.reporter_id = new.reporter_id
       and r.status in ('open', 'reviewing')
       and r.target_type = new.target_type
       and r.target_user_id is not distinct from new.target_user_id
       and r.target_listing_id is not distinct from new.target_listing_id
       and (new.reason not in ('threat', 'explicit', 'underage') or r.reason = new.reason)
  ) then
    raise exception 'You have already reported this. Our team is reviewing it.';
  end if;

  return new;
end;
$$;
revoke all on function public.enforce_report_rate_limit() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- After the insert: take the copy, and drop what has passed its retention.
-- ---------------------------------------------------------------------------
create or replace function private.purge_closed_reports()
  returns void
  language sql
  security definer
  set search_path = ''
as $$
  delete from public.reports
   where status in ('resolved', 'dismissed')
     and resolved_at < now() - interval '180 days';
$$;
revoke all on function private.purge_closed_reports() from public, anon, authenticated;

-- Whose photos a report needs: the reported person's, and the listing's seller's.
-- They differ when a chat about the reporter's own listing is reported. In order,
-- so that two reports take their locks the same way round.
create or replace function private.report_photo_owners(p_person uuid, p_listing uuid)
  returns text[] language sql volatile set search_path = '' as $$
  select array(
    select p_person::text where p_person is not null
    union
    select l.seller_id::text from public.listings l where l.id = p_listing
    order by 1)
$$;
revoke all on function private.report_photo_owners(uuid, uuid) from public, anon, authenticated;

create or replace function public.capture_report_evidence()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_owners text[] := private.report_photo_owners(new.target_user_id, new.target_listing_id);
  v_again  text[];
begin
  -- Before anything is read: otherwise a photo that the copy names can be taken
  -- off and removed between the reading and the lock. The owners are looked up
  -- again once their locks are held.
  loop
    perform private.lock_photos(o) from unnest(v_owners) o;
    v_again := private.report_photo_owners(new.target_user_id, new.target_listing_id);
    exit when v_again <@ v_owners;
    v_owners := v_again;
  end loop;

  insert into private.report_evidence (
    report_id, reporter_id, reporter_name, reporter_email,
    target_user_id, target_name, target_email, target_profile,
    listing_id, listing, messages)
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
                   limit 100) recent)
    from (select 1) one
    left join public.profiles rp on rp.id = new.reporter_id
    left join auth.users      ru on ru.id = new.reporter_id
    left join public.profiles tp on tp.id = new.target_user_id
    left join auth.users      tu on tu.id = new.target_user_id
    left join public.listings l  on l.id = new.target_listing_id;

  perform private.list_report_photos(new.id);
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

drop trigger if exists reports_capture_evidence on public.reports;
create trigger reports_capture_evidence
  after insert on public.reports
  for each row execute function public.capture_report_evidence();

-- ---------------------------------------------------------------------------
-- The photo copies. A private bucket with no policy at all: only the service key
-- and the dashboard reach it.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidence', 'evidence', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false;

-- Which stored files belong to a report: the listing's photos and the reported
-- person's profile photo, as bucket and path.
create or replace function public.report_evidence_photos(p_report_id uuid)
  returns table (bucket text, path text)
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select 'listing-images', p.path
    from private.report_evidence e
   cross join lateral jsonb_array_elements_text(coalesce(e.listing -> 'image_urls', '[]')) u(url)
   cross join lateral (
     select substring(u.url from '/storage/v1/object/public/listing-images/([^?#]+)$') as path) p
   where e.report_id = p_report_id
     and starts_with(p.path, (e.listing ->> 'seller_id') || '/')
  union
  select 'avatars', e.target_profile ->> 'avatar_url'
    from private.report_evidence e
   where e.report_id = p_report_id
     and starts_with(e.target_profile ->> 'avatar_url', e.target_user_id || '/')
$$;

-- Copies whose report has been deleted, for the function to remove.
create or replace function public.expired_report_evidence()
  returns table (path text)
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'evidence'
     and not exists (select 1 from public.reports r where r.id::text = split_part(o.name, '/', 1))
   order by o.name
   limit 100
$$;

revoke all on function public.report_evidence_photos(uuid), public.expired_report_evidence()
  from public, anon, authenticated;
grant execute on function public.report_evidence_photos(uuid), public.expired_report_evidence()
  to service_role;

-- A job refers to the original object id, so reusing a path never changes the
-- file being requested. Storage itself records completion in the evidence bucket.
create table if not exists private.report_photos (
  report_id uuid not null references private.report_evidence(report_id) on delete cascade,
  object_id uuid not null,
  destination text not null,
  last_attempt timestamptz,
  attempts integer not null default 0,
  primary key (report_id, object_id)
);
alter table private.report_photos add column if not exists attempts integer not null default 0;
create index if not exists report_photos_source on private.report_photos(object_id);
create index if not exists report_evidence_unlisted on private.report_evidence(report_id)
  where photos_listed_at is null;
-- No foreign key to storage.objects: checking one locks the photo's row, which a
-- removal already holds while it waits for lock_photos below.
create table if not exists private.deferred_photo_deletes (
  object_id uuid primary key,
  queued_at timestamptz not null default now()
);
alter table private.deferred_photo_deletes
  add column if not exists queued_at timestamptz not null default now(),
  drop constraint if exists deferred_photo_deletes_object_id_fkey;
revoke all on private.report_photos, private.deferred_photo_deletes from public, anon, authenticated, service_role;

-- One owner's photos at a time. A removal takes this lock, and so do an upload, the
-- deletion of the account, and anything that starts to need a photo: a report, a new
-- listing or profile, or an edit that adds one. Whoever comes second sees what the
-- first one did.
--
-- ORDER. Take row locks first and this lock after them. An edit has locked its
-- listing or profile before any trigger can run, so the other way round would
-- deadlock with it.
create or replace function private.lock_photos(p_owner text)
  returns void language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('axis:photos:' || p_owner, 0))
$$;
revoke all on function private.lock_photos(text) from public, anon, authenticated;

create or replace function private.queue_report_photos(p_report uuid)
  returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into private.report_photos (report_id, object_id, destination)
  select p_report, o.id, p_report || '/' ||
         case when p.bucket = 'avatars' then 'profile-' else 'listing-' end ||
         split_part(p.path, '/', -1)
    from public.report_evidence_photos(p_report) p
    join storage.objects o on o.bucket_id = p.bucket and o.name = p.path
  on conflict do nothing;
  update private.report_evidence
     set photos_listed_at = now(), photos_error = null,
         photos_expected = (select count(*) from public.report_evidence_photos(p_report))
   where report_id = p_report;
end;
$$;
revoke all on function private.queue_report_photos(uuid) from public, anon, authenticated;

-- The same, but a failure is noted on the copy and left for the next run. The lock
-- is taken outside the block that can fail, which would let go of it: a removal
-- running at the same moment has to wait, and then find the photos held.
create or replace function private.list_report_photos(p_report uuid)
  returns boolean language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform private.lock_photos(owner)
      from (select distinct split_part(path, '/', 1) as owner
              from public.report_evidence_photos(p_report) order by 1) owners;
  exception when others then
    raise warning 'Report %: photos not locked (%)', p_report, sqlerrm;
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

-- Works from the saved copy, so only for reports that have one.
create or replace function private.retry_report_photo_lists()
  returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_done integer := 0;
begin
  for r in select report_id from private.report_evidence where photos_listed_at is null
            order by captured_at limit 500 loop
    if private.list_report_photos(r.report_id) then v_done := v_done + 1; end if;
  end loop;
  return v_done;
end;
$$;
revoke all on function private.retry_report_photo_lists() from public, anon, authenticated;

-- Copies still to be made. A photo whose original is gone is not one of them.
-- While a report's list has not been worked out, every photo its saved copy names
-- counts, so an original cannot go before the retry gets to it.
create or replace view private.pending_report_photos as
  select j.* from private.report_photos j
   where exists (select 1 from storage.objects source where source.id = j.object_id)
     and not exists (select 1 from storage.objects o
                      where o.bucket_id = 'evidence' and o.name = j.destination)
  union all
  select e.report_id, o.id, null, null, 0
    from private.report_evidence e
   cross join lateral public.report_evidence_photos(e.report_id) p
    join storage.objects o on o.bucket_id = p.bucket and o.name = p.path
   where e.photos_listed_at is null
     and not exists (select 1 from private.report_photos j
                      where j.report_id = e.report_id and j.object_id = o.id);
revoke all on private.pending_report_photos from public, anon, authenticated, service_role;

-- Storage requests leave a held file alone. Listing, profile and moderation
-- cleanup can finish their transactions and defer just that file to the worker.
create or replace function private.photo_is_held(p_id uuid)
  returns boolean language sql security definer set search_path = '' as $$
  select exists (select 1 from private.pending_report_photos where object_id = p_id)
$$;
revoke all on function private.photo_is_held(uuid) from public, anon;
grant execute on function private.photo_is_held(uuid) to authenticated, service_role;

-- Whether a listing or profile shows this photo right now. A listing's photos
-- sit in <seller>/<listing>/, a profile's in <person>/. 0060 adds that a listing
-- a moderator removed no longer counts.
create or replace function private.as_uuid(p_text text)
  returns uuid language sql immutable set search_path = '' as $$
  select case when pg_input_is_valid(p_text, 'uuid') then p_text::uuid end
$$;
-- Version 1.0's edit requests can still name a photo the listing has dropped.
create or replace function private.photo_is_proposed(p_name text)
  returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.listing_edit_requests r,
           unnest(coalesce(r.proposed_image_urls, '{}') || coalesce(r.proposed_thumb_urls, '{}')) url
     where r.listing_id = private.as_uuid(split_part(p_name, '/', 2)) and r.status = 'pending'
       and substring(url from '/listing-images/([^?#]+)') = p_name)
$$;
create or replace function private.photo_in_use(p_bucket text, p_name text)
  returns boolean language sql stable security definer set search_path = '' as $$
  select case p_bucket
    when 'avatars' then exists (
      select 1 from public.profiles p
       where p.id = private.as_uuid(split_part(p_name, '/', 1)) and p.avatar_url = p_name)
    when 'listing-images' then exists (
      select 1 from public.listings l, unnest(l.image_urls || l.thumb_urls) url
       where l.id = private.as_uuid(split_part(p_name, '/', 2))
         and substring(url from '/listing-images/([^?#]+)') = p_name)
      or private.photo_is_proposed(p_name)
    else false end
$$;
revoke all on function private.as_uuid(text), private.photo_is_proposed(text), private.photo_in_use(text, text)
  from public, anon, authenticated;
grant execute on function private.photo_in_use(text, text) to service_role;

drop policy if exists report_photo_delete on storage.objects;
create policy report_photo_delete on storage.objects as restrictive for delete to authenticated
  using (not private.photo_is_held(id));

-- This is the last word on every removal, whoever asked and however old their list
-- is. Storage deletes the row first and the file only if the row went, in one
-- transaction, so keeping the row keeps the file. Version 1.0 removes a profile
-- photo before it clears the profile: that photo is queued here and goes when the
-- profile lets go of it.
create or replace function private.defer_photo_delete()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_photos(split_part(old.name, '/', 1));
  if private.photo_is_held(old.id) or private.photo_in_use(old.bucket_id, old.name) then
    insert into private.deferred_photo_deletes (object_id) values (old.id) on conflict do nothing;
    return null;
  end if;
  delete from private.deferred_photo_deletes where object_id = old.id;
  return old;
end;
$$;
revoke all on function private.defer_photo_delete() from public, anon, authenticated;
drop trigger if exists axis_defer_photo_delete on storage.objects;
create trigger axis_defer_photo_delete before delete on storage.objects
  for each row when (old.bucket_id in ('listing-images', 'avatars'))
  execute function private.defer_photo_delete();

-- Queued photos that can go now.
create or replace view private.removable_photos as
  select o.id, o.bucket_id, o.name, d.queued_at
    from private.deferred_photo_deletes d
    join storage.objects o on o.id = d.object_id
   where not exists (select 1 from private.pending_report_photos p where p.object_id = o.id)
     and not private.photo_in_use(o.bucket_id, o.name);
revoke all on private.removable_photos from public, anon, authenticated, service_role;

-- The photo worker (0054) also takes the queue. A deleted account's photo still
-- waiting for its copy is left off the list and returns to it once the copy
-- exists, so the account stays queued until every photo is gone.
create or replace view public.pending_account_photos as
  select o.bucket_id, o.name
  from private.account_photo_cleanup q
  join storage.objects o on o.path_tokens[1] = q.user_id::text
  where o.bucket_id in ('listing-images', 'avatars')
    and not exists (select 1 from auth.users u where u.id = q.user_id)
    and not exists (select 1 from private.pending_report_photos p where p.object_id = o.id)
  union
  select bucket_id, name from private.removable_photos;

-- 0054's body, for both queues: a request only when there is something to remove.
create or replace function private.dispatch_photo_cleanup()
returns void language plpgsql security definer set search_path = '' as $$
declare
  endpoint text;
  token text;
begin
  delete from private.account_photo_cleanup q
    where not exists (select from storage.objects o
      where o.path_tokens[1] = q.user_id::text and o.bucket_id in ('listing-images','avatars'));
  delete from private.deferred_photo_deletes d
    where not exists (select from storage.objects o where o.id = d.object_id);
  if not exists (select from public.pending_account_photos) then return; end if;
  select decrypted_secret into endpoint from vault.decrypted_secrets where name = 'photo_cleanup_url';
  select decrypted_secret into token from vault.decrypted_secrets where name = 'photo_cleanup_secret';
  if nullif(endpoint, '') is null or nullif(token, '') is null then
    raise exception 'Photo cleanup is not configured';
  end if;
  perform net.http_post(url := endpoint, headers := jsonb_build_object(
    'Content-Type', 'application/json', 'x-axis-cleanup-secret', token),
    body := '{}'::jsonb, timeout_milliseconds := 30000);
end;
$$;

-- For work that must not fail because the worker is unavailable. The photos stay
-- queued and the every-minute job tries again.
create or replace function private.request_photo_cleanup()
  returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform private.dispatch_photo_cleanup();
  return true;
exception when others then
  raise warning 'Photos queued, worker not reached (%)', sqlerrm;
  return false;
end;
$$;
revoke all on function private.request_photo_cleanup() from public, anon, authenticated;

-- A deleted listing's photos join the queue. 0030, 0047 and 0054 removed the rows
-- here, which left the files. An account being deleted queues its own (0054).
create or replace function public.cleanup_deleted_listing_images()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into private.deferred_photo_deletes (object_id)
  select o.id from storage.objects o join deleted d
      on o.path_tokens[1] = d.seller_id::text and o.path_tokens[2] = d.id::text
    where o.bucket_id = 'listing-images'
      and not exists (select from private.account_photo_cleanup q where q.user_id = d.seller_id)
  on conflict do nothing;
  if found then perform private.request_photo_cleanup(); end if;
  return null;
end;
$$;

-- An upload is registered here after its file is stored. If the account went in the
-- meantime the registration is refused, and Storage removes the file it had stored.
-- One that is registered first is seen by the deletion, which queues it.
create or replace function private.check_photo_owner()
  returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := private.as_uuid(split_part(new.name, '/', 1));
begin
  -- Not a person's folder, or not the caller's own: row level security decides.
  if v_owner is null or auth.uid() <> v_owner then return new; end if;
  perform private.lock_photos(v_owner::text);
  if not exists (select 1 from auth.users u where u.id = v_owner) then
    raise exception 'This account no longer exists.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
revoke all on function private.check_photo_owner() from public, anon, authenticated;
drop trigger if exists axis_check_photo_owner on storage.objects;
create trigger axis_check_photo_owner before insert on storage.objects
  for each row when (new.bucket_id in ('listing-images', 'avatars'))
  execute function private.check_photo_owner();

-- The deletion's side of it, for the dashboard and both of the app's calls: they all
-- end in this row being deleted. See lock_photos for the order.
create or replace function private.lock_account_photos()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Edits under way go first: one that notifies people needs the profile after its
  -- listing. A report needs them in the other order, and this lock lets it through.
  perform 1 from public.listings l where l.seller_id = old.id order by l.id for no key update;
  perform 1 from public.profiles p where p.id = old.id for update;
  perform 1 from public.listings l where l.seller_id = old.id order by l.id for update;
  perform private.lock_photos(old.id::text);
  return old;
end;
$$;
revoke all on function private.lock_account_photos() from public, anon, authenticated;
drop trigger if exists axis_lock_account_photos on auth.users;
create trigger axis_lock_account_photos before delete on auth.users
  for each row execute function private.lock_account_photos();

-- However an account is deleted, the dashboard included, everything in its photo
-- folders is queued. Listings cascade on their own, but a profile photo or a
-- leftover upload has nothing else pointing at it.
create or replace function private.queue_deleted_account_photos()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into private.account_photo_cleanup (user_id)
  select old.id where exists (
    select from storage.objects o
     where o.path_tokens[1] = old.id::text and o.bucket_id in ('listing-images', 'avatars'))
  on conflict do nothing;
  -- The app's own deletion calls have queued it already, and ask for themselves.
  if found then perform private.request_photo_cleanup(); end if;
  return null;
end;
$$;
revoke all on function private.queue_deleted_account_photos() from public, anon, authenticated;
drop trigger if exists axis_queue_account_photos on auth.users;
create trigger axis_queue_account_photos after delete on auth.users
  for each row execute function private.queue_deleted_account_photos();

-- A new listing or profile that names photos: see lock_photos.
create or replace function private.lock_new_photos()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_photos(to_jsonb(new) ->> tg_argv[0]);
  return null;
end;
$$;
revoke all on function private.lock_new_photos() from public, anon, authenticated;
drop trigger if exists axis_lock_listing_photos on public.listings;
create trigger axis_lock_listing_photos after insert on public.listings
  for each row when (cardinality(new.image_urls || new.thumb_urls) > 0)
  execute function private.lock_new_photos('seller_id');
drop trigger if exists axis_lock_profile_photo on public.profiles;
create trigger axis_lock_profile_photo after insert on public.profiles
  for each row when (new.avatar_url is not null)
  execute function private.lock_new_photos('id');

-- A profile photo that is replaced or cleared is queued, whoever did it.
create or replace function private.retire_reported_avatar()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.avatar_url is not null then perform private.lock_photos(new.id::text); end if;
  insert into private.deferred_photo_deletes (object_id)
  select o.id from storage.objects o where o.bucket_id = 'avatars' and o.name = old.avatar_url
    and starts_with(o.name, old.id || '/')
  on conflict do nothing;
  if old.avatar_url is not null then perform private.request_photo_cleanup(); end if;
  return null;
end;
$$;
revoke all on function private.retire_reported_avatar() from public, anon, authenticated;
drop trigger if exists axis_retire_avatar on public.profiles;
create trigger axis_retire_avatar after update of avatar_url on public.profiles
  for each row when (old.avatar_url is distinct from new.avatar_url)
  execute function private.retire_reported_avatar();

-- Every original and thumbnail an edit takes off is queued with the edit itself.
-- The app asks for them to be removed too, but that request can fail or never be
-- sent. If the same photo is added back first it stays queued but in use, which
-- keeps it. One that has gone in the meantime is refused, so a listing never
-- shows a photo that is not there.
create or replace function private.retire_reported_listing_photos()
  returns trigger language plpgsql security definer set search_path = '' as $$
declare
  prefix text := new.seller_id || '/' || new.id || '/';
  before_edit text[];
  after_edit text[];
begin
  select coalesce(array_agg(p), '{}') into before_edit
    from (select substring(url from '/listing-images/([^?#]+)') p from unnest(old.image_urls || old.thumb_urls) url) x
   where starts_with(p, prefix);
  select coalesce(array_agg(p), '{}') into after_edit
    from (select substring(url from '/listing-images/([^?#]+)') p from unnest(new.image_urls || new.thumb_urls) url) x
   where starts_with(p, prefix);

  if not after_edit <@ before_edit then
    perform private.lock_photos(new.seller_id::text);
    if exists (select 1 from unnest(after_edit) p
                where not p = any (before_edit)
                  and not exists (select 1 from storage.objects o
                                   where o.bucket_id = 'listing-images' and o.name = p)) then
      raise exception 'One of these photos is no longer available. Please add it again.'
        using errcode = 'check_violation';
    end if;
  end if;

  insert into private.deferred_photo_deletes (object_id)
  select o.id from storage.objects o
   where o.bucket_id = 'listing-images' and o.name = any (before_edit)
     and not o.name = any (after_edit)
  on conflict do nothing;
  if exists (select 1 from private.removable_photos r
              where r.bucket_id = 'listing-images' and r.name = any (before_edit)) then
    perform private.request_photo_cleanup();
  end if;
  return null;
end;
$$;
revoke all on function private.retire_reported_listing_photos() from public, anon, authenticated;
drop trigger if exists axis_retire_listing_photos on public.listings;
create trigger axis_retire_listing_photos after update of image_urls, thumb_urls on public.listings
  for each row when (old.image_urls is distinct from new.image_urls or old.thumb_urls is distinct from new.thumb_urls)
  execute function private.retire_reported_listing_photos();

-- Request this report's batch first, or rotate through outstanding work.
create or replace function public.next_report_photos(p_report_id uuid default null)
  returns table (bucket text, path text, destination text)
  language sql security definer set search_path = '' as $$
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

create or replace function public.released_report_photos()
  returns table (bucket text, path text)
  language sql security definer set search_path = '' as $$
  select bucket_id, name from private.removable_photos order by queued_at, id limit 100;
$$;
revoke all on function public.next_report_photos(uuid), public.released_report_photos()
  from public, anon, authenticated;
grant execute on function public.next_report_photos(uuid), public.released_report_photos() to service_role;

-- Scheduled even when there are no reports to send. The database owns row
-- retention and asks the same worker to finish copies and remove expired files.
create or replace function private.request_report_worker()
  returns boolean language plpgsql security definer set search_path = '' as $$
declare
  endpoint text;
  token text;
begin
  select decrypted_secret into endpoint from vault.decrypted_secrets where name = 'report_alert_url';
  select decrypted_secret into token from vault.decrypted_secrets where name = 'report_alert_secret';
  if nullif(endpoint, '') is null or nullif(token, '') is null then
    raise warning 'The report worker is not configured. Photo copies are waiting.';
    return false;
  end if;
  perform net.http_post(url := endpoint,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-axis-alert-secret', token),
    body := '{"maintenance":true}'::jsonb, timeout_milliseconds := 30000);
  return true;
exception when others then
  raise warning 'Report file cleanup: %', sqlerrm;
  return false;
end;
$$;
create or replace function private.run_report_maintenance()
  returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.purge_closed_reports();
  perform private.retry_report_photo_lists();
  perform private.request_report_worker();
end;
$$;
revoke all on function private.request_report_worker(), private.run_report_maintenance()
  from public, anon, authenticated;

do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('axis-report-maintenance', '37 * * * *', 'select private.run_report_maintenance()');
exception when others then
  raise warning 'Schedule private.run_report_maintenance() separately (%)', sqlerrm;
end;
$$;

-- Preserve the submitted person on the report and the historical copy.
-- Moderators see the listing's seller as the subject, with any discrepancy flagged.
insert into private.report_evidence (
  report_id, reporter_id, reporter_name, reporter_email,
  target_user_id, target_name, target_email, target_profile, listing_id, listing,
  original_target_user_id, target_mismatch)
select r.id, r.reporter_id, rp.name, ru.email,
       t.id, tp.name, tu.email, to_jsonb(tp), r.target_listing_id, to_jsonb(l),
       r.target_user_id, r.target_user_id is distinct from t.id
  from public.reports r
  left join public.profiles rp on rp.id = r.reporter_id
  left join auth.users ru on ru.id = r.reporter_id
  left join public.listings l on l.id = r.target_listing_id
  cross join lateral (select case when r.target_type = 'listing' then coalesce(l.seller_id, r.target_user_id)
                                  else r.target_user_id end as id) t
  left join public.profiles tp on tp.id = t.id
  left join auth.users tu on tu.id = t.id
on conflict (report_id) do nothing;

select private.retry_report_photo_lists();

-- ---------------------------------------------------------------------------
-- reports_queue: the same leading columns, with filed details first and the
-- current values alongside them. CREATE OR REPLACE keeps 0012's
-- revokes and 0043's grant to service_role.
-- ---------------------------------------------------------------------------
create or replace view public.reports_queue as
select
  r.id,
  r.created_at,
  r.status,
  r.reason,
  r.target_type,
  coalesce(r.reporter_id, e.reporter_id)                        as reporter_id,
  case when e.report_id is null then rp.name else e.reporter_name end as reporter_name,
  (case when e.report_id is null then ru.email else e.reporter_email end)::varchar(255) as reporter_email,
  coalesce(e.target_user_id, r.target_user_id)                  as target_user_id,
  case when e.report_id is null then tp.name else e.target_name end as target_user_name,
  (case when e.report_id is null then tu.email else e.target_email end)::varchar(255) as target_user_email,
  coalesce(r.target_listing_id, e.listing_id)                   as target_listing_id,
  case when e.report_id is null then l.title else e.listing ->> 'title' end as target_listing_title,
  coalesce((e.listing ->> 'seller_id')::uuid, l.seller_id)      as target_listing_seller_id,
  r.note,
  r.resolved_at,
  r.resolution_note,
  (e.listing_id is not null and l.id is null)                   as listing_deleted,
  (e.target_user_id is not null and tp.id is null)              as account_deleted,
  p.saved                                                       as photos_saved,
  e.original_target_user_id, e.target_mismatch,
  rp.name as current_reporter_name, ru.email as current_reporter_email,
  tp.name as current_target_user_name, tu.email as current_target_user_email,
  l.title as current_listing_title,
  p.pending                                                     as photos_pending,
  -- What the copy is missing, if anything. 'no copy' is permanent: read the
  -- report and the current_* columns, which show today's values.
  case when e.report_id is null then 'no copy'
       when e.photos_listed_at is null then 'photos not listed'
       when p.stalled > 0 then 'photos stalled'
       when p.pending > 0 then 'photos waiting'
       when e.photos_expected > p.saved then 'photos unavailable'
       else 'complete' end                                      as evidence_status,
  coalesce(r.capture_error, e.photos_error)                     as evidence_error,
  e.photos_expected,
  greatest(e.photos_expected - p.saved - p.pending, 0)          as photos_unavailable,
  p.stalled                                                     as photos_stalled,
  p.attempts                                                    as photo_attempts,
  p.last_attempt                                                as photo_last_attempt
from public.reports r
left join private.report_evidence e on e.report_id = r.id
left join public.profiles rp on rp.id = r.reporter_id
left join auth.users      ru on ru.id = r.reporter_id
left join public.profiles tp on tp.id = coalesce(e.target_user_id, r.target_user_id)
left join auth.users      tu on tu.id = coalesce(e.target_user_id, r.target_user_id)
left join public.listings l  on l.id = r.target_listing_id
cross join lateral (
  select (select count(*) from storage.objects o
           where o.bucket_id = 'evidence' and split_part(o.name, '/', 1) = r.id::text) as saved,
         count(*) as pending,
         count(*) filter (where j.attempts >= 3) as stalled,
         coalesce(max(j.attempts), 0) as attempts,
         max(j.last_attempt) as last_attempt
    from private.pending_report_photos j where j.report_id = r.id) p
order by (r.status = 'open') desc, r.created_at desc;
