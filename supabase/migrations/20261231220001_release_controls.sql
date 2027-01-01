-- Operators edit this one row. Missing configuration is an error for write
-- guards. Only the client treats an unreadable configuration as unavailable.
create table private.release_controls (
  singleton boolean primary key default true check (singleton),
  minimum_version text not null default '1.0.0'
    check (minimum_version ~ '^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$'),
  signup_paused boolean not null default false,
  posting_paused boolean not null default false,
  messaging_paused boolean not null default false,
  paused_categories text[] not null default '{}'
    check (
      array_position(paused_categories, null) is null
      and paused_categories <@ array['textbooks', 'furniture', 'electronics', 'clothing', 'sports', 'other', 'tickets']
    )
);

alter table private.release_controls enable row level security;
revoke all on private.release_controls from public, anon, authenticated, service_role;
insert into private.release_controls default values;

create function private.read_release_controls()
  returns private.release_controls
  language plpgsql
  stable
  set search_path = ''
as $$
declare
  controls private.release_controls;
begin
  select * into strict controls from private.release_controls where singleton;
  return controls;
end;
$$;

revoke all on function private.read_release_controls() from public, anon, authenticated, service_role;

-- Explicit public projection. Adding private columns to the admin table does
-- not publish them to clients.
create function public.get_release_controls()
  returns table (
    minimum_version text,
    signup_paused boolean,
    posting_paused boolean,
    messaging_paused boolean,
    paused_categories text[]
  )
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select c.minimum_version, c.signup_paused, c.posting_paused, c.messaging_paused, c.paused_categories
  from private.read_release_controls() as c;
$$;

revoke all on function public.get_release_controls() from public, anon, authenticated;
grant execute on function public.get_release_controls() to anon, authenticated;

-- The existing GoTrue domain/cooldown hook remains independently configured.
-- A guard on auth.users covers account creation even if the hook is disabled.
-- Sign-in, confirmation, password reset, and account deletion don't insert.
create function private.guard_signup_pause()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if (private.read_release_controls()).signup_paused then
    raise exception 'Sign-up is temporarily paused.' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_signup_pause() from public, anon, authenticated;

create trigger auth_users_guard_signup_pause
  before insert on auth.users
  for each row execute function private.guard_signup_pause();

-- Let owners still edit, mark sold, or delete existing listings. Block any
-- new listing, any republication, and moves of active listings into a paused
-- category. Applied edits also write this table and run the same checks.
create function private.guard_listing_publication()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  publishing boolean;
  category_key text;
  controls private.release_controls;
begin
  publishing := tg_op = 'INSERT';
  if tg_op = 'UPDATE' then
    publishing := new.status = 'active' and old.status is distinct from new.status;
    if not publishing and
       (new.status <> 'active' or new.category is not distinct from old.category) then
      return new;
    end if;
  end if;

  controls := private.read_release_controls();
  if publishing and controls.posting_paused then
    raise exception 'Posting is temporarily paused.' using errcode = '23514';
  end if;
  category_key := lower(regexp_replace(new.category, '^[[:space:]]+|[[:space:]]+$', '', 'g'));
  -- The safety migration disallows new Tickets listings and edits into
  -- Tickets. The operator's Tickets switch only adds a republication pause.
  if category_key = any (controls.paused_categories)
     and (category_key <> 'tickets' or (tg_op = 'UPDATE' and publishing)) then
    raise exception 'Posting in this category is temporarily paused.' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_listing_publication() from public, anon, authenticated;

create trigger listings_guard_release_controls
  before insert or update of status, category on public.listings
  for each row execute function private.guard_listing_publication();

create function private.guard_messaging_pause()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if (private.read_release_controls()).messaging_paused then
    raise exception 'Messaging is temporarily paused.' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_messaging_pause() from public, anon, authenticated;

create trigger messages_guard_release_controls
  before insert on public.messages
  for each row execute function private.guard_messaging_pause();

create trigger message_reactions_guard_release_controls
  before insert or update of emoji on public.message_reactions
  for each row when (new.emoji is not null)
  execute function private.guard_messaging_pause();
