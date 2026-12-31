-- Axis — 0057: push notifications for new messages.
--
-- Until now a message reached its recipient only while Axis was open: the
-- realtime channel feeds the in-app banner (NotificationBannerContext), and
-- nothing at all happens once the app is backgrounded. This migration adds the
-- server half of OS push for messages. The client half registers devices; the
-- push-dispatch edge function delivers. docs/PUSH_NOTIFICATIONS.md has the full
-- design and the deployment steps.
--
-- WHY THE TRIGGER IS ON messages, NOT notifications.
--
-- 0013's notify_on_message() deduplicates: while a thread already has an unread
-- 'message' notification, a second message inserts nothing. That is right for
-- the feed (one row per chatty thread) and wrong for push: the second message
-- of a conversation would never buzz the phone. So pushes are enqueued from
-- messages AFTER INSERT, one job per message per device, keyed by message.id.
--
-- WHAT A CLIENT CAN AND CANNOT TOUCH.
--
--   push_preferences    owner may SELECT their own row; writes go through
--                       set_message_push_enabled(). Missing row = enabled.
--   push_installations  no client privileges at all. Registration goes through
--                       register_push_installation(), which takes the owner
--                       from auth.uid() and never from an argument.
--   push_outbox         no client privileges at all.
--
-- A device is identified by its Expo push token (unique). Every change of
-- owner, every re-registration without proof of the current capability, and
-- every re-enable bumps `generation` and rotates the revocation capability.
-- Jobs snapshot the generation they were enqueued for, and the worker re-checks
-- it (plus owner, preference, message existence and blocks) at claim time, so a
-- queued jobs for account A are cancelled at claim once the device belongs to
-- account B. Already-claimed/in-flight provider sends cannot be recalled.
--
-- The capability is a 244-bit random secret returned once by registration and
-- stored here only as a SHA-256 hex digest. revoke_push_installation() needs
-- (installation id, generation, capability) and is granted to anon as well, so
-- a device that signed out offline can finish its cleanup later without a
-- session. Because the capability rotates with the generation, an old revoke
-- can never detach a later user's registration of the same device.
--
-- DELIVERY SEMANTICS: at-least-once into Expo, at most one success recorded per
-- (message, installation, generation). A worker that crashes after Expo
-- accepted a batch but before finalizing it will resend once its lease expires.
-- `ticketed` means Expo accepted the message; `handed_off` means Expo's receipt
-- says it was handed to APNs/FCM. Neither means the handset displayed it.
--
-- WORKER WIRING lives in Vault, like 0043 — no secret is in git:
--
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/push-dispatch',
--                              'push_dispatch_url');
--   select vault.create_secret('<a long random string>', 'push_dispatch_secret');
--
-- The same random string goes to the edge function as PUSH_DISPATCH_SECRET.
-- With either secret (or pg_net) absent, nothing is posted and jobs simply stay
-- queued — local stacks and SQL tests run unchanged. The every-minute cron that
-- drives retries and receipts is a deployment step, not part of this file:
-- see docs/PUSH_NOTIFICATIONS.md.
--
-- Additive only. Depends on 0001/0002 (profiles, messages, blocks), 0013
-- (whose dedup this deliberately sidesteps) and 0043 (pg_net).
-- ---------------------------------------------------------------------------

create extension if not exists pg_net;

-- ── 1. Preferences ──────────────────────────────────────────────────────────
create table if not exists public.push_preferences (
  user_id               uuid primary key references public.profiles (id) on delete cascade,
  message_push_enabled  boolean not null default true,
  updated_at            timestamptz not null default now()
);

alter table public.push_preferences enable row level security;

revoke all on table public.push_preferences from public, anon, authenticated;
grant select on table public.push_preferences to authenticated;

