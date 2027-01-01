# Supabase — schema drafts

**Status: DRAFT.** These files are prepared ahead of Phase 2 so they can be
applied quickly once the Supabase project exists. Nothing here has been run
against a live database yet — review before applying.

## Ranked listing search rollout

Apply the server-safety migrations from PR #129 (0058–0063) before the ranked
search migrations (20261231210001 and 20261231210002). Search grants the new
course column to the existing listing roles. The second migration extends the
edit workflow introduced by 0062 so course changes join the existing unread
notification. On a standalone local stack with the legacy edit workflow, that
migration skips notification integration.

The exact-search expression index supports the weighted text match. Guest
search still runs under listing RLS and column grants. In the local guest
query plan, PostgreSQL scanned the active-listing index and applied the
weighted text match as a filter. The expression index did not narrow that
scan. Typo fallback scores the eligible rows with word similarity when
exact matching finds nothing. Measure guest queries with representative
inventory before changing the index or the fallback.

Run `supabase/tests/ranked_listing_search_test.sql` against a local database
with both sets of migrations to verify course posting, legacy writes, and
course edits alongside other changes in the same notification.

## Files

| File | Purpose |
|---|---|
| `migrations/0001_initial_schema.sql` | Tables (`profiles`, `listings`, `saved_listings`, `messages`, `notifications`, `blocks`), indexes, and `enable row level security` on each. |
| `migrations/0002_rls_policies.sql` | RLS policies + the `is_blocked()` helper. Apply **after** 0001. |
| `migrations/0006_saved_listing_counts.sql` | `my_listing_save_counts()` — a `SECURITY DEFINER` RPC, scoped to the caller's own listings, that aggregates `saved_listings` across users (a direct table query is RLS-scoped to the caller's own save row, so it can't produce a real count). |
| `migrations/0007_increment_listing_views.sql` | `increment_listing_views()` — a `SECURITY DEFINER` RPC that atomically bumps a listing's view counter for any authenticated viewer *except the owner* (RLS scopes plain UPDATEs to the seller, which would leave views frozen for real browsers; the owner exclusion stops self-inflation). |
| `migrations/0008_messages_read_receipts.sql` | `messages.read_at` (receiver-only update via column grant), the unread partial index, and adds `messages` to the Realtime publication. |
| `migrations/0009_conversation_list_view.sql` | `conversation_list` view (`security_invoker`): one row per (listing, partner) thread — last message + unread count — for the caller. Backs the Messages inbox. Apply **after** 0008. |
| `migrations/0010_delete_account.sql` | `delete_own_account()` — a `SECURITY DEFINER` RPC that deletes the caller's `auth.users` row; every owned row (`profiles`, `listings`, `saved_listings`, `messages`, `notifications`, `blocks`) cascades away in the same statement via the `on delete cascade` FKs already in 0001. Backs AX-704 (Settings → Danger zone → Delete account). |
| `migrations/0011_reports.sql` | `reports` table (reporter, target user/listing, reason, status) + RLS: reporter can file and read back their own reports; nobody else can. Backs the ReportModal submit flow (AX-703). |
| `migrations/0012_reports_queue.sql` | `reports_queue` view — a plain (non-`security_invoker`) triage view over `reports` that joins in reporter/target names + emails + the listing title, ordered open-first. Revoked from `anon`/`authenticated`, so it's reachable only via Studio / a `service_role` connection. Backs AX-707 (compliance review queue). Apply **after** 0011. |
| `migrations/0013_notifications.sql` | Notification generation: adds `notifications.actor_id`/`read_at`, two `SECURITY DEFINER` triggers that write rows on new message / listing save (with dedup), and locks the placeholder client-INSERT policy so rows are trigger-only. Backs AX-601/602. Apply **after** 0001+0002. |
| `migrations/0014_storage_buckets.sql` | `listing-images` + `avatars` Storage buckets (with size/mime-type limits) and their `storage.objects` policies (authenticated upload to own prefix, public URL read via the bucket's `public` flag, owner-only delete). |
| `migrations/0015_reports_grants.sql` | Table GRANTs for `public.reports` — 0011 created the table + RLS but no grants, and this project doesn't auto-grant new tables (see 0005), so `authenticated` can actually file/read their own reports. Apply **after** 0011. |
| `migrations/0016_notifications_realtime.sql` | Adds `notifications` to the Realtime publication so the live bell streams INSERT/UPDATE events (RLS-scoped per subscriber). Apply **after** 0013. |
| `migrations/0017_test_notification.sql` | `create_test_notification()` — a dev-only `SECURITY DEFINER` RPC that inserts a canned actorless notification for the caller (client INSERT stays revoked), to exercise the insert → realtime → bell pipeline by hand. Apply **after** 0013. |
| `migrations/0018_signup_email_hook.sql` | `hook_restrict_signup_email()` — a Postgres function meant for Supabase Auth's before-user-created hook, rejecting signups whose email isn't `@uwo.ca`/`@alumni.uwo.ca`, plus the Studio-editable `signup_email_exceptions` whitelist table it consults (seeded with the Apple App Review demo account). The hook itself still needs to be enabled in the Dashboard — see "Design decisions baked in" below. |
| `migrations/0028_auth_hook_schema_usage.sql` | `grant usage on schema public to supabase_auth_admin`. 0018 granted EXECUTE on the hook function but not USAGE on the schema holding it — and schema USAGE is checked first, so the auth server could not resolve the function at all. Symptom: **every signup fails with HTTP 500 `unexpected_failure`** once the Before User Created hook is enabled. Apply **after** 0018 and before enabling that hook. |
| `migrations/0029_delete_account_storage.sql` | Extends `delete_own_account()` to also delete the caller's rows in `storage.objects` for `listing-images` and `avatars`. Storage has no FK to `profiles`/`auth.users`, so 0010's cascade never reached it — a deleted user's avatar and listing photos stayed in public buckets, still fetchable at their original URLs. Apply **after** 0010 and 0014. |
| `migrations/0030_listing_delete_storage.sql` | Statement-level `AFTER DELETE` trigger on `listings` that removes that listing's objects from `listing-images`. Covers the second path to the same orphan 0029 fixed: deleting one listing left its photos publicly fetchable. Statement-level (with a transition table) so an account cascade deleting N listings runs one storage delete, not N. Apply **after** 0014. |
| `migrations/0031_signup_cooldown.sql` | 14-day re-signup cooldown after account deletion, enforced inside `hook_restrict_signup_email()`. `delete_own_account()` records a **SHA-256 of the email** (never the address) in `deleted_account_cooldowns`; expired rows are purged on write, so no cron is needed. The `signup_email_exceptions` whitelist outranks the cooldown so App Review can re-create its demo account. Apply **after** 0018 and 0029. |
| `migrations/0032_content_filter.sql` | Server-side content filter for user-generated text (App Store Guideline 1.2). A locked-down `banned_terms` table plus `BEFORE` triggers on `listings(title, description)`, `messages(body)`, `profiles(name, bio)`, and `reviews(body)`. Whole-word regex matching via `\m…\M`, so ordinary marketplace copy ("Cocker Spaniel", "Dickens") is never a false positive. Living in Postgres rather than the client means a modified client can't skip it. The term list is Studio-editable with no code change, and is revoked from client roles so abusers can't read the evasion list. Apply **after** 0020. |
| `migrations/0033_blocked_users.sql` | `my_blocked_users()` — the read side of the Settings → Blocked users screen. A plain `blocks join profiles` from the client returns NULLed-out profile columns, because `profiles_select` hides profiles across a block in *both* directions; this is `SECURITY DEFINER` to read past that, scoped to `blocker_id = auth.uid()` so a caller only ever sees people they blocked themselves. The delete side needs no schema work (`blocks_delete_own`, 0002). Apply **after** 0002. |
| `migrations/0034_authenticated_browse.sql` | Scopes `profiles_select_public` / `listings_select_public` to `authenticated` and revokes anon's SELECT grants. 0002 allowed anon reads for signed-out browsing the app never shipped, which — with the anon key inlined in the JS bundle — made the whole student directory enumerable. Also drops the two rogue `USING (true)` policies found live in prod (dashboard-created, never in a migration) so the drift can't recur. Apply **after** 0002+0005. |
| `migrations/0035_review_demo_account.sql` | Replaces 0018's placeholder `applereview@axis.app` whitelist row with the real App Review demo address. **Apply before creating the auth user** — the before-user-created hook fires for dashboard-created users too, so the row must exist first. Carries the address only; the password belongs in App Store Connect, never here. Apply **after** 0018. |
| `migrations/0036_rate_limits.sql` | Per-user throttles on the two unbounded abuse surfaces: `BEFORE INSERT` triggers capping messages at 20/minute and 300/hour per sender, and reports at 20/day plus no duplicate open report against the same target. Enforced in Postgres, not the client, so a direct PostgREST call can't skip them. The duplicate guard is what keeps the 24-hour response commitment in CommunityGuidelinesScreen keepable. Apply **after** 0011. |
| `migrations/0037_drop_test_notification.sql` | Drops `create_test_notification()` (0017). The `__DEV__` gate on the button that drove it is client-side, but the function was live in prod and reachable over PostgREST by anyone holding the anon key — dev tooling served as product surface, and a hidden feature under Guideline 2.3.1. Dropped rather than revoked so a dashboard mis-click can't restore it. Apply **after** 0017. |
| `migrations/0038_revoke_trigger_function_execute.sql` | Revokes the default PUBLIC EXECUTE grant from the four trigger functions left exposed as RPCs (`notify_on_message`, `notify_on_saved_listing` from 0013; `guard_engaged_listing_edit`, `notify_on_listing_edit` from 0021), and narrows `my_listing_save_counts()` (0006) to `authenticated` — 0006 granted to `authenticated` but never revoked PUBLIC, which is what let `anon` in. Postgres grants EXECUTE to PUBLIC by default and PostgREST publishes anything EXECUTE-granted, so not writing a GRANT is not the same as withholding one. Trigger firing is unaffected: Postgres never consults the invoking user's EXECUTE privilege on a trigger function. Apply **after** 0006, 0013, and 0021. |
| `migrations/0039_private_avatars.sql` | Flips the `avatars` bucket to `public = false` and converts `profiles.avatar_url` from a public URL to an object path (a signed URL expires, so it can't be persisted — clients sign at render time via `src/lib/avatarUrls.ts`). A public bucket serves objects over an unauthenticated route that bypasses RLS, so student profile photos were world-readable to anyone holding the URL even after 0034 closed anonymous profile reads. **Widens avatar SELECT to any authenticated user** — `createSignedUrl` goes through RLS, so 0014's owner-only policy would let a user sign only their own photo; the RESTRICTIVE backstop is split by command so writes stay owner-scoped. Net: internet-wide-forever → signed-in-user-for-an-hour. `listing-images` stays public on purpose. Apply **after** 0014 and 0034. |
| `migrations/0040_revoke_anon_table_privileges.sql` | `revoke all on all tables in schema public from anon`, plus `alter default privileges ... revoke all on tables from anon` so new tables don't inherit them again. 0034 revoked anon's SELECT but left `Dxtm` (TRUNCATE/REFERENCES/TRIGGER/MAINTAIN) on every table — never granted by a migration, inherited from the `grantor=postgres` default privilege. TRUNCATE is not row-level, so RLS does not constrain it. Not reachable via PostgREST (which only issues SELECT/INSERT/UPDATE/DELETE and RPCs), so this closes a latent over-grant. `authenticated` is untouched — 0005's explicit grants are what make browsing work. Apply **after** 0005 and 0034. |
| `migrations/0041_function_search_path.sql` | Pins `search_path = ''` on `hash_signup_email()` and `signup_cooldown_window()` — the last two functions in the schema with `proconfig = NULL`, and the Supabase advisor's remaining `function_search_path_mutable` findings. Neither is `SECURITY DEFINER`, so the exposure is small, but both are called from inside `hook_restrict_signup_email()`, which is. Uses `ALTER FUNCTION ... SET` rather than `CREATE OR REPLACE` so the bodies are preserved byte for byte — restating `hash_signup_email` would risk changing the digest that every row in `deleted_account_cooldowns` is matched against. Apply **after** 0031. |
| `migrations/0042_rls_initplan.sql` | Wraps `auth.uid()` as `(select auth.uid())` in all 31 public-schema policies, so Postgres hoists it into an InitPlan and evaluates it once per statement instead of once per row — the advisor's `auth_rls_initplan` findings. **Performance only; no policy gains or loses a row.** Generated from `pg_policies` on production by two textual rules, and reversing them reproduces every original expression byte for byte. `storage.objects` is left alone (not flagged, Supabase-owned, includes the 0014 RESTRICTIVE guard). Run `tests/rls_policies_test.sql` against a local stack before pushing. Apply **after** 0002 and every later policy migration. |
| `migrations/0043_report_alerts.sql` | Gives the 24-hour triage promise a notification path. Installs `pg_net`, grants `service_role` `SELECT` on **`reports_queue` only** (0012 left it without one, which is why moderation was Studio-only), and adds an `AFTER INSERT` trigger on `reports` that posts the report id to the `report-alert` edge function, which emails the joined row. Configuration is read from Vault, so no secret is in git; with the secrets absent the trigger warns and the insert still commits. `AFTER`, so a report rejected by `trg_reports_rate_limit` (0036) never raises mail. Apply **after** 0011, 0012 and 0036. |
| `migrations/0044_report_reviews.sql` | Makes a review reportable. Adds `reports.target_review_id`, widens `reports_target_type_check` to the four `ReportTarget` values and `reports_target_present` to accept the new column, and rebuilds `reports_queue` to join the review body, rating and seller through (rebuilt rather than replaced because `CREATE OR REPLACE VIEW` can only append columns). 0012's revokes and 0043's `service_role` grant are re-applied with it. The author-delete half needed no migration — `reviews_delete_reviewer` and the DELETE grant have shipped since 0020. Apply **after** 0011, 0012, 0020 and 0043. |
| `migrations/0047_storage_delete_flag.sql` | Fixes account and listing deletion on current Supabase Storage. `storage.protect_delete()` (supabase/storage#817) is a `BEFORE DELETE ... FOR EACH STATEMENT` trigger on `storage.objects` that raises `42501` unless `storage.allow_delete_query = 'true'`, so `delete_own_account()` (0029/0031) and `cleanup_deleted_listing_images()` (0030) aborted their whole transaction — even for users with no uploads. Redefines both with that flag set immediately before their storage `DELETE` and restored immediately after (transaction-local). Deleting the row still orphans the underlying blob, as before. Apply **after** 0031. |
| `migrations/0053_guest_browse.sql` | Guest browsing for App Review Guideline 5.1.1(v), which rejected the build because products could not be seen without registering. Adds `listings_select_guest` (`to anon`, `status = 'active'`) and a **column-level** `SELECT` grant to `anon` on every `listings` column except `seller_id`, so a guest can read what is for sale but not who is selling it: `select=*` or any filter on `seller_id` fails at the grant. `profiles` stay exactly as 0034 left them (no anon access), so the student directory is still not enumerable; listing photos were already public (0014/0039). anon gains no write, function or other table. Keep the column list in step with `GUEST_LISTING_COLUMNS` in `src/repositories/mappers.ts`. **Apply before shipping a build with guest browsing** — without it the guest feed fails at the grant. Apply **after** 0034, 0040 and 0048. |
| `migrations/0058_server_fields_and_limits.sql` | Narrows client `INSERT`/`UPDATE` to the columns the app sends, so dates, view counts, a new listing's status, read times and a report's status are always the server's. Adds limits on text, price and photo count, requires listing photos to be files in that listing's own `listing-images` folder and an avatar to be in its owner's folder, bounds how many listings and new conversations one person can start in a rolling day, and only accepts a message naming a listing that belongs to one of the two people. Sent messages can no longer be deleted by clients (`conversation_hides` is how one side tidies up), and a save needs a listing the saver can see. The limits live in triggers that test a field only when it changes, never in `CHECK` constraints, so rows written earlier can still be sold, read or repriced. Adds `private.settings`; **set `storage_base` there on a hosted project** (see the file header). Apply **after** 0057. |
| `migrations/0059_durable_reports.sql` | Makes a report outlive what it is about. Its links to people and listings become `ON DELETE SET NULL` (dropping `reports_target_present`, which that would violate), and `private.report_evidence` keeps a copy of both people, the listing and their latest messages from the moment of filing. Adds an optional note, the reasons `scam`, `threat`, `explicit` and `underage`, `resolved_at`/`resolution_note`, and a private `evidence` bucket that `report-alert` copies the photos into. The server fills in who a listing report is about. Hourly maintenance and new reports retry outstanding copies and clean up closed reports after 180 days. `reports_queue` shows filed details alongside current values, and `evidence_status` says whether the copy is complete, waiting, stalled or missing. Queues photos of deleted listings and accounts for the Storage API instead of deleting their rows, and keeps any photo that a report still needs or that a listing or profile shows. **Deploy `report-alert` in the same step.** Apply **after** 0058. |
| `migrations/0060_moderation_commands.sql` | Moderation as single calls from the SQL editor: `mod.remove_listing`, `suspend`, `ban`, `lift`, `resolve`, `lookup`, `photo_status` and `skip_photo_copies`, each decision writing a row to `mod.actions` (see `docs/MODERATION.md`). Suspensions and bans live in `private.sanctions` with a hash of the address and no link to the account, are checked on every write and upload, when a phone is registered or confirmed and as each alert is sent, and hide the person's listings; `listings.removed_at` hides one listing. Sign-up and address changes share `private.email_refusal()`: suspended and banned addresses, the deletion cooldown (now compared without a "+" part), Western addresses only, and no new "+" addresses, with `signup_email_exceptions` outranking all of it and one neutral answer for the first two. Hourly maintenance removes inactive, unconfirmed sign-ups after a day. The report job retains moderation decisions for two years independently of current bans. **Test a sign-up right after applying it.** Apply **after** 0059. |
| `migrations/0061_private_saves.sql` | A save notification no longer says who saved: `actor_id` is null on new and existing `listing_saved` rows (a constraint keeps it so), with one unread notification per listing. Profile photos can be signed or listed only when they are the current photo of a profile the reader can see, or sit in the reader's own folder; this replaces 0039's any-signed-in-user policy. Apply **after** 0060. |
| `migrations/0062_edits_without_review.sql` | A seller can change any field of a live listing at any time; the hold on title, category, condition and photos (0024/0025) is gone. The first change that matters to someone who saved or asked about the listing sets the server-owned `listings.edited_at` (readable signed out), and tells savers and chat partners with a `listing_edited` notification that lists what changed in `changes`. It is never sent across a block, and a person has at most one unread per listing: later edits are folded into it. Version 1.0 still files `listing_edit_requests`; a trigger now applies them on insert, and requests waiting when this runs are applied, or closed as rejected if they no longer meet the rules. |
| `migrations/0063_hidden_categories.sql` | `private.settings.hidden_categories`, a comma-separated list (`Tickets` to begin with), names the categories no longer offered. A new listing cannot use one, and an edit has to move the listing out of it. Listings already posted stay up and can be sold, relisted or deleted. Changing the list is one `update` in the SQL editor; the app's own list is `src/constants/categories.ts`. |
| `migrations/20261231232500_report_and_edit_locks.sql` | What happens when people's work overlaps. A report takes a hold on the photos of everyone it needs, before it reads anything and until it commits, so none of them can be removed before the report is visible. Only removals respect it: a worker leaves a busy owner's photo queued for its next run instead of waiting, and the app's own removals wait their turn. If Postgres refuses the hold to resolve a deadlock, it is asked for again, three times in all; after that the people, listing and messages are saved and the photo list is left to the worker, shown as `photos not listed`. `next_report_photos()` tries again when the alert goes out, and hourly maintenance after that. `mod.skip_photo_copies` and those retries take turns, so photos a moderator gave up on are not listed again. A version 1.0 edit request now locks its listing before the seller's profile, the order an account deletion uses, and `private.apply_pending_edits()` does the same for all the listings it will change. Functions and one trigger only. Apply **after** 0062. |
| `migrations/20261231220005_saved_search_alerts.sql` | Opt-in saved searches, scheduled listing matching, generation-scoped v3 push capability and shared push claim prioritization. Apply after ranked search and saved-listing push. |
| `tests/rls_policies_test.sql` | Owner-vs-non-owner-vs-anon-vs-blocked policy tests for the table RLS (0001+0002), the storage.objects policies (0014), **and** `my_listing_save_counts()` scoping (0006). Scenario 5 asserts what a guest (anon) can and cannot do: active `listings` only, never `seller_id` or a sold row, no writes (0053), and `profiles` locked out outright (0034). Run **after** 0001+0002+0006+0014+0034. |
| `tests/server_fields_and_limits_test.sql` | Server-owned fields and limits (0058): the app's own inserts pass, every server-owned column is refused, each limit is tested on both sides, photo addresses are checked with and without `storage_base`, rows older than the limits still work, daily limits count server time and survive a delete, and neither side can delete a message. Run **after** 0058. |
| `tests/durable_reports_test.sql` | Durable reports (0059): the row version 1.0 sends is accepted, a listing report names the real seller, the copy survives the listing and both accounts, notes and new reasons, duplicate rules, retention, photo paths, that a failed copy never costs the report and is told apart from having no photos, and that neither clients nor `service_role` can read the copies. Run **after** 0059. |
| `tests/moderation_commands_test.sql` | Moderation (0060): every kind of write refused during a suspension and allowed again after it, listings hidden from students and guests, a ban that ends sessions and holds for the address once the account is gone, removed listings that cannot be relisted, one audit row per command, refused typing mistakes, sign-up and address-change rules, and the clean-up of unconfirmed sign-ups. Run **after** 0060. |
| `tests/listing_edits_test.sql` | Edits without review (0062): every field can be changed on a saved listing, `edited_at` moves only for a change that matters to someone, who is notified and who is not (blocked, unrelated, the seller), one unread row that collects several edits, a request from version 1.0 applied on insert, and a request that breaks the rules leaving the listing as it was. |
| `tests/hidden_categories_test.sql` | Hidden categories (0063): refused on a new listing and on an edit whatever the capitals or spacing, an older listing still visible, sellable and relistable, an edit that picks another category accepted, and the list itself out of clients' reach. |
| `tests/safety_interactions_test.sql` | 0058–0063 next to photo cleanup, replies, reactions and push: quoted replies and reactions pass the narrower grants, a suspension covers reactions but not taking one back, a ban detaches that person's phones and a session still open cannot reconnect them, a queued alert is cancelled during a suspension, the current app's account deletion uses the plain address for the cooldown, and photos a report still needs stay off the cleanup list until they are copied. |
| `tests/overlapping_work_test.sql` | Overlapping work (20261231232500), in one session: owners are held in order before a copy is made, a refusal is tried again a limited number of times and then leaves the copy whole and its photos held through an edit, a removal and an account deletion, no list is made without the hold, the alert's request and the hourly run each finish the job, and an edit request locks its listing first. Run **after** 20261231232500. |
| `tests/two_sessions_test.sql` | The same with real sessions, over `dblink`: a worker and a report that need the same people in opposite orders, removals while a report is filed but not committed, a real deadlock that is retried and one that is not resolved, and a moderator giving up on photos just before and just after the worker lists them. Commits a few rows of its own (`ae650000-…`) and deletes them again. Run **after** 20261231232500. |
| `tests/content_filter_test.sql` | Content-filter tests (0032): clean listings and messages post fine, banned terms in listing title/description, message body, and profile bio are all rejected, matching is case-insensitive and whole-word only (no Scunthorpe false positives), and `banned_terms` is unreadable by client roles. Run **after** 0032. |
| `tests/messages_read_receipts_test.sql` | Read-receipt + `conversation_list` policy tests (receiver-only `read_at` writes, column-grant immutability, unread counts). Run **after** 0008+0009. |
| `tests/delete_account_test.sql` | `delete_own_account()` tests: anon has no EXECUTE grant, the caller's full cascade graph (profile/listing/saved_listing/messages-both-directions/notification/blocks) is gone, an unrelated user's rows are untouched, and calling it again post-delete is a no-op. Run **after** 0010. Installs Supabase Storage's delete guard when the local stack lacks it, proves it is armed, checks that neither path leaves `storage.allow_delete_query` on, and that both, and a deletion from the dashboard, queue their photos for the worker. |
| `tests/signup_cooldown_test.sql` | Cooldown tests: a just-deleted address is refused with a 403 and an explanatory message, capitalisation can't evade the hash, an expired window allows signup again without deleting the row, the whitelist outranks the cooldown, the domain rule still applies, and the table never holds a readable address. Run **after** 0031. |
| `tests/reports_test.sql` | Reports policy tests (reporter can file + read own, cross-user select/insert denied, anon denied, a report naming nothing refused). Run **after** 0011. |
| `tests/reports_queue_test.sql` | `reports_queue` tests: anon + authenticated are both denied (revoked), and the view owner sees the report with reporter/target names + emails + listing title joined in. Run **after** 0012. |
| `tests/notifications_test.sql` | Notification trigger + RLS tests: message/save triggers generate rows (with dedup), a save never names the saver (0061), client INSERT is revoked, and `create_test_notification()` inserts an actorless row for the caller only. Run **after** 0013 (and 0017 for the RPC scenario). |
| `tests/signup_email_hook_test.sql` | `hook_restrict_signup_email()` tests: Western/alumni domains + the whitelist allow, non-Western/spoofed-suffix/missing emails reject with a 403, case is normalized, and only `supabase_auth_admin` (never `anon`/`authenticated`) can reach the function or the exceptions table. Run **after** 0050. |
| `tests/report_alerts_test.sql` | Report-alerting tests (0043): a report still files when the Vault secrets are absent (the misconfigured case, which a test transaction reproduces for free), `reports_notify_new` is attached as `AFTER INSERT ... FOR EACH ROW`, `service_role` can read `reports_queue` but still not `reports`, `profiles` or `listings`, `anon`/`authenticated` remain locked out of the queue, and `notify_new_report()` is not executable by either app role. Scenario 7 (0046) checks that a duplicate report is still rejected and that its message no longer names a response time. |
| `tests/drop_reviews_test.sql` | Review-removal tests (0045): `reviews`, `enforce_review_content()` and `reports.target_review_id` are gone, `reports_queue` has no review columns and is still `service_role`-only, a `'review'` report target is rejected, a user report still files through the rewritten rate-limit trigger and its duplicate guard still fires, and a report naming nothing is still rejected. Run **after** 0045. |

## Password reset (recovery)

Same code-based shape as signup, and the same Dashboard requirement: the stock
recovery email sends `{{ .ConfirmationURL }}` (a link), but `ResetPasswordScreen`
asks the user to type a code, so the template must render `{{ .Token }}`.

Flow: SignIn -> "Forgot password?" -> `ForgotPassword` (enter email) ->
`ResetPassword` (code + new password) -> `verifyOtp(type: 'recovery')` signs the
user in -> `updateUser({ password })` applies the new password.

**Cloud project:** Authentication -> Emails -> *Reset Password* -> paste
`supabase/templates/reset_password.html`, subject `Your Axis password reset code`.
Requires custom SMTP, same as the confirmation template.

Note `resetPasswordForEmail()` does **not** error on an unknown address — that
is deliberate anti-enumeration on Supabase's side, so the UI must never claim
an email was definitely sent. `ForgotPasswordScreen` advances to the code screen
either way and the copy reads "if an Axis account exists for...".

## Email verification (@uwo.ca gate)

Signup is gated twice: the app checks the domain for fast feedback, and the DB
hook enforces it so a direct `supabase.auth.signUp` call with the anon key
can't get around the client. A user then has to type a 6-digit code mailed to
that address, which is what proves the mailbox actually exists.

Flow: `CreateAccountScreen` → `signUp()` returns `'verify'` → `VerifyEmail`
(6-digit entry) → `verifyOtp()` establishes the session → `SetupProfile`.

`config.toml` covers the **local stack only**. The cloud project needs the same
three settings applied by hand in the Dashboard:

| # | Dashboard location | Setting |
|---|---|---|
| 1 | Authentication → Providers → Email | **Confirm email: ON** |
| 2 | Authentication → Emails → *Confirm signup* | Replace the body with `supabase/templates/confirm_signup.html` (it renders `{{ .Token }}`), subject `Your Axis confirmation code` |
| 3 | Authentication → Hooks → *Before User Created* | Postgres function → `public.hook_restrict_signup_email` |

Each one is load-bearing:

- **Without (1)**, `signUp()` returns a live session, so it reports
  `'signed-in'` and the app skips `VerifyEmail` entirely — an unverified
  address walks straight into the app.
- **Without (2)**, Supabase sends its stock template built on
  `{{ .ConfirmationURL }}` — a magic *link*. There is no code to type, so the
  6-digit screen can't be completed.
- **Without (3)**, the @uwo.ca rule is client-side only and trivially bypassed
  (this is the toggle migration 0018 says must be flipped by hand).

`otp_length` must stay **6** to match `CODE_LENGTH` in
`src/screens/VerifyEmailScreen.tsx`.

Non-Western signups are rejected by the hook with a 403 and the message
"Only @uwo.ca email addresses can join Axis." Reviewer/demo addresses go in
`public.signup_email_exceptions` (Studio-editable) rather than in code.

## How to apply (once Supabase is connected)

- **Via the local stack** (preferred for dev): `npx supabase db reset` applies
  every migration `0001`–`0018` in filename order, then loads seed data — see
  `LOCAL_DEV.md`.
- **Via the Supabase MCP server**: run migrations `0001`–`0018` in order.
  I can drive this directly once the MCP is connected.
- **Via the dashboard**: paste each file into the SQL editor in order.
- **Via the CLI**: `supabase db push` if you wire up the local CLI + project ref.

Once the schema is up, run `sh scripts/test-database.sh`. It runs every suite in
`tests/` and the `report-alert` email tests, stopping at the first failed
assertion; CI runs the same script against a fresh database on every pull
request. Each suite is a transaction that `rollback`s, so it leaves nothing
behind.

After the tables exist, regenerate app types:
`npx supabase gen types typescript --project-id <ref> > src/types/supabase.ts`

## Design decisions baked in (flag if you disagree)

- **Public read is `anon` + `authenticated`** — active listings and profiles are
  readable even signed-out (the ticket AC: "anonymous/authed users can read
  public/active listings"). Only `status = 'active'` listings are public; a seller
  additionally sees their own listings in any status (e.g. `sold` in
  ManageListings). ⚠️ This exposes student names/programs to anonymous callers —
  to require sign-in instead, change `to anon, authenticated` → `to authenticated`
  on the `profiles_select_public` and `listings_select_public` policies. All other
  tables are private to the owner/participants.
- **Blocks are enforced at the query layer.** `public.blocks` is a directed table
  (`blocker_id` blocked `blocked_id`), but `is_blocked(a, b)` treats it as
  **mutual** for visibility: a block hides each user's listings and profile from
  the other, and prevents *new* messages in either direction. Existing message
  history between the two stays readable to both — blocking stops new contact,
  it doesn't erase a conversation either side may still need (e.g. a pickup
  arrangement) — though since profiles are also hidden, that preserved thread
  will render without a name/avatar for the now-blocked party.
  `is_blocked()` is `SECURITY DEFINER` so it can see the reverse direction (you
  can't `select` rows where someone blocked you, but the policy still needs to
  honor them), and `EXECUTE` is granted to `authenticated` only — anon never
  needs it, and granting it would let PostgREST expose it as a callable RPC that
  lets an unauthenticated caller probe block relationships directly. It also
  requires the caller to be one of the two parties passed in — otherwise it
  returns `false` unconditionally — so an authenticated user can't call
  `is_blocked(userB, userC)` for two *other* arbitrary users and learn their
  block relationship. This is the enforcement layer; the ReportModal UI wiring
  is AX-703.
- **No `CHECK` on `listings.category`** — the canonical list now lives in
  `src/constants/categories.ts` (`LISTING_CATEGORIES`) and is enforced at the app
  level. Left as free text in the DB for flexibility (adding a category shouldn't
  require a migration); add a `CHECK` here later if you want DB-level enforcement.
- **`condition` is nullable** with a `CHECK` for `'Like new' | 'Good' | 'Fair'`
  so free/trade items can omit it.
- **`notifications` insert policy is a placeholder** (owner-scoped). Real
  notification creation likely happens via triggers/service-role — revisit when
  that flow is designed.
- **`profiles.verified` is retained** to match the `SellerProfile` type, but the
  "Western verified" UI was removed (commit 013c3d8) — currently unused.
- **Account deletion is a hard delete, not an anonymized tombstone** —
  `delete_own_account()` (0010) deletes `auth.users` and lets the existing
  cascades remove everything reachable from it, *including* a shared message
  thread where the deleted user was the sender or receiver (the row has no
  per-party copy, so it's one delete for both sides). This is a deliberate
  narrower choice than "preserve the other party's copy, anonymize the
  sender" (the pattern this file already uses for *blocking*, where the
  thread survives and just loses the name/avatar) — doing that for deletion
  would require dropping the `profiles.id → auth.users.id` cascade FK and
  adding a `deleted_at` tombstone column so a profile can outlive its auth
  user, which is a real schema/architecture change, not a follow-on of this
  ticket. AX-704's AC is "deleting an account removes the user and their
  listings/messages" — this matches that literally. Revisit if the product
  wants counterparty history preserved.
- **`reports` is a queue, not a full moderation system.** `status` moves
  `open → reviewing → resolved/dismissed`, but nothing in this migration moves
  it — there's no admin UI or role yet, so the queue is reviewed by hand in the
  Supabase **Studio SQL editor**, which connects as `postgres`. Note that
  `service_role` will *not* work here despite the name: it holds only
  `REFERENCES, TRIGGER, TRUNCATE` on `reports`/`listings`/`profiles` and no
  SELECT, so a service-key REST call against `reports_queue` fails on
  privileges. The published contact is `axis.app@outlook.com` (the address on
  `TermsOfServiceScreen`, `CommunityGuidelinesScreen` and Settings). See
  `docs/MODERATION.md` for who watches the queue and how often.
  Revisit once there's real moderator tooling.
- **`hook_restrict_signup_email()` (0018) isn't live until it's wired up by
  hand** — Dashboard → Authentication → Hooks → "Before User Created" →
  Postgres function → `public.hook_restrict_signup_email`. There's no
  migration-level way to register an Auth hook, so until that toggle is set
  the function exists in the schema but is never called and signup is
  unaffected. The placeholder `applereview@axis.app` row seeded here was
  replaced by the real App Review demo address in **0035** — see that
  migration for the ordering constraint (the whitelist row must exist before
  the auth user is created, since the hook fires for dashboard-created users
  too). Client-side validation (`isWesternEmail`,
  `src/lib/email.ts`) stays as the first-line UX (instant feedback on
  `CreateAccountScreen`); the hook is the server-side enforcement backstop for
  anyone who bypasses the client. A hook rejection surfaces to the app as a
  thrown `AuthApiError` from `signUp()`.

## Not included on purpose

- No auto-create-profile trigger on signup. The onboarding flow is meant to
  insert the profile explicitly (via `ProfileRepository.upsert`). If you'd rather
  auto-create a stub profile on `auth.users` insert, that's a one-trigger add —
  say the word.
- **Storage "public read" is served by the bucket's `public = true` flag, not
  by an RLS policy.** `getPublicUrl()` uses the `/object/public/` route, which
  bypasses RLS, so anyone with a stored image URL can render it while signed
  out (that's the "public read" the ticket asks for). The `select` policy on
  `storage.objects` is a separate concern — it only governs the RLS-gated
  paths (`list()` and authenticated `download()`) — and is scoped **owner-only**
  (same `(storage.foldername(name))[1] = auth.uid()::text` predicate as
  insert/delete), *not* broadly `to authenticated`. This stops any signed-in
  user from `list()`-enumerating the whole bucket and harvesting every
  seller_id / listing_id present; owners can still list their own uploads.
- `file_size_limit` (5 MB listing-images, 2 MB avatars) and `allowed_mime_types`
  (`image/jpeg`, `image/png`, `image/webp`) are enforced at the bucket level as
  a baseline guardrail against arbitrarily large or non-image uploads, ahead of
  the real compression/validation pipeline (AX-401).
- No update policy on either bucket — a replaced image/avatar is a delete +
  insert client-side, not an in-place overwrite.
- Storage policies are covered by `tests/rls_policies_test.sql` (scenarios 6–9):
  owner-prefix upload allowed / cross-prefix upload rejected, owner-scoped
  select (no cross-user enumeration), owner-only delete, and anon locked out of
  the RLS-gated paths.
- `StorageRepository.uploadListingImages`, compression, upload progress, and
  the avatar upload UI are separate (AX-401 / AX-403) — this migration is only
  the bucket + policy layer.

### Version 1.1 account deletion and chat rollout

Before shipping the new client, deploy the `photo-cleanup` function and apply
migrations 0054 and 0055. Older clients retain their existing deletion RPC.
The new RPC verifies the account ID and commits photo cleanup with the account
deletion. A missing cleanup configuration rolls back deletion when photos are
pending. No production secret belongs in the app or repository.

1. Set a dedicated random `PHOTO_CLEANUP_SECRET` in the project's Edge Function
   secrets. Store the same value in Vault as `photo_cleanup_secret`. Store the
   full HTTPS URL of the deployed function in Vault as `photo_cleanup_url`.
2. Run `npx supabase functions deploy photo-cleanup` against the intended
   project. The webhook checks its own secret. The function uses Supabase's
   built-in server credentials for Storage.
3. Apply the migrations. Confirm that the `axis-account-photos` cron job is
   active. Delete a test account with an avatar and a listing in staging.
   Verify that the files disappear from Storage and the service-only view
   `public.pending_account_photos` drains. Test old public photo URLs too.

The worker runs immediately after commit and retries every minute in batches
of 500. Public listing URLs may still work until Storage removes the files.
Investigate persistent rows in `private.account_photo_cleanup` using the Edge
Function and cron logs. Keep the worker running until the queue drains.
Migration 0055 aligns unread counts with the visible 200-message chat window.

### Version 1.1 server safety rollout

Migrations 0058 to 0063 follow 0057 and go in before the new client: it reads
`listings.edited_at`, `notifications.changes` and the new report reasons.
Version 1.0 keeps working against them, including its edit requests, which are
applied as they arrive.

1. Set up `photo-cleanup` as above, and deploy `report-alert` and set its secrets
   (see its header). The same value and the function's URL go into Vault as
   `report_alert_secret` and `report_alert_url`. **Both workers have to be running
   before 0059**: from then on every removed photo goes through them.
2. Read any waiting rows in `listing_edit_requests`. Applying 0062 publishes
   them; set the ones you do not want to `rejected` first.
3. Apply the migrations, then set `storage_base` in `private.settings` to the
   exact API host the app uses (see the header of 0058).
4. Sign up with a new address straight away, and post a listing with a photo.
5. Confirm that `axis-report-maintenance`, `axis-purge-unconfirmed-signups` and
   `axis-account-photos` are active cron jobs.
6. File a test report and check that `evidence_status` reaches `complete` in
   `reports_queue`. Remove a test listing and check that its photo address stops
   opening. `select * from mod.photo_status();` should then show no work and both
   workers ready.

**`20261231232500_report_and_edit_locks.sql` comes after these.** 0058 to 0063
are merged and stay as they are, so a database that already has them only needs
the new file.

- *Staging that is already migrated:* `npx supabase db push --dry-run` should list
  this file as pending, then push. Neither worker needs deploying again: names,
  arguments and results are the same, and either order works.
- *A database still before 0058:* follow the steps above. One push applies
  everything in order, this file included. It cannot help 0062 while 0062 itself
  runs, so push at a quiet time. If the push stops at 0062 with a deadlock, that
  file changed nothing and its requests are still waiting: push again.
- *Search, saved-listing and saved-search migrations* have earlier timestamps and may arrive
  after this one is applied. `db push` then asks for `--include-all`. That is safe
  here, because they and this file change different functions. Check the list with
  `--dry-run` first.
- *Afterwards:* file a test report and wait for `complete`, and look for
  `evidence_status = 'photos not listed'` in `reports_queue`. A row should not
  stay there for more than an hour or two. A report marked `no copy` before this
  was applied stays that way.

*Undoing and reapplying it.* Only with the go-ahead of whoever approved the rollout,
and before undoing 0062, 0060 or 0059. No data is involved.

1. In one transaction, as `postgres`:
   - drop the trigger `axis_lock_edited_listing` on `public.listing_edit_requests`,
     then `private.lock_edited_listing()`;
   - run the earlier definitions of `public.capture_report_evidence`,
     `private.list_report_photos`, `private.defer_photo_delete` and
     `public.next_report_photos` from 0059, `mod.skip_photo_copies` from 0060 and
     `private.apply_pending_edits` from 0062;
   - drop `private.hold_photos(text)` last, once nothing uses it.
2. The history still says the migration is applied, so `db push` would skip it. Take
   that one version out of the history. This changes the record only, not the schema:

   ```sh
   npx supabase migration repair --status reverted 20261231232500
   ```

3. When it is approved again, `npx supabase db push --dry-run` should list this file,
   and `npx supabase db push` applies it. If a later migration has been applied in the
   meantime, both need `--include-all`.

Check which project is linked before each command (`supabase/.temp/project-ref`), or
name the database with `--db-url`. Never mark the version
`applied` without running the file. Where an earlier draft of this file was applied,
skip step 1: the file is safe to run over it, but `db push` needs steps 2 and 3 to
run it again.

Photos are removed through the Storage API only. Deleting a listing (0059),
`mod.remove_listing` and version 1.0's `delete_own_account()` (0060) used to
delete `storage.objects` rows, which left the files. They now fill
`private.deferred_photo_deletes` or `private.account_photo_cleanup`, and
`pending_account_photos` offers both to `photo-cleanup`. A photo that a report
still needs is left off until `report-alert` has copied it, and so is one that a
listing or profile shows. An edit queues every original and thumbnail it takes
off, in the same transaction, so nothing depends on the app's own request. Deleting
an account any other way, the dashboard
included, queues its photos too. An upload still in progress when its account goes
is refused at the end, and Storage removes the file. A trigger on `storage.objects` checks every
removal, whoever asked: a photo that is needed is kept, and queued for later.
`docs/MODERATION.md` explains the status columns.

**Rolling back loses things.** Fix forward if you can. There is no automatic down
migration. The undo scripts (`undo/0058.sql` to `undo/0063.sql`) and the runbook
are in the team's private rollout bundle, not in this repository: have them open
before you start. Undo the newest migration first, including any that came after
0063, and take a backup before each step.

- Undoing 0060 **gives suspended and banned people access again** and **shows
  removed listings again**. Deal with both first, as the script's header says.
- Undoing 0062 brings back edit review, which the 1.1 app has no screen for. Do
  not undo it once 1.1 is out.
- Removed photos, applied edit requests, repaired dates and prices, and the names
  taken off old save notifications do not come back.
- Reports and their copies stay. Never drop `private.report_evidence`,
  `private.report_photos`, the photo queues or the `evidence` bucket.

Keep both workers and their cron jobs running until the queues are empty.
