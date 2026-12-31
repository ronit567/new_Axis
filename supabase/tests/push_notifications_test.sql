-- Axis — push notification tests (migration 0057).
--
-- Same harness as notifications_test.sql: one transaction, rolled back;
-- identities switched with set local role + request.jwt.claims; raises on the
-- first failed assertion; prints ALL PUSH NOTIFICATION TESTS PASSED.
--
-- Run against a local stack with 0057 applied:
--   docker exec -i supabase_db_new_Axis \
--     psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/tests/push_notifications_test.sql
--
-- Vault holds no push_dispatch_* secrets locally, so nothing is posted: every
-- job this file creates stays in the outbox for the assertions to inspect,
-- which is itself the "secrets absent leaves jobs queued" check.
--
-- Cast: A sends, B receives, C later takes over B's phone. Values that later
-- steps need (installation ids, capabilities, leases) are carried in
-- transaction-local settings under axis_test.*.

begin;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values
  ('00000000-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
   'authenticated', 'authenticated', 'pa@test.uwo.ca', 'test-fixture-not-a-real-hash',
   now(), '{}', '{}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
   'authenticated', 'authenticated', 'pb@test.uwo.ca', 'test-fixture-not-a-real-hash',
   now(), '{}', '{}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'cccccccc-cccc-cccc-cccc-cccccccccccc',
   'authenticated', 'authenticated', 'pc@test.uwo.ca', 'test-fixture-not-a-real-hash',
   now(), '{}', '{}', now(), now(), '', '', '', '');

insert into public.profiles (id, name) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Push A'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Push B'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'Push C');

insert into public.listings (id, seller_id, title, status) values
  ('dddddddd-dddd-dddd-dddd-dddddddddddd',
   'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Push fixture listing', 'active');

create function pg_temp.assert(cond boolean, msg text) returns void
  language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'PUSH TEST FAILED: %', msg;
  end if;
end;
$$;

create function pg_temp.act_as(uid text) returns void
  language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end;
$$;

-- A -> B message, sent as A under RLS.
create function pg_temp.send_a_to_b(body text) returns void
  language plpgsql as $$