drop policy if exists "push_preferences_select_own" on public.push_preferences;
create policy "push_preferences_select_own"
  on public.push_preferences for select
  to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.set_message_push_enabled(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'p_enabled is required' using errcode = '22004';
  end if;

  insert into public.push_preferences (user_id, message_push_enabled, updated_at)
  values (v_uid, p_enabled, now())
  on conflict (user_id) do update
    set message_push_enabled = excluded.message_push_enabled,
        updated_at = now();

  return p_enabled;
end;
$$;

revoke all on function public.set_message_push_enabled(boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_message_push_enabled(boolean) to authenticated;

-- ── 2. Device installations ─────────────────────────────────────────────────
create table if not exists public.push_installations (
  id               uuid primary key default gen_random_uuid(),
  expo_push_token  text not null,
  -- Null once the device is detached (revoked, unregistered, superseded):
  -- a disabled row is linked to nobody.
  user_id          uuid references public.profiles (id) on delete cascade,
  generation       bigint not null default 1,
  capability_hash  text,
  confirmed_at     timestamptz,
  platform         text not null,
  disabled_at      timestamptz,
  disabled_reason  text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint push_installations_token_key unique (expo_push_token),
  constraint push_installations_token_format
    check (expo_push_token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{1,200}\]$'),
  constraint push_installations_platform_check
    check (platform in ('ios', 'android')),
  constraint push_installations_reason_check
    check (disabled_reason is null
           or disabled_reason in ('revoked', 'device_not_registered', 'superseded')),
  constraint push_installations_disabled_shape
    check ((disabled_at is null) = (disabled_reason is null)),
  -- An active row always has an owner and a capability; a disabled row never
  -- keeps either.
  constraint push_installations_owner_shape
    check (
      (disabled_at is null and user_id is not null and capability_hash is not null)
      or (disabled_at is not null and user_id is null and capability_hash is null)
    )
);

create index if not exists push_installations_user_active_idx
  on public.push_installations (user_id)
  where disabled_at is null;

alter table public.push_installations add column if not exists confirmed_at timestamptz;

alter table public.push_installations enable row level security;
-- No policies: with RLS on and no grants, no client role can see a token.
revoke all on table public.push_installations from public, anon, authenticated;

create or replace function public.register_push_installation(
  p_expo_push_token text,
  p_platform        text,
  p_installation_id uuid default null,
  p_capability      text default null
)
returns table (installation_id uuid, installation_generation bigint, capability text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid  uuid := auth.uid();
  v_row  public.push_installations%rowtype;
  v_cap  text;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_expo_push_token is null
     or p_expo_push_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{1,200}\]$' then
    raise exception 'invalid push token' using errcode = '22023';
  end if;
  if p_platform is null or p_platform not in ('ios', 'android') then
    raise exception 'invalid platform' using errcode = '22023';
  end if;
  -- A signed-in user still in onboarding has no profile row yet.
  if not exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'profile required' using errcode = '42501';
  end if;

  -- Registration is rare. Serialize it before acquiring any installation
  -- rows so concurrent token handovers and the ten-device pruning cannot
  -- acquire each other's installation locks in opposite orders.
  perform pg_catalog.pg_advisory_xact_lock(18421, 56);

  -- A token rotation proves and retires the previous installation in the same
  -- transaction, before its credential can be replaced on the device.
  update public.push_installations
     set user_id = null, capability_hash = null, confirmed_at = null,
         disabled_at = now(), disabled_reason = 'superseded', updated_at = now()
   where id = p_installation_id
     and expo_push_token <> p_expo_push_token
     and disabled_at is null
     and p_capability is not null
     and capability_hash = encode(sha256(convert_to(p_capability, 'UTF8')), 'hex');

  -- Lock the token's row, creating it if this device is new. The loop covers
  -- two accounts racing to register the same device: the loser's insert hits
  -- the unique key and goes round again to lock the winner's row.
  loop
    select * into v_row
      from public.push_installations
     where expo_push_token = p_expo_push_token
       for update;
    exit when found;

    begin
      v_cap := encode(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'hex');
      insert into public.push_installations
        (expo_push_token, user_id, generation, capability_hash, platform)
      values
        (p_expo_push_token, v_uid, 1, encode(sha256(convert_to(v_cap, 'UTF8')), 'hex'), p_platform)
      returning * into v_row;
      exit;
    exception when unique_violation then
      v_cap := null;
    end;
  end loop;

  if v_cap is null then
    if v_row.user_id = v_uid
       and v_row.disabled_at is null
       and p_installation_id = v_row.id
       and p_capability is not null
       and v_row.capability_hash = encode(sha256(convert_to(p_capability, 'UTF8')), 'hex') then
      -- Same owner proving the current capability: a refresh, not a new
      -- registration. Keeping the generation keeps this device's queued jobs.
      update public.push_installations
         set platform = p_platform, updated_at = now()
       where id = v_row.id;
      v_cap := p_capability;
    else
      -- New owner, re-enable, or lost credentials: new generation, new
      -- capability. Every job queued for the old generation is now stale.
      v_cap := encode(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'hex');
      update public.push_installations
         set user_id = v_uid,
             generation = generation + 1,
             capability_hash = encode(sha256(convert_to(v_cap, 'UTF8')), 'hex'),
             confirmed_at = null,
             platform = p_platform,
             disabled_at = null,
             disabled_reason = null,
             updated_at = now()
       where id = v_row.id
      returning * into v_row;

    end if;
  end if;

  -- At most ten live devices per account; the oldest beyond that are detached.
  update public.push_installations p
     set user_id = null, capability_hash = null,
         disabled_at = now(), disabled_reason = 'superseded', updated_at = now()
   where p.id in (
     select q.id
       from public.push_installations q
      where q.user_id = v_uid
        and q.disabled_at is null
        and q.id <> v_row.id
      order by q.updated_at desc, q.id
     offset 9
   );

  return query select v_row.id, v_row.generation, v_cap;
end;
$$;

revoke all on function public.register_push_installation(text, text, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.register_push_installation(text, text, uuid, text)
  to authenticated;

-- No new registration may receive a push until its credentials are durably
-- stored on the client. A lost registration response or a keychain failure
-- therefore leaves an inert row, not an unrevokable active registration.
create or replace function public.confirm_push_installation(
  p_installation_id uuid, p_generation bigint, p_capability text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  update public.push_installations
     set confirmed_at = coalesce(confirmed_at, now()), updated_at = now()
   where id = p_installation_id and user_id = auth.uid()
     and generation = p_generation and disabled_at is null
     and p_capability is not null
     and capability_hash = encode(sha256(convert_to(p_capability, 'UTF8')), 'hex');
  return found;
end;
$$;
revoke all on function public.confirm_push_installation(uuid, bigint, text)
  from public, anon, authenticated, service_role;
grant execute on function public.confirm_push_installation(uuid, bigint, text) to authenticated;

-- Granted to anon on purpose: see the header. Knowing the id and generation is
-- not enough; the capability is the proof, and it is only ever held by the
-- device that registered.
create or replace function public.revoke_push_installation(
  p_installation_id uuid,
  p_generation      bigint,
  p_capability      text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_installation_id is null or p_generation is null
     or p_capability is null or length(p_capability) <> 64 then
    return false;
  end if;

  update public.push_installations
     set user_id = null, capability_hash = null,
         disabled_at = now(), disabled_reason = 'revoked', updated_at = now()
   where id = p_installation_id
     and generation = p_generation
     and disabled_at is null
     and capability_hash = encode(sha256(convert_to(p_capability, 'UTF8')), 'hex');
  get diagnostics v_count = row_count;

  -- Do not lock outbox rows while holding an installation lock. Claims
  -- invalidate queued work using owner, generation, and disabled state.

  return v_count > 0;
end;
$$;

revoke all on function public.revoke_push_installation(uuid, bigint, text)
  from public, anon, authenticated, service_role;
grant execute on function public.revoke_push_installation(uuid, bigint, text)
  to anon, authenticated;

-- ── 3. Outbox ───────────────────────────────────────────────────────────────
--
--   queued ──claim──> sending ──Expo ok──> ticketed ──claim──> checking ──> handed_off
--     ^                 │                    ^                    │
--     └──retry──────────┘                    └──receipt pending───┘
--
--   terminal: handed_off, failed, cancelled, expired, receipt_unknown
create table if not exists public.push_outbox (
  id                       uuid primary key default gen_random_uuid(),
  message_id               uuid not null references public.messages (id) on delete cascade,
  installation_id          uuid not null references public.push_installations (id) on delete cascade,
  installation_generation  bigint not null,
  recipient_id             uuid not null references public.profiles (id) on delete cascade,
  status                   text not null default 'queued',
  attempts                 integer not null default 0,
  next_attempt_at          timestamptz not null default now(),
  -- A "new message" buzz an hour late is noise, not information.
  expires_at               timestamptz not null default now() + interval '1 hour',
  lease_token              uuid,
  lease_expires_at         timestamptz,
  ticket_id                text,
  accepted_at              timestamptz,
  receipt_attempts         integer not null default 0,
  receipt_checked_at       timestamptz,
  -- A short machine code (an Expo error name or a cancel reason). Never
  -- message content.
  last_error               text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),

  constraint push_outbox_once
    unique (message_id, installation_id, installation_generation),
  constraint push_outbox_status_check
    check (status in ('queued', 'sending', 'ticketed', 'checking', 'handed_off',
                      'failed', 'cancelled', 'expired', 'receipt_unknown')),
  constraint push_outbox_lease_shape
    check ((status in ('sending', 'checking'))
           = (lease_token is not null and lease_expires_at is not null)),
  constraint push_outbox_ticket_shape
    check (status not in ('ticketed', 'checking', 'handed_off', 'receipt_unknown')
           or (ticket_id is not null and accepted_at is not null)),
  constraint push_outbox_error_len
    check (last_error is null or length(last_error) <= 120)
);

create index if not exists push_outbox_due_idx
  on public.push_outbox (next_attempt_at)
  where status in ('queued', 'ticketed');
create index if not exists push_outbox_lease_idx
  on public.push_outbox (lease_expires_at)
  where status in ('sending', 'checking');
create index if not exists push_outbox_installation_idx
  on public.push_outbox (installation_id, installation_generation);
create index if not exists push_outbox_recipient_idx
  on public.push_outbox (recipient_id);

alter table public.push_outbox enable row level security;
revoke all on table public.push_outbox from public, anon, authenticated;

-- ── 4. Waking the worker ────────────────────────────────────────────────────
-- Fire-and-forget POST to push-dispatch. net.http_post only queues the request;
-- pg_net sends it after commit, so the worker sees the jobs that caused it.
create or replace function public.push_kick_worker()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then
    return;
  end if;

  select decrypted_secret into v_url
    from vault.decrypted_secrets where name = 'push_dispatch_url';
  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'push_dispatch_secret';
  if v_url is null or v_secret is null then
    return; -- not configured: jobs stay queued
  end if;

  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-axis-push-secret', v_secret
               ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
exception
  when others then
    raise warning 'push_kick_worker: could not queue a dispatch request (%)', sqlstate;
end;
$$;

revoke all on function public.push_kick_worker() from public, anon, authenticated, service_role;

-- The cron entry point (docs/PUSH_NOTIFICATIONS.md schedules it every minute).
-- Retries and receipt checks have no INSERT to wake them, so this is what
-- drives them.
create or replace function public.push_dispatch_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.push_kick_worker();
end;
$$;

revoke all on function public.push_dispatch_tick() from public, anon, authenticated, service_role;

-- ── 5. Enqueue on every message ─────────────────────────────────────────────
create or replace function public.enqueue_message_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
begin
  begin
    if new.sender_id = new.receiver_id then
      return new;
    end if;
    if exists (
      select 1 from public.push_preferences
       where user_id = new.receiver_id and not message_push_enabled
    ) then
      return new;
    end if;
    -- messages_insert_sender (0002) already refuses a message across a block;
    -- checked again so this function is safe on its own.
    if exists (
      select 1 from public.blocks b
       where (b.blocker_id = new.sender_id and b.blocked_id = new.receiver_id)
          or (b.blocker_id = new.receiver_id and b.blocked_id = new.sender_id)
    ) then
      return new;
    end if;

    insert into public.push_outbox (message_id, installation_id, installation_generation, recipient_id)
    select new.id, i.id, i.generation, new.receiver_id
      from public.push_installations i
     where i.user_id = new.receiver_id
       and i.disabled_at is null
       and i.confirmed_at is not null
    on conflict on constraint push_outbox_once do nothing;
    get diagnostics v_count = row_count;
  exception
    -- Push is a courtesy. A bug here must never cost anyone a sent message.
    when others then
      raise warning 'enqueue_message_push: no push queued for a message (%)', sqlstate;
      return new;
  end;

  if v_count > 0 then
    perform public.push_kick_worker();
  end if;
  return new;
end;
$$;

revoke all on function public.enqueue_message_push() from public, anon, authenticated, service_role;

drop trigger if exists trg_enqueue_message_push on public.messages;
create trigger trg_enqueue_message_push
  after insert on public.messages
  for each row execute function public.enqueue_message_push();

-- ── 6. Worker RPCs (service_role only) ──────────────────────────────────────
--
-- Claim: lock due jobs with SKIP LOCKED (so concurrent workers never share a
-- job), re-check every condition that could have changed since enqueue, cancel
-- or expire the ones that fail, lease the rest. A `sending` job whose lease has
-- lapsed (a worker died mid-batch) is claimable again.
create or replace function public.push_claim_send_batch(
  p_limit         integer default 100,
  p_lease_seconds integer default 60
)
returns table (
  job_id          uuid,
  lease_token     uuid,
  expo_push_token text,
  message_id      uuid,
  recipient_id    uuid,
  attempt         integer
)
language plpgsql
security definer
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
     where (o.status = 'queued' and o.next_attempt_at <= now())
        or (o.status = 'sending' and o.lease_expires_at <= now())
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
             when m.id is null                                   then 'source_missing'
             when m.receiver_id <> o.recipient_id                then 'source_missing'
             when i.id is null
               or i.disabled_at is not null
               or i.confirmed_at is null
               or i.user_id is distinct from o.recipient_id
               or i.generation <> o.installation_generation      then 'installation_changed'
             when coalesce(pp.message_push_enabled, true) = false then 'preference_off'
             when exists (
               select 1 from public.blocks b
                where (b.blocker_id = m.sender_id and b.blocked_id = m.receiver_id)
                   or (b.blocker_id = m.receiver_id and b.blocked_id = m.sender_id)
             )                                                   then 'blocked'
             else null
           end as reason
      from candidates c
      join public.push_outbox o              on o.id = c.id
      left join public.messages m            on m.id = o.message_id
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
    returning o.id, o.status, o.lease_token, o.message_id, o.recipient_id, o.attempts
  )
  select u.id, u.lease_token, e.token, u.message_id, u.recipient_id, u.attempts
    from updated u
    join evaluated e on e.id = u.id
   where u.status = 'sending';
end;
$$;

-- Finalize a send batch. Each element:
--   { job_id, lease_token, outcome, ticket_id?, error?, retry_after_seconds?, expo_push_token? }
--   outcome: 'ticketed' | 'retry' | 'failed' | 'device_not_registered'
-- A result whose lease no longer matches (the lease lapsed and another worker
-- took the job) is ignored, as is one whose row another worker holds locked.
create or replace function public.push_finalize_send(p_results jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       record;
  v_job   public.push_outbox%rowtype;
  v_retry integer;
  v_done  integer := 0;
begin
  if p_results is null or jsonb_typeof(p_results) <> 'array' then
    raise exception 'p_results must be a JSON array' using errcode = '22023';
  end if;

  for r in
    select *
      from jsonb_to_recordset(p_results) as x(
        job_id uuid, lease_token uuid, outcome text, ticket_id text,
        error text, retry_after_seconds integer, expo_push_token text)
  loop
    select * into v_job
      from public.push_outbox o
     where o.id = r.job_id
       and o.lease_token = r.lease_token
       and o.status = 'sending'
       for update skip locked;
    continue when not found;

    v_retry := greatest(5, least(coalesce(r.retry_after_seconds, 60), 3600));

    if r.outcome = 'ticketed' and r.ticket_id is not null then
      update public.push_outbox
         set status = 'ticketed', ticket_id = left(r.ticket_id, 100), accepted_at = now(),
             next_attempt_at = now() + interval '15 minutes',
             lease_token = null, lease_expires_at = null, last_error = null, updated_at = now()
       where id = v_job.id;

    elsif r.outcome = 'retry'
          and v_job.attempts < 5
          and now() + make_interval(secs => v_retry) < v_job.expires_at then
      update public.push_outbox
         set status = 'queued', next_attempt_at = now() + make_interval(secs => v_retry),
             lease_token = null, lease_expires_at = null,
             last_error = left(coalesce(r.error, 'transient'), 120), updated_at = now()
       where id = v_job.id;

    elsif r.outcome = 'device_not_registered' then
      update public.push_outbox
         set status = 'failed', lease_token = null, lease_expires_at = null,
             last_error = 'DeviceNotRegistered', updated_at = now()
       where id = v_job.id;
      -- Only the exact token AND generation this job was sent to. If the
      -- device has re-registered since (new generation), it is left alone.
      update public.push_installations
         set user_id = null, capability_hash = null,
             disabled_at = now(), disabled_reason = 'device_not_registered', updated_at = now()
       where id = v_job.installation_id
         and generation = v_job.installation_generation
         and expo_push_token = r.expo_push_token
         and disabled_at is null;
      -- Other jobs are invalidated at claim, avoiding installation/outbox lock inversion.

    else
      -- 'failed', an unknown outcome, or a retry that ran out of attempts/time.
      update public.push_outbox
         set status = 'failed', lease_token = null, lease_expires_at = null,
             last_error = left(coalesce(r.error,
                                        case when r.outcome = 'retry' then 'retries_exhausted'
                                             else 'failed' end), 120),
             updated_at = now()
       where id = v_job.id;
    end if;

    v_done := v_done + 1;
  end loop;

  return v_done;
end;
$$;

-- Claim tickets whose receipt is due. Expo keeps receipts for 24 hours; a
-- ticket older than that can no longer be checked and ends as
-- receipt_unknown (accepted by Expo, outcome unknowable).
create or replace function public.push_claim_receipt_batch(
  p_limit         integer default 300,
  p_lease_seconds integer default 60
)
returns table (job_id uuid, lease_token uuid, ticket_id text, expo_push_token text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_lease         uuid    := gen_random_uuid();
  v_limit         integer := greatest(1, least(coalesce(p_limit, 300), 1000));
  v_lease_seconds integer := greatest(10, least(coalesce(p_lease_seconds, 60), 600));
begin
  return query
  with candidates as (
    select o.id
      from public.push_outbox o
     where (o.status = 'ticketed' and o.next_attempt_at <= now())
        or (o.status = 'checking' and o.lease_expires_at <= now())
     order by o.next_attempt_at, o.id
     limit v_limit
       for update of o skip locked
  ),
  updated as (
    update public.push_outbox o
       set status = case when o.accepted_at <= now() - interval '24 hours'
                         then 'receipt_unknown' else 'checking' end,
           receipt_attempts = case when o.accepted_at <= now() - interval '24 hours'
                                   then o.receipt_attempts else o.receipt_attempts + 1 end,
           lease_token      = case when o.accepted_at <= now() - interval '24 hours'
                                   then null else v_lease end,
           lease_expires_at = case when o.accepted_at <= now() - interval '24 hours'
                                   then null else now() + make_interval(secs => v_lease_seconds) end,
           updated_at = now()
      from candidates c
     where o.id = c.id
    returning o.id, o.status, o.lease_token, o.ticket_id, o.installation_id
  )
  select u.id, u.lease_token, u.ticket_id, i.expo_push_token
    from updated u
    left join public.push_installations i on i.id = u.installation_id
   where u.status = 'checking';
end;
$$;

-- Finalize receipts. Each element:
--   { job_id, lease_token, outcome, error?, retry_after_seconds?, expo_push_token? }
--   outcome: 'handed_off' | 'pending' | 'retry_send' | 'failed' | 'device_not_registered'
--   ('pending' covers both "no receipt yet" and a transient fetch failure.)
create or replace function public.push_finalize_receipts(p_results jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       record;
  v_job   public.push_outbox%rowtype;
  v_retry integer;
  v_done  integer := 0;
begin
  if p_results is null or jsonb_typeof(p_results) <> 'array' then
    raise exception 'p_results must be a JSON array' using errcode = '22023';
  end if;

  for r in
    select *
      from jsonb_to_recordset(p_results) as x(
        job_id uuid, lease_token uuid, outcome text,
        error text, retry_after_seconds integer, expo_push_token text)
  loop
    select * into v_job
      from public.push_outbox o
     where o.id = r.job_id
       and o.lease_token = r.lease_token
       and o.status = 'checking'
       for update skip locked;
    continue when not found;

    v_retry := case when r.outcome = 'retry_send'
      then greatest(10, least(coalesce(r.retry_after_seconds,
        (15 * power(2, greatest(0, v_job.attempts - 1)))::integer), 600))
      else greatest(30, least(coalesce(r.retry_after_seconds, 300), 3600)) end;

    if r.outcome = 'handed_off' then
      update public.push_outbox
         set status = 'handed_off', receipt_checked_at = now(),
             lease_token = null, lease_expires_at = null, last_error = null, updated_at = now()
       where id = v_job.id;

    elsif r.outcome = 'retry_send'
          and v_job.attempts < 5
          and now() + make_interval(secs => v_retry) < v_job.expires_at then
      update public.push_outbox
         set status = 'queued', ticket_id = null, accepted_at = null,
             receipt_checked_at = null, receipt_attempts = 0,
             next_attempt_at = now() + make_interval(secs => v_retry),
             lease_token = null, lease_expires_at = null,
             last_error = left(coalesce(r.error, 'MessageRateExceeded'), 120), updated_at = now()
       where id = v_job.id;

    elsif r.outcome = 'pending' then
      update public.push_outbox
         set status = case when now() + make_interval(secs => v_retry)
                                < v_job.accepted_at + interval '24 hours'
                           then 'ticketed' else 'receipt_unknown' end,
             next_attempt_at = now() + make_interval(secs => v_retry),
             receipt_checked_at = now(),
             lease_token = null, lease_expires_at = null,
             last_error = left(r.error, 120), updated_at = now()
       where id = v_job.id;

    elsif r.outcome = 'device_not_registered' then
      update public.push_outbox
         set status = 'failed', receipt_checked_at = now(),
             lease_token = null, lease_expires_at = null,
             last_error = 'DeviceNotRegistered', updated_at = now()
       where id = v_job.id;
      update public.push_installations
         set user_id = null, capability_hash = null,
             disabled_at = now(), disabled_reason = 'device_not_registered', updated_at = now()
       where id = v_job.installation_id
         and generation = v_job.installation_generation
         and expo_push_token = r.expo_push_token
         and disabled_at is null;
      -- Other jobs are invalidated at claim, avoiding installation/outbox lock inversion.

    else
      update public.push_outbox
         set status = 'failed', receipt_checked_at = now(),
             lease_token = null, lease_expires_at = null,
             last_error = left(coalesce(r.error, 'receipt_error'), 120), updated_at = now()
       where id = v_job.id;
    end if;

    v_done := v_done + 1;
  end loop;

  return v_done;
end;
$$;

-- Housekeeping, called by the worker after each run: terminal jobs after a
-- week, detached device rows after thirty days.
create or replace function public.push_purge_stale()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_jobs    integer;
  v_devices integer;
begin
  delete from public.push_outbox
   where status in ('handed_off', 'failed', 'cancelled', 'expired', 'receipt_unknown')
     and updated_at < now() - interval '7 days';
  get diagnostics v_jobs = row_count;

  delete from public.push_installations
   where (disabled_at is not null and disabled_at < now() - interval '30 days')
      or (confirmed_at is null and updated_at < now() - interval '24 hours');
  get diagnostics v_devices = row_count;

  return v_jobs + v_devices;
end;
$$;

revoke all on function public.push_claim_send_batch(integer, integer)    from public, anon, authenticated;
revoke all on function public.push_finalize_send(jsonb)                  from public, anon, authenticated;
revoke all on function public.push_claim_receipt_batch(integer, integer) from public, anon, authenticated;
revoke all on function public.push_finalize_receipts(jsonb)              from public, anon, authenticated;
revoke all on function public.push_purge_stale()                         from public, anon, authenticated;

grant execute on function public.push_claim_send_batch(integer, integer)    to service_role;
grant execute on function public.push_finalize_send(jsonb)                  to service_role;
grant execute on function public.push_claim_receipt_batch(integer, integer) to service_role;
grant execute on function public.push_finalize_receipts(jsonb)              to service_role;
grant execute on function public.push_purge_stale()                         to service_role;

comment on table public.push_outbox is
  'One row per (message, device, device generation). Written by trg_enqueue_message_push, drained by the push-dispatch edge function through the service_role-only push_claim_*/push_finalize_* RPCs. No client access.';
comment on table public.push_installations is
  'Expo push tokens, one row per device. No client access; register_push_installation()/revoke_push_installation() are the only client paths.';
