# Push notifications

Axis sends an OS push notification when someone receives a new message. The
in-app banner (`NotificationBannerContext`) still covers the app while it is
open; push covers it while it is backgrounded or closed.

Message push is on by default after device permission. Updates to saved listings have a separate opt-in.

## What a notification contains

| Field | Value |
| --- | --- |
| Title | `New message` |
| Body | `Open Axis to read it.` |
| Data | `{ "v": 1, "type": "message", "message_id": "<uuid>", "recipient_id": "<uuid>" }` |
| Android channel | `messages` |

No sender name, listing, or message text ever goes into a notification, so
nothing about a conversation reaches a lock screen or the push providers. The
data payload carries only ids. The app uses them once it is open and signed in.

## How it fits together

```
messages INSERT
  └─ trg_enqueue_message_push (0057)      one outbox row per message × device × generation
       └─ push_kick_worker()              pg_net POST, sent after commit (if configured)
            └─ push-dispatch edge function
                 ├─ push_claim_send_batch      SKIP LOCKED lease + eligibility re-check
                 ├─ POST exp.host /push/send   tickets
                 ├─ push_finalize_send
                 ├─ push_claim_receipt_batch   tickets ≥ 15 min old
                 ├─ POST exp.host /push/getReceipts
                 ├─ push_finalize_receipts
                 └─ push_purge_stale
pg_cron, every minute → push_dispatch_tick() → push_kick_worker()   (retries + receipts)
```

### Why the trigger is on `messages`

0013's `notify_on_message()` deduplicates. While a thread already has an unread
`message` notification, the next message inserts nothing into `notifications`.
That's right for the feed and wrong for push. So pushes are enqueued from
`messages AFTER INSERT`, keyed by `message.id`, and two messages in a row push
twice even though the feed shows one row.

### Data model (migration 0057)

| Object | Client access |
| --- | --- |
| `push_preferences` (`message_push_enabled`, default on) | owner `SELECT` via RLS; writes only through `set_message_push_enabled()` |
| `push_installations` (one row per Expo token) | none |
| `push_outbox` | none |
| `register_push_installation(token, platform, id?, capability?)` | `authenticated` |
| `confirm_push_installation(id, generation, capability)` | `authenticated`, current owner and proof required |
| `revoke_push_installation(id, generation, capability)` | `anon`, `authenticated` |
| `push_claim_*`, `push_finalize_*`, `push_purge_stale` | `service_role` only |
| `enqueue_message_push`, `push_kick_worker`, `push_dispatch_tick` | nobody |

Every function pins `search_path = ''` and has `EXECUTE` revoked from `PUBLIC`.

**Ownership and generations.** Registration takes the owner from `auth.uid()`,
never from an argument. Each device (Expo push token, unique) has a
`generation`. These all start a new generation and rotate the device's
revocation capability:

- the device changing accounts
- a re-registration that can't prove the current capability
- a re-enable after the device was detached

New generations are inert until the client saves their credential in SecureStore
and confirms it with `confirm_push_installation`. A lost response or a failed
keychain write cannot enable an unrevokable registration. Unconfirmed leftovers
are removed after 24 hours. Token rotation atomically retires a proven previous
installation, including when the client crashes before saving the new response.

Every outbox row records the generation it was queued for. At claim time the
worker re-checks:

- the message still exists, and its receiver is the row's recipient;
- the device is active and confirmed, owned by that recipient, and on that generation;
- the recipient's preference is on;
- there is no block in either direction between sender and receiver.

A row that fails a claim check is cancelled. Already-claimed or provider-accepted
sends cannot be recalled after an account, preference, or block change. Generic
copy and recipient-checked tap routing limit that in-flight window.

**Revocation capability.** Registration returns a random 244-bit secret once.
The database stores only its SHA-256. Revoking needs the installation id, the
generation, and the capability. The revoke RPC is open to `anon` so a device
that signed out offline can finish cleanup later without a session. Because the
capability rotates with the generation, a late revoke from a previous account
can't detach a later account's registration of the same phone.

**Outbox states.**

```
queued → sending → ticketed → checking → handed_off
   ↑________|          ↑_________|
   (retry, backoff)    (receipt not ready yet)
terminal: handed_off · failed · cancelled · expired · receipt_unknown
```

