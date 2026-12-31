begin;

create function pg_temp.assert(condition boolean, description text) returns void
  language plpgsql as $$
begin
  if condition is distinct from true then
    raise exception 'RELEASE CONTROLS TEST FAILED: %', description;
  end if;
end;
$$;

create function pg_temp.expect_pause(statement text, expected text) returns void
  language plpgsql as $$
begin
  execute statement;
  raise exception 'RELEASE CONTROLS TEST FAILED: accepted %', statement;
exception
  when check_violation then
    if sqlerrm <> expected then raise; end if;
end;
$$;

select pg_temp.assert(
  not has_table_privilege('authenticated', 'private.release_controls', 'UPDATE')
  and not has_table_privilege('anon', 'private.release_controls', 'SELECT')
  and not has_table_privilege('service_role', 'private.release_controls', 'UPDATE')
  and not has_function_privilege('authenticated', 'private.read_release_controls()', 'EXECUTE'),
  'public clients get only the release-controls projection'
);

set local role anon;
select pg_temp.assert(
  (select minimum_version = '1.0.0'
      and not (signup_paused or posting_paused or messaging_paused)
      and cardinality(paused_categories) = 0
   from public.get_release_controls()),
  'guests see the installed 1.0 defaults'
);
reset role;

insert into auth.users (id, email) values
  ('63000000-0000-4000-8000-000000000001', 'release-seller@uwo.ca'),
  ('63000000-0000-4000-8000-000000000002', 'release-buyer@uwo.ca');
insert into public.profiles (id, name) values
  ('63000000-0000-4000-8000-000000000001', 'Seller'),
  ('63000000-0000-4000-8000-000000000002', 'Buyer');
insert into public.listings (id, seller_id, title, category) values
  ('63000000-0000-4000-8000-000000000010', '63000000-0000-4000-8000-000000000001', 'Desk', 'Furniture'),
  ('63000000-0000-4000-8000-000000000011', '63000000-0000-4000-8000-000000000001', 'Monitor', 'Electronics');

update private.release_controls
   set minimum_version = '1.1.0', signup_paused = true, posting_paused = true,
       messaging_paused = true, paused_categories = array['electronics']
 where singleton;

set local role supabase_auth_admin;
select pg_temp.expect_pause(
  $$insert into auth.users (id, email)
    values ('63000000-0000-4000-8000-000000000003', 'release-paused@uwo.ca')$$,
  'Sign-up is temporarily paused.'
);
update auth.users set email_confirmed_at = now()
 where id = '63000000-0000-4000-8000-000000000001';
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"63000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select pg_temp.assert(
  (select minimum_version = '1.1.0' and signup_paused and posting_paused and messaging_paused
     and paused_categories = array['electronics'] from public.get_release_controls()),
  'members see current operations settings'
);
select pg_temp.expect_pause(
  $$insert into public.messages (listing_id, sender_id, receiver_id, body)
    values ('63000000-0000-4000-8000-000000000010', auth.uid(),
            '63000000-0000-4000-8000-000000000001', 'Does this fit in a car?')$$,
  'Messaging is temporarily paused.'
);

select set_config('request.jwt.claims',
  '{"sub":"63000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select pg_temp.expect_pause(
  $$insert into public.listings (seller_id, title, category)
    values (auth.uid(), 'Chair', 'Furniture')$$,
  'Posting is temporarily paused.'
);
update public.listings set status = 'sold' where id = '63000000-0000-4000-8000-000000000010';
select pg_temp.expect_pause(
  $$update public.listings set status = 'active' where id = '63000000-0000-4000-8000-000000000010'$$,
  'Posting is temporarily paused.'
);
reset role;

update private.release_controls set posting_paused = false, messaging_paused = false where singleton;

