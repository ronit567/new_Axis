-- Axis — 0060: moderation as single commands, and one account per address.
--
-- docs/MODERATION.md used to be a set of hand-written statements. This turns
-- each decision into one call from the SQL editor, and each call writes a row to
-- mod.actions:
--
--   select mod.remove_listing('<listing>', 'your name', 'why', '<report>');
--   select mod.suspend('<user>', 7, 'your name', 'why', '<report>');
--   select mod.ban('<user>', 'your name', 'why', '<report>');
--   select mod.lift('<user>', 'your name', 'why');
--   select mod.resolve('<report>', 'your name', 'resolved', 'what was done');
--   select * from mod.lookup('name@uwo.ca');
--
-- The schema is not exposed by the API and no API role can use it.
--
-- WHERE A SUSPENSION LIVES. private.sanctions has no foreign key to the account
-- and holds a hash of the address, so it applies to the address after an account
-- is deleted. A suspension carries an end date and stops applying by itself.
-- While one applies the person can still read, tidy up, block people and delete
-- their account, but cannot post, edit, message, react, save, follow, report or upload,
-- and nobody else sees their listings. That is checked on every write rather
-- than read from the access token, so it does not wait for a token to expire.
--
-- REMOVED LISTINGS get a removed_at date rather than a new status: version 1.0
-- shows any status other than 'sold' as active, and "relist" writes status.
--
-- SIGN-UP. One person, one Western address: `name+anything@` is refused for new
-- accounts, and suspensions and the deletion cooldown compare addresses without
-- the "+" part. The same rules apply when an account's address is changed.
-- signup_email_exceptions still outranks all of them. Accounts that already
-- have a "+" address keep working.
--
-- UNCONFIRMED SIGN-UPS older than a day are removed every hour, so an address
-- nobody confirmed is free again. That needs pg_cron; where the extension is not
-- available the migration still applies, and private.purge_unconfirmed_signups()
-- can be run by hand.
--
-- TEST A SIGN-UP RIGHT AFTER APPLYING THIS. hook_restrict_signup_email() decides
-- every one of them.
--
-- Idempotent. Apply after 0059.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create schema if not exists mod;
revoke all on schema mod from public, anon, authenticated, service_role;

create table if not exists mod.actions (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  by_whom     text not null check (btrim(by_whom) <> ''),
  action      text not null,
  user_id     uuid,
  listing_id  uuid,
  report_id   uuid,
  note        text,
  details     jsonb
);
comment on table mod.actions is
  'One row per moderation decision. No foreign keys: the record outlives what it was about.';

create index if not exists actions_at_idx on mod.actions (at);

create table if not exists private.sanctions (
  user_id     uuid primary key,
  email_hash  text not null,
  kind        text not null check (kind in ('suspended', 'banned')),
  until       timestamptz,
  note        text,
  created_at  timestamptz not null default now(),
  constraint sanctions_until check ((kind = 'banned') = (until is null))
);
create index if not exists sanctions_email_hash_idx on private.sanctions (email_hash);
comment on table private.sanctions is
  'Suspended and banned people. No foreign key to auth.users, and only a hash of the address, so it holds after the account is deleted. Write to it through mod.suspend, mod.ban and mod.lift.';

revoke all on all tables in schema mod from public, anon, authenticated, service_role;
revoke all on private.sanctions from public, anon, authenticated, service_role;

-- The same maintenance call runs hourly and on report inserts. Decisions have
-- their own lifetime, independent of the current state of an account.
-- A suspension or sign-up cooldown that has ended has no further use, so its row
-- goes too.
create or replace function private.purge_closed_reports()
  returns void language sql security definer set search_path = '' as $$
  delete from public.reports
   where status in ('resolved', 'dismissed') and resolved_at < now() - interval '180 days';
  delete from mod.actions where at < now() - interval '2 years';
  delete from private.sanctions where until < now();
  delete from public.deleted_account_cooldowns
   where deleted_at < now() - public.signup_cooldown_window();
$$;
revoke all on function private.purge_closed_reports() from public, anon, authenticated;

alter table public.listings add column if not exists removed_at timestamptz;

-- ---------------------------------------------------------------------------
-- Who is affected right now
-- ---------------------------------------------------------------------------

-- For the listing policies. Evaluated once per query, like blocked_counterparts.
create or replace function private.sanctioned_users()
  returns uuid[]
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select coalesce(array_agg(user_id), '{}'::uuid[])
    from private.sanctions
   where until is null or until > now();
$$;
revoke all on function private.sanctioned_users() from public;
grant execute on function private.sanctioned_users() to anon, authenticated;

