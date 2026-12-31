-- Axis — moderation commands, addresses and unconfirmed sign-ups (migration 0060).
--
-- Same harness as the other suites: BEGIN ... ROLLBACK, identity switched with
-- set local role + request.jwt.claims, raises on the first failed assertion,
-- prints ALL MODERATION TESTS PASSED on success.

begin;

create function pg_temp.assert(cond boolean, msg text) returns void
  language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'MODERATION TEST FAILED: %', msg;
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
  language sql immutable as $$ select ('56000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

create function pg_temp.act_as_guest() returns void
  language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'anon', true);
end;
$$;

-- 1 = seller who gets sanctioned, 2 = buyer, 3 = deletes their account first.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', pg_temp.uid(n), 'authenticated', 'authenticated',
       'mod' || n || '@uwo.ca', 'test-fixture-not-a-real-hash',
       now(), '{}', '{}', now(), now(), '', '', '', ''
from generate_series(1, 3) n;
insert into public.profiles (id, name)
select pg_temp.uid(n), 'Person ' || n from generate_series(1, 3) n;
insert into public.listings (id, seller_id, title, image_urls) values
  ('56aaaaaa-0000-4000-8000-000000000001', pg_temp.uid(1), 'Kept', '{}'),
  ('56aaaaaa-0000-4000-8000-000000000002', pg_temp.uid(1), 'Removed', array[
    'http://127.0.0.1:54321/storage/v1/object/public/listing-images/56000000-0000-4000-8000-000000000001/56aaaaaa-0000-4000-8000-000000000002/0.jpg']),
  ('56aaaaaa-0000-4000-8000-000000000003', pg_temp.uid(2), 'Buyer''s own', '{}');
insert into storage.objects (bucket_id, name) values
  ('listing-images', '56000000-0000-4000-8000-000000000001/56aaaaaa-0000-4000-8000-000000000001/0.jpg'),
  ('listing-images', '56000000-0000-4000-8000-000000000001/56aaaaaa-0000-4000-8000-000000000002/0.jpg'),
  ('listing-images', '56000000-0000-4000-8000-000000000001/56aaaaaa-0000-4000-8000-000000000002/1.jpg');
insert into public.reports (id, reporter_id, target_type, target_user_id, target_listing_id, reason) values
  ('56bbbbbb-0000-4000-8000-000000000001', pg_temp.uid(2), 'listing', pg_temp.uid(1), '56aaaaaa-0000-4000-8000-000000000002', 'scam');
insert into public.reports (id, reporter_id, target_type, target_user_id, reason) values
  ('56bbbbbb-0000-4000-8000-000000000002', pg_temp.uid(2), 'user', pg_temp.uid(3), 'threat');

create function pg_temp.sees(listing uuid) returns boolean
  language sql stable as $$ select exists (select 1 from public.listings where id = listing) $$;

-- ── Scenario 1: no API role can use the commands or read what they write.
select pg_temp.assert(not exists (
    select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_schema_privilege(r, 'mod', 'USAGE')),
  'no API role may use the mod schema');
select pg_temp.assert(not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
                  unnest(array['anon', 'authenticated', 'service_role']) r
     where n.nspname = 'mod' and has_function_privilege(r, p.oid, 'EXECUTE')),
  'no API role may run a moderation command');
select pg_temp.assert(not exists (
    select 1 from unnest(array['anon', 'authenticated', 'service_role']) r
     where has_table_privilege(r, 'private.sanctions', 'SELECT')),
  'no API role may read sanctions');

-- ── Scenario 2: removing a listing.
--    Its photos go to the worker, once the report has its copy. The removed
--    listing still names its photo, and that must not keep it.
create function pg_temp.offered() returns text[]
  language sql as $$ select array_agg(split_part(name, '/', 2) || '/' || split_part(name, '/', 3) order by name) from public.pending_account_photos $$;
delete from vault.secrets where name in ('photo_cleanup_url', 'photo_cleanup_secret', 'report_alert_url', 'report_alert_secret');
create temp table answer as
  select mod.remove_listing('56aaaaaa-0000-4000-8000-000000000002', 'Tester', 'scam', '56bbbbbb-0000-4000-8000-000000000001') as said;
select pg_temp.assert(
  (select said like 'Removed "Removed". 2 photo file(s) queued for removal, 1 after a report copy is made.%NOT configured%' from answer),
  'the moderator must be told what is still waiting, and that no worker is set up: ' || (select said from answer));
select pg_temp.assert(pg_temp.offered() = array['56aaaaaa-0000-4000-8000-000000000002/1.jpg'],
  'only the removed listing''s photo that no report needs may be offered yet');
