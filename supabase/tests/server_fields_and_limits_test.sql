-- Axis — server-owned fields and write limits (migration 0058).
--
-- Same harness as the other suites: BEGIN ... ROLLBACK, identity switched with
-- set local role + request.jwt.claims, raises on the first failed assertion,
-- prints ALL SERVER FIELDS AND LIMITS TESTS PASSED on success.
--
-- now() does not move inside a transaction, so rows that have to look older are
-- written with an explicit date while the role is reset to the owner.

begin;

create function pg_temp.assert(cond boolean, msg text) returns void
  language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'SERVER FIELDS TEST FAILED: %', msg;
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
  language sql immutable as $$ select ('54000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- 1 = seller, 2 = buyer, 3 = third person, 10..49 = people to write to.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', pg_temp.uid(n), 'authenticated', 'authenticated',
       'limits' || n || '@test.uwo.ca', 'test-fixture-not-a-real-hash',
       now(), '{}', '{}', now(), now(), '', '', '', ''
from (select 1 union select 2 union select 3 union select generate_series(10, 49)) s(n);

insert into public.profiles (id, name)
select pg_temp.uid(n), 'Person ' || n
from (select 1 union select 2 union select 3 union select generate_series(10, 49)) s(n);

insert into public.listings (id, seller_id, title, price) values
  ('54aaaaaa-0000-4000-8000-000000000001', pg_temp.uid(1), 'Desk', 40);

delete from private.settings where key = 'storage_base';

-- ── Scenario 1: what the app sends on a new listing is accepted, and the
--    server fills in the rest.
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.attempt($q$
  insert into public.listings (id, seller_id, title, description, price, is_free, is_trade,
                               condition, category, pickup, image_urls, thumb_urls)
  values ('54aaaaaa-0000-4000-8000-000000000002', '54000000-0000-4000-8000-000000000001',
          'Lamp', 'Works', 12.5, false, false, 'Good', 'Electronics', 'UCC',
          array['http://127.0.0.1:54321/storage/v1/object/public/listing-images/54000000-0000-4000-8000-000000000001/54aaaaaa-0000-4000-8000-000000000002/0.jpg'],
          array['http://127.0.0.1:54321/storage/v1/object/public/listing-images/54000000-0000-4000-8000-000000000001/54aaaaaa-0000-4000-8000-000000000002/1735500000000-0_thumb.jpg'])
$q$) = 'ok', 'the columns the app sends must be accepted');
reset role;
select pg_temp.assert(
  (select created_at = now() and views = 0 and status = 'active' from public.listings
    where id = '54aaaaaa-0000-4000-8000-000000000002'),
  'created_at, views and status must come from the server');

-- ── Scenario 2: columns the server owns are refused at the grant.
create function pg_temp.refused_columns(tbl text, cols text[], cmd text) returns text
  language sql stable as $$
  select string_agg(c, ',') from unnest(cols) c
   where has_column_privilege('authenticated', tbl, c, cmd)
$$;
select pg_temp.assert(pg_temp.refused_columns('public.listings', '{created_at,views,status}', 'INSERT') is null,
  'listings: created_at, views and status must not be insertable');
select pg_temp.assert(pg_temp.refused_columns('public.listings', '{id,seller_id,created_at,views}', 'UPDATE') is null,
  'listings: id, seller_id, created_at and views must not be updatable');
select pg_temp.assert(pg_temp.refused_columns('public.profiles', '{created_at,verified,reply_time}', 'INSERT') is null
  and pg_temp.refused_columns('public.profiles', '{created_at,verified,reply_time}', 'UPDATE') is null,
  'profiles: created_at, verified and reply_time must not be writable');
select pg_temp.assert(pg_temp.refused_columns('public.messages', '{created_at,read_at}', 'INSERT') is null,
  'messages: created_at and read_at must not be insertable');
select pg_temp.assert(pg_temp.refused_columns('public.reports', '{created_at,status}', 'INSERT') is null,
  'reports: created_at and status must not be insertable');
select pg_temp.assert(pg_temp.refused_columns('public.listing_edit_requests', '{created_at,status,reviewed_at}', 'INSERT') is null,
  'listing_edit_requests: created_at, status and reviewed_at must not be insertable');
select pg_temp.assert(pg_temp.refused_columns('public.saved_listings', '{created_at}', 'INSERT') is null
  and pg_temp.refused_columns('public.blocks', '{created_at}', 'INSERT') is null
  and pg_temp.refused_columns('public.follows', '{created_at}', 'INSERT') is null,
  'saves, blocks and follows: created_at must not be insertable');