-- For uploads, which also have to come from an account that still exists: an
-- access token outlives the account it was issued to.
create or replace function private.is_active_account()
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select exists (select 1 from auth.users u where u.id = auth.uid())
     and not exists (select 1 from private.sanctions s
                      where s.user_id = auth.uid() and (s.until is null or s.until > now()));
$$;
revoke all on function private.is_active_account() from public, anon;
grant execute on function private.is_active_account() to authenticated;

-- A trigger rather than a policy, so the person is told why instead of seeing a
-- row level security error.
create or replace function private.refuse_sanctioned()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_kind  text;
  v_until timestamptz;
begin
  select kind, until into v_kind, v_until
    from private.sanctions
   where user_id = auth.uid() and (until is null or until > now());

  if v_kind = 'banned' then
    raise exception 'Your account can no longer be used on Axis. Questions? Email axis.app@outlook.com.';
  elsif v_kind = 'suspended' then
    raise exception 'Your account is suspended until %. Questions? Email axis.app@outlook.com.',
      to_char(v_until at time zone 'America/Toronto', 'FMMon FMDD, YYYY');
  end if;
  return null;
end;
$$;
revoke all on function private.refuse_sanctioned() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['listings', 'messages', 'profiles', 'saved_listings', 'follows',
                           'reports', 'listing_edit_requests'] loop
    execute format('drop trigger if exists trg_%s_sanctioned_insert on public.%I', t, t);
    execute format('create trigger trg_%s_sanctioned_insert before insert on public.%I
                      for each statement execute function private.refuse_sanctioned()', t, t);
  end loop;
end;
$$;

-- Reactions (0056) are written through a function that upserts, and taking one
-- back stores a null. AFTER ROW, so that part of tidying up still works.
drop trigger if exists trg_message_reactions_sanctioned on public.message_reactions;
create trigger trg_message_reactions_sanctioned
  after insert or update of emoji on public.message_reactions
  for each row when (new.emoji is not null)
  execute function private.refuse_sanctioned();

-- Not views: opening someone's listing is reading it.
drop trigger if exists trg_listings_sanctioned_update on public.listings;
create trigger trg_listings_sanctioned_update
  before update of title, description, price, is_free, is_trade, condition, category, pickup,
                   image_urls, thumb_urls, status
  on public.listings
  for each statement execute function private.refuse_sanctioned();

drop trigger if exists trg_profiles_sanctioned_update on public.profiles;
create trigger trg_profiles_sanctioned_update
  before update on public.profiles
  for each statement execute function private.refuse_sanctioned();

drop policy if exists "active_account_insert" on storage.objects;
create policy "active_account_insert"
  on storage.objects as restrictive for insert
  to authenticated
  with check ((select private.is_active_account()));

-- ---------------------------------------------------------------------------
-- Listing visibility: 0048's and 0053's policies, minus removed listings and
-- those of a suspended or banned seller. The seller of a suspended account still
-- sees their own.
-- ---------------------------------------------------------------------------
drop policy if exists "listings_select_public" on public.listings;
create policy "listings_select_public"
  on public.listings for select
  to authenticated
  using (
    removed_at is null
    and (
      (select auth.uid()) = seller_id
      or (
        status = 'active'
        and not (seller_id = any ((select private.blocked_counterparts())::uuid[]))
        and not (seller_id = any ((select private.sanctioned_users())::uuid[]))
      )
    )
  );

drop policy if exists "listings_select_guest" on public.listings;
create policy "listings_select_guest"
  on public.listings for select
  to anon
  using (
    status = 'active'
    and removed_at is null
    and not (seller_id = any ((select private.sanctioned_users())::uuid[]))
  );

drop policy if exists "listings_update_own" on public.listings;
create policy "listings_update_own"
  on public.listings for update
  to authenticated
  using ((select auth.uid()) = seller_id and removed_at is null)
  with check ((select auth.uid()) = seller_id);

-- ---------------------------------------------------------------------------
-- Addresses
-- ---------------------------------------------------------------------------
create or replace function private.base_email(p_email text)
  returns text
  language sql
  immutable
  set search_path = ''
as $$ select regexp_replace(lower(btrim(coalesce(p_email, ''))), '\+[^@]*@', '@') $$;
revoke all on function private.base_email(text) from public, anon, authenticated;

-- Why an address cannot be used for an Axis account, or null when it can.
-- One function for signing up and for changing an address, so the two agree.
create or replace function private.email_refusal(p_email text)
  returns text
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  v_email    text := lower(coalesce(p_email, ''));
  v_base     text := private.base_email(p_email);
  v_until    timestamptz;
  v_cooldown timestamptz;
begin
  -- Outranks every rule: the App Review accounts get deleted and re-created
  -- between review cycles.
  if exists (select 1 from public.signup_email_exceptions e where e.email = v_email) then
    return null;
  end if;

  select coalesce(s.until, 'infinity') into v_until
    from private.sanctions s
   where s.email_hash = public.hash_signup_email(v_base)
     and (s.until is null or s.until > now())
   order by s.until desc nulls first
   limit 1;
  if v_until = 'infinity' then
    return 'This email can''t be used on Axis. Questions? Email axis.app@outlook.com.';
  elsif v_until is not null then
    return 'This email can''t be used on Axis until '
      || to_char(v_until at time zone 'America/Toronto', 'FMMon FMDD, YYYY')
      || '. Questions? Email axis.app@outlook.com.';
  end if;

  select max(c.deleted_at) + public.signup_cooldown_window() into v_cooldown
    from public.deleted_account_cooldowns c
   where c.email_hash in (public.hash_signup_email(v_email), public.hash_signup_email(v_base));
  if v_cooldown > now() then
    return 'This email had an Axis account that was deleted. You can sign up again after '
      || to_char(v_cooldown, 'FMMon FMDD, YYYY') || '.';
  end if;

  -- Suffix match includes the leading '@', so x@uwo.ca.example.com does not pass.
  if v_email not like '%@uwo.ca' and v_email not like '%@alumni.uwo.ca' then
    return 'Only @uwo.ca email addresses can join Axis.';
  end if;

  if v_email like '%+%' then
    return 'Use your main Western email address, without the "+" part.';
  end if;

  return null;
end;
$$;
revoke all on function private.email_refusal(text) from public, anon, authenticated;
-- The hook runs as the auth server, which cannot read the tables behind this.
grant usage on schema private to supabase_auth_admin;
grant execute on function private.email_refusal(text) to supabase_auth_admin;

-- CREATE OR REPLACE keeps 0018's grants, and the hook setting in the dashboard
-- keeps pointing at the same name.
create or replace function public.hook_restrict_signup_email(event jsonb)
  returns jsonb
  language plpgsql
  set search_path = ''
as $$
declare
  v_refusal text := private.email_refusal(event -> 'user' ->> 'email');
begin
  if v_refusal is null then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object('message', v_refusal, 'http_code', 403));