- `ticketed`: Expo accepted the message (a push ticket).
- `handed_off`: Expo's receipt says it was handed to APNs/FCM.
- Neither state means the phone displayed it. Nothing in the app or the
  database claims handset delivery.
- Jobs expire after 1 hour (the Expo `ttl` is the same).
- A `MessageRateExceeded` receipt clears its old ticket and queues a fresh send
  with bounded backoff; it retains the original attempt and expiry limits.
- Sending is attempted at most 5 times, with exponential, jittered backoff
  (~15 s, 30 s, 60 s, …, capped at 10 min).
- Receipts are polled from 15 minutes after acceptance until Expo's 24-hour
  retention ends. A ticket with no receipt by then ends as `receipt_unknown`.
- `DeviceNotRegistered`, whether from a ticket or a receipt, detaches only the
  installation whose token **and** generation match the job. A device that has
  re-registered since is left alone.
- Terminal jobs are purged after 7 days. Detached devices are purged after 30.

### Delivery semantics: at-least-once

Claims are leased. If a worker dies mid-batch, its lease lapses after 60 s and
another run reclaims the job. That makes delivery into Expo at-least-once. If a
run crashes, or fails to finalize, after Expo already accepted a batch, those
messages are sent again when the lease lapses, and the phone can show a
duplicate "New message". The window is one HTTP round-trip per batch. Expo's
send API takes no idempotency key, so exactly-once isn't attainable from this
side.

## Client

| Module | Role |
| --- | --- |
| `src/repositories/PushRepository.ts` | the only push code that calls Supabase |
| `src/lib/push/native.ts` | the only code that touches `expo-notifications` / `expo-device` / `expo-constants` |
| `src/lib/push/credentials.ts` | installation id, generation, capability and pending revocations, in SecureStore |
| `src/lib/push/lifecycle.ts` | serialized registration with a session epoch |
| `src/lib/push/tapCoordinator.ts` | validates, deduplicates and parks taps until the app can route them |
| `src/lib/push/invitation.ts` | the explanatory copy, and an optional one-time permission invitation |
| `src/hooks/usePushNotifications.ts` | root hooks (registration, tap routing) and the Settings hook |

**Registration lifecycle.** Every operation runs on one promise chain, so a
registration, a token rotation and a sign-out never interleave. A session epoch
is bumped synchronously on every session change and at sign-out. A
registration that completes after its session ended is revoked, not saved.

`QueryProvider.signOut()` detaches push **before** dropping the session:

1. It writes a durable revoke intent.
2. It tries the revoke while the session still exists.
3. It waits at most 2.5 s for that.

If the revoke can't complete, the intent stays in chunked SecureStore records
without eviction or attempt-based abandonment. Later foregrounds/syncs retry it
with bounded exponential backoff, signed in or not. Credentials stored for a
different account than the current one are always retired first. That covers a
session that ended without our sign-out.

The lifecycle never prompts. It registers only when the OS already reports
notifications as allowed, and only for a signed-in account whose profile has
loaded. Guests and onboarding users are never registered. If permission is
turned off in system Settings, the device is detached on the next foreground.

**Permission.** There's no prompt at first launch. Two paths lead to the OS
prompt, and both explain first:

- *Settings › Notifications* (the full path) shows one of four states:
  - not available on this device;
  - "Turn on notifications", which shows the explanation and then the OS
    prompt;
  - "Notifications are off", which opens system Settings;
  - the "Message notifications" switch, saved on the server for the account.
- `invitePushPermission('message' | 'listing')` is an optional, once-per-install
  nudge. A screen can call it right after the user's first sent message or
  posted listing. It does nothing for guests, after any answer, or once shown.
  Chat calls it after a successful message. It checks the originating account
  before showing the explanation and again before requesting OS permission.

**Taps.**

- `usePushTapRouting` handles a cold start through
  `getLastNotificationResponse()` and warm taps through the response listener.
  The same response delivered both ways is handled once.
- A tap is parsed strictly (`src/lib/push/payload.ts`). It is parked until auth
  has restored, the profile has loaded, and the signed-in navigator is mounted
  and ready. It is re-offered on every auth, profile or navigation-state
  change.
- A push whose `recipient_id` isn't the signed-in account is dropped without a
  lookup. Taps parked for more than 10 minutes are dropped too.
