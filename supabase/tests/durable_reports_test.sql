-- Axis — reports that outlive what they are about (migration 0059).
--
-- Same harness as the other suites: BEGIN ... ROLLBACK, identity switched with
-- set local role + request.jwt.claims, raises on the first failed assertion,
-- prints ALL DURABLE REPORTS TESTS PASSED on success.

begin;

create function pg_temp.assert(cond boolean, msg text) returns void
  language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'DURABLE REPORTS TEST FAILED: %', msg;
  end if;
end;
$$;

-- Runs a statement as the current role and returns 'ok' or 'SQLSTATE message'.
create function pg_temp.attempt(stmt text) returns text
  language plpgsql as $$
begin
  execute stmt;
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;

create function pg_temp.act_as(who uuid) returns void
  language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create function pg_temp.uid(n int) returns uuid
  language sql immutable as $$ select ('55000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- Start from an empty queue, whatever the database held. Rolled back at the end.
delete from public.reports;

-- 1 = seller, 2 = buyer, 3 = someone neither of them has spoken to, 4 = reads
-- nothing but the storage scenarios.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', pg_temp.uid(n), 'authenticated', 'authenticated',
       'reports' || n || '@test.uwo.ca', 'test-fixture-not-a-real-hash',
       now(), '{}', '{}', now(), now(), '', '', '', ''
from generate_series(1, 4) n;

insert into public.profiles (id, name)
select pg_temp.uid(n), 'Person ' || n from generate_series(1, 4) n;
update public.profiles set avatar_url = id || '/1735500000000.jpg' where id = pg_temp.uid(1);

insert into public.listings (id, seller_id, title, description, image_urls) values
  ('55aaaaaa-0000-4000-8000-000000000001', pg_temp.uid(1), 'Reported laptop', 'As described', array[
    'http://127.0.0.1:54321/storage/v1/object/public/listing-images/55000000-0000-4000-8000-000000000001/55aaaaaa-0000-4000-8000-000000000001/0.jpg',
    'http://127.0.0.1:54321/storage/v1/object/public/listing-images/55000000-0000-4000-8000-000000000001/55aaaaaa-0000-4000-8000-000000000001/1.jpg']),
  ('55aaaaaa-0000-4000-8000-000000000003', pg_temp.uid(3), 'Someone else''s sofa', null, '{}');

insert into public.messages (sender_id, receiver_id, listing_id, body, created_at) values
  (pg_temp.uid(2), pg_temp.uid(1), '55aaaaaa-0000-4000-8000-000000000001', 'Is this yours?', now() - interval '2 hours'),
  (pg_temp.uid(1), pg_temp.uid(2), '55aaaaaa-0000-4000-8000-000000000001', 'Do not ask again', now() - interval '1 hour');

create function pg_temp.report(target_type text, target_user int, listing uuid, reason text,
  note text default null, reporter int default 2) returns text
  language sql as $$
  select pg_temp.attempt(format(
    'insert into public.reports (reporter_id, target_type, target_user_id, target_listing_id, reason, note)
     values (%L, %L, %L, %L, %L, %L)',
    pg_temp.uid(reporter), target_type, pg_temp.uid(target_user), listing, reason, note))
$$;

-- ── Scenario 1: a listing report is about its seller, whoever was named, and
--    the row version 1.0 sends (no note column) is accepted.
select pg_temp.act_as(pg_temp.uid(2));
select pg_temp.assert(pg_temp.attempt($q$
  insert into public.reports (reporter_id, target_type, target_user_id, target_listing_id, reason)
  values ('55000000-0000-4000-8000-000000000002', 'listing', '55000000-0000-4000-8000-000000000003',
          '55aaaaaa-0000-4000-8000-000000000001', 'prohibited_item')
$q$) = 'ok', 'the report version 1.0 sends must be accepted');
reset role;
select pg_temp.assert(
  (select target_user_id = pg_temp.uid(1) from public.reports where reporter_id = pg_temp.uid(2)),
  'a listing report must name the listing''s real seller');

-- ── Scenario 2: the copy holds the people, the listing and the conversation.
select pg_temp.assert(
  (select e.reporter_email = 'reports2@test.uwo.ca' and e.target_email = 'reports1@test.uwo.ca'
          and e.target_name = 'Person 1' and e.listing ->> 'description' = 'As described'
          and jsonb_array_length(e.messages) = 2 and e.messages -> 1 ->> 'body' = 'Do not ask again'
     from private.report_evidence e join public.reports r on r.id = e.report_id
    where r.reporter_id = pg_temp.uid(2)),
  'the copy must hold both people, the listing and their messages in order');

-- ── Scenario 3: reasons and notes.
select pg_temp.act_as(pg_temp.uid(2));
select pg_temp.assert(pg_temp.report('user', 3, null, 'scam', '  Asked for a deposit  ') = 'ok', 'the new reasons and a note must be accepted');
select pg_temp.assert(pg_temp.report('chat', 1, null, 'nonsense') like '23514%', 'an unknown reason must be refused');
select pg_temp.assert(pg_temp.report('chat', 1, null, 'other', repeat('a', 501)) like '23514%', 'an over-long note must be refused');
select pg_temp.assert((select note = 'Asked for a deposit' from public.reports where reason = 'scam'), 'a note must be stored trimmed');
select pg_temp.assert(pg_temp.attempt('select resolution_note from public.reports') like '42501%',
  'a reporter must not be able to read the moderator''s note');

-- ── Scenario 4: who a report can be about.
select pg_temp.assert(pg_temp.report('user', 2, null, 'other') like 'P0001%yourself%', 'reporting yourself must be refused');
select pg_temp.assert(pg_temp.report('listing', 1, '55aaaaaa-0000-4000-8000-00000000dead', 'other') like 'P0001%no longer available%',
  'a listing that is gone must be refused with a reason the app can show');
select pg_temp.assert(pg_temp.report('listing', 1, null, 'other') like '23514%', 'a listing report without a listing must be refused');
select pg_temp.assert(pg_temp.report('chat', 1, '55aaaaaa-0000-4000-8000-000000000003', 'harassment') = 'ok',
  'a chat report must be accepted');
select pg_temp.assert((select target_listing_id is null and target_type = 'chat' from public.reports where reason = 'harassment'),
  'a listing that belongs to neither person must be dropped from a chat report');
reset role;
select pg_temp.act_as(pg_temp.uid(4));
select pg_temp.assert(pg_temp.report('chat', 3, null, 'explicit', null, 4) = 'ok', 'a chat with no messages yet must still be reportable');
select pg_temp.assert((select target_type = 'user' from public.reports where reason = 'explicit'),
  'without a conversation it must be recorded as a report about the person');

-- ── Scenario 5: duplicates. A more serious reason can still be added, once.
reset role;
select pg_temp.act_as(pg_temp.uid(2));
select pg_temp.assert(pg_temp.report('chat', 1, null, 'spam') like 'P0001%already reported%', 'the same chat twice must be refused');
select pg_temp.assert(pg_temp.report('chat', 1, null, 'threat') = 'ok', 'a threat must be reportable after a milder report');
select pg_temp.assert(pg_temp.report('chat', 1, null, 'threat') like 'P0001%already reported%', 'the same threat twice must be refused');

-- A report in someone else's name gets the same refusal whether or not that
-- person has already filed it.
reset role;
select pg_temp.act_as(pg_temp.uid(4));
select pg_temp.assert(
  pg_temp.report('chat', 1, null, 'spam') like '42501%' and pg_temp.report('user', 1, null, 'spam') like '42501%',
  'a report in someone else''s name must be refused by row level security alone');
reset role;

-- ── Scenario 6: photo paths for the function to copy.
select pg_temp.assert(
  (select array_agg(bucket || ':' || path order by bucket, path)
     from public.report_evidence_photos((select id from public.reports where reason = 'prohibited_item')))
  = array[
    'avatars:55000000-0000-4000-8000-000000000001/1735500000000.jpg',
    'listing-images:55000000-0000-4000-8000-000000000001/55aaaaaa-0000-4000-8000-000000000001/0.jpg',
    'listing-images:55000000-0000-4000-8000-000000000001/55aaaaaa-0000-4000-8000-000000000001/1.jpg'],
  'the listing''s photos and the seller''s profile photo must be named');

select pg_temp.assert(
  (select evidence_status = 'photos unavailable' and photos_expected = 3 and photos_unavailable = 3 and photos_pending = 0 and evidence_error is null
     from public.reports_queue where reason = 'prohibited_item'),
  'photos that were not in storage must show as unavailable, not as waiting');
select pg_temp.assert(
  (select evidence_status = 'complete' and photos_expected = 0 from public.reports_queue where reason = 'scam'),
  'a report about someone without photos must be complete with none expected');

-- ── Scenario 7: the report survives the listing and both accounts.
select pg_temp.act_as(pg_temp.uid(1));
delete from public.listings where id = '55aaaaaa-0000-4000-8000-000000000001';
reset role;
select pg_temp.assert(
  (select target_listing_title = 'Reported laptop' and listing_deleted and not account_deleted
          and target_listing_id = '55aaaaaa-0000-4000-8000-000000000001'
     from public.reports_queue where reason = 'prohibited_item'),
  'after the seller deletes the listing the queue must still describe it');
select pg_temp.act_as(pg_temp.uid(1));
select public.delete_own_account();
reset role;
select pg_temp.act_as(pg_temp.uid(2));
select public.delete_own_account();
reset role;
select pg_temp.assert(
  (select target_user_name = 'Person 1' and target_user_email = 'reports1@test.uwo.ca'
          and reporter_email = 'reports2@test.uwo.ca' and account_deleted
     from public.reports_queue where reason = 'prohibited_item'),
  'after both accounts are deleted the queue must still say who they were');
select pg_temp.assert(
  (select messages -> 1 ->> 'body' = 'Do not ask again' from private.report_evidence e
     join public.reports r on r.id = e.report_id where r.reason = 'threat'),
  'the messages must survive both accounts');

-- ── Scenario 8: retention. Closed for 180 days goes on the next report; open,
--    or closed more recently, stays.
insert into public.reports (id, target_type, target_user_id, reason, status, created_at, reporter_id) values
  ('55bbbbbb-0000-4000-8000-000000000001', 'user', pg_temp.uid(3), 'other', 'open',      now() - interval '400 days', pg_temp.uid(4)),
  ('55bbbbbb-0000-4000-8000-000000000002', 'user', pg_temp.uid(4), 'other', 'reviewing', now() - interval '400 days', pg_temp.uid(3));
update public.reports set status = 'resolved' where id = '55bbbbbb-0000-4000-8000-000000000001';
select pg_temp.assert(
  (select resolved_at = now() from public.reports where id = '55bbbbbb-0000-4000-8000-000000000001'),
  'closing a report must record when');
update public.reports set resolved_at = now() - interval '181 days' where id = '55bbbbbb-0000-4000-8000-000000000001';
update public.reports set status = 'dismissed' where reason = 'threat';
insert into storage.objects (bucket_id, name) values
  ('evidence', '55bbbbbb-0000-4000-8000-000000000001/photo-1.jpg'),
  ('evidence', '55bbbbbb-0000-4000-8000-000000000002/photo-1.jpg');
select pg_temp.act_as(pg_temp.uid(4));
select pg_temp.assert(pg_temp.report('user', 3, null, 'underage', null, 4) = 'ok', 'filing a report must succeed');
reset role;
select pg_temp.assert(
  not exists (select 1 from public.reports where id = '55bbbbbb-0000-4000-8000-000000000001')
  and not exists (select 1 from private.report_evidence where report_id = '55bbbbbb-0000-4000-8000-000000000001')
  and exists (select 1 from public.reports where id = '55bbbbbb-0000-4000-8000-000000000002')
  and exists (select 1 from public.reports where reason = 'threat'),
  'only a report closed for longer than the retention period must be deleted, with its copy');
select pg_temp.assert(
  (select array_agg(path) from public.expired_report_evidence() where path like '55bbbbbb%') = array['55bbbbbb-0000-4000-8000-000000000001/photo-1.jpg'],
  'the deleted report''s photo copies must be listed for removal, and no others');

-- ── Scenario 9: nobody but the owner and the function can reach any of it.
select pg_temp.assert(
  not has_table_privilege('authenticated', 'private.report_evidence', 'SELECT')
  and not has_table_privilege('service_role', 'private.report_evidence', 'SELECT')
  and not has_function_privilege('authenticated', 'public.report_evidence_photos(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.expired_report_evidence()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.report_evidence_photos(uuid)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.report_evidence_photos(uuid)', 'EXECUTE')
  and has_table_privilege('service_role', 'public.reports_queue', 'SELECT')
  and not has_table_privilege('authenticated', 'public.reports_queue', 'SELECT'),
  'the copies must be closed to clients and open to the function only where it needs them');
select pg_temp.assert((select not public from storage.buckets where id = 'evidence'), 'the evidence bucket must be private');
select pg_temp.act_as(pg_temp.uid(4));
select pg_temp.assert((select count(*) from storage.objects where bucket_id = 'evidence') = 0,
  'a signed-in user must not see anything in the evidence bucket');
select pg_temp.assert(pg_temp.attempt($q$insert into storage.objects (bucket_id, name) values ('evidence', '55000000-0000-4000-8000-000000000004/x.jpg')$q$) like '42501%',
  'a signed-in user must not be able to put anything in the evidence bucket');
reset role;

-- ── Scenario 10: a failure while copying never costs the report.
alter table private.report_evidence add constraint force_failure check (false) not valid;
select pg_temp.act_as(pg_temp.uid(3));
select pg_temp.assert(pg_temp.report('user', 4, null, 'threat', null, 3) = 'ok', 'a report must be kept when its copy fails');
select pg_temp.assert(pg_temp.attempt('select capture_error from public.reports') like '42501%', 'a reporter must not see why');
reset role;
alter table private.report_evidence drop constraint force_failure;
select private.run_report_maintenance();
select pg_temp.assert(
  (select evidence_status = 'no copy' and evidence_error like '23514 %' and photos_expected is null and photos_pending = 0
     from public.reports_queue where reporter_id = pg_temp.uid(3) and reason = 'threat'),
  'a missing copy must be named as missing, with the reason, and never filled in later');

-- ── Scenario 11: the copy is made but its photos cannot be set aside. That is not
--    the same as having no photos, and the next run finishes it.
insert into storage.objects (bucket_id, name) values ('avatars', pg_temp.uid(3) || '/1735500000000.jpg');
update public.profiles set avatar_url = id || '/1735500000000.jpg' where id = pg_temp.uid(3);
alter table private.report_photos add constraint force_failure check (false) not valid;
select pg_temp.act_as(pg_temp.uid(4));
select pg_temp.assert(pg_temp.report('user', 3, null, 'threat', null, 4) = 'ok', 'a report must be kept when its photos cannot be listed');
reset role;
create function pg_temp.state() returns text
  language sql as $$
  select concat_ws('|', evidence_status, photos_expected, photos_pending, left(evidence_error, 5))
    from public.reports_queue where reporter_id = pg_temp.uid(4) and reason = 'threat'
$$;
select pg_temp.assert(pg_temp.state() = 'photos not listed|1|23514', 'the failure must show: ' || pg_temp.state());
select private.run_report_maintenance();
select pg_temp.assert(pg_temp.state() = 'photos not listed|1|23514', 'a second failure must not stop the run: ' || pg_temp.state());
-- Until then the photo named in the copy is held, though no job names it: through
-- the profile letting go of it, a removal, and the person deleting their account.
create function pg_temp.stored() returns boolean
  language sql as $$ select exists (select 1 from storage.objects where bucket_id = 'avatars' and name = pg_temp.uid(3) || '/1735500000000.jpg') $$;
create function pg_temp.offered() returns boolean
  language sql as $$ select exists (select 1 from public.pending_account_photos where name = pg_temp.uid(3) || '/1735500000000.jpg') $$;
create function pg_temp.try_remove() returns void
  language plpgsql as $$
begin
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects where bucket_id = 'avatars' and name = pg_temp.uid(3) || '/1735500000000.jpg';
  perform set_config('storage.allow_delete_query', 'false', true);
end;
$$;
update public.profiles set avatar_url = null where id = pg_temp.uid(3);
select pg_temp.try_remove();
select pg_temp.assert(pg_temp.stored() and not pg_temp.offered(), 'a photo named in the copy must be held before it is listed');
select pg_temp.act_as(pg_temp.uid(3));
select public.delete_own_account();
reset role;
select pg_temp.try_remove();
select pg_temp.assert(pg_temp.stored() and not pg_temp.offered(), 'deleting the account must not end the hold');
alter table private.report_photos drop constraint force_failure;
select private.run_report_maintenance();
select pg_temp.assert(pg_temp.state() = 'photos waiting|1|1', 'the next run must list the photo: ' || pg_temp.state());
insert into storage.objects (bucket_id, name)
select 'evidence', destination from public.next_report_photos((select id from public.reports where reporter_id = pg_temp.uid(4) and reason = 'threat'));
select pg_temp.assert(pg_temp.state() = 'complete|1|0' and pg_temp.offered(), 'once copied, the original must be free to go: ' || pg_temp.state());
select pg_temp.try_remove();
select pg_temp.assert(not pg_temp.stored(), 'and the removal must then work');

select 'ALL DURABLE REPORTS TESTS PASSED' as result;

rollback;
