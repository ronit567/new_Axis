-- A student can request a new code on a signup started yesterday.
begin;
insert into auth.users (id, email, created_at, confirmation_sent_at, email_confirmed_at)
values
  ('ae560000-0000-4000-8000-000000000001', 'resend@uwo.ca', now() - interval '25 hours', now() - interval '1 minute', null),
  ('ae560000-0000-4000-8000-000000000002', 'idle@uwo.ca', now() - interval '25 hours', now() - interval '25 hours', null),
  ('ae560000-0000-4000-8000-000000000003', 'joined@uwo.ca', now() - interval '25 hours', now() - interval '25 hours', now());

insert into auth.users (id, email, created_at, recovery_sent_at, last_sign_in_at)
values
  ('ae560000-0000-4000-8000-000000000004', 'recover@uwo.ca', now() - interval '25 hours', now(), null),
  ('ae560000-0000-4000-8000-000000000005', 'signed@uwo.ca', now() - interval '25 hours', null, now());
select private.purge_unconfirmed_signups();

do $$
begin
  if (select array_agg(email::text order by email) from auth.users
      where id::text like 'ae560000-0000-4000-8000-%')
      is distinct from array['joined@uwo.ca', 'recover@uwo.ca', 'resend@uwo.ca', 'signed@uwo.ca'] then
    raise exception 'Keep confirmed accounts and signups with a recent confirmation email';
  end if;
end;
$$;
select 'ALL SIGNUP ACTIVITY TESTS PASSED';
rollback;