select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.attempt($q$
  insert into public.listings (seller_id, title, created_at)
  values ('54000000-0000-4000-8000-000000000001', 'Dated', '2099-01-01')
$q$) like '42501%', 'a listing that sends its own date must be refused');
reset role;

-- ── Scenario 3: text, price and photo limits.
create function pg_temp.listing(title text default 'Chair', description text default null,
  price text default '5', pickup text default null, category text default null,
  photos text default '{}', free boolean default false) returns text
  language sql as $$
  select pg_temp.attempt(format(
    'insert into public.listings (seller_id, title, description, price, pickup, category, image_urls, is_free)
     values (%L, %L, %L, %L, %L, %L, %L, %L)',
    '54000000-0000-4000-8000-000000000001', title, description, price, pickup, category, photos, free))
$$;
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.listing(title => '   ') like '23514%', 'a blank title must be refused');
select pg_temp.assert(pg_temp.listing(title => repeat('a', 201)) like '23514%', 'an over-long title must be refused');
select pg_temp.assert(pg_temp.listing(title => repeat('a', 200)) = 'ok', 'a title at the limit must be accepted');
select pg_temp.assert(pg_temp.listing(description => repeat('a', 5001)) like '23514%', 'an over-long description must be refused');
select pg_temp.assert(pg_temp.listing(pickup => repeat('a', 201)) like '23514%', 'an over-long pickup must be refused');
select pg_temp.assert(pg_temp.listing(category => repeat('a', 61)) like '23514%', 'an over-long category must be refused');
select pg_temp.assert(pg_temp.listing(price => '-1') like '23514%', 'a negative price must be refused');
select pg_temp.assert(pg_temp.listing(price => 'NaN') like '23514%', 'a price that is not a number must be refused');
select pg_temp.assert(pg_temp.listing(price => '100000.01') like '23514%', 'a price over the limit must be refused');
select pg_temp.assert(pg_temp.listing(price => '100000') = 'ok', 'a price at the limit must be accepted');
select pg_temp.assert(pg_temp.listing(title => 'Free sofa', price => '500', free => true) = 'ok', 'a free listing must be accepted');
select pg_temp.assert(
  (select price = 0 from public.listings where title = 'Free sofa'), 'a free listing must be stored with a price of 0');

-- ── Scenario 4: a photo has to be a file in this listing's own folder.
reset role;
insert into storage.objects (bucket_id, name)
select 'listing-images', '54000000-0000-4000-8000-000000000001/54aaaaaa-0000-4000-8000-000000000001/' || n || '.jpg'
  from generate_series(0, 1) n;
select pg_temp.act_as(pg_temp.uid(1));
create function pg_temp.photo(url text) returns text
  language sql as $$
  select pg_temp.attempt(format('update public.listings set image_urls = array[%L] where id = %L',
    url, '54aaaaaa-0000-4000-8000-000000000001'))
$$;
create function pg_temp.own_photo(host text, tail text) returns text
  language sql as $$
  select host || '/storage/v1/object/public/listing-images/54000000-0000-4000-8000-000000000001/54aaaaaa-0000-4000-8000-000000000001/' || tail
$$;
select pg_temp.assert(pg_temp.photo('https://photos.example/p.gif') like '23514%', 'an address outside Axis must be refused');
select pg_temp.assert(pg_temp.photo(pg_temp.own_photo('http://127.0.0.1:54321', '0.jpg?x=1')) like '23514%', 'a query string must be refused');
select pg_temp.assert(pg_temp.photo(pg_temp.own_photo('http://127.0.0.1:54321', '../other/0.jpg')) like '23514%', 'a path outside the folder must be refused');
select pg_temp.assert(pg_temp.photo(replace(pg_temp.own_photo('http://127.0.0.1:54321', '0.jpg'),
  '54aaaaaa-0000-4000-8000-000000000001', '54aaaaaa-0000-4000-8000-000000000002')) like '23514%', 'another listing''s folder must be refused');
select pg_temp.assert(pg_temp.photo(pg_temp.own_photo('https://photos.example/x', '0.jpg')) like '23514%', 'a path prefix on the host must be refused');
select pg_temp.assert(pg_temp.photo(pg_temp.own_photo('http://127.0.0.1:54321', repeat('a', 101) || '.jpg')) like '23514%', 'an over-long file name must be refused');
select pg_temp.assert(pg_temp.photo(pg_temp.own_photo('http://127.0.0.1:54321', '0.jpg')) = 'ok', 'the listing''s own photo must be accepted');
select pg_temp.assert(pg_temp.photo(pg_temp.own_photo('http://127.0.0.1:54321', '7.jpg')) like '23514 One of these photos is no longer available%',
  'a photo that is not in storage must be refused');
