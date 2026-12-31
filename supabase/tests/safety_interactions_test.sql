-- Axis — the server safety migrations (0058–0063) next to photo cleanup (0054),
-- replies and reactions (0056) and push (0057).
--
-- Same harness as the other suites: BEGIN ... ROLLBACK, raises on the first
-- failed assertion, prints ALL SAFETY INTERACTION TESTS PASSED on success.

begin;

create function pg_temp.assert(cond boolean, msg text) returns void
  language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'SAFETY INTERACTION TEST FAILED: %', msg;
  end if;
end;
$$;

create function pg_temp.attempt(stmt text) returns text
  language plpgsql as $$
begin
  execute stmt;
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;

create function pg_temp.uid(n int) returns uuid
  language sql immutable as $$ select ('63000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

create function pg_temp.act_as(n int) returns void
  language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.uid(n), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

-- 1 = seller with an older "+" address, 2 = buyer. 10 = listing, 20+ = messages.
insert into auth.users (id, email, created_at, email_confirmed_at) values
  (pg_temp.uid(1), 'inter1+old@uwo.ca', now(), now()),
  (pg_temp.uid(2), 'inter2@uwo.ca', now(), now());
insert into public.profiles (id, name, avatar_url) values
  (pg_temp.uid(1), 'Seller', pg_temp.uid(1) || '/me.jpg'),
  (pg_temp.uid(2), 'Buyer', null);
insert into storage.objects (bucket_id, name) values
  ('avatars', pg_temp.uid(1) || '/me.jpg'),
  ('listing-images', pg_temp.uid(1) || '/' || pg_temp.uid(10) || '/0.jpg'),
  ('listing-images', pg_temp.uid(1) || '/' || pg_temp.uid(11) || '/0.jpg');
insert into public.listings (id, seller_id, title, image_urls) values
  (pg_temp.uid(10), pg_temp.uid(1), 'Lamp', array[
    coalesce((select value from private.settings where key = 'storage_base'), 'http://127.0.0.1:54321')
    || '/storage/v1/object/public/listing-images/' || pg_temp.uid(1) || '/' || pg_temp.uid(10) || '/0.jpg']);

-- ── Scenario 1: replies and reactions still work under the narrower grants.
select pg_temp.act_as(2);
insert into public.messages (id, listing_id, sender_id, receiver_id, body)
values (pg_temp.uid(20), pg_temp.uid(10), pg_temp.uid(2), pg_temp.uid(1), 'Is this still available?');
reset role;
select pg_temp.act_as(1);
select pg_temp.assert(pg_temp.attempt(format(
  'insert into public.messages (id, listing_id, sender_id, receiver_id, body, reply_to_id) values (%L, %L, %L, %L, ''Yes'', %L)',
  pg_temp.uid(21), pg_temp.uid(10), pg_temp.uid(1), pg_temp.uid(2), pg_temp.uid(20))) = 'ok',
  'a quoted reply must be accepted');
select pg_temp.assert(pg_temp.attempt(format('select public.set_message_reaction(%L, ''👍'')', pg_temp.uid(20))) = 'ok',
  'a reaction must be accepted');
reset role;

-- ── Scenario 2: the copy taken for a report says which message a reply quotes.
select pg_temp.act_as(2);
insert into public.reports (id, reporter_id, target_type, target_user_id, target_listing_id, reason)
values (pg_temp.uid(30), pg_temp.uid(2), 'listing', pg_temp.uid(1), pg_temp.uid(10), 'other');
reset role;
select pg_temp.assert(exists (
    select 1 from private.report_evidence e, jsonb_array_elements(e.messages) m
     where e.report_id = pg_temp.uid(30) and m ->> 'id' = pg_temp.uid(21)::text
       and m ->> 'reply_to_id' = pg_temp.uid(20)::text),
  'the copy must keep the quote');

-- ── Scenario 3: a suspension covers reactions; taking one back still works.
select mod.suspend(pg_temp.uid(1), 7, 'Tester', 'test');
select pg_temp.act_as(1);
select pg_temp.assert(
  pg_temp.attempt(format('select public.set_message_reaction(%L, ''😂'')', pg_temp.uid(20))) like 'P0001 Your account is suspended until %'
  and pg_temp.attempt(format('select public.set_message_reaction(%L, ''👍'')', pg_temp.uid(21))) like 'P0001 Your account is suspended until %',
  'a suspended person must not change or add a reaction');
select pg_temp.assert(
  pg_temp.attempt(format('select public.set_message_reaction(%L, null)', pg_temp.uid(20))) = 'ok',
  'a suspended person can take a reaction back');
reset role;
select pg_temp.assert(
  (select emoji is null from public.message_reactions where message_id = pg_temp.uid(20) and user_id = pg_temp.uid(1))
  and not exists (select 1 from public.message_reactions where message_id = pg_temp.uid(21)),
  'only the removal may be stored');

-- ── Scenario 4: a ban disconnects that person's phones and nobody else's.
select mod.lift(pg_temp.uid(1), 'Tester', 'test');
insert into public.push_installations (expo_push_token, user_id, capability_hash, confirmed_at, platform) values
  ('ExponentPushToken[inter-one]', pg_temp.uid(1), 'x', now(), 'ios'),
  ('ExponentPushToken[inter-two]', pg_temp.uid(2), 'x', now(), 'ios');
select mod.ban(pg_temp.uid(1), 'Tester', 'test');
select pg_temp.assert(
  (select user_id is null and disabled_reason = 'revoked' from public.push_installations where expo_push_token = 'ExponentPushToken[inter-one]')
  and (select user_id = pg_temp.uid(2) and disabled_at is null from public.push_installations where expo_push_token = 'ExponentPushToken[inter-two]'),
  'a ban must detach only the banned person''s phones');

-- ── Scenario 5: a session that is still open cannot bring a phone back, and an
--    alert that is already queued is not handed out. A lift ends both.
create function pg_temp.register(token text) returns text
  language sql as $$ select pg_temp.attempt(format('select * from public.register_push_installation(%L, ''ios'')', token)) $$;
create function pg_temp.told(kind text) returns boolean
  language plpgsql as $$
begin
  return pg_temp.register('ExponentPushToken[inter-one]') like kind and pg_temp.register('ExponentPushToken[inter-new]') like kind;
end;
$$;
select pg_temp.act_as(1);
select pg_temp.assert(pg_temp.told('P0001 Your account can no longer be used%'), 'a banned person must not register a phone');
reset role;
select mod.lift(pg_temp.uid(1), 'Tester', 'test');
select pg_temp.act_as(1);
create temp table phone as select * from public.register_push_installation('ExponentPushToken[inter-one]', 'ios');
reset role;
insert into private.sanctions (user_id, email_hash, kind) values (pg_temp.uid(1), 'x', 'banned');
select pg_temp.act_as(1);
select pg_temp.assert((select pg_temp.attempt(format('select public.confirm_push_installation(%L, %s, %L)',
    installation_id, installation_generation, capability)) like 'P0001 Your account can no longer be used%' from phone),
  'nor confirm one registered just before the ban');
reset role;
delete from private.sanctions where user_id = pg_temp.uid(1);
select pg_temp.act_as(1);
select pg_temp.assert((select public.confirm_push_installation(installation_id, installation_generation, capability) from phone),
  'a phone must be confirmable again once nothing applies');
reset role;

select pg_temp.act_as(2);
insert into public.messages (id, listing_id, sender_id, receiver_id, body)
values (pg_temp.uid(22), pg_temp.uid(10), pg_temp.uid(2), pg_temp.uid(1), 'One'),
       (pg_temp.uid(23), pg_temp.uid(10), pg_temp.uid(2), pg_temp.uid(1), 'Two');
reset role;
select pg_temp.assert((select count(*) = 2 from public.push_outbox where recipient_id = pg_temp.uid(1) and status = 'queued'), 'both alerts must be queued');
update public.push_outbox set next_attempt_at = now() + interval '1 minute' where message_id = pg_temp.uid(23);
select mod.suspend(pg_temp.uid(1), 7, 'Tester', 'test');
select pg_temp.assert((select count(*) = 0 from public.push_claim_send_batch()), 'no alert may be handed out during a suspension');
select pg_temp.assert(
  (select status = 'cancelled' and last_error = 'recipient_unavailable' and attempts = 0 and lease_token is null
     from public.push_outbox where message_id = pg_temp.uid(22)), 'the alert must be cancelled, with a reason');
select mod.lift(pg_temp.uid(1), 'Tester', 'test');
update public.push_outbox set next_attempt_at = now() where message_id = pg_temp.uid(23);
select pg_temp.assert((select array_agg(message_id) = array[pg_temp.uid(23)] from public.push_claim_send_batch()),
  'after a lift the next alert must go out');
select pg_temp.assert(not exists (
    select 1 from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['is_sanctioned', 'sanction_message']) f
     where has_function_privilege(r, 'private.' || f || '(uuid)', 'EXECUTE')),
  'no API role may ask whether someone is suspended');

