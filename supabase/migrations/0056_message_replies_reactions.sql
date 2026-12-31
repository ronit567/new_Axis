-- Replies stay inside the per-listing conversation. Removing the quoted
-- message clears its reference while preserving the reply itself.
alter table public.messages
  add column reply_to_id uuid references public.messages (id) on delete set null;

create index messages_reply_to_id_idx
  on public.messages (reply_to_id) where reply_to_id is not null;

create function private.validate_message_reply()
  returns trigger
  language plpgsql
  security invoker
  set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.messages as quoted
    where quoted.id = new.reply_to_id
      and quoted.listing_id is not distinct from new.listing_id
      and (
        (quoted.sender_id = new.sender_id and quoted.receiver_id = new.receiver_id)
        or (quoted.sender_id = new.receiver_id and quoted.receiver_id = new.sender_id)
      )
  ) then
    raise exception 'Cannot reply to a message outside this conversation'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.validate_message_reply() from public, anon, authenticated;

-- API roles can only update read_at (0008). An INSERT-only trigger lets the
-- self-reference and listing FKs perform their ON DELETE SET NULL updates.
create trigger messages_validate_reply
  before insert on public.messages
  for each row when (new.reply_to_id is not null)
  execute function private.validate_message_reply();

create table public.message_reactions (
  -- Keep the replica identity opaque. Realtime DELETE events can expose the
  -- primary key without applying row visibility to the deleted row.
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text check (emoji in ('👍', '❤️', '😂', '🙌', '😮', '😢')),
  updated_at timestamptz not null default now(),
  unique (message_id, user_id)
);

create index message_reactions_user_id_idx on public.message_reactions (user_id);

alter table public.message_reactions enable row level security;
revoke all on public.message_reactions from public, anon, authenticated;
grant select on public.message_reactions to authenticated;

create policy message_reactions_select_participants
  on public.message_reactions for select
  to authenticated
  using (
    exists (
      select 1
      from public.messages as message
      where message.id = message_id
        and (select auth.uid()) in (message.sender_id, message.receiver_id)
        and not public.is_blocked(message.sender_id, message.receiver_id)
    )
  );

-- Keep table writes behind the RPC and keep the privileged function in the
-- private schema. The caller can write their own reaction on an accessible
-- message. Null tombstones make removals observable as Realtime updates.
create function private.set_message_reaction(p_message_id uuid, p_emoji text)
  returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
begin
  if actor_id is null or not exists (
    select 1
    from public.messages as message
    where message.id = p_message_id
      and actor_id in (message.sender_id, message.receiver_id)
      and not public.is_blocked(message.sender_id, message.receiver_id)
  ) then
    raise exception 'Cannot react to this message' using errcode = '42501';
  end if;

  insert into public.message_reactions as reaction (message_id, user_id, emoji)
  values (p_message_id, actor_id, p_emoji)
  on conflict (message_id, user_id) do update
    set emoji = excluded.emoji, updated_at = now()
    where reaction.emoji is distinct from excluded.emoji;
end;
$$;

revoke all on function private.set_message_reaction(uuid, text)
  from public, anon, authenticated;
grant execute on function private.set_message_reaction(uuid, text) to authenticated;

create function public.set_message_reaction(p_message_id uuid, p_emoji text)
  returns void
  language sql
  security invoker
  set search_path = ''
as $$
  select private.set_message_reaction(p_message_id, p_emoji);
$$;

revoke all on function public.set_message_reaction(uuid, text)
  from public, anon, authenticated;
grant execute on function public.set_message_reaction(uuid, text) to authenticated;

alter publication supabase_realtime add table public.message_reactions;