select pg_temp.assert(pg_temp.attempt(format('update public.listings set image_urls = %L where id = %L',
    (select array_agg(pg_temp.own_photo('http://127.0.0.1:54321', n || '.jpg')) from generate_series(1, 9) n),
    '54aaaaaa-0000-4000-8000-000000000001')) like '23514%', 'more than 8 photos must be refused');
reset role;

-- With the project's own address set, the host has to match as well.
insert into private.settings (key, value) values ('storage_base', 'https://api.example');
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.photo(pg_temp.own_photo('https://elsewhere.example', '1.jpg')) like '23514%', 'another host must be refused once storage_base is set');
select pg_temp.assert(pg_temp.photo(pg_temp.own_photo('https://api.example', '1.jpg')) = 'ok', 'the configured host must be accepted');
reset role;
delete from private.settings where key = 'storage_base';

-- ── Scenario 5: a row from before the limits still works, field by field.
alter table public.listings disable trigger trg_listings_rules;
insert into public.listings (id, seller_id, title, description, price, image_urls) values
  ('54aaaaaa-0000-4000-8000-000000000003', pg_temp.uid(1), 'Old listing', repeat('a', 6000), 5,
   array['https://old.example/0.jpg', 'https://old.example/1.jpg']);
alter table public.listings enable trigger trg_listings_rules;
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.attempt($q$update public.listings set status = 'sold' where id = '54aaaaaa-0000-4000-8000-000000000003'$q$) = 'ok',
  'an old over-long listing must still be markable as sold');
select pg_temp.assert(pg_temp.attempt(format('update public.listings set price = 4, description = %L where id = %L', repeat('a', 6000), '54aaaaaa-0000-4000-8000-000000000003')) = 'ok',
  'an unchanged old description must not block a price change');
select pg_temp.assert(pg_temp.attempt($q$update public.listings set image_urls = array['https://old.example/1.jpg'] where id = '54aaaaaa-0000-4000-8000-000000000003'$q$) = 'ok',
  'removing one of the old photos must be accepted');
select pg_temp.assert(pg_temp.attempt(format('update public.listings set description = %L where id = %L', repeat('b', 6000), '54aaaaaa-0000-4000-8000-000000000003')) like '23514%',
  'a new over-long description must be refused');
reset role;

-- ── Scenario 6: profiles, through the same upsert the app uses.
create function pg_temp.profile(col text, val text) returns text
  language sql as $$
  select pg_temp.attempt(format(
    'insert into public.profiles (id, name, %1$I) values (%2$L, %3$L, %4$L)
     on conflict (id) do update set name = excluded.name, %1$I = excluded.%1$I',
    col, '54000000-0000-4000-8000-000000000002', 'Buyer', val))
$$;
select pg_temp.act_as(pg_temp.uid(2));
select pg_temp.assert(pg_temp.profile('bio', repeat('a', 1001)) like '23514%', 'an over-long bio must be refused');
select pg_temp.assert(pg_temp.profile('program', repeat('a', 121)) like '23514%', 'an over-long program must be refused');
select pg_temp.assert(pg_temp.profile('location', repeat('a', 121)) like '23514%', 'an over-long location must be refused');
select pg_temp.assert(pg_temp.profile('year', '99') like '23514%', 'an impossible year must be refused');
select pg_temp.assert(pg_temp.profile('avatar_url', '54000000-0000-4000-8000-000000000001/1.jpg') like '23514%', 'another person''s photo must be refused');
select pg_temp.assert(pg_temp.profile('avatar_url', 'https://photos.example/1.jpg') like '23514%', 'a photo address outside Axis must be refused');
select pg_temp.assert(pg_temp.profile('avatar_url', '54000000-0000-4000-8000-000000000002/1735500000000.jpg') = 'ok', 'the person''s own photo must be accepted');
select pg_temp.assert(pg_temp.profile('bio', 'Second year') = 'ok', 'an ordinary profile save must be accepted');
select pg_temp.assert(pg_temp.attempt($q$update public.profiles set name = repeat('a', 81) where id = '54000000-0000-4000-8000-000000000002'$q$) like '23514%',
  'an over-long name must be refused');