-- ── Scenario 6: deleting an account while its photos are being copied.
delete from vault.secrets where name in ('photo_cleanup_url', 'photo_cleanup_secret');
select vault.create_secret('https://example.invalid/cleanup', 'photo_cleanup_url');
select vault.create_secret('test-fixture', 'photo_cleanup_secret');
select pg_temp.act_as(1);
select public.delete_current_account(pg_temp.uid(1));
reset role;
select pg_temp.assert(not exists (select 1 from auth.users where id = pg_temp.uid(1)), 'the account must go');
select pg_temp.assert(exists (
    select 1 from public.deleted_account_cooldowns where email_hash = public.hash_signup_email('inter1@uwo.ca')),
  'the current app''s deletion must record the address without its "+" part');
select pg_temp.assert(private.email_refusal('inter1@uwo.ca') like 'This email can''t be used%',
  'the cooldown must hold for the plain address');

create function pg_temp.queued() returns text[]
  language sql as $$
  select array_agg(name order by name) from public.pending_account_photos where name like pg_temp.uid(1) || '/%'
$$;
set local role service_role;
select pg_temp.assert(
  pg_temp.queued() = array[pg_temp.uid(1) || '/' || pg_temp.uid(11) || '/0.jpg'],
  'only the photo no report is waiting for may be offered for removal');