end;
$$;

-- An account keeps to the same rules when its address changes. The app has no
-- such screen; support changes an address from the dashboard, which passes here
-- too. Every other update of auth.users (sign-in, password reset, confirmation)
-- leaves both columns as they were or clears email_change.
create or replace function private.check_email_change()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_refusal text;
begin
  if new.email is distinct from old.email then
    v_refusal := private.email_refusal(new.email);
  end if;
  if v_refusal is null and coalesce(new.email_change, '') not in ('', coalesce(old.email_change, '')) then
    v_refusal := private.email_refusal(new.email_change);
  end if;
  if v_refusal is not null then
    raise exception '%', v_refusal using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function private.check_email_change() from public, anon, authenticated;

drop trigger if exists axis_check_email_change on auth.users;
create trigger axis_check_email_change
  before update of email, email_change on auth.users
  for each row execute function private.check_email_change();

-- Two ways to delete an account: version 1.0 calls delete_own_account() and the
-- current app calls delete_current_account() (0054). Both record the cooldown for
-- the base address; that is the only change to 0047's and 0054's bodies.
create or replace function public.delete_own_account()
  returns void
  language plpgsql
  security definer
  set search_path = public
as $$
declare
  uid uuid := auth.uid();
  user_email text;
  prev_allow_delete text;
begin
  if uid is null then
    raise exception 'delete_own_account: not signed in';
  end if;

  -- Read the address before the delete removes it. Hashed immediately; the
  -- plaintext never leaves this function.
  select email into user_email from auth.users where id = uid;

  -- Storage is outside the FK graph — see 0029. storage.protect_delete() — see
  -- 0047 — rejects this unless the flag is set.
  prev_allow_delete := current_setting('storage.allow_delete_query', true);
  perform set_config('storage.allow_delete_query', 'true', true);

  delete from storage.objects
  where bucket_id in ('listing-images', 'avatars')
    and (storage.foldername(name))[1] = uid::text;

  perform set_config('storage.allow_delete_query', coalesce(prev_allow_delete, 'false'), true);

  if user_email is not null then
    -- Opportunistic purge: expired rows are dead weight, and doing this on
    -- write avoids needing pg_cron for a table that only grows on deletion.
    delete from public.deleted_account_cooldowns
    where deleted_at < now() - public.signup_cooldown_window();

    -- Re-deleting a re-created account restarts the window, hence the upsert.
    insert into public.deleted_account_cooldowns (email_hash, deleted_at)
    values (public.hash_signup_email(private.base_email(user_email)), now())
    on conflict (email_hash) do update set deleted_at = excluded.deleted_at;
  end if;

  -- Cascades to listings, whose cleanup_deleted_listing_images() trigger
  -- deletes from storage.objects again. It sets and restores the flag itself.
  delete from auth.users where id = uid;