select pg_temp.assert(
  (select held_for_copy = 1 and held_stalled = 0 and held_since is not null and to_remove = 1 and to_remove_stalled = 0
          and reports_without_copy = 0 and reports_not_listed = 0 and not report_worker_ready and not photo_worker_ready
     from mod.photo_status()), 'the status must count held and removable photos apart');
select public.next_report_photos('56bbbbbb-0000-4000-8000-000000000001') from generate_series(1, 3);
update private.deferred_photo_deletes set queued_at = now() - interval '2 hours';
select pg_temp.assert(
  (select evidence_status = 'photos stalled' and photos_expected = 1 and photos_pending = 1 and photos_stalled = 1 and photo_attempts = 3
          and photo_last_attempt is not null and photos_unavailable = 0
     from public.reports_queue where id = '56bbbbbb-0000-4000-8000-000000000001')
  and (select held_stalled = 1 and to_remove_stalled = 1 from mod.photo_status()),
  'a copy tried three times and a removal an hour old must show as stalled');
select mod.skip_photo_copies('56bbbbbb-0000-4000-8000-000000000001', 'Photos', 'file is damaged');
select pg_temp.assert(cardinality(pg_temp.offered()) = 2
  and (select evidence_status = 'photos unavailable' and photos_unavailable = 1 and photos_pending = 0
         from public.reports_queue where id = '56bbbbbb-0000-4000-8000-000000000001'),
  'giving up on a copy must free the original and stay visible on the report');
select pg_temp.assert(pg_temp.attempt($q$select mod.skip_photo_copies('56bbbbbb-0000-4000-8000-000000000001', 'Photos', 'again')$q$) like 'P0001%',
  'there must be nothing left to give up on');
-- The same way out when the photos were never listed at all.
update private.report_evidence set photos_listed_at = null where report_id = '56bbbbbb-0000-4000-8000-000000000001';
select pg_temp.assert(pg_temp.offered() = array['56aaaaaa-0000-4000-8000-000000000002/1.jpg']
  and (select held_for_copy = 1 and reports_not_listed = 1 from mod.photo_status()), 'an unlisted photo must count as held');
select mod.skip_photo_copies('56bbbbbb-0000-4000-8000-000000000001', 'Photos', 'cannot be listed');
select pg_temp.assert(cardinality(pg_temp.offered()) = 2 and (select reports_not_listed = 0 from mod.photo_status()),
  'giving up must also free photos that were never listed');
select pg_temp.act_as_guest();
select pg_temp.assert(pg_temp.sees('56aaaaaa-0000-4000-8000-000000000001') and not pg_temp.sees('56aaaaaa-0000-4000-8000-000000000002'),
  'a guest must not see a removed listing');
reset role;
select pg_temp.act_as(pg_temp.uid(2));
select pg_temp.assert(not pg_temp.sees('56aaaaaa-0000-4000-8000-000000000002'), 'a buyer must not see a removed listing');
reset role;
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(not pg_temp.sees('56aaaaaa-0000-4000-8000-000000000002'), 'the seller must not see a removed listing');
update public.listings set status = 'active' where id = '56aaaaaa-0000-4000-8000-000000000002';
update public.listings set status = 'active' where seller_id = pg_temp.uid(1);
select pg_temp.assert(not has_column_privilege('authenticated', 'public.listings', 'removed_at', 'UPDATE'),
  'removed_at must not be writable by clients');
reset role;
select pg_temp.assert((select removed_at is not null from public.listings where id = '56aaaaaa-0000-4000-8000-000000000002'),
  'relisting must not bring a removed listing back');

-- ── Scenario 3: a suspension, on every kind of write.
create function pg_temp.writes(n int, partner int, listing uuid) returns text[]
  language sql as $$
  select array[
    pg_temp.attempt(format('insert into public.listings (seller_id, title) values (%L, ''New'')', pg_temp.uid(n))),
    pg_temp.attempt(format('update public.listings set price = 1 where seller_id = %L', pg_temp.uid(n))),
    pg_temp.attempt(format('insert into public.messages (sender_id, receiver_id, body) values (%L, %L, ''hi'')', pg_temp.uid(n), pg_temp.uid(partner))),
    pg_temp.attempt(format('insert into public.saved_listings (user_id, listing_id) values (%L, %L)', pg_temp.uid(n), listing)),
    pg_temp.attempt(format('insert into public.reports (reporter_id, target_type, target_user_id, reason) values (%L, ''user'', %L, ''other'')', pg_temp.uid(n), pg_temp.uid(partner))),
    pg_temp.attempt(format('insert into public.follows (follower_id, followee_id) values (%L, %L)', pg_temp.uid(n), pg_temp.uid(partner))),
    pg_temp.attempt(format('insert into public.listing_edit_requests (listing_id, requester_id, proposed_title) values (%L, %L, ''x'')', listing, pg_temp.uid(n))),
    pg_temp.attempt(format('update public.profiles set bio = ''x'' where id = %L', pg_temp.uid(n)))]
