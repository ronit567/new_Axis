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
insert into public.push_installations (user_id, expo_push_token, capability_hash, confirmed_at, platform)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'ExpoPushToken[saved-listing-fixture]', repeat('a', 64), now(), 'ios');

create function pg_temp.assert(ok boolean, description text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Saved listing push: %', description; end if;
end;
$$;

select pg_temp.assert(not has_function_privilege('authenticated', 'public.push_claim_send_batch_v2(integer, integer)', 'execute'),
  'only the worker can claim sends');

update public.listings set price = 19 where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
select pg_temp.assert(exists(select 1 from public.notifications where type = 'listing_edited'), 'the normal in-app notification still arrives');
select pg_temp.assert(not exists(select 1 from public.push_outbox), 'listing pushes are off by default');
update public.notifications set read = true where type = 'listing_edited';

set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
select public.set_saved_listing_push_enabled(true);
reset role;
set local request.jwt.claims = '';

update public.listings set price = 18 where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
select pg_temp.assert(
  (select count(*) from public.push_outbox where message_id is null and notification_id is not null) = 1,
  'a saved item update queues an opted-in listing job');
set local role service_role;
select pg_temp.assert(not exists(select 1 from public.push_claim_send_batch()), 'the old message worker does not consume a listing job');
select pg_temp.assert(
  exists(select 1 from public.push_claim_send_batch_v2() where notification_id is not null
    and recipient_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  'the new worker claims the listing for its recipient');
reset role;

update public.notifications set read = true where type = 'listing_edited';
update public.listings set price = 17 where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
select public.set_saved_listing_push_enabled(false);
reset role;
set local request.jwt.claims = '';
set local role service_role;
select pg_temp.assert(not exists(select 1 from public.push_claim_send_batch_v2()), 'opt-out stops an already queued update');
reset role;
select pg_temp.assert(
  exists(select 1 from public.push_outbox where status = 'cancelled' and notification_id is not null),
  'the opt-out cancels the job rather than delaying it');

select 'ALL SAVED LISTING PUSH TESTS PASSED' as result;
rollback;
