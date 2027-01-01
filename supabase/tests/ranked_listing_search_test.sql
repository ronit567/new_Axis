begin;

insert into auth.users (id, email, email_confirmed_at)
values
  ('71000000-0000-0000-0000-000000000001', 'search-viewer@uwo.ca', now()),
  ('71000000-0000-0000-0000-000000000002', 'search-seller@uwo.ca', now()),
  ('71000000-0000-0000-0000-000000000003', 'search-blocked@uwo.ca', now());

insert into public.profiles (id, name)
select id, 'Search fixture' from auth.users where email like 'search-%@uwo.ca';

insert into public.blocks (blocker_id, blocked_id)
values ('71000000-0000-0000-0000-000000000003', '71000000-0000-0000-0000-000000000001');

-- Keep the old insert shape in the fixture set.
insert into public.listings (id, seller_id, title, description, category, condition, price, status) values
  ('72000000-0000-0000-0000-000000000001', '71000000-0000-0000-0000-000000000002',
    'Organic Chemistry', 'Annotated edition', 'Textbooks', 'Good', 65, 'active'),
  ('72000000-0000-0000-0000-000000000002', '71000000-0000-0000-0000-000000000002',
    'Study guide', 'For organic chemistry, CHEM2213', 'Textbooks', 'Fair', 50, 'active'),
  ('72000000-0000-0000-0000-000000000003', '71000000-0000-0000-0000-000000000002',
    'Wireless headphones', 'Bluetooth, used for PSYC-2040', 'Electronics', 'Good', 70, 'active'),
  ('72000000-0000-0000-0000-000000000004', '71000000-0000-0000-0000-000000000002',
    'Desk lamp', 'Adjustable arm', 'Electronics', 'Good', 25, 'sold'),
  ('72000000-0000-0000-0000-000000000005', '71000000-0000-0000-0000-000000000003',
    'Desk chair', 'Oak and wool', 'Furniture', 'Good', 80, 'active'),
  ('72000000-0000-0000-0000-000000000006', '71000000-0000-0000-0000-000000000001',
    'Desk mat', 'Gray felt', 'Electronics', 'Like new', 8, 'active');

create function pg_temp.assert(ok boolean, message text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'SEARCH TEST FAILED: %', message; end if;
end;
$$;

insert into public.banned_terms (term) values ('testblocked') on conflict do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', '71000000-0000-0000-0000-000000000002', true);

savepoint posting;
insert into public.listings (id, seller_id, title, category, condition, price)
values ('72000000-0000-0000-0000-000000000007', '71000000-0000-0000-0000-000000000002',
  'Legacy listing', 'Books', 'Good', 40);
insert into public.listings (id, seller_id, title, category, condition, price, course_code)
values ('72000000-0000-0000-0000-000000000008', '71000000-0000-0000-0000-000000000002',
  'New textbook', 'Textbooks', 'Good', 40, 'BIOL 1001');
select pg_temp.assert(
  (select course_code from public.listings where id = '72000000-0000-0000-0000-000000000008') = 'BIOL 1001',
  'signed-in users can post a textbook with a course code');
do $$
begin
  update public.listings set course_code = 'TESTBLOCKED 1001'
    where id = '72000000-0000-0000-0000-000000000008';
  raise exception 'Blocked language in the course code was accepted';
exception when check_violation then
  null;
end;
$$;
update public.listings set category = 'Other' where id = '72000000-0000-0000-0000-000000000008';
select pg_temp.assert(
  (select course_code is null from public.listings where id = '72000000-0000-0000-0000-000000000008'),
  'a legacy category-only update clears a textbook course');
rollback to posting;

update public.listings set course_code = 'CHEM 2213A'
  where id = '72000000-0000-0000-0000-000000000001';
-- A legacy edit omitting the new field must leave its value in place.
update public.listings set price = 60 where id = '72000000-0000-0000-0000-000000000001';

do $$
begin
  update public.listings set course_code = 'not a course'
    where id = '72000000-0000-0000-0000-000000000001';
  raise exception 'Invalid course code was accepted';
exception when check_violation then
  null;
end;
$$;

reset role;
select set_config('request.jwt.claim.sub', '', true);
set local role anon;

select pg_temp.assert(
  (select listing_id from public.search_listings('organic chemistry', p_limit => 1))
    = '72000000-0000-0000-0000-000000000001',
  'title must outrank a description match');

select pg_temp.assert(
  (select bool_and((select s.course_code from public.search_listings(q.input, p_limit => 1) s) = 'CHEM 2213A')
    from unnest(array['CHEM2213', 'chem-2213', 'chem 2213a', '2213', 'chem-22']) q(input)),
  'course variants, suffixes and prefixes must find the same listing');

select pg_temp.assert(
  (select count(*) from public.search_listings('CHEM2213')) = 2,
  'compact course queries must still match a compact course in legacy listing text');

select pg_temp.assert(
  (select bool_and(exists (select 1 from public.search_listings(q.input) s
      where s.listing_id = '72000000-0000-0000-0000-000000000003'))
    from unnest(array['PSYC2040', 'psyc 2040', '2040']) q(input)),
  'a hyphenated legacy course in the description supports all query spellings');

select pg_temp.assert(
  exists (select 1 from public.search_listings('chex2213a') s
    where s.course_code = 'CHEM 2213A' and s.fuzzy),
  'typo fallback includes the dedicated course field');

select pg_temp.assert(
  (select fuzzy from public.search_listings('headfones', p_limit => 1)),
  'a misspelling should return a fuzzy match');

select pg_temp.assert(
  (select fuzzy from public.search_listings('headphones', p_limit => 1)) = false,
  'exact matches must suppress typo fallback');

select pg_temp.assert(
  not exists (select 1 from public.search_listings('headphones', p_offset => 1)),
  'pagination past exact hits must never enter the typo fallback');

select pg_temp.assert(
  (select count(*) from public.search_listings('electronics')) = 2,
  'category text finds only active electronics');

select pg_temp.assert(
  (select course_code from public.search_listings('textbooks', array['Textbooks'], 55, 65, 'Good')) = 'CHEM 2213A',
  'category, condition and both price bounds must apply together');

select pg_temp.assert(
  (select listing_id from public.search_listings('textbooks', p_sort => 'price_asc', p_limit => 1))
    = '72000000-0000-0000-0000-000000000002',
  'price sort must run before pagination');

select pg_temp.assert(
  (select listing_id from public.search_listings('textbooks', p_sort => 'price_desc', p_limit => 1, p_offset => 1))
    = '72000000-0000-0000-0000-000000000002',
  'descending price and offset must use the same order across pages');

select pg_temp.assert(
  not exists (select 1 from public.search_listings('%_')),
  'punctuation must be treated as a literal with no wildcard expansion');

select pg_temp.assert(
  (select item_count from public.listing_category_counts() where category = 'Furniture') = 1,
  'guests get counts for visible active inventory');

select pg_temp.assert(
  not has_column_privilege('anon', 'public.listings', 'seller_id', 'select')
    and not has_table_privilege('anon', 'public.profiles', 'select'),
  'guests must still be unable to identify sellers');

select pg_temp.assert(
  (select title from public.listings where id = '72000000-0000-0000-0000-000000000001') = 'Organic Chemistry',
  'the legacy guest listing projection still works');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '71000000-0000-0000-0000-000000000001', true);