$$;
create function pg_temp.upload(n int) returns text
  language sql as $$
  select pg_temp.attempt(format('insert into storage.objects (bucket_id, name) values (''avatars'', %L)', pg_temp.uid(n) || '/' || gen_random_uuid() || '.jpg'))
$$;

select mod.suspend(pg_temp.uid(1), 7, 'Tester', 'first warning', '56bbbbbb-0000-4000-8000-000000000001');
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(
  (select bool_and(w like 'P0001 Your account is suspended until %') from unnest(pg_temp.writes(1, 2, '56aaaaaa-0000-4000-8000-000000000003')) w),
  'every write by a suspended person must be refused with a reason: '
    || array_to_string(pg_temp.writes(1, 2, '56aaaaaa-0000-4000-8000-000000000003'), ' | '));
select pg_temp.assert(pg_temp.upload(1) like '42501%', 'a suspended person must not be able to upload');
select pg_temp.assert(pg_temp.sees('56aaaaaa-0000-4000-8000-000000000001'), 'a suspended person must still see their own listing');
select pg_temp.assert(pg_temp.attempt($q$select public.increment_listing_views('56aaaaaa-0000-4000-8000-000000000003')$q$) = 'ok',
  'a suspended person must still be able to open a listing');
select pg_temp.assert(pg_temp.attempt(format('insert into public.blocks (blocker_id, blocked_id) values (%L, %L)', pg_temp.uid(1), pg_temp.uid(3))) = 'ok',
  'a suspended person must still be able to block someone');
reset role;
select pg_temp.act_as(pg_temp.uid(2));
select pg_temp.assert(not pg_temp.sees('56aaaaaa-0000-4000-8000-000000000001'), 'a suspended person''s listings must be hidden from others');
reset role;
select pg_temp.act_as_guest();
select pg_temp.assert(not pg_temp.sees('56aaaaaa-0000-4000-8000-000000000001'), 'a suspended person''s listings must be hidden from guests');
reset role;

-- It ends by itself.
update private.sanctions set until = now() - interval '1 second' where user_id = pg_temp.uid(1);
select pg_temp.act_as(pg_temp.uid(2));
select pg_temp.assert(pg_temp.sees('56aaaaaa-0000-4000-8000-000000000001'), 'after the end date the listings must be visible again');
reset role;
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.upload(1) = 'ok', 'after the end date uploads must work again');
select pg_temp.assert(pg_temp.attempt(format('insert into public.listings (seller_id, title) values (%L, ''New'')', pg_temp.uid(1))) = 'ok',
  'after the end date posting must work again');
reset role;

-- ── Scenario 4: a ban, then lifting it.
insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), pg_temp.uid(1), now(), now());
select mod.ban(pg_temp.uid(1), 'Tester', 'repeated', '56bbbbbb-0000-4000-8000-000000000001');
select pg_temp.assert(
  (select banned_until > now() + interval '50 years' from auth.users where id = pg_temp.uid(1))
  and not exists (select 1 from auth.sessions where user_id = pg_temp.uid(1)),
  'a ban must stop sign-in and end every session');
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(
  (select bool_and(w like 'P0001 Your account can no longer be used%') from unnest(pg_temp.writes(1, 2, '56aaaaaa-0000-4000-8000-000000000003')) w),
  'every write by a banned person must be refused, whatever token they hold');
reset role;
select pg_temp.assert(pg_temp.attempt(format('select mod.suspend(%L, 7, ''Tester'', ''x'')', pg_temp.uid(1))) like 'P0001%is banned%',
  'suspending someone who is banned must not shorten the ban');
select mod.lift(pg_temp.uid(1), 'Tester', 'appeal accepted');
select pg_temp.assert((select banned_until is null from auth.users where id = pg_temp.uid(1)), 'lifting must allow sign-in again');
select pg_temp.act_as(pg_temp.uid(2));
select pg_temp.assert(pg_temp.sees('56aaaaaa-0000-4000-8000-000000000001') and not pg_temp.sees('56aaaaaa-0000-4000-8000-000000000002'),
  'lifting must bring back the listings, except one a moderator removed');
reset role;

