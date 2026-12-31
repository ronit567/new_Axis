-- Saved listing updates use the existing push lease, retry, receipt and
-- installation lifecycle. Opt-in applies only to updates to items you saved.
alter table public.push_preferences
  add column saved_listing_push_enabled boolean not null default false;

create function public.set_saved_listing_push_enabled(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  viewer uuid := auth.uid();
begin
  if viewer is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'p_enabled is required' using errcode = '22004';
  end if;

  insert into public.push_preferences (user_id, saved_listing_push_enabled)
    values (viewer, p_enabled)
    on conflict (user_id) do update
      set saved_listing_push_enabled = excluded.saved_listing_push_enabled, updated_at = now();
  return p_enabled;
end;
$$;

revoke all on function public.set_saved_listing_push_enabled(boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_saved_listing_push_enabled(boolean) to authenticated;

alter table public.push_outbox
  alter column message_id drop not null,
  add column notification_id uuid references public.notifications (id) on delete cascade,
  add constraint push_outbox_one_source check (num_nonnulls(message_id, notification_id) = 1),
  add constraint push_outbox_notification_once unique (notification_id, installation_id, installation_generation);

create function private.saved_listing_push_allowed(
  p_recipient uuid,
  p_listing uuid,
  p_seller uuid
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.push_preferences p
      join public.saved_listings s on s.user_id = p.user_id and s.listing_id = p_listing
      join public.listings l on l.id = s.listing_id
     where p.user_id = p_recipient and p.saved_listing_push_enabled
       and l.status = 'active' and l.seller_id = p_seller and p_seller <> p_recipient
       and not exists (
         select 1 from public.blocks b
          where (b.blocker_id = p_seller and b.blocked_id = p_recipient)
             or (b.blocker_id = p_recipient and b.blocked_id = p_seller)
       )
  );
$$;

create function private.enqueue_listing_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.saved_listing_push_allowed(new.user_id, new.listing_id, new.actor_id) then
    return new;
  end if;

  insert into public.push_outbox (notification_id, installation_id, installation_generation, recipient_id)
  select new.id, i.id, i.generation, new.user_id
    from public.push_installations i
   where i.user_id = new.user_id and i.disabled_at is null and i.confirmed_at is not null
  on conflict on constraint push_outbox_notification_once do nothing;
  if found then
    perform public.push_kick_worker();
  end if;
  return new;
exception when others then
  -- An alert must never roll back the seller's edit.
  raise warning 'enqueue_listing_push: no push queued for listing update (%)', sqlstate;
  return new;
end;
$$;

revoke all on function private.saved_listing_push_allowed(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.enqueue_listing_push() from public, anon, authenticated, service_role;

create trigger trg_enqueue_listing_push
  after insert on public.notifications
  for each row when (new.type = 'listing_edited')
  execute function private.enqueue_listing_push();

-- Keep the prior worker RPC for message-only deployments. Both versions
-- lease work through one implementation so overlapping workers stay safe.
create function private.claim_push_send_batch(
  p_limit integer,
  p_lease_seconds integer,
  p_include_notifications boolean
)
returns table (
  job_id          uuid,
  lease_token     uuid,
  expo_push_token text,
  message_id      uuid,
  recipient_id    uuid,
  attempt         integer,
  notification_id uuid
)
language plpgsql
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_lease         uuid    := gen_random_uuid();
  v_limit         integer := greatest(1, least(coalesce(p_limit, 100), 100));
  v_lease_seconds integer := greatest(10, least(coalesce(p_lease_seconds, 60), 600));
begin
  return query
  with candidates as (
    select o.id
      from public.push_outbox o
     where (p_include_notifications or o.notification_id is null)
       and ((o.status = 'queued' and o.next_attempt_at <= now())
         or (o.status = 'sending' and o.lease_expires_at <= now()))
     order by o.next_attempt_at, o.id
     limit v_limit
       for update of o skip locked
  ),
  evaluated as (
    select o.id,
           i.expo_push_token as token,
           case
             when o.expires_at <= now()                          then 'expired'
             when o.attempts >= 5                                then 'attempts_exhausted'
             when o.message_id is not null
               and (m.id is null or m.receiver_id <> o.recipient_id) then 'source_missing'
             when o.notification_id is not null
               and (n.id is null or n.user_id <> o.recipient_id
                 or n.type <> 'listing_edited' or n.read)             then 'source_missing'
             when i.id is null
               or i.disabled_at is not null
               or i.confirmed_at is null
               or i.user_id is distinct from o.recipient_id
               or i.generation <> o.installation_generation      then 'installation_changed'
             when o.notification_id is not null
               and not private.saved_listing_push_allowed(n.user_id, n.listing_id, n.actor_id)
                                                                   then 'listing_unavailable'
             when o.message_id is not null and not coalesce(pp.message_push_enabled, true)
                                                                   then 'preference_off'
             when o.message_id is not null and exists (
               select 1 from public.blocks b
                where (b.blocker_id = m.sender_id and b.blocked_id = m.receiver_id)
                   or (b.blocker_id = m.receiver_id and b.blocked_id = m.sender_id)
             )                                                   then 'blocked'
             else null
           end as reason
      from candidates c
      join public.push_outbox o              on o.id = c.id
      left join public.messages m            on m.id = o.message_id
      left join public.notifications n       on n.id = o.notification_id
      left join public.push_installations i  on i.id = o.installation_id
      left join public.push_preferences pp   on pp.user_id = o.recipient_id
  ),
  updated as (
    update public.push_outbox o
       set status = case
                      when e.reason is null                   then 'sending'
                      when e.reason = 'expired'               then 'expired'
                      when e.reason = 'attempts_exhausted'    then 'failed'
                      else 'cancelled'
                    end,
           attempts         = case when e.reason is null then o.attempts + 1 else o.attempts end,
           lease_token      = case when e.reason is null then v_lease end,
           lease_expires_at = case when e.reason is null
                                   then now() + make_interval(secs => v_lease_seconds) end,
           last_error       = coalesce(e.reason, o.last_error),
           updated_at       = now()
      from evaluated e
     where o.id = e.id
    returning o.id, o.status, o.lease_token, o.message_id, o.recipient_id, o.attempts, o.notification_id
  )
  select u.id, u.lease_token, e.token, u.message_id, u.recipient_id, u.attempts, u.notification_id
    from updated u
    join evaluated e on e.id = u.id
   where u.status = 'sending';
end;
$$;

revoke all on function private.claim_push_send_batch(integer, integer, boolean) from public, anon, authenticated, service_role;

create or replace function public.push_claim_send_batch(
  p_limit integer default 100,
  p_lease_seconds integer default 60
)
returns table (job_id uuid, lease_token uuid, expo_push_token text, message_id uuid, recipient_id uuid, attempt integer)
language sql
security definer
set search_path = ''
as $$
  select j.job_id, j.lease_token, j.expo_push_token, j.message_id, j.recipient_id, j.attempt
    from private.claim_push_send_batch(p_limit, p_lease_seconds, false) j;
$$;

create function public.push_claim_send_batch_v2(
  p_limit integer default 100,
  p_lease_seconds integer default 60
)
returns table (
  job_id uuid,
  lease_token uuid,
  expo_push_token text,
  message_id uuid,
  recipient_id uuid,
  attempt integer,
  notification_id uuid
)
language sql
security definer
set search_path = ''
as $$
  select * from private.claim_push_send_batch(p_limit, p_lease_seconds, true);
$$;

revoke all on function public.push_claim_send_batch_v2(integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.push_claim_send_batch_v2(integer, integer) to service_role;
