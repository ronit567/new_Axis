-- Axis — reports, photo removals and moderation in sessions that really overlap
-- (20261231232500).
--
-- The other suites have one session and roll it back. This one opens four more with
-- dblink. They cannot see each other's work until it is committed, so its people,
-- listings and reports are committed and deleted again at the end, and at the start
-- in case a run was cut short. Every id starts with ae650000.
--
-- A step that has to wait is recognised by Postgres saying so, not by a pause.
-- Raises on the first failed assertion, prints ALL TWO SESSION TESTS PASSED.

begin;
create extension if not exists dblink;

create function pg_temp.assert(cond boolean, msg text) returns void
  language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'TWO SESSION TEST FAILED: %', msg;
  end if;
end;
$$;
create function pg_temp.uid(n int) returns uuid
  language sql immutable as $$ select ('ae650000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- Runs one statement elsewhere. Answers with its value, or with 'INSERT 0 1' and the like.
create function pg_temp.run(who text, stmt text) returns text
  language sql as $$ select x from public.dblink(who, stmt) t(x text) limit 1 $$;
-- The same without waiting for the answer, which take() collects.
create function pg_temp.start(who text, stmt text) returns void
  language plpgsql as $$ begin perform public.dblink_send_query(who, stmt); end $$;
create function pg_temp.take(who text) returns text
  language plpgsql as $$
declare
  answer text;
  problem text;
begin
  select x into answer from public.dblink_get_result(who, false) t(x text);
  problem := public.dblink_error_message(who);
  perform x from public.dblink_get_result(who, false) t(x text);
  return coalesce(answer, problem);
end;
$$;
create temp table sessions (who text, pid int) on commit drop;
create function pg_temp.waits(who text) returns boolean
  language plpgsql as $$
begin
  for i in 1..1000 loop
    if (select cardinality(pg_blocking_pids(s.pid)) > 0 from sessions s where s.who = $1) then return true; end if;
    if public.dblink_is_busy($1) = 0 then return false; end if;
    perform pg_sleep(0.01);
  end loop;
  return false;
end;
$$;

select public.dblink_connect(who, format('host=127.0.0.1 port=%s dbname=%s user=%s',
         current_setting('port'), current_database(), current_user))
  from unnest(array['admin', 'reporter', 'seller', 'worker']) who;
insert into sessions select who, pg_temp.run(who, 'select pg_backend_pid()::text')::int
  from unnest(array['admin', 'reporter', 'seller', 'worker']) who;
-- A bug here should fail the suite, not hang it.
select public.dblink_exec(who, 'set statement_timeout = ''15s''; set storage.allow_delete_query = ''true''; set client_min_messages = error') from sessions;

create function pg_temp.clean() returns void
  language plpgsql as $$
begin
  perform public.dblink_exec('admin', stmt) from unnest(array[
    $q$delete from public.reports where id::text like 'ae650000-%'$q$,
    $q$delete from auth.users where id::text like 'ae650000-%'$q$,
    $q$delete from storage.objects where name like 'ae650000-%'$q$,
    $q$delete from private.deferred_photo_deletes d where not exists (select 1 from storage.objects o where o.id = d.object_id)$q$,
    $q$delete from private.account_photo_cleanup where user_id::text like 'ae650000-%'$q$,
    $q$delete from mod.actions where report_id::text like 'ae650000-%'$q$]) stmt;
end;
$$;
select pg_temp.clean();

-- 1 = seller, who files the reports. 2 = buyer. 10 to 12 = the seller's listings, with
-- a photo each. old*.jpg = photos nothing shows any more.
create function pg_temp.photo(listing int) returns text
  language sql as $$ select pg_temp.uid(1) || '/' || pg_temp.uid(listing) || '/0.jpg' $$;
select public.dblink_exec('admin', stmt) from unnest(array[
  format('insert into auth.users (id, email, created_at, email_confirmed_at)
    values (%L, ''twosessions1@uwo.ca'', now(), now()), (%L, ''twosessions2@uwo.ca'', now(), now())', pg_temp.uid(1), pg_temp.uid(2)),
  format('insert into public.profiles (id, name, avatar_url) values (%L, ''Seller'', null), (%L, ''Buyer'', %L)',
    pg_temp.uid(1), pg_temp.uid(2), pg_temp.uid(2) || '/me.jpg'),
  format('insert into storage.objects (bucket_id, name)
    select ''avatars'', unnest(array[%L, %L, %L, %L]) union all select ''listing-images'', unnest(array[%L, %L, %L])',
    pg_temp.uid(2) || '/me.jpg', pg_temp.uid(2) || '/old1.jpg', pg_temp.uid(2) || '/old2.jpg', pg_temp.uid(1) || '/old1.jpg',
    pg_temp.photo(10), pg_temp.photo(11), pg_temp.photo(12))]) stmt;
select public.dblink_exec('admin', format('insert into public.listings (id, seller_id, title, image_urls) values (%L, %L, %L, array[%L])',
    pg_temp.uid(n), pg_temp.uid(1), 'Lamp ' || n,
    coalesce((select value from private.settings where key = 'storage_base'), 'http://127.0.0.1:54321')
      || '/storage/v1/object/public/listing-images/' || pg_temp.photo(n)))
  from generate_series(10, 12) n;
select public.dblink_exec('admin', format('insert into public.messages (sender_id, receiver_id, listing_id, body) values (%L, %L, %L, ''About the lamp'')',
    pg_temp.uid(2), pg_temp.uid(1), pg_temp.uid(10)));

select pg_temp.run(who, format('select set_config(''request.jwt.claims'', %L, false)',
    json_build_object('sub', pg_temp.uid(1), 'role', 'authenticated')::text)) from unnest(array['reporter', 'seller']) who;
select public.dblink_exec('seller', 'set role authenticated');
select public.dblink_exec('worker', 'set role service_role');

-- A chat about the seller's own listing, so the photos of both people are needed.
create function pg_temp.report(n int, listing int) returns text
  language sql as $$
  select format('insert into public.reports (id, reporter_id, target_type, target_user_id, target_listing_id, reason)
                 values (%L, %L, ''chat'', %L, %L, ''other'')', pg_temp.uid(n), pg_temp.uid(1), pg_temp.uid(2), pg_temp.uid(listing))
$$;
create function pg_temp.remove(name text) returns text
  language sql as $$ select format('delete from storage.objects where bucket_id in (''avatars'', ''listing-images'') and name = %L', name) $$;
create function pg_temp.state(n int) returns text
  language sql as $$
  select concat_ws('|', evidence_status, photos_pending, left(evidence_error, 5)) from public.reports_queue where id = pg_temp.uid(n)
$$;

-- ── Scenario 1: a worker is part-way through many people's photos, in the other
--    order. The report waits for it; it does not wait for the report.
select public.dblink_exec('worker', 'begin');
select pg_temp.assert(pg_temp.run('worker', pg_temp.remove(pg_temp.uid(2) || '/old1.jpg')) = 'DELETE 1', 'an unused photo must go');
select public.dblink_exec('reporter', 'begin');
select public.dblink_exec('reporter', 'set local role authenticated');
select pg_temp.start('reporter', pg_temp.report(30, 10));
select pg_temp.assert(pg_temp.waits('reporter'), 'a report must wait for a removal under way');
select pg_temp.start('worker', pg_temp.remove(pg_temp.uid(1) || '/old1.jpg'));
select pg_temp.assert(not pg_temp.waits('worker'), 'a worker must not wait for a report');
select pg_temp.assert(pg_temp.take('worker') = 'DELETE 0', 'a busy owner''s photo must be left for later');
select public.dblink_exec('worker', 'commit');
select pg_temp.assert(pg_temp.take('reporter') = 'INSERT 0 1', 'the report must then be accepted');

-- ── Scenario 2: the report is filed and not committed. Nobody can see that it needs
--    the photo, which the listing drops and everyone tries to remove.
select pg_temp.start('seller', format('update public.listings set image_urls = ''{}'' where id = %L', pg_temp.uid(10)));
select pg_temp.assert(not pg_temp.waits('seller') and pg_temp.take('seller') = 'UPDATE 1', 'an edit must not wait for a report');
select pg_temp.assert(not exists (select 1 from public.reports where id = pg_temp.uid(30)), 'the report must still be invisible');
select pg_temp.start('worker', pg_temp.remove(pg_temp.photo(10)));
select pg_temp.assert(not pg_temp.waits('worker') and pg_temp.take('worker') = 'DELETE 0', 'the worker must leave the photo alone');
select pg_temp.start('seller', pg_temp.remove(pg_temp.photo(10)));
select pg_temp.assert(pg_temp.waits('seller'), 'the app''s removal must wait for the report');
select public.dblink_exec('reporter', 'commit');
select pg_temp.assert(pg_temp.take('seller') = 'DELETE 0', 'and then leave the photo alone too');
select pg_temp.assert(pg_temp.state(30) = 'photos waiting|2', 'the copy must be whole: ' || pg_temp.state(30));
select pg_temp.assert((select listing ->> 'title' = 'Lamp 10' and jsonb_array_length(listing -> 'image_urls') = 1
    and messages -> 0 ->> 'body' = 'About the lamp' from private.report_evidence where report_id = pg_temp.uid(30)),
  'with the listing as it was reported');

-- Nothing is kept for longer than it is needed.
select pg_temp.assert((select count(*) = 2 from private.deferred_photo_deletes d join storage.objects o on o.id = d.object_id
    where o.name in (pg_temp.uid(1) || '/old1.jpg', pg_temp.photo(10))), 'both photos must be queued');
select pg_temp.assert(exists (select 1 from public.pending_account_photos where name = pg_temp.uid(1) || '/old1.jpg')
  and pg_temp.run('worker', pg_temp.remove(pg_temp.uid(1) || '/old1.jpg')) = 'DELETE 1', 'the one left for later must go with the next run');
select public.dblink_exec('admin', format('insert into storage.objects (bucket_id, name) select ''evidence'', destination from private.report_photos where report_id = %L', pg_temp.uid(30)));
select pg_temp.assert(pg_temp.run('worker', pg_temp.remove(pg_temp.photo(10))) = 'DELETE 1', 'the original must go once it is copied');

-- ── Scenario 3: a real deadlock, with someone who removes a photo and then needs a
--    row the report has locked. The report is refused first, asks again, and gets it.
select public.dblink_exec('reporter', 'set deadlock_timeout = ''700ms''');
select public.dblink_exec('admin', 'set deadlock_timeout = ''1100ms''');
create function pg_temp.cross(n int, listing int) returns void
  language plpgsql as $$
begin
  perform public.dblink_exec('reporter', 'begin');
  perform pg_temp.run('reporter', format('select id::text from public.profiles where id = %L for key share', pg_temp.uid(1)));
  perform public.dblink_exec('reporter', 'set local role authenticated');
  perform public.dblink_exec('admin', 'begin');
  perform pg_temp.assert(pg_temp.run('admin', pg_temp.remove(pg_temp.uid(2) || '/old2.jpg')) = 'DELETE 1', 'the removal must be under way');
  perform pg_temp.start('admin', format('select id::text from public.profiles where id = %L for update', pg_temp.uid(1)));
  perform pg_temp.assert(pg_temp.waits('admin'), 'the two must wait for each other');
  perform pg_temp.start('reporter', pg_temp.report(n, listing));
  perform pg_temp.assert(pg_temp.take('reporter') = 'INSERT 0 1', 'a report must be kept through a deadlock');
  perform public.dblink_exec('reporter', 'commit');
end;
$$;
select pg_temp.cross(31, 11);
select pg_temp.assert(pg_temp.take('admin') like '%deadlock detected%', 'the other side must have given way');
select public.dblink_exec('admin', 'rollback');
select pg_temp.assert(pg_temp.state(31) = 'photos waiting|2', 'another attempt must give the ordinary copy: ' || pg_temp.state(31));

-- ── Scenario 4: the other side never gives way. The attempts end, the text is kept
--    and the photos wait.
select public.dblink_exec('reporter', 'set deadlock_timeout = ''50ms''');
select public.dblink_exec('admin', 'set deadlock_timeout = ''10s''');
select pg_temp.cross(32, 12);
select pg_temp.assert(pg_temp.take('admin') = pg_temp.uid(1)::text, 'the other side must go on');
select public.dblink_exec('admin', 'rollback');
select pg_temp.assert(pg_temp.state(32) = 'photos not listed|2|40P01'
  and (select listing ->> 'title' = 'Lamp 12' from private.report_evidence where report_id = pg_temp.uid(32)),
  'the text must be kept and the photos held: ' || pg_temp.state(32));

-- ── Scenario 5: a moderator gives up on the photos while the worker's retry has just
--    listed them. Both finish, and the moderator has the last word.
create function pg_temp.ask(n int) returns text
  language sql as $$ select format('select count(*)::text from public.next_report_photos(%L)', pg_temp.uid(n)) $$;
create function pg_temp.skip(n int) returns text
  language sql as $$ select format('select mod.skip_photo_copies(%L, ''Tester'', ''test'')', pg_temp.uid(n)) $$;
create function pg_temp.given_up(n int) returns boolean
  language sql as $$
  select not exists (select 1 from private.report_photos where report_id = pg_temp.uid(n))
     and not exists (select 1 from private.pending_report_photos where report_id = pg_temp.uid(n))
     and pg_temp.state(n) like 'photos unavailable|0%'
$$;
select public.dblink_exec('worker', 'begin');
select pg_temp.assert(pg_temp.run('worker', pg_temp.ask(32)) = '2', 'the retry must hand out both photos');
select pg_temp.start('admin', pg_temp.skip(32));
select pg_temp.assert(pg_temp.waits('admin'), 'the moderator must wait for the retry');
select public.dblink_exec('worker', 'commit');
select pg_temp.assert(pg_temp.take('admin') = 'Gave up on 2 photo copy(ies).', 'and then give up on what it listed');
select pg_temp.assert(pg_temp.given_up(32), 'nothing may stay held: ' || pg_temp.state(32));

-- ── Scenario 6: the other way round. The retry started before the moderator's
--    decision was committed, and must not undo it.
select public.dblink_exec('admin', format('update private.report_evidence set photos_listed_at = null where report_id = %L', pg_temp.uid(32)));
select pg_temp.assert(pg_temp.state(32) like 'photos not listed|2%', 'the list must be open again: ' || pg_temp.state(32));
select public.dblink_exec('admin', 'begin');
select pg_temp.assert(pg_temp.run('admin', pg_temp.skip(32)) = 'Gave up on 2 photo copy(ies).', 'the moderator must be able to give up');
select pg_temp.start('worker', pg_temp.ask(32));
select pg_temp.assert(pg_temp.waits('worker'), 'the retry must wait for the moderator');
select public.dblink_exec('admin', 'commit');
select pg_temp.assert(pg_temp.take('worker') = '0', 'and then find nothing to do');
select pg_temp.assert(pg_temp.given_up(32), 'nothing may be held again: ' || pg_temp.state(32));

select pg_temp.clean();
select public.dblink_disconnect(who) from sessions;
select 'ALL TWO SESSION TESTS PASSED' as result;
rollback;