-- ── Scenario 5: a ban holds for the address, with or without the account.
create function pg_temp.hook(email text) returns text
  language sql as $$
  select coalesce(public.hook_restrict_signup_email(jsonb_build_object('user', jsonb_build_object('email', email))) -> 'error' ->> 'message', 'ok')
$$;
select mod.ban(pg_temp.uid(1), 'Tester', 'again');
delete from auth.users where id = pg_temp.uid(1);
select pg_temp.assert(pg_temp.hook('mod1@uwo.ca') like 'This email can''t be used%', 'a banned address must stay refused after the account is deleted');
select pg_temp.assert(pg_temp.hook('MOD1+new@uwo.ca') like 'This email can''t be used%', 'a "+" form of a banned address must be refused as the same address');
select pg_temp.assert((select not has_account and sanction = 'banned' from mod.lookup('mod1@uwo.ca')), 'a banned address must be findable without its account');
select mod.lift(pg_temp.uid(1), 'Tester', 'mistake');
select pg_temp.assert(pg_temp.hook('mod1@uwo.ca') = 'ok', 'lifting must free the address');

-- Someone who deletes their account before the decision is still covered.
select pg_temp.act_as(pg_temp.uid(3));
select public.delete_own_account();
reset role;
select mod.ban(pg_temp.uid(3), 'Tester', 'threat', '56bbbbbb-0000-4000-8000-000000000002');
select pg_temp.assert(pg_temp.hook('mod3@uwo.ca') like 'This email can''t be used%', 'a ban must work from the report when the account is gone');

-- The token of a deleted account cannot upload.
select pg_temp.act_as(pg_temp.uid(3));
select pg_temp.assert(pg_temp.upload(3) like '42501%', 'a deleted account must not be able to upload');
reset role;

-- ── Scenario 6: sign-up addresses.
select pg_temp.assert(pg_temp.hook('someone@uwo.ca') = 'ok' and pg_temp.hook('someone@alumni.uwo.ca') = 'ok', 'Western addresses must be accepted');
select pg_temp.assert(pg_temp.hook('someone+two@uwo.ca') like '%without the "+" part%', 'a "+" address must be refused, with the reason');
select pg_temp.assert(pg_temp.hook('someone+two@gmail.com') like 'Only @uwo.ca%', 'a non-Western address must get the domain message');
insert into public.signup_email_exceptions (email, note) values ('review+one@example.com', 'test fixture');
select pg_temp.assert(pg_temp.hook('review+one@example.com') = 'ok', 'an exception must outrank every rule');
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', pg_temp.uid(4), 'authenticated', 'authenticated', 'mod4+old@uwo.ca', now(), now(), now());
select pg_temp.act_as(pg_temp.uid(4));
select public.delete_own_account();
reset role;
select pg_temp.assert(pg_temp.hook('mod4@uwo.ca') like 'This email can''t be used%', 'the cooldown must compare addresses without the "+" part');
select pg_temp.assert(pg_temp.hook('mod4@uwo.ca') = pg_temp.hook('mod3@uwo.ca'),
  'a deleted account and a banned one must get the same answer');

-- ── Scenario 7: changing an account's address follows the same rules.
create function pg_temp.change(col text, email text) returns text
  language sql as $$ select pg_temp.attempt(format('update auth.users set %I = %L where id = %L', col, email, pg_temp.uid(2))) $$;
select pg_temp.assert(pg_temp.change('email_change', 'mod2@gmail.com') like '23514%', 'asking to move outside Western must be refused');
select pg_temp.assert(pg_temp.change('email', 'mod2@gmail.com') like '23514%', 'moving outside Western must be refused');
select pg_temp.assert(pg_temp.change('email_change', 'mod2+b@uwo.ca') like '23514%', 'moving to a "+" address must be refused');
select pg_temp.assert(pg_temp.change('email_change', 'mod2@alumni.uwo.ca') = 'ok' and pg_temp.change('email', 'mod2@alumni.uwo.ca') = 'ok',
  'moving to another Western address must be accepted');
select pg_temp.assert(pg_temp.attempt(format('update auth.users set email_change = %L, recovery_token = %L, encrypted_password = %L where id = %L', '', 'abc', 'x', pg_temp.uid(2))) = 'ok',
  'a password reset must be unaffected');

-- ── Scenario 8: every decision is on record, and typing mistakes change nothing.
select mod.resolve('56bbbbbb-0000-4000-8000-000000000001', 'Tester', 'resolved', 'listing removed, seller banned');
select pg_temp.assert(
  (select status = 'resolved' and resolved_at = now() and resolution_note = 'listing removed, seller banned'
     from public.reports where id = '56bbbbbb-0000-4000-8000-000000000001'),
  'resolving must close the report with its note');
