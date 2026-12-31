-- Axis — 0062: edits go live at once, and the people involved are told.
--
-- 0021 held back a change to the title, photos, category or condition of a
-- listing someone had saved or messaged about, until it was reviewed. The aim
-- was that a buyer never finds a different item from the one they agreed on.
-- This keeps the aim and drops the wait: the edit is live at once, the listing
-- says it was edited, and everyone who saved it or is talking about it gets a
-- notification saying what changed.
--
--   * listings.edited_at is set by the server when a listing that others have
--     shown interest in changes in its title, photos, category, condition, price,
--     description or pickup spot. Differences in spacing alone do not count, and
--     neither does an edit nobody was waiting on.
--   * notifications.changes lists what changed. There is at most one unread
--     'listing_edited' notification per person and listing; a second edit adds to
--     it. Nobody is told across a block, or about a listing that is not for sale.
--
-- VERSION 1.0 still has the review flow. is_listing_engaged() now answers false,
-- so it saves directly like the new version does. If it files a request anyway,
-- the request is applied in the same transaction and stored as approved. Requests
-- still waiting when this runs are applied here, oldest first; one the current
-- limits refuse is marked rejected.
--
-- listing_edit_requests stays for as long as version 1.0 is in use.
--
-- Idempotent. Apply after 0061.

alter table public.listings      add column if not exists edited_at timestamptz;
alter table public.notifications add column if not exists changes   text[];

comment on column public.listings.edited_at is
  'When this listing last changed in a way that matters to someone who had saved it or messaged about it. Set by note_listing_edit().';

-- Guests see it too. Keep in step with GUEST_LISTING_COLUMNS in
-- src/repositories/mappers.ts, as in 0053.
grant select (edited_at) on public.listings to anon;

-- ---------------------------------------------------------------------------
-- No more review
-- ---------------------------------------------------------------------------
drop trigger if exists trg_guard_engaged_listing_edit on public.listings;
drop function if exists public.guard_engaged_listing_edit();

create or replace function public.is_listing_engaged(p_listing_id uuid)
  returns boolean
  language sql
  immutable
  set search_path = ''
as $$ select false $$;
comment on function public.is_listing_engaged(uuid) is
  'Version 1.0 asks this before deciding whether an edit needs review. None does since 0062. Drop it once 1.0 is no longer in use.';