- Otherwise, the message is resolved under the reader's own RLS. It routes to
  the exact Chat thread (listing id and partner, including the listing-less
  `null` thread) with a hydrated `Contact`. A message that is gone, a partner
  hidden by a block, or a failed lookup routes to Notifications instead.

**Foreground.** The native handler presents nothing while the app is open. The
existing realtime banner is the foreground surface, so there's never a second
banner.

## Deployment

Nothing here has been deployed. These steps need someone with the project's
credentials. Values in `<>` are placeholders. Never commit the real ones.

### 1. Database

```bash
npx supabase db push   # applies 0057 (after whatever precedes it)
```

0057 needs nothing configured to apply. Until steps 3–4 are done, jobs simply
stay `queued` and expire after an hour.

### 2. Worker secret and function

```bash
openssl rand -hex 32                     # → <dispatch secret>
npx supabase secrets set PUSH_DISPATCH_SECRET=<dispatch secret>
# Only if "Enhanced push security" is turned on for the project at expo.dev:
npx supabase secrets set EXPO_ACCESS_TOKEN=<expo access token>
npx supabase functions deploy push-dispatch --no-verify-jwt
```

`config.toml` also sets `verify_jwt = false` for `push-dispatch`. The function
authenticates the `x-axis-push-secret` header instead, the same pattern as
`report-alert`. It ignores the request body and only sends what the outbox
holds.

### 3. Vault (lets the database call the worker)

In the SQL editor:

```sql
select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/push-dispatch',
                           'push_dispatch_url');
select vault.create_secret('<dispatch secret>', 'push_dispatch_secret');
```

To rotate the secret, `vault.update_secret(...)` it and re-run
`supabase secrets set` with the same value.

### 4. Cron (retries and receipts)

Enable **pg_cron** (Dashboard › Integrations › Cron, or
`create extension if not exists pg_cron;`), then:

```sql
select cron.schedule('push-dispatch-tick', '* * * * *',
                     $$select public.push_dispatch_tick()$$);
```

To check it:

```sql
select jobid, schedule, command, active from cron.job where jobname = 'push-dispatch-tick';
select status, return_message, start_time from cron.job_run_details
 order by start_time desc limit 5;
select status_code, created from net._http_response order by created desc limit 5;
select status, count(*) from public.push_outbox group by status;
```

Without cron, the first send still leaves immediately (the message trigger
kicks the worker), but retries and receipt checks wait for the next message.

### 5. iOS — APNs

- The `expo-notifications` config plugin in `app.json` adds the push
  entitlement. Push is a **native** change: ship a new build. An OTA update
  can't add it.
- Give EAS an APNs key: `eas credentials -p ios` › *Push Notifications: Manage
  your Apple Push Notifications Key* › let EAS create one, or upload an
  existing `.p8` with its Key ID (team `2BTM73D29W`). One key serves
  development and production.
- EAS enables the Push Notifications capability on the App ID during the next
  build.

### 6. Android — FCM V1

- Create a Firebase project and add the Android app `org.dataaxis.axis`.
- Provide its `google-services.json` to the build as `android.googleServicesFile`.
  Use an EAS file environment variable rather than committing it, since the
  repo is public.
- Upload an FCM V1 service-account key: `eas credentials -p android` › *Google
  Service Account* › *Push Notifications (FCM V1)*.
- Until this is done, Android can't obtain a push token. The app carries on
  without push; nothing crashes.
- Android uses the app icon for notifications. A monochrome
  `notification-icon.png` added to the plugin's `icon` option would render
  better.

### 7. Privacy review before submission

- **In-app policy** (`PrivacyPolicyScreen`) now describes the push token, Expo,
  APNs and FCM, the generic preview, the preference and the OS permission.
  Publish the same text at dataaxis.org/privacy.
