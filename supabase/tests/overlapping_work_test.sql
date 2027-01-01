-- Axis — reports and 1.0 edit requests when someone else is working on the same
-- people (20261231232500).
--
-- Same harness as the other suites: BEGIN ... ROLLBACK, raises on the first
-- failed assertion, prints ALL OVERLAPPING WORK TESTS PASSED on success. One
-- session cannot deadlock with itself, so hold_photos is made to answer the way
-- Postgres does. two_sessions_test.sql does the same with real sessions.

begin;
create extension if not exists pgrowlocks;

create function pg_temp.assert(cond boolean, msg text) returns void
  language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'OVERLAPPING WORK TEST FAILED: %', msg;
  end if;
end;
$$;
create function pg_temp.uid(n int) returns uuid
  language sql immutable as $$ select ('ae640000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.act_as(n int) returns void
  language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(n), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

-- 1 = seller, 2 = buyer. 10 and 11 = the seller's listings. 30+ = reports.
insert into auth.users (id, email, created_at, email_confirmed_at)
select pg_temp.uid(n), 'overlap' || n || '@uwo.ca', now(), now() from generate_series(1, 2) n;
insert into storage.objects (bucket_id, name) values
  ('avatars', pg_temp.uid(2) || '/me.jpg'),
  ('listing-images', pg_temp.uid(1) || '/' || pg_temp.uid(10) || '/0.jpg');
insert into public.profiles (id, name, avatar_url) values
  (pg_temp.uid(1), 'Seller', null), (pg_temp.uid(2), 'Buyer', pg_temp.uid(2) || '/me.jpg');
insert into public.listings (id, seller_id, title, image_urls) values
  (pg_temp.uid(10), pg_temp.uid(1), 'Lamp', array[
    coalesce((select value from private.settings where key = 'storage_base'), 'http://127.0.0.1:54321')
    || '/storage/v1/object/public/listing-images/' || pg_temp.uid(1) || '/' || pg_temp.uid(10) || '/0.jpg']),
  (pg_temp.uid(11), pg_temp.uid(1), 'Desk', '{}');
insert into public.saved_listings (user_id, listing_id) values
  (pg_temp.uid(2), pg_temp.uid(10)), (pg_temp.uid(2), pg_temp.uid(11));
insert into public.messages (sender_id, receiver_id, listing_id, body)
values (pg_temp.uid(2), pg_temp.uid(1), pg_temp.uid(10), 'About the lamp');

create function pg_temp.state(n int) returns text
  language sql as $$
  select concat_ws('|', evidence_status, photos_pending, left(evidence_error, 5)) from public.reports_queue where id = pg_temp.uid(n)
$$;
create function pg_temp.stored() returns int
  language sql as $$
  select count(*)::int from storage.objects
   where bucket_id in ('avatars', 'listing-images') and name in (pg_temp.uid(2) || '/me.jpg', pg_temp.uid(1) || '/' || pg_temp.uid(10) || '/0.jpg')
$$;
create function pg_temp.offered() returns int
  language sql as $$ select count(*)::int from public.pending_account_photos where name like 'ae640000-%' $$;
create function pg_temp.try_remove() returns void
  language plpgsql as $$
begin
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects where bucket_id in ('avatars', 'listing-images') and name like 'ae640000-%';
  perform set_config('storage.allow_delete_query', 'false', true);
end;
$$;

-- ── Scenario 1: ordinarily every owner is held before anything is copied.
create temp table seen (id int generated always as identity, what text, value int) on commit drop;
grant all on seen to public;
create function pg_temp.note_copy() returns trigger language plpgsql as $$
begin
  insert into pg_temp.seen (what) values ('copy');
  return new;
end;
$$;
create trigger note_copy before insert on private.report_evidence
  for each row execute function pg_temp.note_copy();
create temp sequence refusals;
grant all on sequence refusals to public;
select set_config('axis_test.times', '1000', true);
alter function private.hold_photos(text) rename to hold_photos_real;
create function private.hold_photos(p_owner text) returns void language plpgsql set search_path = '' as $$
begin
  if current_setting('axis_test.deadlock', true) = p_owner
     and nextval('pg_temp.refusals') <= current_setting('axis_test.times')::int then
    raise deadlock_detected using message = 'deadlock detected';
  end if;
  insert into pg_temp.seen (what) values ('hold ' || right(p_owner, 1));
  perform private.hold_photos_real(p_owner);
end;
$$;

-- The seller reports the buyer in a chat about the seller's own listing, so the
-- photos of both people are needed.
insert into public.reports (id, reporter_id, target_type, target_user_id, target_listing_id, reason)
values (pg_temp.uid(30), pg_temp.uid(1), 'chat', pg_temp.uid(2), pg_temp.uid(10), 'other');
select pg_temp.assert((select (array_agg(what order by id))[1:3] from seen) = array['hold 1', 'hold 2', 'copy'],
  'both owners must be held, in order, before the copy is made');
select pg_temp.assert(pg_temp.state(30) = 'photos waiting|2', 'and their photos listed with it: ' || pg_temp.state(30));
delete from public.reports where id = pg_temp.uid(30);

-- Refused twice: it starts again with the first owner, still before anything is read.
truncate seen;
select set_config('axis_test.deadlock', pg_temp.uid(2)::text, true), set_config('axis_test.times', '2', true);
insert into public.reports (id, reporter_id, target_type, target_user_id, target_listing_id, reason)
values (pg_temp.uid(33), pg_temp.uid(1), 'chat', pg_temp.uid(2), pg_temp.uid(10), 'other');
select pg_temp.assert((select (array_agg(what order by id))[1:3] from seen) = array['hold 1', 'hold 2', 'copy']
  and pg_temp.state(33) = 'photos waiting|2', 'a third attempt must give the ordinary copy: ' || pg_temp.state(33));
delete from public.reports where id = pg_temp.uid(33);
select setval('refusals', 1, false), set_config('axis_test.times', '1000', true);

-- ── Scenario 2: every attempt is refused. The copy is kept and says what is missing.
select set_config('axis_test.deadlock', pg_temp.uid(2)::text, true);
select pg_temp.act_as(1);
insert into public.reports (id, reporter_id, target_type, target_user_id, target_listing_id, reason)
values (pg_temp.uid(31), pg_temp.uid(1), 'chat', pg_temp.uid(2), pg_temp.uid(10), 'threat');
reset role;
select pg_temp.assert((select last_value = 3 from refusals), 'the number of attempts must be limited');
select pg_temp.assert(
  (select e.target_name = 'Buyer' and e.reporter_name = 'Seller' and e.listing ->> 'title' = 'Lamp'
          and e.messages -> 0 ->> 'body' = 'About the lamp' and r.capture_error is null
          and e.photos_listed_at is null and e.photos_expected is null
     from private.report_evidence e join public.reports r on r.id = e.report_id where r.id = pg_temp.uid(31)),
  'the people, the listing and the messages must be kept');
select pg_temp.assert(pg_temp.state(31) = 'photos not listed|2|40P01', 'the photos must show as still to be listed: ' || pg_temp.state(31));

-- The alert asks for photos while it still cannot have them, and so does the
-- hourly run. Neither makes a list without the hold.
set local role service_role;
select pg_temp.assert((select count(*) = 0 from public.next_report_photos(pg_temp.uid(31))), 'nothing may be handed out without the hold');
reset role;
select private.run_report_maintenance();
select pg_temp.assert(pg_temp.state(31) = 'photos not listed|2|40P01'
  and not exists (select 1 from private.report_photos where report_id = pg_temp.uid(31)),
  'a failed retry must leave it waiting: ' || pg_temp.state(31));

-- ── Scenario 3: until then nothing the copy names can go, whoever lets go of it.
select set_config('axis_test.deadlock', '', true);
update public.profiles set avatar_url = null where id = pg_temp.uid(2);
delete from public.listings where id = pg_temp.uid(10);
select pg_temp.try_remove();
delete from auth.users where id = pg_temp.uid(2);
select pg_temp.try_remove();
select pg_temp.assert(pg_temp.stored() = 2 and pg_temp.offered() = 0, 'both originals must be held');

-- ── Scenario 4: the alert's next request makes the list and hands the photos out.
set local role service_role;
create temp table batch on commit drop as select * from public.next_report_photos(pg_temp.uid(31));
reset role;
select pg_temp.assert((select count(*) = 2 from batch) and pg_temp.state(31) = 'photos waiting|2',
  'the retry must list and hand out both photos: ' || pg_temp.state(31));
insert into storage.objects (bucket_id, name) select 'evidence', destination from batch;
select pg_temp.assert(pg_temp.state(31) = 'complete|0' and pg_temp.offered() = 2,
  'once copied, the copy is complete and the originals are free: ' || pg_temp.state(31));
select pg_temp.try_remove();
select pg_temp.assert(pg_temp.stored() = 0, 'and the removal must then work');
select pg_temp.assert(
  has_function_privilege('service_role', 'public.next_report_photos(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.next_report_photos(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.next_report_photos(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.list_report_photos(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.lock_edited_listing()', 'EXECUTE'),
  'only the worker may ask for photos');

-- ── Scenario 5: the hourly run alone finishes a report too.
insert into auth.users (id, email, created_at, email_confirmed_at) values (pg_temp.uid(3), 'overlap3@uwo.ca', now(), now());
insert into storage.objects (bucket_id, name) values ('avatars', pg_temp.uid(3) || '/me.jpg');
insert into public.profiles (id, name, avatar_url) values (pg_temp.uid(3), 'Third', pg_temp.uid(3) || '/me.jpg');
select set_config('axis_test.deadlock', pg_temp.uid(3)::text, true);
insert into public.reports (id, reporter_id, target_type, target_user_id, reason)
values (pg_temp.uid(32), pg_temp.uid(1), 'user', pg_temp.uid(3), 'other');
select pg_temp.assert(pg_temp.state(32) = 'photos not listed|1|40P01', 'a report about a person is kept the same way: ' || pg_temp.state(32));
select set_config('axis_test.deadlock', '', true);
select private.run_report_maintenance();
select pg_temp.assert(pg_temp.state(32) = 'photos waiting|1', 'the hourly run must list its photo: ' || pg_temp.state(32));

-- ── Scenario 6: an edit request from version 1.0 locks its listing before the
--    foreign keys lock the profile. "AAA" sorts ahead of their triggers.
insert into public.saved_listings (user_id, listing_id) values (pg_temp.uid(3), pg_temp.uid(11));
create function pg_temp.listing_locked(n int) returns boolean
  language sql as $$
  select exists (select 1 from public.pgrowlocks('public.listings') k join public.listings l on l.ctid = k.locked_row
                  where l.id = pg_temp.uid(n) and k.modes && array['For No Key Update', 'No Key Update', 'For Update', 'Update'])
$$;
create function pg_temp.note_listing_lock() returns trigger language plpgsql as $$
begin
  insert into pg_temp.seen (what, value) values (tg_argv[0], pg_temp.listing_locked(tg_argv[1]::int)::int);
  return null;
end;
$$;
alter function pg_temp.note_listing_lock() security definer;
select pg_temp.assert(not pg_temp.listing_locked(11), 'the listing must start unlocked');
create trigger "AAA_note" after insert on public.listing_edit_requests
  for each row execute function pg_temp.note_listing_lock('request', '11');
select pg_temp.act_as(1);
insert into public.listing_edit_requests (listing_id, requester_id, proposed_title)
values (pg_temp.uid(11), pg_temp.uid(1), 'Oak desk');
reset role;
drop trigger "AAA_note" on public.listing_edit_requests;
select pg_temp.assert((select value = 1 from seen where what = 'request'), 'the listing must be locked first');
select pg_temp.assert((select title = 'Oak desk' from public.listings where id = pg_temp.uid(11)), 'and the edit still applies at once');

-- ── Scenario 7: several requests waiting for one seller. Every listing is locked
--    before the first edit tells anyone about it.
insert into public.listings (id, seller_id, title) values
  (pg_temp.uid(12), pg_temp.uid(1), 'Chair'), (pg_temp.uid(13), pg_temp.uid(1), 'Shelf');
insert into public.saved_listings (user_id, listing_id) values (pg_temp.uid(3), pg_temp.uid(12)), (pg_temp.uid(3), pg_temp.uid(13));
alter table public.listing_edit_requests disable trigger trg_apply_edit_request_now;
alter table public.listing_edit_requests disable trigger axis_lock_edited_listing;
insert into public.listing_edit_requests (listing_id, requester_id, proposed_title, created_at) values
  (pg_temp.uid(13), pg_temp.uid(1), 'Book shelf', now() - interval '1 hour'),
  (pg_temp.uid(12), pg_temp.uid(1), 'Oak chair', now());
alter table public.listing_edit_requests enable trigger trg_apply_edit_request_now;
alter table public.listing_edit_requests enable trigger axis_lock_edited_listing;
select pg_temp.assert(not pg_temp.listing_locked(12), 'the second listing must start unlocked');
create trigger note_listing_lock after insert on public.notifications
  for each row when (new.type = 'listing_edited') execute function pg_temp.note_listing_lock('waiting', '12');
select private.apply_pending_edits();
select pg_temp.assert((select value = 1 from seen where what = 'waiting' order by id limit 1), 'both listings must be locked before the first edit');
select pg_temp.assert((select array_agg(title order by id) = array['Oak chair', 'Book shelf'] from public.listings where id in (pg_temp.uid(12), pg_temp.uid(13))),
  'and both edits applied');

select 'ALL OVERLAPPING WORK TESTS PASSED' as result;
rollback;