reset role;

-- The unrelated photo goes. The queue entry has to outlast it.
select set_config('storage.allow_delete_query', 'true', true);
delete from storage.objects where name = pg_temp.uid(1) || '/' || pg_temp.uid(11) || '/0.jpg';
-- Nothing is offered now, so an unconfigured worker is not an error either.
delete from vault.secrets where name in ('photo_cleanup_url', 'photo_cleanup_secret');
select private.dispatch_photo_cleanup();
select pg_temp.assert(exists (select 1 from private.account_photo_cleanup where user_id = pg_temp.uid(1)),
  'the account must stay queued while photos remain');

insert into storage.objects (bucket_id, name)
select 'evidence', destination from private.report_photos where report_id = pg_temp.uid(30);
set local role service_role;
select pg_temp.assert(cardinality(pg_temp.queued()) = 2, 'both photos must be offered once their copies exist');
reset role;
delete from storage.objects where bucket_id <> 'evidence' and name like pg_temp.uid(1) || '/%';
select private.dispatch_photo_cleanup();
select pg_temp.assert(
  not exists (select 1 from private.account_photo_cleanup where user_id = pg_temp.uid(1))
  and (select photos_saved = 2 and photos_pending = 0 and account_deleted from public.reports_queue where id = pg_temp.uid(30)),
  'the queue must drain and the report must keep both copies');

select 'ALL SAFETY INTERACTION TESTS PASSED' as result;
rollback;
