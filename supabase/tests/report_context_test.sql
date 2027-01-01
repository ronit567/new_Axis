-- Two people have separate chats about two listings. The report is about the older chat.
begin;
create function pg_temp.uid(n int) returns uuid language sql immutable as $$
  select ('ae550000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
insert into auth.users (id, email, created_at, email_confirmed_at)
select pg_temp.uid(n), 'chat' || n || '@uwo.ca', now(), now() from generate_series(1, 2) n;
insert into public.profiles (id, name)
select pg_temp.uid(n), 'Student ' || n from generate_series(1, 2) n;
insert into public.listings (id, seller_id, title)
values (pg_temp.uid(3), pg_temp.uid(1), 'Lamp'), (pg_temp.uid(4), pg_temp.uid(1), 'Desk');
insert into public.messages (sender_id, receiver_id, listing_id, body, created_at)
values (pg_temp.uid(1), pg_temp.uid(2), pg_temp.uid(3), 'About the lamp', now() - interval '7 days');
insert into public.messages (sender_id, receiver_id, listing_id, body, created_at)
select pg_temp.uid(1), pg_temp.uid(2), pg_temp.uid(4), 'Desk ' || n, now() - n * interval '1 hour'
  from generate_series(1, 100) n;
insert into public.reports (id, reporter_id, target_type, target_listing_id, target_user_id, reason)
values (pg_temp.uid(5), pg_temp.uid(2), 'chat', pg_temp.uid(3), pg_temp.uid(1), 'other');

update public.profiles set name = 'New name' where id = pg_temp.uid(1);
update public.listings set title = 'Floor lamp' where id = pg_temp.uid(3);
do $$
declare
  failures text[] := '{}';
begin
  if not exists (select 1 from public.reports_queue where id = pg_temp.uid(5)
      and target_listing_title = 'Lamp' and current_listing_title = 'Floor lamp'
      and target_user_name = 'Student 1' and current_target_user_name = 'New name') then
    failures := array_append(failures, 'Use the filed title in the alert');
  end if;
  delete from auth.users where id = pg_temp.uid(1);
  if not exists (
    select 1 from private.report_evidence where report_id = pg_temp.uid(5)
     and jsonb_array_length(messages) = 100 and messages -> 0 ->> 'body' = 'About the lamp'
     and messages -> 99 ->> 'body' = 'Desk 1'
  ) then
    failures := array_append(failures, 'Keep the reported conversation');
  end if;
  if cardinality(failures) > 0 then
    raise exception '%', array_to_string(failures, ', ');
  end if;
end;
$$;
select 'ALL REPORT CONTEXT TESTS PASSED';
rollback;
