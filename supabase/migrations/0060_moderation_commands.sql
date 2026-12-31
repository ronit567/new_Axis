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
--   select * from mod.photo_status();
--
-- The schema is not exposed by the API and no API role can use it.
--
-- WHERE A SUSPENSION LIVES. private.sanctions has no foreign key to the account
-- and holds a hash of the address, so it applies to the address after an account
-- is deleted. A suspension carries an end date and stops applying by itself.
-- While one applies the person can still read, tidy up, block people and delete
-- their account, but cannot post, edit, message, react, save, follow, report or upload,
-- and nobody else sees their listings. Their phones get no alerts. That is checked
-- on every write, and again as each alert is sent, rather than read from the
-- access token, so it does not wait for a token to expire.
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

-- The rule for anything that runs on the server. Not granted to any API role.
create or replace function private.is_sanctioned(p_user uuid)
  returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.sanctions
                  where user_id = p_user and (until is null or until > now()))
$$;

-- What the person is told, or null when nothing applies.
create or replace function private.sanction_message(p_user uuid)
  returns text
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select case kind
    when 'banned' then 'Your account can no longer be used on Axis. Questions? Email axis.app@outlook.com.'
    else 'Your account is suspended until '
      || to_char(until at time zone 'America/Toronto', 'FMMon FMDD, YYYY')
      || '. Questions? Email axis.app@outlook.com.' end
    from private.sanctions
   where user_id = p_user and (until is null or until > now());
$$;
revoke all on function private.is_sanctioned(uuid), private.sanction_message(uuid)
  from public, anon, authenticated, service_role;

-- A trigger rather than a policy, so the person is told why instead of seeing a
-- row level security error.
create or replace function private.refuse_sanctioned()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_message text := private.sanction_message(auth.uid());
begin
  if v_message is not null then
    raise exception '%', v_message;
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

-- Phones (0057). On the tables rather than in the functions, so it covers
-- registering, confirming and every version of the send queue, including ones
-- added later. Signing out and detaching a phone stay possible.
create or replace function private.refuse_sanctioned_phone()
  returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_message text := private.sanction_message(new.user_id);
begin
  if v_message is not null then
    raise exception '%', v_message;
  end if;
  return new;
end;
$$;

-- An alert is checked as it is handed out, so one queued before the decision, or
-- a phone registered at the same moment, still gets nothing.
create or replace function private.cancel_sanctioned_push()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.is_sanctioned(new.recipient_id) then
    new.status := 'cancelled';
    new.attempts := old.attempts;
    new.lease_token := null;
    new.lease_expires_at := null;
    new.last_error := 'recipient_unavailable';
  end if;
  return new;
end;
$$;
revoke all on function private.refuse_sanctioned_phone(), private.cancel_sanctioned_push()
  from public, anon, authenticated;

drop trigger if exists axis_sanctioned_phone on public.push_installations;
create trigger axis_sanctioned_phone
  before insert or update on public.push_installations
  for each row when (new.user_id is not null and new.disabled_at is null)
  execute function private.refuse_sanctioned_phone();
drop trigger if exists axis_sanctioned_push on public.push_outbox;
create trigger axis_sanctioned_push
  before update of status on public.push_outbox
  for each row when (new.status = 'sending')
  execute function private.cancel_sanctioned_push();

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
begin
  -- Outranks every rule: the App Review accounts get deleted and re-created
  -- between review cycles.
  if exists (select 1 from public.signup_email_exceptions e where e.email = v_email) then
    return null;
  end if;

  -- One answer for all three. Anyone can type someone else's address here, so it
  -- must not say whether that person was suspended, banned or left.
  if exists (
    select 1 from private.sanctions s
     where s.email_hash = public.hash_signup_email(v_base)
       and (s.until is null or s.until > now())
  ) or exists (
    select 1 from public.deleted_account_cooldowns c
     where c.email_hash in (public.hash_signup_email(v_email), public.hash_signup_email(v_base))
       and c.deleted_at + public.signup_cooldown_window() > now()
  ) then
    return 'This email can''t be used to join Axis right now. Questions? Email axis.app@outlook.com.';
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
-- the base address, and both leave the photos to the photo worker. The older one
-- goes ahead even when that worker is not configured: 1.0 has no way to explain a
-- refusal, and the photos stay queued.
create or replace function public.delete_own_account()
  returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  user_email text;
begin
  if uid is null then
    raise exception 'delete_own_account: not signed in';
  end if;

  -- Read the address before the delete removes it. Hashed immediately; the
  -- plaintext never leaves this function.
  select email into user_email from auth.users where id = uid for update;
  if not found then return; end if;

  if user_email is not null then
    delete from public.deleted_account_cooldowns
    where deleted_at < now() - public.signup_cooldown_window();

    -- Re-deleting a re-created account restarts the window, hence the upsert.
    insert into public.deleted_account_cooldowns (email_hash, deleted_at)
    values (public.hash_signup_email(private.base_email(user_email)), now())
    on conflict (email_hash) do update set deleted_at = excluded.deleted_at;
  end if;

  insert into private.account_photo_cleanup (user_id) values (uid) on conflict do nothing;
  delete from auth.users where id = uid;
  perform private.request_photo_cleanup();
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

-- A listing a moderator removed no longer keeps its photos (0059).
create or replace function private.photo_in_use(p_bucket text, p_name text)
  returns boolean language sql stable security definer set search_path = '' as $$
  select case p_bucket
    when 'avatars' then exists (
      select 1 from public.profiles p
       where p.id = private.as_uuid(split_part(p_name, '/', 1)) and p.avatar_url = p_name)
    when 'listing-images' then exists (
      select 1 from public.listings l
       where l.id = private.as_uuid(split_part(p_name, '/', 2)) and l.removed_at is null
         and (private.photo_is_proposed(p_name) or exists (
           select 1 from unnest(l.image_urls || l.thumb_urls) url
            where substring(url from '/listing-images/([^?#]+)') = p_name)))
    else false end