select pg_temp.assert(
  not exists (select 1 from public.search_listings('desk')),
  'blocked, own and sold listings must stay out of signed-in search');
select pg_temp.assert(
  not exists (select 1 from public.listing_category_counts() where category = 'Furniture')
    and (select item_count from public.listing_category_counts() where category = 'Electronics') = 1,
  'counts and signed-in search must use the same visibility rules');

reset role;
select set_config('request.jwt.claim.sub', '', true);

-- 0062 is present in the combined release stack. Standalone search still
-- exercises the original listing-edit path through the tests above.
do $$
declare
  item uuid := '72000000-0000-0000-0000-000000000001';
  viewer uuid := '71000000-0000-0000-0000-000000000001';
  seller uuid := '71000000-0000-0000-0000-000000000002';
begin
  if to_regprocedure('private.listing_changes(public.listings, public.listings)') is null then
    return;
  end if;

  insert into public.saved_listings (user_id, listing_id) values (viewer, item);
  update public.listings set course_code = 'CHEM 2214' where id = item;
  perform pg_temp.assert(
    exists (select 1 from public.listings where id = item and edited_at is not null)
      and exists (select 1 from public.notifications
        where listing_id = item and user_id = viewer and type = 'listing_edited' and changes = array['course_code']),
    'a course-only edit marks the listing edited and notifies an interested viewer');

  update public.listings set price = 61 where id = item;
  perform pg_temp.assert(
    (select array_agg(changes) from public.notifications
       where listing_id = item and user_id = viewer and type = 'listing_edited') = array[['price', 'course_code']],
    'a later price edit keeps course code in the same unread notification');

  insert into storage.objects (bucket_id, name)
  values ('listing-images', seller || '/' || item || '/thumb.jpg');
  update public.listings set edited_at = null where id = item;
  update public.listings set thumb_urls = array[
    'http://127.0.0.1:54321/storage/v1/object/public/listing-images/' || seller || '/' || item || '/thumb.jpg'
  ] where id = item;
  perform pg_temp.assert(
    exists (select 1 from public.listings where id = item and edited_at is not null)
      and (select array_agg(changes) from public.notifications
        where listing_id = item and user_id = viewer and type = 'listing_edited')
        = array[['photos', 'price', 'course_code']],
    'a thumbnail-only edit still marks the listing edited and merges with the course change');

  if to_regprocedure('public.enforce_listing_category()') is not null then
    update private.settings set value = 'Textbooks' where key = 'hidden_categories';
    set local role authenticated;
    perform set_config('request.jwt.claim.sub', seller::text, true);
    begin
      update public.listings set course_code = 'CHEM 2215' where id = item;
      raise exception 'Course-only edit in a hidden category was accepted';
    exception when check_violation then
      perform pg_temp.assert(sqlerrm like 'The category%isn''t available any more.%', 'the category guard rejects a course-only edit');
    end;
    reset role;
    perform set_config('request.jwt.claim.sub', '', true);
  end if;

  perform mod.suspend(seller, 7, 'Tester', 'Search fixture suspension');
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', seller::text, true);
  begin
    update public.listings set course_code = 'CHEM 2216' where id = item;
    raise exception 'Course-only edit by a suspended seller was accepted';
  exception when raise_exception then
    perform pg_temp.assert(sqlerrm like 'Your account is suspended until %', 'the sanction guard rejects a course-only edit');
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

rollback;
select 'ALL SEARCH TESTS PASSED';
