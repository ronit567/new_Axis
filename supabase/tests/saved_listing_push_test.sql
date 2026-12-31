begin;

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'saved-seller@uwo.ca', now(), '{}'),
       ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'saved-buyer@uwo.ca', now(), '{}');
insert into public.profiles (id, name)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Seller'),
       ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Buyer');
insert into public.listings (id, seller_id, title, price, status)
values ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Desk lamp', 20, 'active');
insert into public.saved_listings (user_id, listing_id)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddddd');
create function pg_temp.assert(ok boolean, description text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Saved listing push: %', description; end if;
end;
$$;

select pg_temp.assert(not has_function_privilege('authenticated', 'public.push_claim_send_batch_v2(integer, integer)', 'execute'),
  'only the worker can claim sends');

set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
do $$
declare installation record;
begin
  select * into installation from public.register_push_installation('ExpoPushToken[saved-listing-fixture]', 'ios');
  perform set_config('axis_test.saved_listing_installation', installation.installation_id::text, true);
  perform set_config('axis_test.saved_listing_generation', installation.installation_generation::text, true);
  perform set_config('axis_test.saved_listing_capability', installation.capability, true);
  perform pg_temp.assert(public.confirm_push_installation(
    installation.installation_id, installation.installation_generation, installation.capability
  ), 'message-only installation can still confirm');
end;
$$;
reset role;
set local request.jwt.claims = '';

update public.listings set price = 19 where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
select pg_temp.assert(exists(select 1 from public.notifications where type = 'listing_edited'), 'the normal in-app notification still arrives');
select pg_temp.assert(not exists(select 1 from public.push_outbox), 'listing pushes are off by default');
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
select public.set_saved_listing_push_enabled(true);
reset role;
set local request.jwt.claims = '';

update public.listings set price = 18 where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
select pg_temp.assert(not exists(select 1 from public.push_outbox), 'a legacy installation only receives messages');
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
select pg_temp.assert(public.confirm_push_installation_v2(
  current_setting('axis_test.saved_listing_installation')::uuid,
  current_setting('axis_test.saved_listing_generation')::bigint,
  current_setting('axis_test.saved_listing_capability')
), 'a listing-capable build can confirm the same device');
reset role;
set local request.jwt.claims = '';
update public.listings set price = 17 where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
select pg_temp.assert(
  (select count(*) from public.push_outbox where message_id is null and notification_id is not null) = 1,
  'a saved item update queues a supported device even when an earlier in-app notice is unread');
set local role service_role;
select pg_temp.assert(not exists(select 1 from public.push_claim_send_batch()), 'the old message worker does not consume a listing job');
select pg_temp.assert(
  exists(select 1 from public.push_claim_send_batch_v2() where notification_id is not null
    and recipient_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  'the new worker claims the listing for its recipient');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
update public.notifications set read = true, read_at = now()
 where type = 'listing_edited' and user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
reset role;
set local request.jwt.claims = '';
update public.listings set price = 16 where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
select public.set_saved_listing_push_enabled(false);
reset role;
set local request.jwt.claims = '';
set local role service_role;
select pg_temp.assert(not exists(select 1 from public.push_claim_send_batch_v2()), 'opt-out stops an already queued update');
reset role;
select pg_temp.assert(
  exists(select 1 from public.push_outbox where status = 'cancelled' and last_error = 'preference_off'
    and notification_id is not null),
  'the opt-out cancels the job rather than delaying it');

set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
select public.set_saved_listing_push_enabled(true);
update public.notifications set read_at = null where type = 'listing_edited' and not read;
reset role;
set local request.jwt.claims = '';
select pg_temp.assert(not exists(select 1 from public.push_outbox where status = 'queued'),
  'opt-in and read-state updates do not replay earlier edits');
update public.listings set price = 15.50 where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
set local role service_role;
select pg_temp.assert(
  exists(select 1 from public.push_claim_send_batch_v2() where notification_id is not null),
  'a later edit after opting back in can alert even while the earlier notice is unread');
reset role;

create function pg_temp.current_listing_jobs()
returns setof public.push_outbox language sql as $$
  select o.* from public.push_outbox o
  join public.notifications n on n.id = o.notification_id
  where n.type = 'listing_edited' and not n.read
    and n.listing_id = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
    and n.user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
$$;

update public.notifications set read = true where type = 'listing_edited';
update public.push_preferences set saved_listing_push_enabled = true;
update public.listings set price = 15 where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
select pg_temp.assert(exists(select 1 from pg_temp.current_listing_jobs() where status = 'queued'),
  'a seller edit queues an alert before the seller is suspended');
select mod.suspend('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 1, 'Test moderator', 'seller suspended');
set local role service_role;
select pg_temp.assert(not exists(select 1 from public.push_claim_send_batch_v2()), 'suspending a seller cancels their queued listing alert');
reset role;
select pg_temp.assert(exists(select 1 from pg_temp.current_listing_jobs()
  where status = 'cancelled' and last_error = 'listing_unavailable'), 'the seller suspension has an outbox cancellation reason');
select mod.lift('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Test moderator', 'end suspension');

update public.notifications set read = true where type = 'listing_edited';
update public.listings set price = 14 where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
select pg_temp.assert(exists(select 1 from pg_temp.current_listing_jobs() where status = 'queued'),
  'a seller edit queues an alert before the recipient is suspended');
select mod.suspend('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 1, 'Test moderator', 'recipient suspended');
set local role service_role;
select pg_temp.assert(not exists(select 1 from public.push_claim_send_batch_v2()), 'a suspended recipient receives no saved listing alert');
reset role;
select pg_temp.assert(exists(select 1 from pg_temp.current_listing_jobs()
  where status = 'cancelled' and last_error = 'recipient_unavailable'), 'the recipient suspension has an outbox cancellation reason');
select mod.lift('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Test moderator', 'end suspension');

update public.notifications set read = true where type = 'listing_edited';
update public.listings set price = 13 where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
select pg_temp.assert(exists(select 1 from pg_temp.current_listing_jobs() where status = 'queued'),
  'a seller edit queues an alert before the listing is removed');
select mod.remove_listing('dddddddd-dddd-dddd-dddd-dddddddddddd', 'Test moderator', 'removed from marketplace');
set local role service_role;
select pg_temp.assert(not exists(select 1 from public.push_claim_send_batch_v2()), 'removed listing cannot send a queued alert');
reset role;
select pg_temp.assert(exists(select 1 from pg_temp.current_listing_jobs()
  where status = 'cancelled' and last_error = 'listing_unavailable'), 'the removal has an outbox cancellation reason');

select 'ALL SAVED LISTING PUSH TESTS PASSED' as result;
rollback;