begin
  insert into public.messages (listing_id, sender_id, receiver_id, body) values
    ('dddddddd-dddd-dddd-dddd-dddddddddddd',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', body);
end;
$$;

create function pg_temp.jobs(p_status text) returns bigint
  language sql as $$
  select count(*) from public.push_outbox where status = p_status;
$$;

-- ── 1. Privilege surface ────────────────────────────────────────────────────
select pg_temp.assert(
  not has_table_privilege(r, t, p),
  format('%s must not hold %s on %s', r, p, t))
from unnest(array['anon', 'authenticated']) r,
     unnest(array['public.push_installations', 'public.push_outbox']) t,
     unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p;

select pg_temp.assert(has_table_privilege('authenticated', 'public.push_preferences', 'SELECT'),
  'authenticated reads its own preferences row (RLS-scoped)');
select pg_temp.assert(
  not has_table_privilege(r, 'public.push_preferences', p),
  format('%s must not hold %s on push_preferences', r, p))
from unnest(array['anon', 'authenticated']) r,
     unnest(array['INSERT', 'UPDATE', 'DELETE']) p;
select pg_temp.assert(not has_table_privilege('anon', 'public.push_preferences', 'SELECT'),
  'anon must not read preferences');

-- Worker RPCs: service_role only.
select pg_temp.assert(
  not has_function_privilege(r, f, 'EXECUTE'),
  format('%s must not execute %s', r, f))
from unnest(array['anon', 'authenticated']) r,
     unnest(array['public.push_claim_send_batch(integer,integer)',
                  'public.push_finalize_send(jsonb)',
                  'public.push_claim_receipt_batch(integer,integer)',
                  'public.push_finalize_receipts(jsonb)',
                  'public.push_purge_stale()']) f;
select pg_temp.assert(
  has_function_privilege('service_role', f, 'EXECUTE'),
  format('service_role must execute %s', f))
from unnest(array['public.push_claim_send_batch(integer,integer)',
                  'public.push_finalize_send(jsonb)',
                  'public.push_claim_receipt_batch(integer,integer)',
                  'public.push_finalize_receipts(jsonb)',
                  'public.push_purge_stale()']) f;

-- Internal helpers: nobody.
select pg_temp.assert(
  not has_function_privilege(r, f, 'EXECUTE'),
  format('%s must not execute %s', r, f))
from unnest(array['anon', 'authenticated', 'service_role']) r,
     unnest(array['public.enqueue_message_push()',
                  'public.push_kick_worker()',
                  'public.push_dispatch_tick()']) f;

-- Client RPCs.
select pg_temp.assert(not has_function_privilege('anon',
  'public.register_push_installation(text,text,uuid,text)', 'EXECUTE'),
  'anon must not register a device');
select pg_temp.assert(has_function_privilege('authenticated',
  'public.register_push_installation(text,text,uuid,text)', 'EXECUTE'),
  'authenticated registers devices');
select pg_temp.assert(not has_function_privilege('anon',
  'public.set_message_push_enabled(boolean)', 'EXECUTE'),
  'anon must not set preferences');
select pg_temp.assert(has_function_privilege('anon',
  'public.revoke_push_installation(uuid,bigint,text)', 'EXECUTE'),
  'anon may revoke with a capability (offline sign-out cleanup)');

-- Every 0057 function pins an empty search_path.
select pg_temp.assert(
  exists (select 1 from unnest(p.proconfig) c where c in ('search_path=""', 'search_path=')),
  format('%s must pin search_path', p.proname))
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('set_message_push_enabled', 'register_push_installation', 'confirm_push_installation',
                    'revoke_push_installation', 'push_kick_worker', 'push_dispatch_tick',
                    'enqueue_message_push', 'push_claim_send_batch', 'push_finalize_send',
                    'push_claim_receipt_batch', 'push_finalize_receipts', 'push_purge_stale');
select pg_temp.assert(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('set_message_push_enabled', 'register_push_installation', 'confirm_push_installation',
                        'revoke_push_installation', 'push_kick_worker', 'push_dispatch_tick',
                        'enqueue_message_push', 'push_claim_send_batch', 'push_finalize_send',
       'push_claim_receipt_batch', 'push_finalize_receipts', 'push_purge_stale')) = 12,
  'all twelve 0057 functions exist');

-- ── 2. Registration ─────────────────────────────────────────────────────────
set local role anon;
do $$
begin
  perform public.register_push_installation('ExponentPushToken[axis-test-1]', 'ios');
  raise exception 'PUSH TEST FAILED: anon registered a device';
exception when insufficient_privilege then null;
end $$;
reset role;

set local role authenticated;
select pg_temp.act_as('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');

do $$
begin
  perform public.register_push_installation('not-a-token', 'ios');
  raise exception 'PUSH TEST FAILED: a malformed token was accepted';
exception when invalid_parameter_value then null;
end $$;

select set_config('axis_test.b_id',  r.installation_id::text, true),
       set_config('axis_test.b_gen', r.installation_generation::text, true),
       set_config('axis_test.b_cap', r.capability, true)
  from public.register_push_installation('ExponentPushToken[axis-test-1]', 'ios') r;
select pg_temp.assert(public.confirm_push_installation(current_setting('axis_test.b_id')::uuid, current_setting('axis_test.b_gen')::bigint, current_setting('axis_test.b_cap')), 'durably stored credentials activate registration');

select pg_temp.assert(current_setting('axis_test.b_gen') = '1', 'first registration is generation 1');
select pg_temp.assert(length(current_setting('axis_test.b_cap')) = 64, 'capability is 64 hex chars');

-- A refresh that proves the capability keeps the generation.
select pg_temp.assert(r.installation_generation = 1 and r.capability = current_setting('axis_test.b_cap'),
  'a refresh with the current capability must keep generation and capability')
  from public.register_push_installation('ExponentPushToken[axis-test-1]', 'ios',
         current_setting('axis_test.b_id')::uuid, current_setting('axis_test.b_cap')) r;

-- The device row itself is invisible to its owner.
do $$
begin
  perform 1 from public.push_installations;
  raise exception 'PUSH TEST FAILED: a client read push_installations';