set local role authenticated;
select pg_temp.expect_pause(
  $$insert into public.listings (seller_id, title, category)
    values (auth.uid(), 'Cables', E'\tElectronics ')$$,
  'Posting in this category is temporarily paused.'
);
select pg_temp.expect_pause(
  $$update public.listings set status = 'active', category = 'Electronics'
    where id = '63000000-0000-4000-8000-000000000010'$$,
  'Posting in this category is temporarily paused.'
);
update public.listings set status = 'active' where id = '63000000-0000-4000-8000-000000000010';
select pg_temp.expect_pause(
  $$update public.listings set category = 'Electronics'
    where id = '63000000-0000-4000-8000-000000000010'$$,
  'Posting in this category is temporarily paused.'
);
select pg_temp.assert(
  (select status = 'active' from public.listings where id = '63000000-0000-4000-8000-000000000011'),
  'existing listings in a paused category remain readable'
);

select set_config('request.jwt.claims',
  '{"sub":"63000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
insert into public.messages (id, listing_id, sender_id, receiver_id, body)
values ('63000000-0000-4000-8000-000000000020', '63000000-0000-4000-8000-000000000010',
        auth.uid(), '63000000-0000-4000-8000-000000000001', 'Does this fit in a car?');
select public.set_message_reaction('63000000-0000-4000-8000-000000000020', '👍');
reset role;

update private.release_controls set messaging_paused = true where singleton;

set local role authenticated;
select pg_temp.expect_pause(
  $$select public.set_message_reaction('63000000-0000-4000-8000-000000000020', '❤️')$$,
  'Messaging is temporarily paused.'
);
select public.set_message_reaction('63000000-0000-4000-8000-000000000020', null);
select set_config('request.jwt.claims',
  '{"sub":"63000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
update public.messages set read_at = now() where id = '63000000-0000-4000-8000-000000000020';
select pg_temp.assert(
  (select read_at is not null from public.messages where id = '63000000-0000-4000-8000-000000000020'),
  'reading chat still works while messaging is paused'
);
reset role;

update private.release_controls set signup_paused = false, paused_categories = '{}' where singleton;

set local role supabase_auth_admin;
insert into auth.users (id, email)
values ('63000000-0000-4000-8000-000000000003', 'release-paused@uwo.ca');
reset role;

set local role authenticated;
insert into public.listings (seller_id, title, category)
values (auth.uid(), 'Cables', 'Electronics');
reset role;

-- Simulate a grandfathered Tickets listing before the 0063 hide.
do $$
declare
  hidden_before text;
begin
  if to_regprocedure('public.enforce_listing_category()') is not null then
    select value into hidden_before from private.settings where key = 'hidden_categories';
    update private.settings set value = '' where key = 'hidden_categories';
  end if;

  insert into public.listings (id, seller_id, title, category, status) values
    ('63000000-0000-4000-8000-000000000012', '63000000-0000-4000-8000-000000000001',
     'Legacy admission', 'Tickets', 'sold');

  if hidden_before is not null then
    update private.settings set value = hidden_before where key = 'hidden_categories';
  end if;
end;
$$;

update private.release_controls set paused_categories = array['tickets'] where singleton;
set local role authenticated;
select pg_temp.expect_pause(
  $$update public.listings set status = 'active' where id = '63000000-0000-4000-8000-000000000012'$$,
  'Posting in this category is temporarily paused.'
);
do $test$
begin
  if to_regprocedure('public.enforce_listing_category()') is not null then
    perform pg_temp.expect_pause(
      $$insert into public.listings (seller_id, title, category) values (auth.uid(), 'New admission', 'Tickets')$$,
      'The category "Tickets" isn''t available any more. Please choose another one.'
    );
  end if;
end;
$test$;
reset role;

update private.release_controls set paused_categories = '{}' where singleton;
set local role authenticated;
update public.listings set status = 'active' where id = '63000000-0000-4000-8000-000000000012';
select pg_temp.assert(
  (select status = 'active' from public.listings where id = '63000000-0000-4000-8000-000000000012'),
  'lifting the Tickets pause restores the safety migration’s legacy republication behavior'
);
reset role;

-- A missing operator row must never silently disable the server controls.
delete from private.release_controls where singleton;
do $$
begin
  insert into auth.users (id, email)
  values ('63000000-0000-4000-8000-000000000004', 'release-missing@uwo.ca');
  raise exception 'RELEASE CONTROLS TEST FAILED: accepted signup without operator row';
exception
  when no_data_found then null;
end;
$$;

select 'ALL RELEASE CONTROLS TESTS PASSED';
rollback;
