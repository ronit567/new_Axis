begin;
create function pg_temp.uid(n int) returns uuid language sql immutable as $$
  select ('ae580000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
insert into auth.users (id, email, created_at, email_confirmed_at)
select pg_temp.uid(n), 'pending' || n || '@uwo.ca', now(), now() from generate_series(1, 2) n;
insert into public.profiles (id, name)
select pg_temp.uid(n), 'Student ' || n from generate_series(1, 2) n;
insert into public.listings (id, seller_id, title) values (pg_temp.uid(3), pg_temp.uid(1), 'Lamp');
insert into public.saved_listings (user_id, listing_id) values (pg_temp.uid(2), pg_temp.uid(3));
alter table public.listing_edit_requests disable trigger trg_apply_edit_request_now;
insert into public.listing_edit_requests (id, listing_id, requester_id, proposed_title)
values (pg_temp.uid(4), pg_temp.uid(3), pg_temp.uid(1), 'Desk lamp');

alter table public.listing_edit_requests enable trigger trg_apply_edit_request_now;

create function pg_temp.busy() returns trigger language plpgsql as $$
begin
  raise lock_not_available using message = 'Waiting for recipient';
end;
$$;
create trigger busy_recipient before insert on public.notifications
for each row execute function pg_temp.busy();

do $$
begin
  begin
    perform private.apply_pending_edits();
  exception when lock_not_available then null;
  end;
  if (select status from public.listing_edit_requests where id = pg_temp.uid(4)) is distinct from 'pending' then
    raise exception 'Keep a valid edit pending after a lock timeout';
  end if;
end;
$$;
drop trigger busy_recipient on public.notifications;
select private.apply_pending_edits();
do $$
begin
  if (select title from public.listings where id = pg_temp.uid(3)) is distinct from 'Desk lamp' then
    raise exception 'Apply the pending title on retry';
  end if;
end;
$$;
select 'ALL PENDING EDIT TESTS PASSED';
rollback;