reset role;
alter table public.profiles disable trigger trg_profiles_rules;
update public.profiles set bio = repeat('a', 1500) where id = pg_temp.uid(2);
alter table public.profiles enable trigger trg_profiles_rules;
select pg_temp.act_as(pg_temp.uid(2));
select pg_temp.assert(pg_temp.profile('bio', repeat('a', 1500)) = 'ok', 'an unchanged old bio must not block a profile save');
reset role;

-- ── Scenario 7: messages. Length, and which listing a message may name.
create function pg_temp.message(sender int, receiver int, listing uuid default null, body text default 'hi') returns text
  language sql as $$
  select pg_temp.attempt(format(
    'insert into public.messages (listing_id, sender_id, receiver_id, body) values (%L, %L, %L, %L)',
    listing, pg_temp.uid(sender), pg_temp.uid(receiver), body))
$$;
select pg_temp.act_as(pg_temp.uid(2));
select pg_temp.assert(pg_temp.message(2, 1, '54aaaaaa-0000-4000-8000-000000000001') = 'ok', 'a buyer must be able to write about the seller''s listing');
select pg_temp.assert(pg_temp.message(2, 3, '54aaaaaa-0000-4000-8000-000000000001') like '23503%', 'a listing that belongs to neither person must be refused');
select pg_temp.assert(pg_temp.message(2, 1, null, repeat('a', 4001)) like '23514%', 'an over-long message must be refused');
select pg_temp.assert(pg_temp.message(2, 1, null, '  ') like '23514%', 'a blank message must be refused');
select pg_temp.assert(pg_temp.message(3, 1) like '42501%', 'a message as someone else must still be refused by row level security');
reset role;
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.message(1, 2, '54aaaaaa-0000-4000-8000-000000000001') = 'ok', 'the seller must be able to answer about their own listing');

-- ── Scenario 8: nobody can delete a message; read state is the server's.
select pg_temp.assert(pg_temp.attempt('delete from public.messages') like '42501%', 'a sent message must not be deletable');
reset role;
insert into public.messages (id, sender_id, receiver_id, body, created_at)
values ('54bbbbbb-0000-4000-8000-000000000001', pg_temp.uid(2), pg_temp.uid(1), 'older', now() - interval '2 days');
select pg_temp.act_as(pg_temp.uid(1));
update public.messages set read_at = '2001-01-01' where id = '54bbbbbb-0000-4000-8000-000000000001';
select pg_temp.assert((select read_at = now() from public.messages where id = '54bbbbbb-0000-4000-8000-000000000001'),
  'read_at must be the server''s time, not the one sent');
update public.messages set read_at = null where id = '54bbbbbb-0000-4000-8000-000000000001';
select pg_temp.assert((select read_at is not null from public.messages where id = '54bbbbbb-0000-4000-8000-000000000001'),
  'a read message must stay read');
update public.notifications set read = true, read_at = '2001-01-01' where user_id = pg_temp.uid(1);
select pg_temp.assert((select count(*) > 0 and bool_and(read_at = now()) from public.notifications where user_id = pg_temp.uid(1)),
  'a notification''s read_at must be the server''s time');
insert into public.conversation_hides (user_id, partner_id, listing_id, hidden_at)
values (pg_temp.uid(1), pg_temp.uid(2), null, '2099-01-01');
select pg_temp.assert((select hidden_at = now() from public.conversation_hides where user_id = pg_temp.uid(1)),
  'hidden_at must be the server''s time, or a later message would stay hidden');
reset role;

-- An over-long message from before the limit can still be marked read.
alter table public.messages disable trigger trg_messages_rate_limit;
insert into public.messages (id, sender_id, receiver_id, body)
values ('54bbbbbb-0000-4000-8000-000000000002', pg_temp.uid(2), pg_temp.uid(1), repeat('a', 9000));
alter table public.messages enable trigger trg_messages_rate_limit;
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.attempt($q$update public.messages set read_at = now() where id = '54bbbbbb-0000-4000-8000-000000000002'$q$) = 'ok',
  'an old over-long message must still be markable as read');
reset role;

select set_config('request.jwt.claims', '', true);

