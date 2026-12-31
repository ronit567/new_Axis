-- Reapply the migrations to rows shaped as they were before the upgrade.
begin;

create function pg_temp.uid(n int) returns uuid language sql immutable as $$
  select ('ae540000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

insert into auth.users (id, email, created_at, email_confirmed_at)
select pg_temp.uid(n), 'history' || n || '@uwo.ca', now(), now() from generate_series(1, 3) n;
insert into public.profiles (id, name)
select pg_temp.uid(n), 'Person ' || n from generate_series(1, 3) n;
insert into public.listings (id, seller_id, title, created_at)
select pg_temp.uid(100 + n), pg_temp.uid(1), 'Desk ' || n, now() - interval '1 hour'
from generate_series(1, 30) n;
insert into public.messages(sender_id, receiver_id, body, created_at)
values (pg_temp.uid(1), pg_temp.uid(2), 'Hello', now() - interval '2 hours'),
       (pg_temp.uid(2), pg_temp.uid(1), 'Reply', now() - interval '1 hour');
delete from private.listing_posts where seller_id = pg_temp.uid(1);
delete from private.conversation_starts where sender_id = pg_temp.uid(1);

alter table public.reports disable trigger trg_reports_a_normalise;
alter table public.reports disable trigger reports_capture_evidence;
insert into public.reports (reporter_id, target_type, target_listing_id, target_user_id, reason)
values (pg_temp.uid(2), 'listing', pg_temp.uid(101), pg_temp.uid(3), 'other');

alter table public.reports enable trigger trg_reports_a_normalise;
alter table public.reports enable trigger reports_capture_evidence;
\ir ../migrations/0058_server_fields_and_limits.sql
\ir ../migrations/0059_durable_reports.sql

do $$
declare
  failures text[] := '{}';
begin
  if (select count(*) from private.listing_posts where seller_id = pg_temp.uid(1)) <> 30 then
    failures := array_append(failures, 'Retain recent posts in the rolling count');
  end if;
  if not exists (select 1 from private.conversation_starts where sender_id = pg_temp.uid(1)
                   and receiver_id = pg_temp.uid(2) and started_at = now() - interval '2 hours')
     or exists (select 1 from private.conversation_starts where sender_id = pg_temp.uid(2)) then
    failures := array_append(failures, 'Count the first message and omit the reply');
  end if;
  if not exists (
    select 1 from public.reports_queue q join private.report_evidence e on e.report_id = q.id
     where q.target_listing_id = pg_temp.uid(101)
       and q.target_user_id = pg_temp.uid(1) and e.target_user_id = pg_temp.uid(1)
       and q.target_mismatch and q.original_target_user_id = pg_temp.uid(3)
       and e.target_email = 'history1@uwo.ca'
  ) then
    failures := array_append(failures, 'Match the seller in the queue and the copy');
  end if;
  if cardinality(failures) > 0 then
    raise exception '%', array_to_string(failures, ', ');
  end if;
end;
$$;
select 'ALL EXISTING ROWS TESTS PASSED';
rollback;
