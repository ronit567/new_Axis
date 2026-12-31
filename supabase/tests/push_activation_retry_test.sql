-- Regression: credentials must be stored before delivery, token rotation must
-- retire its proven predecessor, and transient receipts must retry a send.
begin;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
 email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
 confirmation_token, email_change, email_change_token_new, recovery_token)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated',
 email, 'test-fixture-not-a-real-hash', now(), '{}', '{}', now(), now(), '', '', '', ''
from (values
 ('11111111-1111-4111-8111-111111111111', 'activation-owner@uwo.ca'),
 ('22222222-2222-4222-8222-222222222222', 'activation-sender@uwo.ca')) fixtures(id, email);
insert into public.profiles (id, name) values
 ('11111111-1111-4111-8111-111111111111', 'Activation owner'),
 ('22222222-2222-4222-8222-222222222222', 'Activation sender');
create function pg_temp.assert(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'push activation: %', message; end if; end $$;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
select set_config('activation.id', installation_id::text, true),
       set_config('activation.gen', installation_generation::text, true),
       set_config('activation.cap', capability, true)
from public.register_push_installation('ExpoPushToken[activation-old]', 'ios');
reset role;
insert into public.messages (sender_id, receiver_id, body) values
 ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'Before credential confirmation');
select pg_temp.assert((select count(*) from public.push_outbox) = 0, 'unconfirmed registration cannot enqueue');
select pg_temp.assert(not has_function_privilege('anon', 'public.confirm_push_installation(uuid,bigint,text)', 'execute'), 'anonymous activation denied');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select pg_temp.assert(not public.confirm_push_installation(current_setting('activation.id')::uuid, 1, current_setting('activation.cap')), 'another account cannot activate a known proof');
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
select pg_temp.assert(public.confirm_push_installation(current_setting('activation.id')::uuid, 1, current_setting('activation.cap')), 'owner activates stored credentials');
reset role;
insert into public.messages (sender_id, receiver_id, body) values
 ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'After confirmation');
select pg_temp.assert((select count(*) from public.push_outbox) = 1, 'confirmed device enqueues');
set local role authenticated;
select set_config('activation.new_id', installation_id::text, true),
       set_config('activation.new_gen', installation_generation::text, true),
       set_config('activation.new_cap', capability, true)
from public.register_push_installation('ExpoPushToken[activation-new]', 'ios', current_setting('activation.id')::uuid, current_setting('activation.cap'));
reset role;
select pg_temp.assert((select disabled_reason = 'superseded' and user_id is null from public.push_installations where id = current_setting('activation.id')::uuid), 'token replacement atomically retires proven old device');
select pg_temp.assert((select count(*) from public.push_claim_send_batch()) = 0, 'old token work is cancelled at claim');
insert into public.messages (sender_id, receiver_id, body) values
 ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'New token awaiting durable credentials');
select pg_temp.assert((select count(*) from public.push_outbox) = 1, 'new token is inert until its own confirmation');
set local role authenticated;
select pg_temp.assert(public.confirm_push_installation(current_setting('activation.new_id')::uuid, 1, current_setting('activation.new_cap')), 'replacement credentials activated');
reset role;
insert into public.messages (sender_id, receiver_id, body) values
 ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'Receipt retry fixture');
select set_config('activation.job', job_id::text, true), set_config('activation.lease', lease_token::text, true)
from public.push_claim_send_batch();
select public.push_finalize_send(jsonb_build_array(jsonb_build_object('job_id', current_setting('activation.job'), 'lease_token', current_setting('activation.lease'), 'outcome', 'ticketed', 'ticket_id', 'receipt-retry-fixture')));
update public.push_outbox set next_attempt_at = now() - interval '1 second' where id = current_setting('activation.job')::uuid;
select set_config('activation.receipt_lease', lease_token::text, true) from public.push_claim_receipt_batch();
select public.push_finalize_receipts(jsonb_build_array(jsonb_build_object('job_id', current_setting('activation.job'), 'lease_token', current_setting('activation.receipt_lease'), 'outcome', 'retry_send', 'error', 'MessageRateExceeded')));
select pg_temp.assert((select status = 'queued' and ticket_id is null and accepted_at is null and attempts = 1 and next_attempt_at > now() from public.push_outbox where id = current_setting('activation.job')::uuid), 'transient receipt schedules a fresh send without losing attempt bounds');
update public.push_outbox set next_attempt_at = now() - interval '1 second' where id = current_setting('activation.job')::uuid;
select pg_temp.assert((select count(*) from public.push_claim_send_batch()) = 1, 'resend rechecks eligibility');
select pg_temp.assert((select attempts = 2 from public.push_outbox where id = current_setting('activation.job')::uuid), 'resend increments original attempts');
select 'ALL PUSH ACTIVATION AND RECEIPT RETRY TESTS PASSED';
rollback;