-- ── Scenario 9: how many new people one person can write to in a day.
--    29 conversations started an hour ago leave room for one more. Two that do
--    not count: one older than a day, and one the other person started.
insert into public.messages (sender_id, receiver_id, body, created_at)
select pg_temp.uid(3), pg_temp.uid(n), 'hi', now() - interval '90 minutes' from generate_series(10, 38) n
union all select pg_temp.uid(3), pg_temp.uid(39), 'hi', now() - interval '2 days'
union all select pg_temp.uid(3), pg_temp.uid(39), 'again', now() - interval '90 minutes'
union all select pg_temp.uid(40), pg_temp.uid(3), 'hello', now() - interval '3 hours'
union all select pg_temp.uid(3), pg_temp.uid(40), 'hi', now() - interval '90 minutes';
select pg_temp.act_as(pg_temp.uid(3));
select pg_temp.assert(pg_temp.message(3, 41) = 'ok', 'the thirtieth new person must be allowed');
select pg_temp.assert(pg_temp.message(3, 42) like 'P0001%new people%', 'the thirty-first new person must be refused');
select pg_temp.assert(pg_temp.message(3, 10) = 'ok', 'an existing conversation must carry on');
reset role;
select pg_temp.act_as(pg_temp.uid(43));
select pg_temp.assert(pg_temp.message(43, 3) = 'ok', 'someone new must still be able to write in');
reset role;
select pg_temp.act_as(pg_temp.uid(3));
select pg_temp.assert(pg_temp.message(3, 43) = 'ok', 'answering someone who wrote first must be allowed');
reset role;

-- ── Scenario 10: how many listings one person can post in a day. Deleting one
--    does not make room for another.
delete from private.listing_posts where seller_id = pg_temp.uid(3);
insert into private.listing_posts (seller_id, posted_at)
select pg_temp.uid(3), now() - interval '2 hours' from generate_series(1, 29)
union all select pg_temp.uid(3), now() - interval '25 hours';
select pg_temp.act_as(pg_temp.uid(3));
select pg_temp.assert(pg_temp.attempt($q$insert into public.listings (seller_id, title) values ('54000000-0000-4000-8000-000000000003', 'Thirtieth')$q$) = 'ok',
  'the thirtieth listing of the day must be allowed');
delete from public.listings where seller_id = '54000000-0000-4000-8000-000000000003';
select pg_temp.assert(pg_temp.attempt($q$insert into public.listings (seller_id, title) values ('54000000-0000-4000-8000-000000000003', 'Thirty-first')$q$) like 'P0001%listings today%',
  'the thirty-first must be refused, even after deleting one');
reset role;

-- ── Scenario 11: a save needs a listing the saver can see.
insert into public.listings (id, seller_id, title, status) values
  ('54aaaaaa-0000-4000-8000-000000000004', pg_temp.uid(1), 'Sold bike', 'sold');
create function pg_temp.save(listing uuid) returns text
  language sql as $$
  select pg_temp.attempt(format('insert into public.saved_listings (user_id, listing_id) values (%L, %L)', pg_temp.uid(2), listing))
$$;
select pg_temp.act_as(pg_temp.uid(2));
select pg_temp.assert(pg_temp.save('54aaaaaa-0000-4000-8000-000000000004') like '42501%', 'a sold listing must not be savable');
select pg_temp.assert(pg_temp.save('54aaaaaa-0000-4000-8000-000000000001') = 'ok', 'an active listing must be savable');
reset role;
delete from public.saved_listings where user_id = pg_temp.uid(2);
insert into public.blocks (blocker_id, blocked_id) values (pg_temp.uid(1), pg_temp.uid(2));
select pg_temp.act_as(pg_temp.uid(2));
select pg_temp.assert(pg_temp.save('54aaaaaa-0000-4000-8000-000000000001') like '42501%', 'a listing across a block must not be savable');
reset role;

-- ── Scenario 12: settings are unreadable by clients, and none of the new
--    functions can be called directly.
select pg_temp.assert(
  not has_table_privilege('authenticated', 'private.settings', 'SELECT')
  and not has_table_privilege('anon', 'private.settings', 'SELECT')
  and not has_table_privilege('authenticated', 'private.listing_posts', 'SELECT'),
  'clients must not be able to read private.settings or private.listing_posts');
select pg_temp.assert(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where p.proname in ('enforce_listing_rules', 'enforce_profile_rules', 'enforce_message_rate_limit',
                       'stamp_message_read', 'stamp_notification_read', 'stamp_conversation_hide', 'assert_listing_photos')
     and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE'))),
  'trigger functions must not be callable by clients');

select 'ALL SERVER FIELDS AND LIMITS TESTS PASSED' as result;

rollback;
