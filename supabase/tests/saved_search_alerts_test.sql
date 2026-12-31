begin;

create function pg_temp.assert(ok boolean, description text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Saved search alerts: %', description; end if;
end;
$$;

insert into auth.users (id, email, email_confirmed_at)
values ('ab000000-0000-0000-0000-000000000001', 'alert-buyer@uwo.ca', now()),
       ('ab000000-0000-0000-0000-000000000002', 'alert-seller@uwo.ca', now()),
       ('ab000000-0000-0000-0000-000000000003', 'alert-blocked@uwo.ca', now()),
       ('ab000000-0000-0000-0000-000000000004', 'alert-late@uwo.ca', now()),
       ('ab000000-0000-0000-0000-000000000005', 'alert-other@uwo.ca', now());

insert into public.profiles (id, name)
select id, 'Alert fixture' from auth.users where email like 'alert-%@uwo.ca';

insert into public.push_installations
  (user_id, expo_push_token, capability_hash, confirmed_at, platform, listing_payload_supported)
values ('ab000000-0000-0000-0000-000000000001', 'ExpoPushToken[search-unconfirmed-fixture]', repeat('b', 64), null, 'ios', false),
       ('ab000000-0000-0000-0000-000000000001', 'ExpoPushToken[search-legacy-fixture]', repeat('c', 64), now(), 'ios', false),
       ('ab000000-0000-0000-0000-000000000001', 'ExpoPushToken[search-v2-fixture]', repeat('d', 64), now(), 'ios', true);

set local role authenticated;
set local request.jwt.claims = '{"sub":"ab000000-0000-0000-0000-000000000001","role":"authenticated"}';
do $$
declare installation record;
begin
  select * into installation from public.register_push_installation('ExpoPushToken[search-alert-fixture]', 'ios');
  perform pg_temp.assert(public.confirm_push_installation_v3(
    installation.installation_id, installation.installation_generation, installation.capability
  ), 'v3 opts into search alerts');
  perform pg_temp.assert(public.confirm_push_installation(
    installation.installation_id, installation.installation_generation, installation.capability
  ), 'an installed legacy client can still confirm');
  perform set_config('axis_test.search_installation', installation.installation_id::text, true);
  perform set_config('axis_test.search_generation', installation.installation_generation::text, true);
  perform set_config('axis_test.search_capability', installation.capability, true);
end;
$$;
reset role;
select pg_temp.assert(exists (
  select 1 from public.push_installations where expo_push_token = 'ExpoPushToken[search-alert-fixture]'
    and search_alert_generation is null and not listing_payload_supported
), 'legacy confirmation clears search and listing capability');
set local role authenticated;
select public.confirm_push_installation_v3(
  current_setting('axis_test.search_installation')::uuid,
  current_setting('axis_test.search_generation')::bigint,
  current_setting('axis_test.search_capability')
);
select public.confirm_push_installation_v2(
  current_setting('axis_test.search_installation')::uuid,
  current_setting('axis_test.search_generation')::bigint,
  current_setting('axis_test.search_capability')
);
reset role;
select pg_temp.assert(exists (
  select 1 from public.push_installations where expo_push_token = 'ExpoPushToken[search-alert-fixture]'
    and search_alert_generation is null and listing_payload_supported
), 'v2 keeps listing capability and clears search capability');
set local role authenticated;
select public.confirm_push_installation_v3(
  current_setting('axis_test.search_installation')::uuid,
  current_setting('axis_test.search_generation')::bigint,
  current_setting('axis_test.search_capability')
);
reset role;

select pg_temp.assert(not has_function_privilege('anon', 'public.confirm_push_installation_v3(uuid,bigint,text)', 'execute'),
  'only authenticated clients can confirm v3 capability');

select pg_temp.assert(not has_function_privilege('anon', 'public.subscribe_saved_search(text,text[],numeric,numeric,text)', 'execute'),
  'only signed-in accounts can subscribe');
select pg_temp.assert(not has_table_privilege('anon', 'public.saved_search_alerts', 'select')
  and not has_function_privilege('authenticated', 'private.match_search_alert_batch()', 'execute'),
  'guests cannot read searches and only the scheduler can run the matcher');

insert into public.listings (id, seller_id, title, category, course_code, condition, price)
values ('ac000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000002',
  'Used textbook', 'Textbooks', 'CHEM 2213', 'Good', 40);

set local role authenticated;
set local request.jwt.claims = '{"sub":"ab000000-0000-0000-0000-000000000001","role":"authenticated"}';
select pg_temp.assert(
  public.subscribe_saved_search(' CHEM-2213 ', array['Textbooks','Other'], 20, 50, 'Good')
    = public.subscribe_saved_search('chem-2213', array['Other','Textbooks'], 20, 50, 'Good'),
  'equivalent requests are idempotent');
select public.subscribe_saved_search('2213', array['Textbooks']);
select public.subscribe_saved_search('', array['Sports'], null, 0);

reset role;
insert into public.blocks (blocker_id, blocked_id)
values ('ab000000-0000-0000-0000-000000000003', 'ab000000-0000-0000-0000-000000000001'),
       ('ab000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000005');

insert into public.listings (id, seller_id, title, category, course_code, condition, price, status)
values
  ('ac000000-0000-0000-0000-000000000002', 'ab000000-0000-0000-0000-000000000002', 'Used textbook', 'Textbooks', 'CHEM 2213', 'Good', 45, 'active'),
  ('ac000000-0000-0000-0000-000000000003', 'ab000000-0000-0000-0000-000000000003', 'Used textbook', 'Textbooks', 'CHEM 2213', 'Good', 45, 'active'),
  ('ac000000-0000-0000-0000-000000000004', 'ab000000-0000-0000-0000-000000000001', 'Used textbook', 'Textbooks', 'CHEM 2213', 'Good', 45, 'active'),
  ('ac000000-0000-0000-0000-000000000005', 'ab000000-0000-0000-0000-000000000002', 'Used textbook 2213', 'Other', null, 'Good', 55, 'active'),
  ('ac000000-0000-0000-0000-000000000006', 'ab000000-0000-0000-0000-000000000002', 'Used textbook', 'Textbooks', 'CHEM 2213', 'Good', 45, 'sold'),
  ('ac000000-0000-0000-0000-000000000007', 'ab000000-0000-0000-0000-000000000005', 'Used textbook', 'Textbooks', 'CHEM 2213', 'Good', 45, 'active'),
  ('ac000000-0000-0000-0000-000000000008', 'ab000000-0000-0000-0000-000000000002', 'Used textbook', 'Textbooks', 'CHEM 2213', 'Fair', 45, 'active');

-- Isolate the condition and price assertions from the deliberately broad
-- overlapping search, which also matches 2213 regardless of those filters.
select pg_temp.assert(not exists (
  select 1 from public.listings l join public.saved_search_alerts a on a.query = 'chem-2213'
  where l.id in ('ac000000-0000-0000-0000-000000000005','ac000000-0000-0000-0000-000000000008')
    and private.search_alert_matches(l, a, listing_search.document(l.title, l.category, l.course_code, l.description))
), 'price and condition filters apply to course matches');

insert into public.listings (id, seller_id, title, category, price, is_free, is_trade)
values
  ('ac000000-0000-0000-0000-000000000009', 'ab000000-0000-0000-0000-000000000002', 'Small ball', 'Sports', 0, true, false),
  ('ac000000-0000-0000-0000-000000000010', 'ab000000-0000-0000-0000-000000000002', 'Large ball', 'Sports', 0, false, true);

set local role authenticated;
set local request.jwt.claims = '{"sub":"ab000000-0000-0000-0000-000000000004","role":"authenticated"}';
select pg_temp.assert(not exists (select 1 from public.saved_search_alerts), 'searches are private to their owner');
select public.subscribe_saved_search('2213');
reset role;

select private.match_search_alert_batch();
select private.match_search_alert_batch();

select pg_temp.assert(
  (select array_agg(listing_id order by listing_id) from public.notifications where type = 'search_match') =
    array['ac000000-0000-0000-0000-000000000002','ac000000-0000-0000-0000-000000000008',
      'ac000000-0000-0000-0000-000000000009']::uuid[],
  'only new and eligible listings match, with no duplicates for overlapping searches');
select pg_temp.assert((select count(*) from public.push_outbox) = 3, 'only confirmed, compatible installations receive one job per match');

insert into public.notifications (user_id, type, actor_id)
values ('ab000000-0000-0000-0000-000000000001', 'message', 'ab000000-0000-0000-0000-000000000002');

set local role authenticated;
set local request.jwt.claims = '{"sub":"ab000000-0000-0000-0000-000000000001","role":"authenticated"}';
set local request.headers = '{}';
select pg_temp.assert((select array_agg(type) from public.notifications) = array['message'],
  'legacy clients receive the original feed types');
set local request.headers = '{"x-client-info":"axis-search-alerts/1"}';
select pg_temp.assert((select count(*) from public.notifications where type = 'search_match') = 3,
  'compatible clients see matches in the feed');
update public.notifications set read = true where listing_id = 'ac000000-0000-0000-0000-000000000008';
delete from public.saved_search_alerts where query = '';
reset role;

-- Hold a backlog of older search jobs and give the worker a one-job batch.
-- A newer message must claim that slot, while the search jobs stay queued.
update public.push_outbox set next_attempt_at = now() - interval '10 minutes' where is_search_alert;
insert into public.messages (sender_id, receiver_id, body)
values ('ab000000-0000-0000-0000-000000000002', 'ab000000-0000-0000-0000-000000000001', 'Priority fixture');
set local role service_role;
select pg_temp.assert(
  (select count(*) = 1 and bool_and(message_id is not null) from public.push_claim_send_batch_v2(1)),
  'a message claims the only slot ahead of an older search backlog');
reset role;
delete from public.push_outbox where message_id is not null;

set local role service_role;
select pg_temp.assert(not exists (select 1 from public.push_claim_send_batch()), 'legacy push claims skip listing alerts');
select pg_temp.assert((select count(*) from public.push_claim_send_batch_v2()) = 1,
  'shared worker delivers the unread match with subscription still active');
reset role;
select pg_temp.assert((select count(*) from public.push_outbox where status = 'cancelled') = 2,
  'claim cancels read and unsubscribed matches');
update public.push_outbox set lease_expires_at = now() - interval '1 second' where status = 'sending';
set local role service_role;
select pg_temp.assert(not exists (select 1 from public.push_claim_send_batch_v2()),
  'search matches cannot resend after an ambiguous delivery');
reset role;

insert into public.listings (id, seller_id, title, category, course_code, condition, price)
values ('ac000000-0000-0000-0000-000000000016', 'ab000000-0000-0000-0000-000000000002',
  'Downgrade fixture', 'Textbooks', 'CHEM 2213', 'Good', 45);
select private.match_search_alert_batch();

set local role authenticated;
select public.confirm_push_installation_v2(
  current_setting('axis_test.search_installation')::uuid,
  current_setting('axis_test.search_generation')::bigint,
  current_setting('axis_test.search_capability')
);
set local role service_role;
select pg_temp.assert(not exists (select 1 from public.push_claim_send_batch_v2()),
  'a v2 confirmation after matching prevents the already queued alert from sending');
reset role;
select pg_temp.assert(exists (
  select 1 from public.push_outbox o join public.notifications n on n.id = o.notification_id
  where n.listing_id = 'ac000000-0000-0000-0000-000000000016'
    and o.status = 'cancelled' and o.last_error = 'installation_changed'
), 'the claim rechecks the search capability');
set local role authenticated;
select public.confirm_push_installation_v3(
  current_setting('axis_test.search_installation')::uuid,
  current_setting('axis_test.search_generation')::bigint,
  current_setting('axis_test.search_capability')
);
reset role;

insert into public.blocks (blocker_id, blocked_id)
values ('ab000000-0000-0000-0000-000000000002', 'ab000000-0000-0000-0000-000000000001');
set local role authenticated;
select pg_temp.assert(not exists (select 1 from public.notifications where type = 'search_match'),
  'blocking a seller hides prior matches from the feed');
reset role;

delete from public.blocks where blocker_id = 'ab000000-0000-0000-0000-000000000002';
delete from public.notifications where listing_id = 'ac000000-0000-0000-0000-000000000002';
insert into private.search_alert_queue (listing_id, queued_at)
select listing_id, queued_at from private.search_alert_deliveries
  where listing_id = 'ac000000-0000-0000-0000-000000000002';
select private.match_search_alert_batch();
select pg_temp.assert(not exists (select 1 from public.notifications
  where listing_id = 'ac000000-0000-0000-0000-000000000002'), 'queue replay cannot recreate a removed notification');

-- A full page advances the cursor and leaves later subscriptions for the
-- next scheduled run. Use deterministic fixture IDs to exercise the boundary.
delete from public.saved_search_alerts;
insert into auth.users (id, email, email_confirmed_at)
select ('ab100000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
  'alert-page-' || i || '@uwo.ca', now()
from generate_series(1, 250) i;
insert into public.profiles (id, name)
select id, 'Page fixture' from auth.users where email like 'alert-page-%@uwo.ca';

insert into public.saved_search_alerts (id, user_id, query, categories, created_at)
select ('01000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
  ('ab100000-0000-0000-0000-' || lpad((1 + (i - 1) / 20)::text, 12, '0'))::uuid,
  'unrelated ' || i, '{}', now()
from generate_series(1, 250) i;
insert into public.saved_search_alerts (id, user_id, query, categories, created_at)
values ('fe000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', '2213', '{}', now());

insert into public.listings (id, seller_id, title, category, course_code, price)
values ('ac000000-0000-0000-0000-000000000011', 'ab000000-0000-0000-0000-000000000002',
  'Another textbook', 'Textbooks', 'CHEM 2213', 50);

insert into public.listings (id, seller_id, title, category, price)
select ('ac100000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
  'ab000000-0000-0000-0000-000000000002', 'Waiting listing', 'Textbooks', 50
from generate_series(1, 20) i;

select private.match_search_alert_batch();
select pg_temp.assert(
  (select after_search_created_at = now() and after_search_id = '01000000-0000-0000-0000-000000000250'
   from private.search_alert_queue where listing_id = 'ac000000-0000-0000-0000-000000000011'),
  'a full scan page records a cursor for bounded continuation');
select pg_temp.assert(
  (select min(next_scan_at) from private.search_alert_queue where after_search_id is null)
    < (select min(next_scan_at) from private.search_alert_queue where after_search_id is not null),
  'unscanned listings run ahead of the next page of partially scanned listings');
select private.match_search_alert_batch();
select pg_temp.assert(
  (select after_search_id is not null from private.search_alert_queue where listing_id = 'ac100000-0000-0000-0000-000000000020'),
  'the waiting listing advances in the next batch');
select private.match_search_alert_batch();
select pg_temp.assert((select count(*) from public.notifications where listing_id = 'ac000000-0000-0000-0000-000000000011') = 1,
  'the next page finds the same-timestamp subscription once despite additional batch runs');

delete from public.listings where id::text like 'ac100000-%';

-- Publish before the low-UUID subscriptions. They cannot fill a page and
-- delay an eligible search that was already present at publication.
delete from public.saved_search_alerts where id < 'fe000000-0000-0000-0000-000000000001';
insert into public.listings (id, seller_id, title, category, course_code, price)
values ('ac000000-0000-0000-0000-000000000015', 'ab000000-0000-0000-0000-000000000002',
  'Cutoff textbook', 'Textbooks', 'CHEM 2213', 50);
insert into public.saved_search_alerts (id, user_id, query, categories)
select ('01000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
  ('ab100000-0000-0000-0000-' || lpad((1 + (i - 1) / 20)::text, 12, '0'))::uuid,
  'unrelated ' || i, '{}'
from generate_series(1, 5000) i;
select private.match_search_alert_batch();
select pg_temp.assert(exists (select 1 from public.notifications where listing_id = 'ac000000-0000-0000-0000-000000000015'),
  '5,000 later subscriptions do not consume the publication-time scan budget');
delete from public.saved_search_alerts where id < 'fe000000-0000-0000-0000-000000000001';
delete from public.listings where id = 'ac000000-0000-0000-0000-000000000015';

insert into public.blocks (blocker_id, blocked_id)
values ('ab000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000002');
set local role service_role;
select pg_temp.assert(not exists (select 1 from public.push_claim_send_batch_v2()),
  'blocking after matching cancels the pending push');
reset role;
select pg_temp.assert(exists (
  select 1 from public.push_outbox o join public.notifications n on n.id = o.notification_id
  where n.listing_id = 'ac000000-0000-0000-0000-000000000011' and o.status = 'cancelled'
), 'the blocked push is cancelled');

do $$
begin
  delete from public.blocks where blocker_id = 'ab000000-0000-0000-0000-000000000001'
    and blocked_id = 'ab000000-0000-0000-0000-000000000002';
  insert into public.listings (id, seller_id, title, category, course_code, price)
  values
    ('ac000000-0000-0000-0000-000000000012', 'ab000000-0000-0000-0000-000000000002',
      'Removed textbook', 'Textbooks', 'CHEM 2213', 40),
    ('ac000000-0000-0000-0000-000000000013', 'ab000000-0000-0000-0000-000000000004',
      'Sanctioned seller textbook', 'Textbooks', 'CHEM 2213', 40);

  update public.listings set removed_at = now() where id = 'ac000000-0000-0000-0000-000000000012';
  insert into private.sanctions (user_id, email_hash, kind)
  values ('ab000000-0000-0000-0000-000000000004', 'fixture-seller', 'banned');

  perform private.match_search_alert_batch();
  perform private.match_search_alert_batch();
  perform pg_temp.assert(not exists (
    select 1 from public.notifications
    where listing_id in ('ac000000-0000-0000-0000-000000000012','ac000000-0000-0000-0000-000000000013')
  ), 'release stack suppresses matches for removed listings and sanctioned sellers');
end;
$$;

insert into public.listings (id, seller_id, title, category, course_code, price)
values ('ac000000-0000-0000-0000-000000000014', 'ab000000-0000-0000-0000-000000000002',
  'Available textbook', 'Textbooks', 'CHEM 2213', 50);
select private.match_search_alert_batch();
select private.match_search_alert_batch();

insert into private.sanctions (user_id, email_hash, kind)
values ('ab000000-0000-0000-0000-000000000001', 'fixture-recipient', 'banned');

set local role service_role;
select pg_temp.assert(not exists (select 1 from public.push_claim_send_batch_v2()),
  'a sanction placed after matching suppresses the push');
reset role;

select pg_temp.assert(exists (
  select 1 from public.push_outbox o join public.notifications n on n.id = o.notification_id
  where n.listing_id = 'ac000000-0000-0000-0000-000000000014'
    and o.status = 'cancelled' and o.last_error = 'recipient_unavailable'
), 'search jobs use the shared recipient sanction check');

-- Both original notification sources retain receipt capacity under a search
-- backlog. Search receipts continue once those leases are held.
with notices as (
  insert into public.notifications (type, user_id, actor_id, listing_id)
  select 'search_match', 'ab000000-0000-0000-0000-000000000001',
    'ab000000-0000-0000-0000-000000000002', 'ac000000-0000-0000-0000-000000000011'
  from generate_series(1, 300)
  returning id, user_id
)
insert into public.push_outbox (
  notification_id, recipient_id, installation_id, installation_generation,
  is_search_alert, status, ticket_id, accepted_at, next_attempt_at
)
select id, user_id, current_setting('axis_test.search_installation')::uuid,
  current_setting('axis_test.search_generation')::bigint,
  true, 'ticketed', id::text, now() - interval '1 hour', now() - interval '45 minutes'
from notices;

with notice as (
  insert into public.notifications (type, user_id, actor_id, listing_id)
  values ('listing_edited', 'ab000000-0000-0000-0000-000000000001',
    'ab000000-0000-0000-0000-000000000002', 'ac000000-0000-0000-0000-000000000011')
  returning id, user_id
)
insert into public.push_outbox (
  notification_id, recipient_id, installation_id, installation_generation,
  status, ticket_id, accepted_at, next_attempt_at
)
select id, user_id, current_setting('axis_test.search_installation')::uuid,
  current_setting('axis_test.search_generation')::bigint,
  'ticketed', 'listing-receipt-fixture', now() - interval '20 minutes', now() - interval '5 minutes'
from notice;

insert into public.push_outbox (
  message_id, recipient_id, installation_id, installation_generation,
  status, ticket_id, accepted_at, next_attempt_at
)
select id, receiver_id, current_setting('axis_test.search_installation')::uuid,
  current_setting('axis_test.search_generation')::bigint,
  'ticketed', 'chat-receipt-fixture', now() - interval '20 minutes', now() - interval '5 minutes'
from public.messages where body = 'Priority fixture';

set local role service_role;
select pg_temp.assert(
  (select array_agg(ticket_id order by ticket_id) from public.push_claim_receipt_batch(2, 70))
    = array['chat-receipt-fixture','listing-receipt-fixture'],
  'due chat and listing receipts fill both slots ahead of 300 older search tickets');
select pg_temp.assert(
  (select count(*) = 1 and bool_and(ticket_id not like '%-receipt-fixture') from public.push_claim_receipt_batch(1)),
  'search receipts use remaining capacity while existing leases are held');
reset role;
select pg_temp.assert(
  (select count(*) = 2 and count(distinct lease_token) = 1
    and bool_and(receipt_attempts = 1 and lease_expires_at = now() + interval '70 seconds')
   from public.push_outbox where ticket_id in ('chat-receipt-fixture','listing-receipt-fixture')),
  'prioritization preserves a shared lease and requested duration');

select 'ALL SAVED SEARCH ALERT TESTS PASSED' as result;
rollback;