select pg_temp.assert(
  (select array_agg(action order by id) from mod.actions where by_whom = 'Tester')
  = array['remove_listing', 'suspended', 'banned', 'lift', 'banned', 'lift', 'banned', 'resolved'],
  'every command must leave one row in mod.actions');
select pg_temp.assert(pg_temp.attempt(s) like 'P0001%' or pg_temp.attempt(s) like '23514%', 'must be refused: ' || s)
from unnest(array[
  $q$select mod.remove_listing('56aaaaaa-0000-4000-8000-00000000dead', 'Tester', 'x')$q$,
  $q$select mod.ban('56000000-0000-4000-8000-00000000dead', 'Tester', 'x')$q$,
  $q$select mod.suspend('56000000-0000-4000-8000-000000000002', 0, 'Tester', 'x')$q$,
  $q$select mod.suspend('56000000-0000-4000-8000-000000000002', 7, 'Tester', 'x', '56bbbbbb-0000-4000-8000-00000000dead')$q$,
  $q$select mod.suspend('56000000-0000-4000-8000-000000000002', 7, ' ', 'x')$q$,
  $q$select mod.lift('56000000-0000-4000-8000-000000000002', 'Tester', 'x')$q$,
  $q$select mod.resolve('56bbbbbb-0000-4000-8000-000000000001', 'Tester', 'done', 'x')$q$]) s;
select pg_temp.assert(not exists (select 1 from private.sanctions where user_id = pg_temp.uid(2)), 'a refused command must leave nothing behind');

-- ── Scenario 9: sign-ups nobody confirmed.
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, created_at, updated_at) values
  ('00000000-0000-0000-0000-000000000000', pg_temp.uid(11), 'authenticated', 'authenticated', 'mod11@uwo.ca', null,  now() - interval '25 hours', now()),
  ('00000000-0000-0000-0000-000000000000', pg_temp.uid(12), 'authenticated', 'authenticated', 'mod12@uwo.ca', null,  now() - interval '23 hours', now()),
  ('00000000-0000-0000-0000-000000000000', pg_temp.uid(13), 'authenticated', 'authenticated', 'mod13@uwo.ca', now(), now() - interval '25 hours', now()),
  ('00000000-0000-0000-0000-000000000000', pg_temp.uid(14), 'authenticated', 'authenticated', 'review+one@example.com', null, now() - interval '25 hours', now());
select private.purge_unconfirmed_signups();
select pg_temp.assert(
  (select array_agg(email::text order by email) from auth.users where id in (pg_temp.uid(11), pg_temp.uid(12), pg_temp.uid(13), pg_temp.uid(14)))
  = array['mod12@uwo.ca', 'mod13@uwo.ca', 'review+one@example.com'],
  'only an unconfirmed sign-up older than a day must be removed');
select pg_temp.assert(not has_function_privilege('authenticated', 'private.purge_unconfirmed_signups()', 'EXECUTE'),
  'clients must not be able to run the clean-up');

-- Maintenance ages out decisions independently of the current sanction.
select mod.ban(pg_temp.uid(2), 'History', 'Decision');
update mod.actions set at = now() - interval '2 years 1 day' where by_whom = 'History';
select mod.suspend(pg_temp.uid(12), 7, 'Tester', 'ended');
select mod.suspend(pg_temp.uid(13), 7, 'Tester', 'current');
update private.sanctions set until = now() - interval '1 second' where user_id = pg_temp.uid(12);
insert into public.deleted_account_cooldowns (email_hash, deleted_at) values
  ('56-ended', now() - interval '15 days'), ('56-current', now() - interval '13 days');
select private.run_report_maintenance();
select pg_temp.assert(not exists (select 1 from mod.actions where by_whom = 'History')
  and exists (select 1 from mod.actions where by_whom = 'Tester')
  and exists (select 1 from private.sanctions where user_id = pg_temp.uid(2) and kind = 'banned'),
  'retain current bans and recent decisions while expiring older log entries');
select pg_temp.assert(not exists (select 1 from private.sanctions where user_id = pg_temp.uid(12))
  and exists (select 1 from private.sanctions where user_id = pg_temp.uid(13)),
  'only a suspension that has ended must be deleted');
select pg_temp.assert(
  (select array_agg(email_hash) from public.deleted_account_cooldowns where email_hash like '56-%') = array['56-current'],
  'only a cooldown that has ended must be deleted');

select 'ALL MODERATION TESTS PASSED' as result;

rollback;
