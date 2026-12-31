-- An older avatar value remains usable during a name change.
begin;
insert into auth.users (id, email, created_at, email_confirmed_at)
values ('ae570000-0000-4000-8000-000000000001', 'oldphoto@uwo.ca', now(), now());
alter table public.profiles disable trigger trg_profiles_rules;
insert into public.profiles (id, name, avatar_url)
select 'ae570000-0000-4000-8000-000000000001', 'Sam',
       'data:image/png;base64,' || string_agg(md5(n::text), '' order by n)
  from generate_series(1, 150) n;

alter table public.profiles enable trigger trg_profiles_rules;
update public.profiles set name = 'Samuel' where id = 'ae570000-0000-4000-8000-000000000001';
select 'ALL PROFILE PHOTO TESTS PASSED';
rollback;