end;
$$;

create or replace function public.delete_current_account(expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  user_email text;
begin
  if uid is null or uid is distinct from expected_user_id then
    raise exception 'The signed-in account changed. Please try again.' using errcode = '42501';
  end if;
  select email into user_email from auth.users where id = uid for update;
  if not found then return; end if;
  if user_email is not null then
    delete from public.deleted_account_cooldowns
      where deleted_at < now() - public.signup_cooldown_window();
    insert into public.deleted_account_cooldowns (email_hash, deleted_at)
      values (public.hash_signup_email(private.base_email(user_email)), now())
      on conflict (email_hash) do update set deleted_at = excluded.deleted_at;
  end if;
  insert into private.account_photo_cleanup(user_id) values (uid) on conflict do nothing;
  delete from auth.users where id = uid;
  perform private.dispatch_photo_cleanup();
end;
$$;

-- ---------------------------------------------------------------------------
-- The commands
-- ---------------------------------------------------------------------------
create or replace function mod.assert_report(p_report uuid)
  returns void language plpgsql set search_path = '' as $$
begin
  if p_report is not null and not exists (select 1 from public.reports where id = p_report) then
    raise exception 'no report with id %', p_report;
  end if;
end;
$$;

-- Hides the listing from everyone, its seller included, and removes its photos.
-- There is no undo: the seller can post it again.
create or replace function mod.remove_listing(
  p_listing uuid, p_by text, p_note text, p_report uuid default null
) returns text
  language plpgsql
  set search_path = ''
as $$
declare
  l        public.listings;
  v_photos integer;
  v_prev   text := current_setting('storage.allow_delete_query', true);
begin
  perform mod.assert_report(p_report);
  update public.listings set removed_at = coalesce(removed_at, now())
   where id = p_listing returning * into l;
  if l.id is null then
    raise exception 'no listing with id %', p_listing;
  end if;

  -- See 0047 for the flag.
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects o
   where o.bucket_id = 'listing-images'
     and o.path_tokens[1] = l.seller_id::text
     and o.path_tokens[2] = l.id::text;
  get diagnostics v_photos = row_count;
  perform set_config('storage.allow_delete_query', coalesce(v_prev, 'false'), true);

  insert into mod.actions (by_whom, action, user_id, listing_id, report_id, note, details)
  values (p_by, 'remove_listing', l.seller_id, l.id, p_report, p_note,
          jsonb_build_object('title', l.title, 'category', l.category, 'price', l.price));
  return format('Removed "%s" and %s photo file(s).', left(l.title, 60), v_photos);
end;
$$;

create or replace function mod.sanction(
  p_user uuid, p_until timestamptz, p_by text, p_note text, p_report uuid
) returns text
  language plpgsql
  set search_path = ''
as $$
declare
  v_kind  text := case when p_until is null then 'banned' else 'suspended' end;
  v_email text;
begin
  perform mod.assert_report(p_report);
  -- Someone who has already deleted their account can still be named by a report.
  select coalesce(
    (select u.email from auth.users u where u.id = p_user),
    (select case when e.target_user_id = p_user then e.target_email else e.reporter_email end
       from private.report_evidence e
      where p_user in (e.target_user_id, e.reporter_id)
      order by e.captured_at desc limit 1)
  ) into v_email;
  if v_email is null then
    raise exception 'no account, and no report about one, with id %', p_user;
  end if;
  if v_kind = 'suspended' and exists (
    select 1 from private.sanctions where user_id = p_user and kind = 'banned'
  ) then
    raise exception 'this person is banned; use mod.lift first';
  end if;

  insert into private.sanctions (user_id, email_hash, kind, until, note)
  values (p_user, public.hash_signup_email(private.base_email(v_email)), v_kind, p_until, p_note)
  on conflict (user_id) do update
    set email_hash = excluded.email_hash, kind = excluded.kind, until = excluded.until,
        note = excluded.note, created_at = now();

  if v_kind = 'banned' then
    -- Not 'infinity': the auth server cannot read it.
    update auth.users set banned_until = now() + interval '100 years' where id = p_user;
    delete from auth.sessions where user_id = p_user;   -- refresh tokens go with it
    -- Nobody is signed in on those phones any more, so they stop buzzing (0057).
    -- Signing in after a lift registers the phone again.
    update public.push_installations
       set user_id = null, capability_hash = null, confirmed_at = null,
           disabled_at = now(), disabled_reason = 'revoked', updated_at = now()
     where user_id = p_user and disabled_at is null;
  end if;

  insert into mod.actions (by_whom, action, user_id, report_id, note, details)
  values (p_by, v_kind, p_user, p_report, p_note, jsonb_build_object('until', p_until));
  return format('%s is %s%s. Their listings are hidden.', v_email, v_kind,
                coalesce(' until ' || to_char(p_until at time zone 'America/Toronto', 'FMMon FMDD, YYYY'), ''));
end;
$$;

create or replace function mod.suspend(
  p_user uuid, p_days integer, p_by text, p_note text, p_report uuid default null
) returns text
  language plpgsql
  set search_path = ''
as $$
begin
  if p_days is null or p_days < 1 then
    raise exception 'give a number of days, 1 or more; for good, use mod.ban';
  end if;
  return mod.sanction(p_user, now() + make_interval(days => p_days), p_by, p_note, p_report);
end;
$$;

create or replace function mod.ban(
  p_user uuid, p_by text, p_note text, p_report uuid default null
) returns text
  language sql
  set search_path = ''
as $$ select mod.sanction(p_user, null, p_by, p_note, p_report) $$;

-- Listings a moderator removed stay removed.
create or replace function mod.lift(p_user uuid, p_by text, p_note text)
  returns text
  language plpgsql
  set search_path = ''
as $$
begin
  delete from private.sanctions where user_id = p_user;
  if not found then
    raise exception 'this person is not suspended or banned: %', p_user;
  end if;
  update auth.users set banned_until = null where id = p_user;
  insert into mod.actions (by_whom, action, user_id, note) values (p_by, 'lift', p_user, p_note);
  return 'Lifted. They can use Axis again.';
end;
$$;

create or replace function mod.resolve(p_report uuid, p_by text, p_outcome text, p_note text)
  returns text
  language plpgsql
  set search_path = ''
as $$
begin
  if p_outcome is null or p_outcome not in ('resolved', 'dismissed') then
    raise exception 'the outcome is ''resolved'' or ''dismissed''';
  end if;
  update public.reports set status = p_outcome, resolution_note = p_note where id = p_report;
  if not found then
    raise exception 'no report with id %', p_report;
  end if;
  insert into mod.actions (by_whom, action, report_id, note) values (p_by, p_outcome, p_report, p_note);
  return format('Report %s.', p_outcome);
end;
$$;

-- Find someone by address, whether or not their account still exists.
create or replace function mod.lookup(p_email text)
  returns table (user_id uuid, name text, has_account boolean, sanction text, until timestamptz, note text)
  language sql
  stable
  set search_path = ''
as $$
  select coalesce(u.id, s.user_id), p.name, u.id is not null, s.kind, s.until, s.note
    from (select id from auth.users where private.base_email(email) = private.base_email(p_email)) u
    full join (select * from private.sanctions
                where email_hash = public.hash_signup_email(private.base_email(p_email))) s
      on s.user_id = u.id
    left join public.profiles p on p.id = u.id
$$;

revoke all on all functions in schema mod from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Sign-ups nobody confirmed
-- ---------------------------------------------------------------------------
create or replace function private.purge_unconfirmed_signups()
  returns integer
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from auth.users u
   where u.email_confirmed_at is null
     and u.phone_confirmed_at is null
     and u.last_sign_in_at is null
     and not u.is_sso_user
     and not u.is_anonymous
     and u.created_at is not null
     and greatest(u.created_at, u.confirmation_sent_at, u.recovery_sent_at, u.last_sign_in_at)
         < now() - interval '24 hours'
     and not exists (select 1 from public.profiles p where p.id = u.id)
     and not exists (select 1 from public.signup_email_exceptions e where e.email = lower(u.email));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.purge_unconfirmed_signups() from public, anon, authenticated;

do $$
begin
  create extension if not exists pg_cron;
  -- Scheduling under an existing name replaces that job.
  perform cron.schedule('axis-purge-unconfirmed-signups', '17 * * * *',
                        'select private.purge_unconfirmed_signups()');
exception
  when others then
    raise warning 'pg_cron is not available (%); run select private.purge_unconfirmed_signups() by hand', sqlerrm;
end;
$$;
