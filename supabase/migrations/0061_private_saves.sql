-- Axis — 0061: a save stays between the person and their own list, and profile
-- photos follow profile visibility.
--
-- SAVES. The seller sees that someone saved the listing. actor_id is
-- left null, on new rows and on the ones already there. Version 1.0 renders a
-- row without an actor as "Someone saved your listing", so nothing changes there
-- but the name. With no saver to tell apart, one unread notification per listing
-- is enough; the running count is my_listing_save_counts() (0006).
--
-- PROFILE PHOTOS. A reader can sign or list the current photo of a visible
-- profile (profiles_select_public, so not across a block), or
-- when it is in the reader's own folder. The own-folder half is what lets a photo
-- be uploaded before the profile exists, and old ones be cleaned up.
--
-- Idempotent. Apply after 0060.

-- ---------------------------------------------------------------------------
-- Saves
-- ---------------------------------------------------------------------------
create or replace function public.notify_on_saved_listing()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_owner uuid;
begin
  select seller_id into v_owner from public.listings where id = new.listing_id;
  if v_owner is null or v_owner = new.user_id then
    return new;
  end if;
  if exists (
    select 1 from public.blocks
    where (blocker_id = v_owner and blocked_id = new.user_id)
       or (blocker_id = new.user_id and blocked_id = v_owner)
  ) then
    return new;
  end if;
  insert into public.notifications (user_id, type, listing_id)
  values (v_owner, 'listing_saved', new.listing_id)
  on conflict (user_id, listing_id) where type = 'listing_saved' and not read
  do nothing;
  return new;
end;
$$;
revoke all on function public.notify_on_saved_listing() from public, anon, authenticated;

update public.notifications set actor_id = null
 where type = 'listing_saved' and actor_id is not null;

-- Retain the history and keep the newest unread alert for each listing.
with ranked as (
  select id, row_number() over (partition by user_id, listing_id order by created_at desc, id) as position
  from public.notifications where type = 'listing_saved' and not read and listing_id is not null
)
update public.notifications n set read = true
from ranked r where n.id = r.id and r.position > 1;

create unique index if not exists notifications_one_unread_save
  on public.notifications (user_id, listing_id) where type = 'listing_saved' and not read;

alter table public.notifications drop constraint if exists notifications_save_is_private;
alter table public.notifications add constraint notifications_save_is_private
  check (type <> 'listing_saved' or actor_id is null);

-- ---------------------------------------------------------------------------
-- Profile photos. The subquery runs under the reader's own row level security,
-- which is what makes it follow profile visibility.
-- ---------------------------------------------------------------------------
-- Equality lookups only. A hash index has a fixed-size key even for older URLs.
create index if not exists profiles_avatar_url_hash_idx
  on public.profiles using hash (avatar_url) where avatar_url is not null;
drop index if exists public.profiles_avatar_url_idx;

drop policy if exists "avatars_select_authenticated" on storage.objects;
drop policy if exists "avatars_select_visible_profile" on storage.objects;
create policy "avatars_select_visible_profile"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'avatars'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (select 1 from public.profiles p where p.avatar_url = objects.name)
    )
  );