revoke all on function public.is_listing_engaged(uuid) from public, anon;
grant execute on function public.is_listing_engaged(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- What changed, and who cares
-- ---------------------------------------------------------------------------
-- Text without its spacing differences.
create or replace function private.squash(p_text text)
  returns text
  language sql
  immutable
  set search_path = ''
as $$ select btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')) $$;

create or replace function private.listing_changes(o public.listings, n public.listings)
  returns text[]
  language sql
  immutable
  set search_path = ''
as $$
  select array_remove(array[
    case when private.squash(n.title)       is distinct from private.squash(o.title)       then 'title' end,
    -- The grid shows thumb_urls, so changing only those is a photo change too.
    case when n.image_urls is distinct from o.image_urls
           or n.thumb_urls is distinct from o.thumb_urls                                   then 'photos' end,
    case when n.category                    is distinct from o.category                    then 'category' end,
    case when n.condition                   is distinct from o.condition                   then 'condition' end,
    case when n.price is distinct from o.price
           or n.is_free is distinct from o.is_free
           or n.is_trade is distinct from o.is_trade                                       then 'price' end,
    case when private.squash(n.description) is distinct from private.squash(o.description) then 'description' end,
    case when private.squash(n.pickup)      is distinct from private.squash(o.pickup)      then 'pickup' end
  ], null)
$$;

-- Everyone who saved a listing or is in a conversation about it.
create or replace function private.interested_in(p_listing uuid, p_seller uuid)
  returns table (user_id uuid)
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select sl.user_id from public.saved_listings sl
   where sl.listing_id = p_listing and sl.user_id <> p_seller
  union
  select case when m.sender_id = p_seller then m.receiver_id else m.sender_id end
    from public.messages m
   where m.listing_id = p_listing and p_seller in (m.sender_id, m.receiver_id)
$$;

revoke all on function private.squash(text), private.interested_in(uuid, uuid),
                       private.listing_changes(public.listings, public.listings)
  from public, anon, authenticated;

create or replace function public.note_listing_edit()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if cardinality(private.listing_changes(old, new)) > 0
     and exists (select 1 from private.interested_in(new.id, new.seller_id)) then
    new.edited_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.note_listing_edit() from public, anon, authenticated;

-- Sorts after trg_listings_rules, which can still adjust the price.
drop trigger if exists trg_note_listing_edit on public.listings;
create trigger trg_note_listing_edit
  before update of title, image_urls, thumb_urls, category, condition, price, is_free, is_trade, description, pickup
  on public.listings
  for each row execute function public.note_listing_edit();

create or replace function public.notify_on_listing_edit()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_changes text[] := private.listing_changes(old, new);
begin
  if cardinality(v_changes) = 0 or new.status <> 'active' or new.removed_at is not null then
    return new;
  end if;

  -- Still unread: add to it. The order is that of listing_changes, whichever
  -- edit came first.
  update public.notifications n
     set changes = array(
           select c from unnest(array['title', 'photos', 'category', 'condition',
                                      'price', 'description', 'pickup']) c
            where c = any (coalesce(n.changes, '{}') || v_changes))
   where n.type = 'listing_edited' and n.listing_id = new.id and n.read = false
     and not exists (
           select 1 from public.blocks b
            where (b.blocker_id = n.user_id and b.blocked_id = new.seller_id)
               or (b.blocker_id = new.seller_id and b.blocked_id = n.user_id));

  insert into public.notifications (user_id, type, actor_id, listing_id, changes)
  select i.user_id, 'listing_edited', new.seller_id, new.id, v_changes
    from private.interested_in(new.id, new.seller_id) i
   where not exists (
           select 1 from public.notifications n
            where n.user_id = i.user_id and n.type = 'listing_edited'
              and n.listing_id = new.id and n.read = false)
     and not exists (
           select 1 from public.blocks b
            where (b.blocker_id = i.user_id and b.blocked_id = new.seller_id)
               or (b.blocker_id = new.seller_id and b.blocked_id = i.user_id));
  return new;
end;
$$;
revoke all on function public.notify_on_listing_edit() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Requests from version 1.0
-- ---------------------------------------------------------------------------
create or replace function public.apply_listing_edit(p_edit_id uuid)
  returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  r public.listing_edit_requests;
begin
  select * into r from public.listing_edit_requests
   where id = p_edit_id and status = 'pending';
  if not found then
    raise exception 'no pending listing edit request: %', p_edit_id;
  end if;

  update public.listings
     set title      = coalesce(r.proposed_title, title),
         category   = coalesce(r.proposed_category, category),
         condition  = coalesce(r.proposed_condition, condition),
         image_urls = coalesce(r.proposed_image_urls, image_urls),
         -- A replaced photo set takes its own thumbs (0024).
         thumb_urls = case when r.proposed_image_urls is not null
                           then coalesce(r.proposed_thumb_urls, '{}') else thumb_urls end
   where id = r.listing_id and seller_id = r.requester_id;
  if not found then
    raise exception 'The edit no longer matches its listing.';
  end if;

  update public.listing_edit_requests
     set status = 'approved', reviewed_at = now()
   where id = r.id;
end;
$$;
revoke all on function public.apply_listing_edit(uuid) from public, anon, authenticated;
grant execute on function public.apply_listing_edit(uuid) to service_role;

-- AFTER the insert, so the insert policy has already established that this is the
-- seller. An edit the limits refuse takes the request down with it, and the
-- person sees why.
create or replace function public.apply_edit_request_now()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if new.status = 'pending' then
    perform public.apply_listing_edit(new.id);
  end if;
  return null;
end;
$$;
revoke all on function public.apply_edit_request_now() from public, anon, authenticated;

drop trigger if exists trg_apply_edit_request_now on public.listing_edit_requests;
create trigger trg_apply_edit_request_now
  after insert on public.listing_edit_requests
  for each row execute function public.apply_edit_request_now();

create or replace function private.apply_pending_edits()
  returns void language plpgsql set search_path = '' as $$
declare
  r record;
begin
  for r in select id from public.listing_edit_requests where status = 'pending' order by created_at, id loop
    begin
      perform public.apply_listing_edit(r.id);
    exception
      when check_violation or raise_exception then
        -- Only the listing validators can decline an edit. A database error
        -- should roll back the migration so that a retry sees the same request.
        if sqlerrm not in (
          'A title needs between 1 and 200 characters.',
          'That category isn''t available.',
          'A listing can have up to 8 photos.',
          'Photos must be uploaded through Axis. Please add them again.',
          'One of these photos is no longer available. Please add it again.',
          'This listing contains language that isn''t allowed on Axis. Please reword it and try again.'
        ) then
          raise;
        end if;
        raise warning 'edit request % not applied: %', r.id, sqlerrm;
        update public.listing_edit_requests set status = 'rejected', reviewed_at = now() where id = r.id;
    end;
  end loop;
end;
$$;
revoke all on function private.apply_pending_edits() from public, anon, authenticated;
select private.apply_pending_edits();
