-- Axis — categories that are no longer offered (migration 0063).
--
-- Same harness as the other suites: BEGIN ... ROLLBACK, identity switched with
-- set local role + request.jwt.claims, raises on the first failed assertion,
-- prints ALL HIDDEN CATEGORIES TESTS PASSED on success.

begin;

create function pg_temp.assert(cond boolean, msg text) returns void
  language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'HIDDEN CATEGORIES TEST FAILED: %', msg;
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
  language sql immutable as $$ select ('59000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- 1 = seller, 2 = someone else.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select '00000000-0000-0000-0000-000000000000', pg_temp.uid(n), 'authenticated', 'authenticated',
       'hidden' || n || '@uwo.ca', 'test-fixture-not-a-real-hash',
       now(), '{}', '{}', now(), now(), '', '', '', ''
from generate_series(1, 2) n;
insert into public.profiles (id, name)
select pg_temp.uid(n), 'Person ' || n from generate_series(1, 2) n;

create function pg_temp.edit(sql text) returns text
  language sql as $$ select pg_temp.attempt(format('update public.listings set %s where title = %L', sql, 'Two seats')) $$;
create function pg_temp.post(category text) returns text
  language sql as $$ select pg_temp.attempt(format(
    'insert into public.listings (seller_id, title, price, category) values (%L, %L, 5, %L)', auth.uid(), 'A thing', category)) $$;
create function pg_temp.hide(list text) returns void
  language sql as $$ update private.settings set value = list where key = 'hidden_categories' $$;

-- A listing from before its category was hidden.
select pg_temp.hide('');
insert into public.listings (seller_id, title, price, category) values (pg_temp.uid(1), 'Two seats', 20, 'Tickets');
select pg_temp.hide('Tickets');
insert into storage.objects (bucket_id, name)
select 'listing-images', seller_id || '/' || id || '/0_thumb.jpg' from public.listings where title = 'Two seats';

-- ── Scenario 1: nothing new goes into a hidden category.
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.post('Furniture') = 'ok', 'an offered category must be accepted');
select pg_temp.assert(pg_temp.post('Tickets') like '23514 The category "Tickets" isn''t available%', 'a hidden category must be refused with a reason');
select pg_temp.assert(pg_temp.post(' tickets ') like '23514%' and pg_temp.post('TICKETS') like '23514%', 'capitals and spaces must make no difference');
select pg_temp.assert(pg_temp.attempt($q$update public.listings set category = 'Tickets' where title = 'A thing'$q$) like '23514%',
  'a listing must not move into a hidden category');

-- ── Scenario 2: a listing that was already there.
select pg_temp.assert((select count(*) = 1 from public.listings where title = 'Two seats' and status = 'active'), 'it must stay visible');
select pg_temp.assert(pg_temp.edit($q$status = 'sold'$q$) = 'ok' and pg_temp.edit($q$status = 'active'$q$) = 'ok', 'it must be possible to sell and relist it');
select pg_temp.assert(pg_temp.edit('price = 15') like '23514%' and pg_temp.edit($q$description = 'Row 3'$q$) like '23514%'
  and pg_temp.edit($q$condition = 'Good'$q$) like '23514%', 'an edit must not keep the hidden category');
select pg_temp.assert(pg_temp.edit($q$thumb_urls = array['http://127.0.0.1:54321/storage/v1/object/public/listing-images/'
    || seller_id || '/' || id || '/0_thumb.jpg']$q$) like '23514 The category%', 'nor must a change to only the small photo');
select pg_temp.assert(pg_temp.edit($q$category = 'Tickets', price = 20$q$) = 'ok', 'a write that changes nothing must pass');
select pg_temp.assert(pg_temp.edit($q$category = 'Other', price = 15$q$) = 'ok', 'an edit that picks another category must be accepted');

-- ── Scenario 3: the list can be changed, and only by the server.
reset role;
select pg_temp.hide('Clothing, Sports ,');
select pg_temp.act_as(pg_temp.uid(1));
select pg_temp.assert(pg_temp.post('Tickets') = 'ok' and pg_temp.post('Clothing') like '23514%' and pg_temp.post('sports') like '23514%',
  'the list in the settings must be the one that counts');
select pg_temp.assert(pg_temp.attempt('select * from private.settings') like '42501%'
  and pg_temp.attempt($q$update private.settings set value = ''$q$) like '42501%', 'clients must not reach the settings');
reset role;

select 'ALL HIDDEN CATEGORIES TESTS PASSED' as result;

rollback;
