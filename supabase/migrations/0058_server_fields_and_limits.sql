-- Axis — 0058: the server owns dates, counters and states, and bounds what is
-- written.
--
-- The app only ever sends the ones a person fills in; the rest (created_at,
-- views, status, read_at, a report's status) are the server's to decide, so
-- INSERT and UPDATE are narrowed to the columns the app really writes. This is
-- the column-grant pattern 0008 introduced for messages.read_at.
--
-- The other half is size and shape: text lengths, prices, photo counts, where
-- a photo may live, and how many listings and new conversations one person can
-- start in a rolling day.
--
-- WHY TRIGGERS AND NOT CHECK CONSTRAINTS
--
-- A CHECK, even one added NOT VALID, is tested on every later UPDATE of the
-- row. A listing written before this migration with an over-long description
-- could then no longer be marked sold, and an old long message could no longer
-- be marked read. The triggers below test a field on insert, and on update only
-- when that field changes, so existing rows keep working as they are. They also
-- raise a sentence the app can show, which a constraint name is not.
--
-- PHOTO ADDRESSES
--
-- A listing photo must be a file in that listing's own folder of the
-- listing-images bucket. private.settings.storage_base holds this project's API
-- URL (https://<ref>.supabase.co, no trailing slash) and is compared exactly.
-- While it is unset the folder and file name are still checked, on any host, so
-- a fresh local stack works without setup. Set it on a hosted project:
--
--   insert into private.settings (key, value)
--   values ('storage_base', 'https://<ref>.supabase.co')
--   on conflict (key) do update set value = excluded.value;
--
-- Change it in the same step if the project ever moves to a custom domain.
--
-- Idempotent. Apply after 0057.

-- ---------------------------------------------------------------------------
-- Settings. private is not an exposed schema, and no client role can read it.
-- ---------------------------------------------------------------------------
create table if not exists private.settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);

comment on table private.settings is
  'Server-side settings read by triggers. Edit from the SQL editor; no client role has access.';

revoke all on private.settings from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Column grants. Revoking a table-level privilege also clears any column-level
-- grant of it, so re-running this block always ends in the same state.
-- ---------------------------------------------------------------------------
revoke insert, update on public.listings from anon, authenticated;
grant insert (id, seller_id, title, description, price, is_free, is_trade,
              condition, category, pickup, image_urls, thumb_urls)
  on public.listings to authenticated;
grant update (title, description, price, is_free, is_trade,
              condition, category, pickup, image_urls, thumb_urls, status)
  on public.listings to authenticated;

-- id is in the UPDATE list because the app upserts, and ON CONFLICT DO UPDATE
-- assigns every column that was sent. The policy still pins it to the caller.
revoke insert, update on public.profiles from anon, authenticated;
grant insert (id, name, initials, program, year, location, bio, avatar_url, avatar_color),
      update (id, name, initials, program, year, location, bio, avatar_url, avatar_color)
  on public.profiles to authenticated;

-- A sent message belongs to both people, so neither can remove it. Hiding a
-- conversation (0052) is how one side tidies their own inbox.
revoke insert, delete on public.messages from anon, authenticated;
drop policy if exists "messages_delete_sender" on public.messages;
-- reply_to_id is 0056's; its own trigger checks which message it may name.
grant insert (id, listing_id, sender_id, receiver_id, body, reply_to_id)
  on public.messages to authenticated;

revoke insert on public.reports from anon, authenticated;
grant insert (id, reporter_id, target_type, target_user_id, target_listing_id, reason)
  on public.reports to authenticated;

revoke insert on public.listing_edit_requests from anon, authenticated;
grant insert (id, listing_id, requester_id, proposed_title, proposed_category,
              proposed_condition, proposed_image_urls, proposed_thumb_urls)
  on public.listing_edit_requests to authenticated;

revoke insert on public.saved_listings from anon, authenticated;
grant insert (user_id, listing_id) on public.saved_listings to authenticated;

revoke insert on public.blocks from anon, authenticated;
grant insert (blocker_id, blocked_id) on public.blocks to authenticated;

revoke insert on public.follows from anon, authenticated;
grant insert (follower_id, followee_id) on public.follows to authenticated;

-- ---------------------------------------------------------------------------
-- Existing rows. Only impossible values are touched: a date in the future (it
-- would sort first forever) and a price outside the new range. The edit
-- notification is held back, since nobody edited anything.
-- ---------------------------------------------------------------------------
alter table public.listings disable trigger trg_notify_on_listing_edit;
update public.listings set created_at = now() where created_at > now();
update public.listings set price = 0
 where price < 0 or price > 100000 or (is_free and price <> 0);
alter table public.listings enable trigger trg_notify_on_listing_edit;
update public.messages set created_at = now() where created_at > now();
update public.profiles set created_at = now() where created_at > now();

-- ---------------------------------------------------------------------------
-- Listings.
-- ---------------------------------------------------------------------------

-- One row per listing a person creates, kept for a day. Counting public.listings
-- instead would forget every listing that was deleted again.
create table if not exists private.listing_posts (
  seller_id uuid not null references public.profiles (id) on delete cascade,
  posted_at timestamptz not null default now()
);
create index if not exists listing_posts_seller_idx
  on private.listing_posts (seller_id, posted_at);
revoke all on private.listing_posts from public, anon, authenticated;

-- EXCEPT ALL preserves separate posts with the same timestamp, including batches.
insert into private.listing_posts (seller_id, posted_at)
select seller_id, created_at from public.listings where created_at > now() - interval '24 hours'
except all
select seller_id, posted_at from private.listing_posts where posted_at > now() - interval '24 hours';

-- Keep the first outbound contact even if the recipient closes their account.
create table if not exists private.conversation_starts (
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null,
  started_at timestamptz not null,
  primary key (sender_id, receiver_id)
);
revoke all on private.conversation_starts from public, anon, authenticated;

insert into private.conversation_starts (sender_id, receiver_id, started_at)
select m.sender_id, m.receiver_id, min(m.created_at)
from public.messages m
where m.created_at > now() - interval '24 hours'
  and not exists (
    select 1 from public.messages p
    where (p.created_at, p.id) < (m.created_at, m.id)
      and ((p.sender_id = m.sender_id and p.receiver_id = m.receiver_id)
        or (p.sender_id = m.receiver_id and p.receiver_id = m.sender_id)))
group by m.sender_id, m.receiver_id
on conflict do nothing;

create or replace function private.assert_listing_photos(
  p_urls text[], p_seller uuid, p_listing uuid
) returns void
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  v_base   text;
  v_folder text := '/storage/v1/object/public/listing-images/' || p_seller || '/' || p_listing || '/';
  v_file   text := '[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$';
  v_url    text;
begin
  select value into v_base from private.settings where key = 'storage_base';

  foreach v_url in array coalesce(p_urls, '{}') loop
    if v_url is null
       or (v_base is not null
           and not (starts_with(v_url, v_base || v_folder)
                    and substr(v_url, length(v_base || v_folder) + 1) ~ ('^' || v_file)))
       or (v_base is null and v_url !~ ('^https?://[A-Za-z0-9.:-]{1,255}' || v_folder || v_file))
    then
      raise exception 'Photos must be uploaded through Axis. Please add them again.'
        using errcode = 'check_violation';
    end if;
  end loop;
end;
$$;
revoke all on function private.assert_listing_photos(text[], uuid, uuid)
  from public, anon, authenticated;

create or replace function public.enforce_listing_rules()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_insert boolean := tg_op = 'INSERT';
begin
  -- Not the caller's own row: row level security is about to refuse it, and
  -- should do so without this function saying anything first.
  if auth.uid() is not null and new.seller_id is distinct from auth.uid() then
    return new;
  end if;

  if new.is_free then
    new.price := 0;
  end if;

  if (v_insert or new.title is distinct from old.title)
     and length(btrim(new.title)) not between 1 and 200 then
    raise exception 'A title needs between 1 and 200 characters.' using errcode = 'check_violation';
  end if;
  if (v_insert or new.description is distinct from old.description)
     and length(new.description) > 5000 then
    raise exception 'A description can be up to 5,000 characters.' using errcode = 'check_violation';
  end if;
  if (v_insert or new.pickup is distinct from old.pickup) and length(new.pickup) > 200 then
    raise exception 'A pickup spot can be up to 200 characters.' using errcode = 'check_violation';
  end if;
  if (v_insert or new.category is distinct from old.category) and length(new.category) > 60 then
    raise exception 'That category isn''t available.' using errcode = 'check_violation';
  end if;
  -- NaN sorts above every number, so the upper bound refuses it too.
  if (v_insert or new.price is distinct from old.price)
     and (new.price < 0 or new.price > 100000) then
    raise exception 'A price can be between $0 and $100,000.' using errcode = 'check_violation';
  end if;

  if v_insert or new.image_urls is distinct from old.image_urls
     or new.thumb_urls is distinct from old.thumb_urls then
    if cardinality(new.image_urls) > 8 or cardinality(new.thumb_urls) > 8 then
      raise exception 'A listing can have up to 8 photos.' using errcode = 'check_violation';
    end if;
    -- Only addresses this write introduces, so a listing whose photos predate
    -- this check can still have one removed.
    perform private.assert_listing_photos(
      array(
        select unnest(new.image_urls || new.thumb_urls)
        except
        select unnest(case when v_insert then '{}'::text[] else old.image_urls || old.thumb_urls end)
      ),
      new.seller_id, new.id);
  end if;

  if v_insert then
    -- One insert at a time per seller, or parallel requests would each count
    -- the same total and all pass.
    perform pg_advisory_xact_lock(hashtextextended('axis:listing:' || new.seller_id, 0));
    delete from private.listing_posts
     where seller_id = new.seller_id and posted_at <= now() - interval '1 day';
    if (select count(*) from private.listing_posts where seller_id = new.seller_id) >= 30 then
      raise exception 'You have posted a lot of listings today. Try again tomorrow.';
    end if;
    -- An unknown seller is left to the foreign key on listings to report.
    insert into private.listing_posts (seller_id, posted_at)
    select p.id, new.created_at from public.profiles p where p.id = new.seller_id;
  end if;

  return new;
end;
$$;
revoke all on function public.enforce_listing_rules() from public, anon, authenticated;

drop trigger if exists trg_listings_rules on public.listings;
create trigger trg_listings_rules
  before insert or update of title, description, pickup, category, price, is_free, image_urls, thumb_urls
  on public.listings
  for each row execute function public.enforce_listing_rules();

-- ---------------------------------------------------------------------------
-- Profiles. avatar_url holds an object path (0039), so it can only name a file
-- in the person's own folder.
-- ---------------------------------------------------------------------------
create or replace function public.enforce_profile_rules()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_old public.profiles;
begin
  -- Saving a profile is an upsert, which arrives here as an INSERT even when the
  -- row exists. Compare with the stored row either way, so a field that did not
  -- change is never held to a limit it predates.
  select * into v_old from public.profiles where id = new.id;

  if new.name is distinct from v_old.name
     and length(btrim(new.name)) not between 1 and 80 then
    raise exception 'A name needs between 1 and 80 characters.' using errcode = 'check_violation';
  end if;
  if new.bio is distinct from v_old.bio and length(new.bio) > 1000 then
    raise exception 'A bio can be up to 1,000 characters.' using errcode = 'check_violation';
  end if;
  if new.program is distinct from v_old.program and length(new.program) > 120 then
    raise exception 'A program can be up to 120 characters.' using errcode = 'check_violation';
  end if;
  if new.location is distinct from v_old.location and length(new.location) > 120 then
    raise exception 'A location can be up to 120 characters.' using errcode = 'check_violation';
  end if;
  if new.year is distinct from v_old.year and new.year not between 1 and 10 then
    raise exception 'That year of study isn''t valid.' using errcode = 'check_violation';
  end if;
  if new.initials is distinct from v_old.initials and length(new.initials) > 8
     or new.avatar_color is distinct from v_old.avatar_color and length(new.avatar_color) > 32 then
    raise exception 'That profile couldn''t be saved. Please try again.' using errcode = 'check_violation';
  end if;
  if new.avatar_url is distinct from v_old.avatar_url
     and new.avatar_url !~ ('^' || new.id || '/[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$') then
    raise exception 'Photos must be uploaded through Axis. Please add it again.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_profile_rules() from public, anon, authenticated;

drop trigger if exists trg_profiles_rules on public.profiles;
create trigger trg_profiles_rules
  before insert or update on public.profiles
  for each row execute function public.enforce_profile_rules();

-- ---------------------------------------------------------------------------
-- Messages: 0036's limits, plus length, the listing a message may name, and how
-- many new people someone can write to in a day. Same function and trigger name
-- as 0036, so nothing else has to change.
-- ---------------------------------------------------------------------------
create or replace function public.enforce_message_rate_limit()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if auth.uid() is not null and new.sender_id is distinct from auth.uid() then
    return new;   -- not the caller's own row; row level security refuses it
  end if;

  if length(btrim(new.body)) = 0 then
    raise exception 'Write a message first.' using errcode = 'check_violation';
  end if;
  if length(new.body) > 4000 then
    raise exception 'A message can be up to 4,000 characters.' using errcode = 'check_violation';
  end if;

  -- foreign_key_violation is what a message naming a deleted listing already
  -- raised, and to the sender this is the same situation.
  if new.listing_id is not null and not exists (
    select 1 from public.listings l
     where l.id = new.listing_id and l.seller_id in (new.sender_id, new.receiver_id)
  ) then
    raise exception 'This listing is no longer available.' using errcode = 'foreign_key_violation';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('axis:message:' || new.sender_id, 0));

  if (select count(*) from public.messages
       where sender_id = new.sender_id
         and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'You are sending messages too quickly. Wait a moment and try again.';
  end if;

  if (select count(*) from public.messages
       where sender_id = new.sender_id
         and created_at > now() - interval '1 hour') >= 300 then
    raise exception 'You have sent too many messages in the past hour. Try again later.';
  end if;

  -- Counts only conversations the sender started: answering people who wrote
  -- first, or carrying on an older conversation, is never held against them.
  if not exists (
    select 1 from public.messages m
     where (m.sender_id = new.sender_id and m.receiver_id = new.receiver_id)
        or (m.sender_id = new.receiver_id and m.receiver_id = new.sender_id)
  ) then
    delete from private.conversation_starts
     where sender_id = new.sender_id and started_at <= now() - interval '24 hours';
    if (select count(*) from private.conversation_starts where sender_id = new.sender_id) >= 30 then
      raise exception 'You have messaged a lot of new people today. Try again tomorrow.';
    end if;
    insert into private.conversation_starts (sender_id, receiver_id, started_at)
    select new.sender_id, new.receiver_id, new.created_at
     where exists (select 1 from public.profiles where id = new.sender_id)
    on conflict do nothing;
  end if;

  return new;
end;
$$;
revoke all on function public.enforce_message_rate_limit() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Read state and hidden conversations. The app sends its own clock with these;
-- the server's is the one that is stored, and a read message stays read.
-- ---------------------------------------------------------------------------
create or replace function public.stamp_message_read()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  new.read_at := coalesce(old.read_at, case when new.read_at is not null then now() end);
  return new;
end;
$$;
revoke all on function public.stamp_message_read() from public, anon, authenticated;

drop trigger if exists trg_messages_stamp_read on public.messages;
create trigger trg_messages_stamp_read
  before update of read_at on public.messages
  for each row execute function public.stamp_message_read();

create or replace function public.stamp_notification_read()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  new.read_at := case when new.read then coalesce(old.read_at, now()) end;
  return new;
end;
$$;
revoke all on function public.stamp_notification_read() from public, anon, authenticated;

drop trigger if exists trg_notifications_stamp_read on public.notifications;
create trigger trg_notifications_stamp_read
  before update of read, read_at on public.notifications
  for each row execute function public.stamp_notification_read();

create or replace function public.stamp_conversation_hide()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  new.hidden_at := now();
  return new;
end;
$$;
revoke all on function public.stamp_conversation_hide() from public, anon, authenticated;

drop trigger if exists trg_conversation_hides_stamp on public.conversation_hides;
create trigger trg_conversation_hides_stamp
  before insert or update on public.conversation_hides
  for each row execute function public.stamp_conversation_hide();

-- ---------------------------------------------------------------------------
-- A save needs a listing the saver can see. The subquery runs under the saver's
-- own row level security, so this follows listings_select_public by itself.
-- ---------------------------------------------------------------------------
drop policy if exists "saved_insert_own" on public.saved_listings;
create policy "saved_insert_own"
  on public.saved_listings for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.listings l where l.id = listing_id)
  );
