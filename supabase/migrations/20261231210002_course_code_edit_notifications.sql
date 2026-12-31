-- Deploy the server-safety migrations through 0063 before ranked search.
-- The guarded branch lets a standalone search stack use the legacy editing
-- path. The release stack enables this integration on its first migration run.
do $integration$
begin
  if to_regprocedure('private.listing_changes(public.listings, public.listings)') is null then
    return;
  end if;

  create or replace function private.listing_changes(o public.listings, n public.listings)
    returns text[]
    language sql
    immutable
    set search_path = ''
  as $$
    select array_remove(array[
      case when private.squash(n.title)       is distinct from private.squash(o.title)       then 'title' end,
      case when n.image_urls is distinct from o.image_urls
             or n.thumb_urls is distinct from o.thumb_urls then 'photos' end,
      case when n.category                    is distinct from o.category                    then 'category' end,
      case when n.condition                   is distinct from o.condition                   then 'condition' end,
      case when n.price is distinct from o.price
             or n.is_free is distinct from o.is_free
             or n.is_trade is distinct from o.is_trade                                       then 'price' end,
      case when private.squash(n.description) is distinct from private.squash(o.description) then 'description' end,
      case when private.squash(n.pickup)      is distinct from private.squash(o.pickup)      then 'pickup' end,
      case when n.course_code is distinct from o.course_code then 'course_code' end
    ], null)
  $$;

  drop trigger if exists trg_note_listing_edit on public.listings;
  create trigger trg_note_listing_edit
    before update of title, image_urls, thumb_urls, category, condition, price, is_free, is_trade, description, pickup, course_code
    on public.listings
    for each row execute function public.note_listing_edit();

  drop trigger if exists trg_listings_sanctioned_update on public.listings;
  create trigger trg_listings_sanctioned_update
    before update of title, description, price, is_free, is_trade, condition, category, pickup,
                     image_urls, thumb_urls, status, course_code
    on public.listings
    for each statement execute function private.refuse_sanctioned();

  if to_regprocedure('public.enforce_listing_category()') is not null then
    drop trigger if exists trg_listings_category on public.listings;
    create trigger trg_listings_category
      before insert or update of title, description, pickup, category, condition, price, is_free,
                                 is_trade, image_urls, thumb_urls, course_code
      on public.listings
      for each row execute function public.enforce_listing_category();
  end if;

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
                                        'price', 'description', 'pickup', 'course_code']) c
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
end;
$integration$;
