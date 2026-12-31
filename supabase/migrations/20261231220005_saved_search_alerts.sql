-- Track the specific generation confirmed by a client that can read search
-- notices. Reusing the token after a generation change cannot inherit support.
alter table public.push_installations add column search_alert_generation bigint;

create or replace function private.confirm_push_with_listing_capability(
  p_installation_id uuid, p_generation bigint, p_capability text, p_supported boolean
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not private.confirm_push_installation_core(p_installation_id, p_generation, p_capability) then
    return false;
  end if;
  update public.push_installations
     set listing_payload_supported = p_supported, search_alert_generation = null
   where id = p_installation_id and generation = p_generation and user_id = auth.uid();
  return found;
end;
$$;

create function public.confirm_push_installation_v3(
  p_installation_id uuid, p_generation bigint, p_capability text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.confirm_push_with_listing_capability(p_installation_id, p_generation, p_capability, true) then
    return false;
  end if;
  update public.push_installations
     set search_alert_generation = p_generation
   where id = p_installation_id and generation = p_generation and user_id = auth.uid();
  return found;
end;
$$;
revoke all on function public.confirm_push_installation_v3(uuid, bigint, text)
  from public, anon, authenticated, service_role;
grant execute on function public.confirm_push_installation_v3(uuid, bigint, text) to authenticated;

alter table public.push_outbox add column is_search_alert boolean not null default false;
create index push_outbox_source_due_idx on public.push_outbox (is_search_alert, next_attempt_at, id)
  where status in ('queued', 'ticketed');
create index push_outbox_source_lease_idx on public.push_outbox (is_search_alert, lease_expires_at)
  where status in ('sending', 'checking');

-- Per-search opt-in. An empty query is allowed with a matching filter.
create table public.saved_search_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  query text not null,
  categories text[] not null,
  price_min numeric,
  price_max numeric,
  condition text,
  created_at timestamptz not null default clock_timestamp(),
  unique nulls not distinct (user_id, query, categories, price_min, price_max, condition)
);

create index saved_search_alerts_scan_idx on public.saved_search_alerts (created_at, id);

alter table public.saved_search_alerts enable row level security;
revoke all on public.saved_search_alerts from public, anon, authenticated, service_role;
grant select, delete on public.saved_search_alerts to authenticated;
create policy saved_search_alerts_select_own on public.saved_search_alerts
  for select to authenticated using (user_id = (select auth.uid()));
create policy saved_search_alerts_delete_own on public.saved_search_alerts
  for delete to authenticated using (user_id = (select auth.uid()));

create function public.subscribe_saved_search(
  p_query text,
  p_categories text[] default '{}',
  p_price_min numeric default null,
  p_price_max numeric default null,
  p_condition text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  viewer uuid := auth.uid();
  query_text text := lower(btrim(left(coalesce(p_query, ''), 120)));
  normalized_categories text[];
  saved_id uuid;
begin
  if viewer is null or not exists (select 1 from public.profiles p where p.id = viewer)
    or not private.is_active_account() then
    raise exception 'An account is required' using errcode = '42501';
  end if;

  if coalesce(cardinality(p_categories), 0) > 6
    or not coalesce(p_categories, '{}') <@ array['Textbooks','Furniture','Electronics','Clothing','Sports','Other']
    or (p_condition is not null and p_condition not in ('Like new', 'Good', 'Fair'))
    or (p_price_min is not null and (p_price_min not between 0 and 100000 or p_price_min <> round(p_price_min, 2)))
    or (p_price_max is not null and (p_price_max not between 0 and 100000 or p_price_max <> round(p_price_max, 2)))
    or p_price_min > p_price_max then
    raise exception 'Invalid search filters' using errcode = '22023';
  end if;

  select array(select distinct c from unnest(p_categories) c order by c) into normalized_categories;
  if query_text = '' and cardinality(normalized_categories) = 0
    and p_price_min is null and p_price_max is null and p_condition is null then
    raise exception 'A search term or filter is required' using errcode = '22023';
  end if;

  -- Serialize retries and the subscription limit per account.
  perform pg_advisory_xact_lock(hashtextextended(viewer::text, 498681));
  select a.id into saved_id from public.saved_search_alerts a
    where a.user_id = viewer and a.query = query_text and a.categories = normalized_categories
      and a.price_min is not distinct from p_price_min and a.price_max is not distinct from p_price_max
      and a.condition is not distinct from p_condition
    for key share;
  if found then
    return saved_id;
  end if;
  if (select count(*) from public.saved_search_alerts a where a.user_id = viewer) >= 20 then
    raise exception 'Saved search limit reached' using errcode = 'P0001';
  end if;

  insert into public.saved_search_alerts (user_id, query, categories, price_min, price_max, condition)
    values (viewer, query_text, normalized_categories, p_price_min, p_price_max, p_condition)
    returning id into saved_id;
  return saved_id;
end;
$$;

revoke all on function public.subscribe_saved_search(text, text[], numeric, numeric, text)
  from public, anon, authenticated, service_role;
grant execute on function public.subscribe_saved_search(text, text[], numeric, numeric, text) to authenticated;

-- Keep the feed compatible with clients whose UI expects the original three
-- types. This header negotiates the row shape; ownership and listing RLS still
-- apply. Realtime has no REST headers, so clients refresh these rows separately.
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('message', 'listing_saved', 'listing_edited', 'search_match')) not valid;
alter table public.notifications validate constraint notifications_type_check;

create policy notifications_search_match_supported on public.notifications as restrictive
  for all to authenticated using (
    type <> 'search_match' or (
      nullif((select current_setting('request.headers', true)), '')::jsonb ->> 'x-client-info' = 'axis-search-alerts/1'
      and exists (select 1 from public.listings l where l.id = listing_id and l.status = 'active')
    )
  );

create table private.search_alert_queue (
  listing_id uuid primary key references public.listings(id) on delete cascade,
  queued_at timestamptz not null default clock_timestamp(),
  next_scan_at timestamptz not null default clock_timestamp(),
  after_search_created_at timestamptz,
  after_search_id uuid
);
create index search_alert_queue_order_idx on private.search_alert_queue (next_scan_at, listing_id);

-- The feed can be deleted by its owner. Keep deduplication for the life of the
-- listing independently of feed rows and queue retries.
create table private.search_alert_deliveries (
  listing_id uuid not null references public.listings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  queued_at timestamptz not null,
  primary key (listing_id, user_id)
);
create index search_alert_deliveries_user_idx on private.search_alert_deliveries (user_id);

revoke all on private.search_alert_queue, private.search_alert_deliveries from public, anon, authenticated, service_role;

create function private.queue_search_alert_listing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.search_alert_queue (listing_id) values (new.id)
    on conflict do nothing;
  return new;
exception when others then
  raise warning 'queue_search_alert_listing: no work queued (%)', sqlstate;
  return new;
end;
$$;

create trigger trg_queue_search_alert_listing after insert on public.listings
  for each row when (new.status = 'active') execute function private.queue_search_alert_listing();

-- Match the ranked search's exact branch against one listing, using its
-- indexed search document. Browse's catalog-wide typo fallback is omitted
-- for alerts so a near match alone cannot generate a notification.
create function private.search_alert_matches(
  l public.listings,
  a public.saved_search_alerts,
  p_document tsvector
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  course_query text := regexp_replace(a.query, '^([a-z]{2,12})[[:space:]-]+([0-9]{1,4}[a-z]{0,2})$', '\1\2');
  terms tsquery;
  spaced_terms tsquery;
  effective_price numeric := case when l.is_trade then null when l.is_free then 0 else l.price end;
begin
  if l.status <> 'active' or l.seller_id = a.user_id
    or (cardinality(a.categories) > 0 and not coalesce(l.category, 'Other') = any(a.categories))
    or (a.condition is not null and l.condition is distinct from a.condition)
    or (a.price_min is not null and (effective_price is null or effective_price < a.price_min))
    or (a.price_max is not null and (effective_price is null or effective_price > a.price_max)) then
    return false;
  end if;
  if a.query = '' then
    return true;
  end if;

  select to_tsquery('simple', string_agg(word || ':*', ' & ')) into terms
    from regexp_split_to_table(course_query, '[^[:alnum:]]+') word where word <> '';
  if course_query ~ '^[a-z]{2,12}[0-9]{1,4}[a-z]{0,2}$' then
    spaced_terms := to_tsquery('simple',
      regexp_replace(course_query, '^([a-z]+)([0-9]+[a-z]*)$', '\1:* & \2:*'));
  end if;

  -- A literal substring is the ranked branch's escaped ILIKE fallback.
  return coalesce(p_document @@ terms or p_document @@ spaced_terms, false)
    or strpos(lower(l.title), a.query) > 0
    or strpos(lower(coalesce(l.description, '')), a.query) > 0;
end;
$$;

create function private.search_alert_unblocked(p_user uuid, p_seller uuid)
returns boolean
language sql stable
set search_path = ''
as $$
  select not exists (
    select 1 from public.blocks b
    where (b.blocker_id = p_user and b.blocked_id = p_seller)
       or (b.blocker_id = p_seller and b.blocked_id = p_user)
  );
$$;

create function private.match_search_alert_batch()
returns void
language plpgsql
set search_path = ''
as $$
declare
  work private.search_alert_queue;
  listing public.listings;
  document tsvector;
  subscription_ids uuid[];
  page_end_created_at timestamptz;
  sanctioned_ids uuid[] := private.sanctioned_users();
begin
  -- Publishing writes one queue row. Each scheduled run handles at most
  -- 20 listings × 250 subscriptions and resumes scans in publication-time order.
  for work in
    select * from private.search_alert_queue
    order by next_scan_at, listing_id limit 20 for update skip locked
  loop
    select * into listing from public.listings where id = work.listing_id
      for key share skip locked;
    if not found then
      continue;
    end if;
    if listing.status <> 'active' or listing.removed_at is not null
      or listing.seller_id = any (sanctioned_ids) then
      delete from private.search_alert_queue where listing_id = work.listing_id;
      continue;
    end if;

    select coalesce(array_agg(page.id order by page.created_at, page.id), '{}'),
      max(page.created_at)
      into subscription_ids, page_end_created_at
    from (
      select a.id, a.created_at from public.saved_search_alerts a
      where (a.created_at, a.id) > (
        coalesce(work.after_search_created_at, '-infinity'::timestamptz),
        coalesce(work.after_search_id, '00000000-0000-0000-0000-000000000000')
      )
        and a.created_at <= work.queued_at
      order by a.created_at, a.id
      limit 250
    ) page;

    document := listing_search.document(listing.title, listing.category, listing.course_code, listing.description);

    with matched as materialized (
      select a.user_id from public.saved_search_alerts a
      where a.id = any(subscription_ids)
        and private.search_alert_matches(listing, a, document)
        and private.search_alert_unblocked(a.user_id, listing.seller_id)
        and not (a.user_id = any (sanctioned_ids))
      for key share of a
    ), delivered as (
      insert into private.search_alert_deliveries (listing_id, user_id, queued_at)
      select listing.id, user_id, work.queued_at from matched group by user_id
      on conflict do nothing
      returning user_id
    ), notices as (
      insert into public.notifications (type, user_id, actor_id, listing_id)
      select 'search_match', user_id, listing.seller_id, listing.id from delivered
      returning id, user_id
    )
    insert into public.push_outbox (notification_id, installation_id, installation_generation, recipient_id, is_search_alert)
    select n.id, i.id, i.generation, n.user_id, true
      from notices n join public.push_installations i on i.user_id = n.user_id
      where i.disabled_at is null and i.confirmed_at is not null
        and i.listing_payload_supported and i.search_alert_generation = i.generation
    on conflict on constraint push_outbox_notification_once do nothing;

    if cardinality(subscription_ids) < 250 then
      delete from private.search_alert_queue where listing_id = work.listing_id;
    else
      update private.search_alert_queue set after_search_created_at = page_end_created_at,
        after_search_id = subscription_ids[250],
        next_scan_at = clock_timestamp()
        where listing_id = work.listing_id;
    end if;
  end loop;
end;
$$;

create function private.search_match_push_allowed(p_user uuid, p_listing uuid, p_seller uuid)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1 from private.search_alert_deliveries d
    join public.listings l on l.id = d.listing_id
    join public.saved_search_alerts a on a.user_id = d.user_id and a.created_at <= d.queued_at
    where d.listing_id = p_listing and d.user_id = p_user and l.seller_id = p_seller
      and l.removed_at is null
      and not (p_seller = any (private.sanctioned_users()))
      and private.search_alert_matches(l, a,
        listing_search.document(l.title, l.category, l.course_code, l.description))
      and private.search_alert_unblocked(p_user, p_seller)
  );
$$;

revoke all on function private.queue_search_alert_listing(),
  private.search_alert_matches(public.listings, public.saved_search_alerts, tsvector),
  private.search_alert_unblocked(uuid, uuid),
  private.match_search_alert_batch(),
  private.search_match_push_allowed(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

-- The shared push cron dispatches queued jobs and checks receipts.
select cron.schedule('axis-search-alert-match', '* * * * *', 'select private.match_search_alert_batch()');

-- Extend the shared v2 claim. The legacy claim still skips every notification job.
create or replace function private.claim_push_send_batch(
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
  -- Search jobs fill the remaining capacity after due message and listing jobs.
  with existing_jobs as materialized (
    select o.id
      from public.push_outbox o
     where not o.is_search_alert and (p_include_notifications or o.notification_id is null)
       and ((o.status = 'queued' and o.next_attempt_at <= now())
         or (o.status = 'sending' and o.lease_expires_at <= now()))
     order by o.next_attempt_at, o.id
     limit v_limit
       for update of o skip locked
  ),
  search_jobs as materialized (
    select o.id
      from public.push_outbox o
     where p_include_notifications and o.is_search_alert
       and ((o.status = 'queued' and o.next_attempt_at <= now())
         or (o.status = 'sending' and o.lease_expires_at <= now()))
     order by o.next_attempt_at, o.id
     limit (v_limit - (select count(*) from existing_jobs))
       for update of o skip locked
  ),
  candidates as (
    select id from existing_jobs
    union all
    select id from search_jobs
  ),
  evaluated as (
    select o.id,
           i.expo_push_token as token,
           case
             when o.expires_at <= now()                          then 'expired'
             -- A lost response or expired lease may mean Expo already sent this alert.
             when n.type = 'search_match' and o.attempts >= 1     then 'attempts_exhausted'
             when o.attempts >= 5                                then 'attempts_exhausted'
             when o.message_id is not null
               and (m.id is null or m.receiver_id <> o.recipient_id) then 'source_missing'
             when o.notification_id is not null
               and (n.id is null or n.user_id <> o.recipient_id
                 or n.type not in ('listing_edited', 'search_match') or n.read)
                                                                   then 'source_missing'
             when i.id is null
               or i.disabled_at is not null
               or i.confirmed_at is null
               or i.user_id is distinct from o.recipient_id
               or i.generation <> o.installation_generation
               or (o.notification_id is not null and not i.listing_payload_supported)
               or (n.type = 'search_match' and i.search_alert_generation is distinct from i.generation)
                                                                   then 'installation_changed'
             when o.recipient_id = any (private.sanctioned_users()) then 'recipient_unavailable'
             when n.type = 'listing_edited' and not coalesce(pp.saved_listing_push_enabled, false)
                                                                   then 'preference_off'
             when n.type = 'listing_edited'
               and not private.saved_listing_push_allowed(n.user_id, n.listing_id, n.actor_id)
                                                                   then 'listing_unavailable'
             when n.type = 'search_match'
               and not private.search_match_push_allowed(n.user_id, n.listing_id, n.actor_id)
                                                                   then 'search_unavailable'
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

-- Search receipts use the capacity left after due message and saved-listing receipts.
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
  with existing_jobs as materialized (
    select o.id
      from public.push_outbox o
     where not o.is_search_alert
       and ((o.status = 'ticketed' and o.next_attempt_at <= now())
         or (o.status = 'checking' and o.lease_expires_at <= now()))
     order by o.next_attempt_at, o.id
     limit v_limit
       for update of o skip locked
  ),
  search_jobs as materialized (
    select o.id
      from public.push_outbox o
     where o.is_search_alert
       and ((o.status = 'ticketed' and o.next_attempt_at <= now())
         or (o.status = 'checking' and o.lease_expires_at <= now()))
     order by o.next_attempt_at, o.id
     limit (v_limit - (select count(*) from existing_jobs))
       for update of o skip locked
  ),
  candidates as (
    select id from existing_jobs
    union all
    select id from search_jobs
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
