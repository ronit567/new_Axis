-- Axis — edits without review (migration 0062).
--
-- Same harness as the other suites: BEGIN ... ROLLBACK, identity switched with
-- set local role + request.jwt.claims, raises on the first failed assertion,
-- prints ALL LISTING EDITS TESTS PASSED on success.

begin;

create function pg_temp.assert(cond boolean, msg text) returns void
  language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'LISTING EDITS TEST FAILED: %', msg;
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
  language sql immutable as $$ select ('58000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- 1 = seller, 2 = saved it, 3 = messaged about it, 4 = saved it, then a block,
-- 5 = no connection to it.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', pg_temp.uid(n), 'authenticated', 'authenticated',
       'edits' || n || '@uwo.ca', 'test-fixture-not-a-real-hash',
       now(), '{}', '{}', now(), now(), '', '', '', ''
from generate_series(1, 5) n;
insert into public.profiles (id, name)
select pg_temp.uid(n), 'Person ' || n from generate_series(1, 5) n;
insert into public.listings (id, seller_id, title, description, price, category, condition) values
  ('58aaaaaa-0000-4000-8000-000000000001', pg_temp.uid(1), 'Desk', 'Solid wood', 40, 'Furniture', 'Good'),
  ('58aaaaaa-0000-4000-8000-000000000002', pg_temp.uid(1), 'Nobody asked', null, 5, 'Other', 'Good');

create function pg_temp.edit(sql text, listing uuid default '58aaaaaa-0000-4000-8000-000000000001') returns text
  language sql as $$ select pg_temp.attempt(format('update public.listings set %s where id = %L', sql, listing)) $$;
create function pg_temp.edited(listing uuid default '58aaaaaa-0000-4000-8000-000000000001') returns boolean
  language sql stable as $$ select edited_at is not null from public.listings where id = listing $$;
-- 'user:changes' for every unread edit notification.
create function pg_temp.told() returns text
  language sql stable as $$
  select coalesce(string_agg(right(user_id::text, 1) || ':' || array_to_string(changes, '+'), ' ' order by user_id), '')
    from public.notifications where type = 'listing_edited' and read = false
     and listing_id = '58aaaaaa-0000-4000-8000-000000000001'
$$;

insert into storage.objects (bucket_id, name)
select 'listing-images', pg_temp.uid(1) || '/58aaaaaa-0000-4000-8000-000000000001/' || f
  from unnest(array['0.jpg', '0_thumb.jpg']) f;

-- ── Scenario 1: with nobody interested, an edit is just an edit.
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.edit($q$title = 'Old desk', price = 45$q$) = 'ok', 'a seller must be able to edit');
reset role;
select pg_temp.assert(not pg_temp.edited() and pg_temp.told() = '', 'an edit nobody was waiting on must not be marked');

-- ── Scenario 2: with interest, the same edit is live at once, marked, and
--    announced to savers and chat partners, never across a block.
insert into public.saved_listings (user_id, listing_id)
select pg_temp.uid(n), '58aaaaaa-0000-4000-8000-000000000001' from unnest(array[1, 2, 4]) n;
insert into public.messages (sender_id, receiver_id, listing_id, body) values
  (pg_temp.uid(3), pg_temp.uid(1), '58aaaaaa-0000-4000-8000-000000000001', 'Still there?');
insert into public.blocks (blocker_id, blocked_id) values (pg_temp.uid(4), pg_temp.uid(1));

select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.edit($q$status = 'sold'$q$) = 'ok' and pg_temp.edit($q$status = 'active'$q$) = 'ok', 'selling and relisting must work');
select pg_temp.assert(not pg_temp.edited(), 'selling and relisting must not count as an edit');
select pg_temp.assert(pg_temp.edit($q$title = '  Old   desk ', description = 'Solid wood '$q$) = 'ok' and not pg_temp.edited(),
  'a difference in spacing must not count as an edit');
select pg_temp.assert(pg_temp.edit($q$title = 'Standing desk', category = 'Dorm', condition = 'Fair', image_urls = array[
    'http://127.0.0.1:54321/storage/v1/object/public/listing-images/58000000-0000-4000-8000-000000000001/58aaaaaa-0000-4000-8000-000000000001/0.jpg']$q$) = 'ok',
  'title, category, condition and photos must be editable at any time');
reset role;
select pg_temp.assert(
  (select title = 'Standing desk' and edited_at = now() from public.listings where id = '58aaaaaa-0000-4000-8000-000000000001'),
  'the edit must be live and marked');
select pg_temp.assert(pg_temp.told() = '2:title+photos+category+condition 3:title+photos+category+condition',
  'the saver and the chat partner must be told what changed, and nobody else: ' || pg_temp.told());

-- ── Scenario 3: one unread notification per person; a later edit adds to it.
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.edit('price = 99') = 'ok' and pg_temp.edit($q$title = 'Desk again'$q$) = 'ok', 'more edits must be accepted');
reset role;
select pg_temp.assert(pg_temp.told() = '2:title+photos+category+condition+price 3:title+photos+category+condition+price',
  'a second edit must add to the unread notification: ' || pg_temp.told());