exception when insufficient_privilege then null;
end $$;
do $$
begin
  perform 1 from public.push_outbox;
  raise exception 'PUSH TEST FAILED: a client read push_outbox';
exception when insufficient_privilege then null;
end $$;
reset role;

select pg_temp.assert(
  (select capability_hash <> current_setting('axis_test.b_cap')
      and capability_hash = encode(sha256(convert_to(current_setting('axis_test.b_cap'), 'UTF8')), 'hex')
     from public.push_installations where id = current_setting('axis_test.b_id')::uuid),
  'only the SHA-256 of the capability is stored');

-- ── 3. Two successive messages: one feed row, two pushes ───────────────────
set local role authenticated;
select pg_temp.act_as('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select pg_temp.send_a_to_b('is this still available?');
select pg_temp.send_a_to_b('following up');
reset role;

select pg_temp.assert(
  (select count(*) from public.notifications
    where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' and type = 'message' and not read) = 1,
  '0013 still collapses the thread to one unread feed notification');
select pg_temp.assert(
  (select count(distinct message_id) from public.push_outbox
    where recipient_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
      and installation_id = current_setting('axis_test.b_id')::uuid
      and installation_generation = 1 and status = 'queued') = 2,
  'each of the two messages gets its own queued push');
select pg_temp.assert(
  (select count(*) from public.push_outbox
    where recipient_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') = 0,
  'the sender is never pushed');

-- ── 4. Claim, leases, finalize ──────────────────────────────────────────────
set local role service_role;
select pg_temp.assert((select count(*) from public.push_claim_send_batch(10, 60)) = 2,
  'the worker claims both due jobs');
select pg_temp.assert((select count(*) from public.push_claim_send_batch(10, 60)) = 0,
  'a leased job is not claimed twice');
reset role;

select set_config('axis_test.job1', id::text, true),
       set_config('axis_test.lease1', lease_token::text, true)
  from public.push_outbox where status = 'sending' order by created_at, id limit 1;
select set_config('axis_test.job2', id::text, true),
       set_config('axis_test.lease2', lease_token::text, true)
  from public.push_outbox where status = 'sending' and id <> current_setting('axis_test.job1')::uuid limit 1;

set local role service_role;
select pg_temp.assert(
  public.push_finalize_send(jsonb_build_array(jsonb_build_object(
    'job_id', current_setting('axis_test.job1'), 'lease_token', gen_random_uuid(),
    'outcome', 'ticketed', 'ticket_id', 'wrong-lease'))) = 0,
  'a finalize with a foreign lease is ignored');
select pg_temp.assert(
  public.push_finalize_send(jsonb_build_array(
    jsonb_build_object('job_id', current_setting('axis_test.job1'),
      'lease_token', current_setting('axis_test.lease1'),
      'outcome', 'ticketed', 'ticket_id', 'ticket-1'),
    jsonb_build_object('job_id', current_setting('axis_test.job2'),
      'lease_token', current_setting('axis_test.lease2'),
      'outcome', 'retry', 'error', 'MessageRateExceeded', 'retry_after_seconds', 30))) = 2,
  'both lease-holding results are applied');
reset role;

select pg_temp.assert(
  (select status = 'ticketed' and ticket_id = 'ticket-1' and accepted_at is not null and lease_token is null
     from public.push_outbox where id = current_setting('axis_test.job1')::uuid),
  'Expo acceptance is recorded as ticketed, separately from any receipt');
select pg_temp.assert(
  (select status = 'queued' and attempts = 1 and next_attempt_at > now() and last_error = 'MessageRateExceeded'
     from public.push_outbox where id = current_setting('axis_test.job2')::uuid),
  'a transient failure is re-queued with a backoff');

-- An expired lease is claimable again, and the stale lease can no longer finalize.
update public.push_outbox set next_attempt_at = now() - interval '1 second'
 where id = current_setting('axis_test.job2')::uuid;
set local role service_role;
select pg_temp.assert((select count(*) from public.push_claim_send_batch(10, 60)) = 1, 'retry is claimable once due');
reset role;
select set_config('axis_test.lease2', lease_token::text, true)
  from public.push_outbox where id = current_setting('axis_test.job2')::uuid;
update public.push_outbox set lease_expires_at = now() - interval '1 second'
 where id = current_setting('axis_test.job2')::uuid;
set local role service_role;
select pg_temp.assert((select count(*) from public.push_claim_send_batch(10, 60)) = 1,
  'a job whose worker died (lease lapsed) is reclaimed');
select pg_temp.assert(
  public.push_finalize_send(jsonb_build_array(jsonb_build_object(
    'job_id', current_setting('axis_test.job2'), 'lease_token', current_setting('axis_test.lease2'),
    'outcome', 'ticketed', 'ticket_id', 'late'))) = 0,
  'the dead worker''s lease cannot finalize the reclaimed job');
reset role;
select pg_temp.assert(
  (select attempts = 3 and status = 'sending' from public.push_outbox
    where id = current_setting('axis_test.job2')::uuid),
  'each claim counts an attempt');

-- Retire job2 so later counts are simple.
select set_config('axis_test.lease2', lease_token::text, true)
  from public.push_outbox where id = current_setting('axis_test.job2')::uuid;
set local role service_role;
select public.push_finalize_send(jsonb_build_array(jsonb_build_object(
  'job_id', current_setting('axis_test.job2'), 'lease_token', current_setting('axis_test.lease2'),
  'outcome', 'failed', 'error', 'MessageTooBig')));
reset role;

-- ── 5. Receipts ─────────────────────────────────────────────────────────────
update public.push_outbox set next_attempt_at = now() - interval '1 second'
 where id = current_setting('axis_test.job1')::uuid;
set local role service_role;
select set_config('axis_test.rlease', r.lease_token::text, true)
  from public.push_claim_receipt_batch(10, 60) r;
select pg_temp.assert(
  public.push_finalize_receipts(jsonb_build_array(jsonb_build_object(
    'job_id', current_setting('axis_test.job1'), 'lease_token', current_setting('axis_test.rlease'),
    'outcome', 'handed_off'))) = 1,
  'receipt finalize applies');
reset role;
select pg_temp.assert(
  (select status = 'handed_off' and receipt_checked_at is not null
     from public.push_outbox where id = current_setting('axis_test.job1')::uuid),
  'an ok receipt is recorded as handed_off to APNs/FCM');

-- ── 6. Preferences ──────────────────────────────────────────────────────────
set local role authenticated;
select pg_temp.act_as('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select public.set_message_push_enabled(false);
select pg_temp.assert(
  (select message_push_enabled = false from public.push_preferences), 'B reads their own preference');
select pg_temp.act_as('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select pg_temp.assert((select count(*) from public.push_preferences) = 0,
  'A cannot read B''s preference row');
select pg_temp.send_a_to_b('while pushes are off');
reset role;
select pg_temp.assert(pg_temp.jobs('queued') = 0, 'no push is queued while the recipient has them off');

-- Queued while on, then switched off before the worker ran: cancelled at claim.
set local role authenticated;
select pg_temp.act_as('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select public.set_message_push_enabled(true);
select pg_temp.act_as('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select pg_temp.send_a_to_b('queued, then muted');
select pg_temp.act_as('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select public.set_message_push_enabled(false);
reset role;
set local role service_role;
select pg_temp.assert((select count(*) from public.push_claim_send_batch(10, 60)) = 0,
  'a job for a muted recipient is not sent');
reset role;
select pg_temp.assert(
  (select count(*) from public.push_outbox where last_error = 'preference_off' and status = 'cancelled') = 1,
  'it is cancelled with preference_off');
set local role authenticated;
select pg_temp.act_as('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select public.set_message_push_enabled(true);
reset role;

-- ── 7. Blocks, re-checked at claim ──────────────────────────────────────────
set local role authenticated;
select pg_temp.act_as('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select pg_temp.send_a_to_b('sent before the block');
reset role;
insert into public.blocks (blocker_id, blocked_id) values
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
set local role service_role;
select pg_temp.assert((select count(*) from public.push_claim_send_batch(10, 60)) = 0,
  'a push across a block that landed after enqueue is not sent');
reset role;
select pg_temp.assert(
  (select count(*) from public.push_outbox where last_error = 'blocked' and status = 'cancelled') = 1,
  'it is cancelled with blocked');
delete from public.blocks where blocker_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

-- ── 8. Device changes hands: generation, no retargeting, revoke isolation ──
set local role authenticated;
select pg_temp.act_as('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select pg_temp.send_a_to_b('queued for B on the shared phone');
select pg_temp.act_as('cccccccc-cccc-cccc-cccc-cccccccccccc');
select set_config('axis_test.c_id',  r.installation_id::text, true),
       set_config('axis_test.c_gen', r.installation_generation::text, true),
       set_config('axis_test.c_cap', r.capability, true)
  from public.register_push_installation('ExponentPushToken[axis-test-1]', 'ios') r;
select pg_temp.assert(public.confirm_push_installation(current_setting('axis_test.c_id')::uuid, current_setting('axis_test.c_gen')::bigint, current_setting('axis_test.c_cap')), 'durably stored credentials activate registration');
reset role;

select pg_temp.assert(current_setting('axis_test.c_id') = current_setting('axis_test.b_id'),
  'the same token is the same installation row');
select pg_temp.assert(current_setting('axis_test.c_gen') = '2', 'a new owner gets a new generation');
select pg_temp.assert(current_setting('axis_test.c_cap') <> current_setting('axis_test.b_cap'),
  'and a new capability');
select pg_temp.assert((select count(*) from public.push_claim_send_batch()) = 0, 'stale device generation is rejected at claim');
select pg_temp.assert(pg_temp.jobs('queued') = 0,
  'B''s queued job is cancelled when C takes the device — never retargeted to C');
select pg_temp.assert(
  (select user_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
     from public.push_installations where id = current_setting('axis_test.c_id')::uuid),
  'C owns the device now');

set local role authenticated;
select pg_temp.act_as('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select pg_temp.send_a_to_b('B no longer has a device');
reset role;
select pg_temp.assert(pg_temp.jobs('queued') = 0, 'B''s messages no longer reach C''s phone');

-- B's sign-out cleanup arrives late, offline, as anon, with B's old generation.
set local role anon;
select pg_temp.assert(
  public.revoke_push_installation(current_setting('axis_test.b_id')::uuid,
    current_setting('axis_test.b_gen')::bigint, current_setting('axis_test.b_cap')) = false,
  'an old capability cannot revoke a later owner''s registration');
select pg_temp.assert(
  public.revoke_push_installation(current_setting('axis_test.c_id')::uuid,
    current_setting('axis_test.b_gen')::bigint, current_setting('axis_test.c_cap')) = false,
  'the right capability with the wrong generation is refused');
reset role;
select pg_temp.assert(
  (select disabled_at is null and user_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
     from public.push_installations where id = current_setting('axis_test.c_id')::uuid),
  'C''s registration survives B''s stale revoke');

-- ── 9. DeviceNotRegistered: only the matching token + generation ───────────
-- C gets a message, the job is claimed for generation 2 ...
insert into public.messages (sender_id, receiver_id, body) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'hello C');
set local role service_role;
select set_config('axis_test.job3', r.job_id::text, true),
       set_config('axis_test.lease3', r.lease_token::text, true),
       set_config('axis_test.tok3', r.expo_push_token, true)
  from public.push_claim_send_batch(10, 60) r;
reset role;
select pg_temp.assert(current_setting('axis_test.tok3') = 'ExponentPushToken[axis-test-1]',
  'the claim returns the device token for the worker');

-- ... the phone re-registers (lost credentials: generation 3) before Expo answers ...
set local role authenticated;
select pg_temp.act_as('cccccccc-cccc-cccc-cccc-cccccccccccc');
select set_config('axis_test.c_gen', r.installation_generation::text, true),
       set_config('axis_test.c_cap', r.capability, true)
  from public.register_push_installation('ExponentPushToken[axis-test-1]', 'ios') r;
select pg_temp.assert(public.confirm_push_installation(current_setting('axis_test.c_id')::uuid, current_setting('axis_test.c_gen')::bigint, current_setting('axis_test.c_cap')), 'durably stored credentials activate registration');
reset role;

-- ... and Expo says DeviceNotRegistered for the generation-2 send.
set local role service_role;
select public.push_finalize_send(jsonb_build_array(jsonb_build_object(
  'job_id', current_setting('axis_test.job3'), 'lease_token', current_setting('axis_test.lease3'),
  'outcome', 'device_not_registered', 'error', 'DeviceNotRegistered',
  'expo_push_token', current_setting('axis_test.tok3'))));
reset role;
select pg_temp.assert(
  (select disabled_at is null and generation = 3
     from public.push_installations where id = current_setting('axis_test.c_id')::uuid),
  'a DeviceNotRegistered for an older generation leaves the re-registered device alone');

-- A DeviceNotRegistered for the current generation, with a mismatched token, is ignored;
-- with the matching token it disables the device.
insert into public.messages (sender_id, receiver_id, body) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'hello again C');
set local role service_role;
select set_config('axis_test.job4', r.job_id::text, true),
       set_config('axis_test.lease4', r.lease_token::text, true)
  from public.push_claim_send_batch(10, 60) r;
select public.push_finalize_send(jsonb_build_array(jsonb_build_object(
  'job_id', current_setting('axis_test.job4'), 'lease_token', current_setting('axis_test.lease4'),
  'outcome', 'device_not_registered', 'expo_push_token', 'ExponentPushToken[someone-else]')));
reset role;
select pg_temp.assert(
  (select disabled_at is null from public.push_installations where id = current_setting('axis_test.c_id')::uuid),
  'a DeviceNotRegistered naming a different token disables nothing');

insert into public.messages (sender_id, receiver_id, body) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'third C');
set local role service_role;
select set_config('axis_test.job5', r.job_id::text, true),
       set_config('axis_test.lease5', r.lease_token::text, true)
  from public.push_claim_send_batch(10, 60) r;
select public.push_finalize_send(jsonb_build_array(jsonb_build_object(
  'job_id', current_setting('axis_test.job5'), 'lease_token', current_setting('axis_test.lease5'),
  'outcome', 'device_not_registered', 'expo_push_token', 'ExponentPushToken[axis-test-1]')));
reset role;
select pg_temp.assert(
  (select disabled_reason = 'device_not_registered' and user_id is null and capability_hash is null
     from public.push_installations where id = current_setting('axis_test.c_id')::uuid),
  'a DeviceNotRegistered for the current token + generation detaches the device');

-- ── 10. Revoke with the current capability, as anon ────────────────────────
set local role authenticated;
select pg_temp.act_as('cccccccc-cccc-cccc-cccc-cccccccccccc');
select set_config('axis_test.c_gen', r.installation_generation::text, true),
       set_config('axis_test.c_cap', r.capability, true)
  from public.register_push_installation('ExponentPushToken[axis-test-1]', 'ios') r;
select pg_temp.assert(public.confirm_push_installation(current_setting('axis_test.c_id')::uuid, current_setting('axis_test.c_gen')::bigint, current_setting('axis_test.c_cap')), 'durably stored credentials activate registration');
reset role;
select pg_temp.assert(current_setting('axis_test.c_gen') = '4', 're-enabling a detached device is a new generation');

insert into public.messages (sender_id, receiver_id, body) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'before sign-out');
select pg_temp.assert(pg_temp.jobs('queued') = 1, 'the re-enabled device receives again');

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select pg_temp.assert(
  public.revoke_push_installation(current_setting('axis_test.c_id')::uuid,
    current_setting('axis_test.c_gen')::bigint, current_setting('axis_test.c_cap')) = true,
  'the holder of the current capability can revoke without a session');
select pg_temp.assert(
  public.revoke_push_installation(current_setting('axis_test.c_id')::uuid,
    current_setting('axis_test.c_gen')::bigint, current_setting('axis_test.c_cap')) = false,
  'a repeated revoke is a harmless no-op');
reset role;
select pg_temp.assert(
  (select disabled_reason = 'revoked' and user_id is null
     from public.push_installations where id = current_setting('axis_test.c_id')::uuid),
  'a revoked device is linked to nobody');
select pg_temp.assert((select count(*) from public.push_claim_send_batch()) = 0, 'revoked device cannot claim more pushes');
select pg_temp.assert(pg_temp.jobs('queued') = 0, 'its queued pushes are cancelled');

select 'ALL PUSH NOTIFICATION TESTS PASSED' as result;

rollback;
