-- Axis — 0063: categories that are no longer offered.
--
-- private.settings.hidden_categories is a comma-separated list. A new listing
-- cannot use a category on it, and neither can an edited one: changing anything
-- about a listing that still has one means picking another category as well.
-- Listings already posted stay up as they are, and can be marked sold, relisted
-- or deleted. Capitals and surrounding spaces are ignored.
--
-- To change the list, no release needed for the server side:
--
--   update private.settings set value = 'Tickets, Other', updated_at = now()
--    where key = 'hidden_categories';
--
-- An empty value offers everything. Running this file again keeps the current
-- list. The app's own list is src/constants/categories.ts.
--
-- Idempotent. Apply after 0062.

insert into private.settings (key, value)
values ('hidden_categories', 'Tickets')
on conflict (key) do nothing;

create or replace function public.enforce_listing_category()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  -- Not the caller's own row: row level security answers that one.
  if auth.uid() is not null and new.seller_id is distinct from auth.uid() then
    return new;
  end if;
  if tg_op = 'UPDATE' and cardinality(private.listing_changes(old, new)) = 0 then
    return new;
  end if;

  if exists (
    select 1
      from private.settings s, unnest(string_to_array(s.value, ',')) hidden
     where s.key = 'hidden_categories'
       and btrim(hidden) <> ''
       and lower(btrim(hidden)) = lower(private.squash(new.category))
  ) then
    raise exception 'The category "%" isn''t available any more. Please choose another one.',
      private.squash(new.category)
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_listing_category() from public, anon, authenticated;

drop trigger if exists trg_listings_category on public.listings;
create trigger trg_listings_category
  before insert or update of title, description, pickup, category, condition, price, is_free, is_trade, image_urls, thumb_urls
  on public.listings
  for each row execute function public.enforce_listing_category();