update public.notifications set read = true where user_id = pg_temp.uid(2);
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.edit($q$pickup = 'UCC'$q$) = 'ok', 'a pickup change must be accepted');
reset role;
select pg_temp.assert(pg_temp.told() = '2:pickup 3:title+photos+category+condition+price+pickup',
  'after reading, only the new change must be announced: ' || pg_temp.told());

-- A block made since then stops the additions too.
insert into public.blocks (blocker_id, blocked_id) values (pg_temp.uid(3), pg_temp.uid(1));
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.edit('price = 98') = 'ok', 'a price change must be accepted');
reset role;
select pg_temp.assert(pg_temp.told() = '2:price+pickup 3:title+photos+category+condition+price+pickup',
  'the person who has not blocked the seller must be told: ' || pg_temp.told());
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.edit($q$description = 'New words'$q$) = 'ok', 'a description change must be accepted');
reset role;
select pg_temp.assert(pg_temp.told() = '2:price+description+pickup 3:title+photos+category+condition+price+pickup',
  'an edit after a block must not reach the person across it: ' || pg_temp.told());
delete from public.blocks where blocker_id = pg_temp.uid(3);

-- The grid shows the small version, so changing only that is a photo change too.
delete from public.notifications where type = 'listing_edited';
alter table public.listings disable trigger trg_note_listing_edit;
update public.listings set edited_at = null where id = '58aaaaaa-0000-4000-8000-000000000001';
alter table public.listings enable trigger trg_note_listing_edit;
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.edit($q$thumb_urls = array[
    'http://127.0.0.1:54321/storage/v1/object/public/listing-images/58000000-0000-4000-8000-000000000001/58aaaaaa-0000-4000-8000-000000000001/0_thumb.jpg']$q$) = 'ok',
  'a small photo must be editable');
reset role;
select pg_temp.assert(pg_temp.edited() and pg_temp.told() = '2:photos 3:photos',
  'changing only the small photo must be marked and announced: ' || pg_temp.told());

-- ── Scenario 4: nothing is announced for a listing that is not for sale.
delete from public.notifications where type = 'listing_edited';
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.edit($q$status = 'sold', price = 80$q$) = 'ok' and pg_temp.edit($q$status = 'active'$q$) = 'ok', 'a sold listing must be editable');
reset role;
select pg_temp.assert(pg_temp.told() = '', 'an edit of a sold listing must not be announced');

-- ── Scenario 5: version 1.0. It is told no review is needed, and a request it
--    files anyway is applied at once.
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(not public.is_listing_engaged('58aaaaaa-0000-4000-8000-000000000001'), 'version 1.0 must be told that no review is needed');
select pg_temp.assert(pg_temp.attempt($q$
  insert into public.listing_edit_requests (listing_id, requester_id, proposed_title, proposed_category, proposed_condition, proposed_image_urls, proposed_thumb_urls)
  values ('58aaaaaa-0000-4000-8000-000000000001', '58000000-0000-4000-8000-000000000001', 'From 1.0', null, null, null, null)$q$) = 'ok',
  'a request from version 1.0 must be accepted');
select pg_temp.assert(not exists (select 1 from public.listing_edit_requests where status = 'pending'), 'no request may be left waiting');
select pg_temp.assert((select title = 'From 1.0' and category = 'Dorm' from public.listings where id = '58aaaaaa-0000-4000-8000-000000000001'),
  'the request must be applied, leaving the other fields alone');
select pg_temp.assert(pg_temp.attempt($q$
  insert into public.listing_edit_requests (listing_id, requester_id, proposed_image_urls)
  values ('58aaaaaa-0000-4000-8000-000000000001', '58000000-0000-4000-8000-000000000001', array['https://photos.example/x.jpg'])$q$) like '23514%',
  'a request must meet the same limits as an edit');
reset role;
select pg_temp.act_as(pg_temp.uid(5));
select pg_temp.assert(pg_temp.attempt($q$
  insert into public.listing_edit_requests (listing_id, requester_id, proposed_title)
  values ('58aaaaaa-0000-4000-8000-000000000001', '58000000-0000-4000-8000-000000000005', 'Not mine')$q$) like '42501%',
  'only the seller may change a listing this way');
select pg_temp.assert(pg_temp.edit($q$title = 'Not mine'$q$) = 'ok', 'an update of someone else''s listing matches no row');
reset role;
select pg_temp.assert((select title = 'From 1.0' from public.listings where id = '58aaaaaa-0000-4000-8000-000000000001'),
  'nobody else may change the listing');

-- ── Scenario 6: who can see and set the mark.
select pg_temp.assert(
  has_column_privilege('anon', 'public.listings', 'edited_at', 'SELECT')
  and not has_column_privilege('anon', 'public.listings', 'seller_id', 'SELECT')
  and not has_column_privilege('anon', 'public.listings', 'removed_at', 'SELECT')
  and not has_column_privilege('authenticated', 'public.listings', 'edited_at', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.listings', 'edited_at', 'INSERT'),
  'guests may read edited_at and nobody may write it');
select pg_temp.assert(
  not has_function_privilege('authenticated', 'public.apply_listing_edit(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.interested_in(uuid, uuid)', 'EXECUTE'),
  'clients must not be able to call the functions behind this');

select 'ALL LISTING EDITS TESTS PASSED' as result;

rollback;
