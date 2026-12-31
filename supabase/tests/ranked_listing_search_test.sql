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
    'Study guide', 'For organic chemistry, CHEM 2213', 'Textbooks', 'Fair', 50, 'active'),
  ('72000000-0000-0000-0000-000000000003', '71000000-0000-0000-0000-000000000002',
    'Wireless headphones', 'Bluetooth', 'Electronics', 'Good', 70, 'active'),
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
  'compact course queries must still match a spaced course in legacy listing text');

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

rollback;
select 'ALL SEARCH TESTS PASSED';
