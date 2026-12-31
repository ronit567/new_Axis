-- Storage must retain its metadata until the Storage API removes the files.
-- Only queue work for accounts that have committed to deletion. The queue and
-- pg_net request both roll back with the account if any cascade fails.
create extension if not exists pg_cron;

create table if not exists private.account_photo_cleanup (
  user_id uuid primary key,
  queued_at timestamptz not null default now()
);
revoke all on private.account_photo_cleanup from public, anon, authenticated;

-- The worker cannot choose an account or object. Give it only queued paths.
create or replace view public.pending_account_photos as
  select o.bucket_id, o.name
  from private.account_photo_cleanup q
  join storage.objects o on o.path_tokens[1] = q.user_id::text
  where o.bucket_id in ('listing-images', 'avatars')
    and not exists (select 1 from auth.users u where u.id = q.user_id);
revoke all on public.pending_account_photos from public, anon, authenticated;
grant select on public.pending_account_photos to service_role;

create or replace function private.dispatch_photo_cleanup()
returns void language plpgsql security definer set search_path = '' as $$
declare
  endpoint text;
  token text;
begin
  if not exists (select from private.account_photo_cleanup) then return; end if;
  -- A successful Storage API removal deletes its object row. Failed batches
  -- stay eligible until the next run, including failures after partial success.
  delete from private.account_photo_cleanup q
    where not exists (select from storage.objects o
      where o.path_tokens[1] = q.user_id::text and o.bucket_id in ('listing-images','avatars'));
  if not exists (select from private.account_photo_cleanup) then return; end if;
  select decrypted_secret into endpoint from vault.decrypted_secrets where name = 'photo_cleanup_url';
  select decrypted_secret into token from vault.decrypted_secrets where name = 'photo_cleanup_secret';
  if nullif(endpoint, '') is null or nullif(token, '') is null then
    raise exception 'Photo cleanup is not configured';
  end if;
  perform net.http_post(url := endpoint, headers := jsonb_build_object(
    'Content-Type', 'application/json', 'x-axis-cleanup-secret', token),
    body := '{}'::jsonb, timeout_milliseconds := 30000);
end;
$$;
revoke all on function private.dispatch_photo_cleanup() from public, anon, authenticated;

select cron.schedule('axis-account-photos', '* * * * *', 'select private.dispatch_photo_cleanup()');

-- Keep 0047 for old builds. During a queued account deletion the listing
-- cascade must leave the same objects for the worker as the account RPC.
create or replace function public.cleanup_deleted_listing_images()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  previous text := current_setting('storage.allow_delete_query', true);
begin
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects o using deleted d
    where o.bucket_id = 'listing-images'
      and o.path_tokens[1] = d.seller_id::text and o.path_tokens[2] = d.id::text
      and not exists (select from private.account_photo_cleanup q where q.user_id = d.seller_id);
  perform set_config('storage.allow_delete_query', coalesce(previous, 'false'), true);
  return null;
end;
$$;

create or replace function public.delete_current_account(expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  user_email text;
begin
  if uid is null or uid is distinct from expected_user_id then
    raise exception 'The signed-in account changed. Please try again.' using errcode = '42501';
  end if;
  select email into user_email from auth.users where id = uid for update;
  if not found then return; end if;
  if user_email is not null then
    delete from public.deleted_account_cooldowns
      where deleted_at < now() - public.signup_cooldown_window();
    insert into public.deleted_account_cooldowns (email_hash, deleted_at)
      values (public.hash_signup_email(user_email), now())
      on conflict (email_hash) do update set deleted_at = excluded.deleted_at;
  end if;
  insert into private.account_photo_cleanup(user_id) values (uid) on conflict do nothing;
  delete from auth.users where id = uid;
  perform private.dispatch_photo_cleanup();
end;
$$;
revoke all on function public.delete_current_account(uuid) from public, anon;
grant execute on function public.delete_current_account(uuid) to authenticated;