$$;

-- Hides the listing from everyone, its seller included, and queues its photos for
-- removal. Until a photo is removed its own address still opens, so the answer
-- says how many are waiting and why. There is no undo: the seller can post again.
create or replace function mod.remove_listing(
  p_listing uuid, p_by text, p_note text, p_report uuid default null
) returns text
  language plpgsql
  set search_path = ''
as $$
declare
  l        public.listings;
  v_photos integer;
  v_held   integer;
  v_asked  boolean := true;
begin
  perform mod.assert_report(p_report);
  update public.listings set removed_at = coalesce(removed_at, now())
   where id = p_listing returning * into l;
  if l.id is null then
    raise exception 'no listing with id %', p_listing;
  end if;

  with photos as (
    select o.id from storage.objects o
     where o.bucket_id = 'listing-images'
       and o.path_tokens[1] = l.seller_id::text
       and o.path_tokens[2] = l.id::text
  ), queued as (
    insert into private.deferred_photo_deletes (object_id) select id from photos on conflict do nothing
  )
  select count(*), count(*) filter (where private.photo_is_held(id)) into v_photos, v_held from photos;

  if v_photos > v_held then v_asked := private.request_photo_cleanup(); end if;
  if v_held > 0 then v_asked := private.request_report_worker() and v_asked; end if;

  insert into mod.actions (by_whom, action, user_id, listing_id, report_id, note, details)
  values (p_by, 'remove_listing', l.seller_id, l.id, p_report, p_note,
          jsonb_build_object('title', l.title, 'category', l.category, 'price', l.price,
                             'photos_queued', v_photos, 'photos_held', v_held));
  return format('Removed "%s". %s photo file(s) queued for removal', left(l.title, 60), v_photos)
    || case when v_held > 0 then format(', %s after a report copy is made', v_held) else '' end
    || case when v_asked then '.'
            else '. The photo worker is NOT configured, so they are still online. See mod.photo_status().' end;
end;
$$;

-- The state of photo work, in one row. Everything should be 0 or true within an
-- hour of a report, a removal or a deletion.
create or replace function mod.photo_status()
  returns table (
    held_for_copy bigint,        -- originals kept until a report has its copy
    held_stalled bigint,         -- of those, tried three times or more
    held_since timestamptz,      -- filing date of the oldest report still waiting
    to_remove bigint,            -- free to go, not removed yet
    to_remove_stalled bigint,    -- of those, waiting for more than an hour
    reports_without_copy bigint, -- open reports whose copy was never saved
    reports_not_listed bigint,   -- photo list not worked out yet; retried hourly
    report_worker_ready boolean,
    photo_worker_ready boolean)
  language sql
  stable
  set search_path = ''
as $$
  with held as (
    select j.object_id, j.attempts, r.created_at
      from private.pending_report_photos j join public.reports r on r.id = j.report_id
  ), going as (
    select o.id, coalesce(d.queued_at, q.queued_at) as queued_at
      from public.pending_account_photos p
      join storage.objects o on o.bucket_id = p.bucket_id and o.name = p.name
      left join private.deferred_photo_deletes d on d.object_id = o.id
      left join private.account_photo_cleanup q on q.user_id::text = o.path_tokens[1]
  ), ready as (
    select array_agg(name) as names from vault.decrypted_secrets where nullif(decrypted_secret, '') is not null
  )
  select (select count(distinct object_id) from held),
         (select count(distinct object_id) from held where attempts >= 3),
         (select min(created_at) from held),
         (select count(*) from going),
         (select count(*) from going where queued_at < now() - interval '1 hour'),
         (select count(*) from public.reports r where r.status in ('open', 'reviewing')
             and not exists (select 1 from private.report_evidence e where e.report_id = r.id)),
         (select count(*) from private.report_evidence where photos_listed_at is null),
         coalesce(ready.names @> array['report_alert_url', 'report_alert_secret'], false),
         coalesce(ready.names @> array['photo_cleanup_url', 'photo_cleanup_secret'], false)
    from ready
$$;

-- For a copy that keeps failing: give up on it so that the original can go. The
-- report then shows 'photos unavailable'. The copies already made stay.
create or replace function mod.skip_photo_copies(p_report uuid, p_by text, p_note text)
  returns text
  language plpgsql
  set search_path = ''
as $$
declare
  v_skipped integer;
begin
  perform mod.assert_report(p_report);
  delete from private.report_photos j using private.pending_report_photos p
   where p.report_id = p_report and j.report_id = p.report_id and j.object_id = p.object_id;
  get diagnostics v_skipped = row_count;
  -- What is left is held only because the list was never worked out.
  v_skipped := v_skipped + (select count(*) from private.pending_report_photos where report_id = p_report);
  update private.report_evidence
     set photos_listed_at = now(),
         photos_expected = (select count(*) from public.report_evidence_photos(p_report))
   where report_id = p_report and photos_listed_at is null;
  if v_skipped = 0 then
    raise exception 'no photo copies are waiting for report %', p_report;
  end if;
  insert into mod.actions (by_whom, action, report_id, note, details)
  values (p_by, 'skip_photo_copies', p_report, p_note, jsonb_build_object('photos', v_skipped));
  perform private.request_photo_cleanup();
  return format('Gave up on %s photo copy(ies).', v_skipped);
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