- **App Store privacy label.** The manifest now declares Device ID, linked to
  the user for App Functionality, without tracking, to cover the retained
  notification token. This is our conservative classification of a device-level
  identifier under [Apple's data definitions](https://developer.apple.com/app-store/app-privacy-details/).
  Match the App Store Connect answers to the shipped implementation before
  submission; the repository does not update those answers automatically.
- **Google Play Data safety.** Review the corresponding Device or other IDs
  declaration for Android. Review **In-app search history** for terms and
  filters saved to the account when a user opts into an alert. The app uses
  this data for app functionality. Expo, Apple and Google process delivery
  of the generic notification.
- **Crash reports.** The push code reports nothing to Sentry, and never logs a
  token or a message id. The worker logs counts and error codes only. The
  Diagnostics label ("not linked to identity") is unaffected.

### 8. Smoke test on a real device

1. Sign in on a device build, then go to Settings › Notifications › Turn on
   notifications › Allow.
2. Check that `select platform, generation, confirmed_at, disabled_at from push_installations
   where user_id = '<uid>'` shows one active row.
3. From another account, send two messages. Two outbox rows should reach
   `ticketed`, and about 15 minutes later `handed_off`.
4. Tap the notification while the app is killed, backgrounded, and signed in as
   a different account. Only the matching account opens the thread.
5. Sign out. The row shows `disabled_reason = 'revoked'`.

## Tests

- `supabase/tests/push_notifications_test.sql`: privileges and grants, owner
  isolation, registration and refresh, two pushes despite feed dedup, leases and
  reclaim, ticket and receipt finalization, preference and block re-checks,
  device hand-over across accounts, stale-generation revoke, and
  `DeviceNotRegistered` scoped to token and generation. Run it with the loop in
  `supabase/LOCAL_DEV.md`.
- `src/__tests__/pushDispatch.test.ts`: the worker's pure core (tickets,
  receipts, retry and backoff, HTTP classification, timeouts, run sequencing).
- `src/lib/push/__tests__/`: payload validation, lifecycle (account changes,
  denied permission, sign-out races, durable revokes, token rotation), and the
  tap coordinator (readiness, dedup, wrong account, fallbacks).
- `src/screens/__tests__/settingsNotifications.test.tsx`: the Settings states.

## Saved listing updates

The notification setting is separate from message push and starts off. A new
unread listing-edit notification queues a generic “Listing update” for each
confirmed device supporting listing alerts and belonging to an opted-in saver. While that update remains
unread, the existing notification feed coalesces further edits to the same item.
At claim time the worker rechecks the recipient, installation generation,
preference, active listing, save, blocks and moderation status. A tap resolves only a listing
notification belonging to the signed-in account, then reads the listing under
that account's usual access rules.

Apply server-safety migrations 0058–0063, ranked search, and then
`20261231214550_saved_listing_push` before deploying the refreshed
`push-dispatch` worker. The previous worker's claim RPC still handles messages
and leaves listing updates to the updated worker. Refresh the signed staging
build and verify the new toggle, a saved listing edit with both apps closed,
tap-to-open, and changing the preference or signing out before a queued retry.
Confirm that neither the listing title nor the seller appears in the preview.

## Saved search alerts

Opt in from a search with no results. Settings › Saved search alerts lists each
saved query and its filters and lets the user turn it off. Search alerts use
ranked search's exact matching rules for newly posted active listings. The
one-minute matcher queues work in batches, and each listing can create one feed
entry per recipient across overlapping searches.

Search alerts reuse the v2 worker and its generic “Listing update” preview.
Only devices confirmed for search alerts through v3 are eligible. The
payload contains the notification and recipient references. Claiming rechecks
the match, remaining subscriptions, listing status, blocks and device
registration. Search sends and receipts use capacity left after due message
and saved-listing work. Each device gets one send attempt because an ambiguous
provider response may already have delivered the push. The feed entry is
available independently of push delivery.

Apply the server safety migrations and revised saved-listing push migration
before the search alert migration. It schedules `axis-search-alert-match`.
Push dispatch depends on the existing `push-dispatch-tick` schedule. The app refreshes search matches through
the REST feed, which serves the new notification type to compatible clients
with the usual account and listing permissions.

Use the role that owns the cron job (`postgres` on hosted Supabase) for
both commands. To pause matching, run
`select cron.unschedule('axis-search-alert-match');`. Already queued alerts
can still dispatch through the shared worker. Resume matching with:

```sql
select cron.schedule('axis-search-alert-match', '* * * * *',
                     'select private.match_search_alert_batch()');
```

The matcher resumes scanning queued listings that are still active and
eligible. Outbox sends expire one hour after enqueue, and a provider ticket
that reaches 24 hours ends as `receipt_unknown`. Feed entries remain
independent of these deadlines. Verify the capability header through the hosted
staging Gateway and test push delivery and tap-to-open on a staged build.
