begin;

insert into auth.users (
  id, aud, role, email, email_confirmed_at, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at, confirmation_token,
  email_change, email_change_token_new, recovery_token
)
values
  ('91000000-0000-0000-0000-000000000001', 'authenticated',
   'authenticated', 'reply-alice@test.uwo.ca', now(), '{}', '{}', now(), now(), '', '', '', ''),
  ('91000000-0000-0000-0000-000000000002', 'authenticated',
   'authenticated', 'reply-bob@test.uwo.ca', now(), '{}', '{}', now(), now(), '', '', '', ''),
  ('91000000-0000-0000-0000-000000000003', 'authenticated',
   'authenticated', 'reply-kai@test.uwo.ca', now(), '{}', '{}', now(), now(), '', '', '', '');

insert into public.profiles (id, name) values
  ('91000000-0000-0000-0000-000000000001', 'Alice'),
  ('91000000-0000-0000-0000-000000000002', 'Bob'),
  ('91000000-0000-0000-0000-000000000003', 'Kai');

insert into public.listings (id, seller_id, title, status) values
  ('92000000-0000-0000-0000-000000000001',
   '91000000-0000-0000-0000-000000000001', 'Desk lamp', 'active'),
  ('92000000-0000-0000-0000-000000000002',
   '91000000-0000-0000-0000-000000000001', 'Office chair', 'active');

insert into public.messages (id, listing_id, sender_id, receiver_id, body) values
  ('93000000-0000-0000-0000-000000000001', '92000000-0000-0000-0000-000000000001',
   '91000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000002', 'The lamp is available.'),
  ('93000000-0000-0000-0000-000000000002', null,
   '91000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000002', 'Thanks again.');

create function pg_temp.assert(condition boolean, description text)
  returns void language plpgsql as $$
begin
  if condition is distinct from true then
    raise exception 'REPLY/REACTION TEST FAILED: %', description;
  end if;
end;
$$;

create function pg_temp.assert_rejected(statement text, expected_state text)
  returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'REPLY/REACTION TEST FAILED: expected SQLSTATE %', expected_state;
exception when others then
  if sqlstate <> expected_state then
    raise;
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"91000000-0000-0000-0000-000000000002","role":"authenticated"}', true);

insert into public.messages (id, listing_id, sender_id, receiver_id, body, reply_to_id) values
  ('93000000-0000-0000-0000-000000000003', '92000000-0000-0000-0000-000000000001',
   auth.uid(), '91000000-0000-0000-0000-000000000001', 'Great!', '93000000-0000-0000-0000-000000000001'),
  ('93000000-0000-0000-0000-000000000004', null,
   auth.uid(), '91000000-0000-0000-0000-000000000001', 'Anytime', '93000000-0000-0000-0000-000000000002');

select pg_temp.assert_rejected($statement$
  insert into public.messages (listing_id, sender_id, receiver_id, body, reply_to_id)
  values ('92000000-0000-0000-0000-000000000002',
    auth.uid(), '91000000-0000-0000-0000-000000000001', 'Different listing', '93000000-0000-0000-0000-000000000001')
$statement$, '23514');

select pg_temp.assert_rejected($statement$
  insert into public.messages (listing_id, sender_id, receiver_id, body, reply_to_id)
  values ('92000000-0000-0000-0000-000000000001',
    auth.uid(), '91000000-0000-0000-0000-000000000003', 'Different buyer', '93000000-0000-0000-0000-000000000001')
$statement$, '23514');

select pg_temp.assert_rejected($statement$
  update public.messages set reply_to_id = null
  where id = '93000000-0000-0000-0000-000000000001'
$statement$, '42501');

select public.set_message_reaction('93000000-0000-0000-0000-000000000001', '👍');
select public.set_message_reaction('93000000-0000-0000-0000-000000000001', '❤️');
select pg_temp.assert_rejected($statement$
  select public.set_message_reaction('93000000-0000-0000-0000-000000000001', '🍕')
$statement$, '23514');
select pg_temp.assert(
  (select count(*) = 1 and min(emoji) = '❤️'
   from public.message_reactions where message_id = '93000000-0000-0000-0000-000000000001'),
  'a second emoji replaces the current reaction');

select set_config('request.jwt.claims',
  '{"sub":"91000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select public.set_message_reaction('93000000-0000-0000-0000-000000000001', '🙌');
select pg_temp.assert(
  (select count(*) from public.message_reactions where message_id = '93000000-0000-0000-0000-000000000001') = 2,
  'participants see both reactions');
select public.set_message_reaction('93000000-0000-0000-0000-000000000001', null);
select pg_temp.assert(
  (select count(*) = 2 and count(emoji) = 1 and min(emoji) = '❤️'
   from public.message_reactions where message_id = '93000000-0000-0000-0000-000000000001'),
  'removal leaves a tombstone and preserves the other participant’s reaction');

select set_config('request.jwt.claims',
  '{"sub":"91000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select pg_temp.assert(
  not exists (select 1 from public.message_reactions),
  'a nonparticipant cannot read reactions');
select pg_temp.assert_rejected($statement$
  select public.set_message_reaction('93000000-0000-0000-0000-000000000001', '👍')
$statement$, '42501');

select set_config('request.jwt.claims',
  '{"sub":"91000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
insert into public.blocks (blocker_id, blocked_id)
values (auth.uid(), '91000000-0000-0000-0000-000000000002');
select pg_temp.assert(
  not exists (select 1 from public.message_reactions),
  'blocking a participant hides their thread reactions');
select set_config('request.jwt.claims',
  '{"sub":"91000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select pg_temp.assert_rejected($statement$
  select public.set_message_reaction('93000000-0000-0000-0000-000000000001', '👍')
$statement$, '42501');

reset role;
delete from public.messages where id = '93000000-0000-0000-0000-000000000001';
select pg_temp.assert(
  (select reply_to_id is null from public.messages where id = '93000000-0000-0000-0000-000000000003'),
  'deleting a quoted message preserves the reply and clears the reference');
select pg_temp.assert(
  not exists (select 1 from public.message_reactions where message_id = '93000000-0000-0000-0000-000000000001'),
  'message deletion cascades to its reactions');

select 'ALL MESSAGE REPLY AND REACTION TESTS PASSED' as result;
rollback;
