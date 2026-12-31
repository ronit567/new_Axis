# iOS release ledger for Axis 1.1

Axis 1.0.0 is live as **Axis - Student Marketplace** on the existing App Store
record (`6814599468`, bundle ID `org.dataaxis.axis`). The Canadian product page
showed **13+** and **Data Not Collected** on December 31, 2026. The published
Terms still said **13**. Use the existing record for `1.1.0` and verify the
disclosures when they are updated.
[Public listing](https://apps.apple.com/ca/app/axis-student-marketplace/id6814599468) ·
[Published Terms](https://dataaxis.org/terms) ·
[Connect worksheet](../store/APP_STORE_CONNECT_ANSWERS.md)

## Running the checks

Run `npm ci` and `npm run check:store` from the candidate checkout. This runs
the repository gates and lists pending human verification. Use
`npm run check:store:submit` **before sending 1.1 to App Review**. It fails
with any open verification, including TestFlight. Uploading the signed binary
for TestFlight is an earlier step.

Run `node store/check-submission.mjs` for the tracked metadata and manifest
preflight, or `node store/check-ledger.mjs` to check ledger evidence on its own.
The full gate also requires the pinned compliance guard
(`APP_STORE_GUARD`, default `~/.claude/hooks/app-store-compliance-guard.sh`)
and the metadata auditor (`APP_STORE_SKILL_DIR/scripts/metadata-audit.py`,
default skill directory `~/.claude/skills/app-store-compliance`). Obtain
these from the maintainer's authorized tool distribution. If either tool is
unavailable, the full gate fails. The scripts do not build, submit or deploy.

Guard checksum: `b44349d61b39115e17e154e3fe7cc22d26f55f8821bc3c7a6532d69c8b89a791`

If the guard is deliberately updated, run its own tests and record the new
checksum in the same commit. Missing tools, actual findings, open checks and
unknown results must remain visible.

## Items

These are the active 1.1 checks. Owners are `agent` for candidate code and
`you` for operator verification. Change `open` to `done` only with a dated
verification entry under [Evidence](#evidence), preserving the row and its
instructions. Keep the headings and table columns as written.

| Id | Source | Owner | Status | Required verification |
| --- | --- | --- | --- | --- |
| R01 | Moderation | you | open | On staging and production, file a report from a test account, verify durable persistence even if email fails, alert and reporter confirmation, restricted evidence access, moderator action, audit trail, and retention and purge behavior. |
| R02 | Connect | you | open | Confirm access to the existing Axis record and create/select iOS version 1.1.0, matching Apple ID 6814599468 and bundle org.dataaxis.axis. |
| R03 | Review | you | open | Verify both private review logins against the signed build, with confirmed Auth users, profiles, sample listings with photos and a conversation. Recheck both logins after tests that delete an account. |
| R04 | Auth | you | open | Verify signup hook, campus email restrictions and exceptions, confirmation, password reset, cooldown and production email delivery with test accounts. |
| R13 | Export | you | open | Verify the signed build's export answers and Connect storefront settings against the Canada-only release plan. |
| R14 | Privacy | you | open | Inspect the signed app and dependency manifests. Publish and read back App Privacy answers including linked Device ID and Search History and unlinked Other Diagnostic Data for App Functionality, with tracking disabled. |
| R15 | Age rating | you | open | Record truthful Connect questionnaire answers and verify the Canadian 16+ rating on the current OS scale and the separate legacy result. |
| R16 | Screenshots | you | open | Capture signed 1.1.0 screenshots for the accepted iPhone and 13-inch iPad slots. Upload and inspect each localized set in Connect. |
| R17 | Devices | you | open | Complete the signed-device matrix below on a real iPhone and iPad, including accessibility and resizing. Verify published listing-link endpoints, the signed entitlement and the listing journeys below. |
| R18 | Developer account | you | open | Verify Apple membership, access, agreements and any remaining program or App Store Connect account requirements. |
| R19 | Staging | you | open | Rehearse the final migration sequence and worker deployment on staging. Pass the database suite and prove the installed 1.0 still works against the upgraded backend. |
| R24 | UGC images | you | open | Confirm the photo moderation policy, queue coverage and response path. Verify any screening or reactive controls claimed in Review Notes. |
| R25 | Policies | you | open | Read back the live Terms, privacy policy and guidelines. Check 16+, guest visibility, push and retention disclosures against the signed build and deployed services. |
| R26 | University references | you | open | Verify the wording and use of Western University’s name and sign-up email domains. Keep the non-affiliation disclosure and supporting permission or policy evidence ready for App Review. |
| R27 | Support | you | open | Verify mail to the published support address and the separate report-alert mailbox reaches the person responsible for each. |
| R28 | Diagnostics | you | open | Confirm source-map upload and crash symbolication for the signed candidate. Inspect a privacy-safe failed-request event and verify only the operation, code and permitted event/build metadata are attached. |
| R31 | Content rights | you | open | Confirm the Terms cover displaying user submissions and verify the Connect answer for any third-party content. |
| R34 | Server safety | agent | done | Verify the server-safety changes are integrated with unique migrations and Tickets are hidden in the 1.1 client. Review existing Tickets listing behavior on 1.0 and 1.1. |
| R35 | Production | you | open | Verify production migration parity for the intended candidate, deploy the verified sequence through the release process, and check all workers, queues and old-client compatibility. Record the rollback or forward-fix plan. |
| R36 | EAS / APNs | you | open | Confirm EAS access, signed profiles, bundle and team. Verify the APNs key and signed production entitlement, then demonstrate two-account push and tap routing on hardware. |
| R37 | TestFlight | you | open | Upload the exact store build and run the Western pilot on TestFlight. Check tester installs, task results and triaged feedback before clearing App Review. |
| R38 | Submission | you | open | Check Connect metadata, What's New, review contact, both demo accounts, build selection and accessibility declarations against the final candidate. Save and verify Manually release this version in Connect. Verify any work that landed after drafting these files. |

## Evidence

Record each verified row as `- Rnn YYYY-MM-DD | reference | verification summary`.
Use a concrete HTTPS artifact URL or a private evidence identifier prefixed
with `private:`. Summarize what passed and which candidate it covers.
For build or environment-dependent checks, record the source SHA, EAS build ID
and iOS version/build number, environment, tester or operator, and result in
the referenced artifact. Use redacted summaries; keep personal data, accounts,
tokens and credentials in the appropriate private system. Reopen affected rows
after candidate or environment changes. Record fixes and rerun the corresponding
matrix before selecting a replacement build.

- R34 2026-12-31 | private:axis-1.1/candidate-verification | Merged migrations 0058–0063 use unique versions. Local compatibility and hidden-category suites cover legacy Tickets listings, and the candidate omits Tickets from posting categories.

## History

The [pre-1.1 ledger at 5ede279](https://github.com/ronit567/new_Axis/blob/5ede2798ccfc58507735b1923a48e2f0fffd11dd/docs/STORE_READINESS.md)
preserves the original docket, evidence and App Review history. It records
the September 2026 screenshot uploads and production migration/advisor audits,
the October application of guest-browse migration 0053, and the resolution
of the earlier guest-browse review issue. Those entries describe their
respective builds and environments. The redesign's seeded simulator review
is recorded in the [public release plan](redesign/PUBLIC_RELEASE_PLAN.md).
Current screenshots, dashboard settings, migration parity, workers and signed
device behavior have their own rows above.

The 1.1 copy covers the redesigned marketplace, guest browsing, course-code
search, messages, saved listing alerts and alerts for searches with no
results. Tickets are hidden. Verify listing links and campus meetup tips
against the signed build and website in R17. Confirm the published copy
matches the selected build in R38.

## Staging and signed builds

1. From the final candidate, run the repository gate and the database suite
   on a disposable local Supabase instance. Run
   `npx --no-install supabase db start` then `sh scripts/test-database.sh`.
   Resolve migration version collisions before building. Use the server
   rollout runbook for staging and production changes.
2. Rehearse against a staging project configured like production. Verify the
   ordered migrations, `npm run check:migrations` in the correct linked
   workspace, the remote migration list (including remote-only versions), and
   the deployed workers, Vault bindings and schedules. Exercise report alerts,
   account photo cleanup and push dispatch, retries and receipts. Verify legacy
   1.0 guest browse, sign-in, posting, editing and messaging against the upgraded
   schema through an authorized staging compatibility setup. A skipped drift
   job or a green repo gate leaves R19 and R35 open.
3. With authorized EAS access, use `eas project:info` to confirm the linked
   Axis project. Use `eas credentials -p ios` to verify this app's provisioning
   and push credentials on the existing Apple team. Verify `preview` points
   to staging and `production` points to the intended production project,
   including the matching Supabase URL/key and Sentry DSN. Keep the source-map
   upload token in authorized EAS secrets. Expo SDK 57 requires Xcode 26.4+
   for local iOS builds. Record the EAS build image and signing details.
4. Build the signed staging candidate with
   `eas build --platform ios --profile preview` and test it on the two device
   families. Verify release behavior on production only after staging passes
   and the rollout owner has verified production parity and the service setup.
   Build with `eas build --platform ios --profile production` from the
   intended release commit. Verify the production-signed IPA carries
   `aps-environment` set to `production` using
   `codesign -d --entitlements :- /path/to/Payload/Axis.app` on the
   extracted IPA. Match the bundle, signing team, EAS project and build
   number to the release record.
5. Verify successful Sentry source-map upload in the EAS logs and symbolicated
   application frames on a privacy-safe test event for the candidate build.
   `SENTRY_ALLOW_FAILURE=true` lets EAS finish after an upload failure, so
   a completed build is insufficient evidence.
6. Upload the identified store build with
   `eas submit --platform ios --profile production --id <eas-build-id>`.
   Verify the uploader targets the existing Apple ID `6814599468`. Use that
   value for `ascAppId` if the authorized submit workflow needs it.
   Check Apple processing, then select the exact build in TestFlight. After
   the pilot and Connect checks, run `npm run check:store:submit` before
   sending that build to App Review. Save **Manually release this version**
   and record the setting before submission. Capture current listing screenshots
   from the same signed candidate.

[Push setup and smoke test](PUSH_NOTIFICATIONS.md) ·
[Expo SDK compatibility](https://docs.expo.dev/versions/v57.0.0/) ·
[EAS Submit](https://docs.expo.dev/submit/ios/) ·
[Sentry build verification](https://docs.expo.dev/guides/using-sentry/)

## Signed-device and TestFlight checks

- **Marketplace and sessions.** On a physical iPhone and iPad, exercise a
  fresh install and an upgrade from 1.0 where supported. Walk guest browse,
  Search and filters, sign-in, verification and reset, relaunch/session
  restore, posting with camera and library, draft and upload retry, listing
  edits, saving, and checkout-free pickup coordination. Confirm Tickets are
  absent from the available categories. Exercise blocked interactions and
  test account deletion with storage cleanup and retention verified separately.
- **Messaging and push.** Use two seeded accounts and two real devices. Check
  replies, reactions, reconnect/retry, denied and allowed notification
  permission, preferences, blocks, and sign-out/account switching. Send two
  messages and observe real handset delivery and one in-app foreground banner
  for the foreground case. Tap while backgrounded and from cold start, and
  confirm the correct signed-in recipient reaches the exact conversation.
  Observe the lock screen for generic copy. Check Expo tickets and receipts
  alongside the observed device outcomes.
- **Listing links.** Confirm the deployed association file returns HTTPS 200
  with the Axis team and bundle identifier, confirm the browser fallback, and
  inspect the signed app's `applinks:dataaxis.org` entitlement. Open links from
  Messages on a cold and warm install, including a removed listing and a guest
  continuing to chat after sign-in. Also try a phone without Axis installed.
  Follow the [website publishing and link checklist](release/website/README.md).
- **Accessibility.** On each device walk browse, search, sign-in, posting,
  chat, reporting and Settings with VoiceOver, larger text including an
  accessibility size, and Reduce Motion. Verify labels, focus order and modal
  focus recovery, keyboard visibility around fields and the composer,
  and reachable controls and errors with increased text. On iPad also rotate
  and resize the window in supported multitasking modes. Verify grids,
  photo paging, filters, report sheets, chat and account-deletion dialogs
  remain usable at compact and expanded widths. Record device model, OS,
  settings, outcome and issue references per flow.
- **Western pilot.** Start with internal TestFlight installs on the processed
  store build. Add the intended Western testers to a private external group,
  with beta description, contact and instructions, and complete Beta App
  Review if Apple requires it. Ask testers to complete a real browse-to-chat
  or post-to-pickup flow and submit feedback. Record actual installs,
  completed scenarios, dates and triage in the private release record. Resolve
  release-blocking findings and rerun affected checks on the selected build.

[Apple TestFlight overview](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)

## Export compliance

The previous export review identified the bundled `aes-js` used to encrypt
stored sessions and `ITSAppUsesNonExemptEncryption: false`. It assumed Canada-only
distribution and no distribution in France. The account holder must verify
the current build, actual territories and any filings. Review Apple's matrix
before changing distribution or relying on the existing declaration.

[Apple's encryption export documentation matrix](https://developer.apple.com/help/app-store-connect/reference/export-compliance-documentation-for-encryption/)

## Guard waivers

A HIGH finding that is wrong about this app, with the line that proves it. The
gate checks that the cited line still holds the text in the third column, so a
citation that drifts fails loudly. Never clear a finding by editing the guard or
by seeding keywords into source.

| Pattern | Evidence | Line contains | Why it does not apply |
| --- | --- | --- | --- |
| APPLE-ACCOUNT-DELETION-WEAK | `supabase/migrations/0054_account_photo_cleanup.sql:85` | `delete from auth.users where id = uid` | Settings calls `delete_current_account()` through `src/repositories/ProfileRepository.ts`, which deletes the auth user. The `mailto:` links are legal and support contacts. |
| WEB-TRACKING-TECHNOLOGIES | `package-lock.json:5253` | `es-set-tostringtag` | The `gtag` pattern matches the dependency name `es-set-tostringtag` in the lockfile. |
| BOTH-UNSAFE-DEEPLINK | `app.json:18` | `"bundleIdentifier": "org.dataaxis.axis"` | Applies to Expo’s generated bundle-ID scheme only. The listing handler accepts HTTPS on dataaxis.org only, at the allowlisted listing path with one UUID; it rejects arbitrary routes, custom schemes and URLs with credentials. Auth uses emailed codes. R17 verifies the signed association and routing. |
| BOTH-SUBSCRIPTION-HARD-CANCEL | `src/lib/fetchWithTimeout.ts:32` | `caller's signal (React Query cancelling` | Axis sells nothing: no subscriptions, no in-app purchases, no payments. The rule pairs the word "subscribe" with "call ... cancel" anywhere in the source. Here "subscribe" is realtime channel and AppState subscriptions, and the cited line is a comment about a caller's AbortSignal cancelling a request. |

## Reviewed dependencies

Every runtime dependency, and whether it moves data off the device. These rows record the repository review. Compare them with the signed
app and deployed services before closing R14 and R25.

| Package | Off device | Note |
| --- | --- | --- |
| `@supabase/supabase-js` | yes | The backend. Hosts account and marketplace data, including signed-in push installations. |
| `@sentry/react-native` | yes | Crash diagnostics and sanitized failed requests. Crash events drop console breadcrumbs, URL queries and fragments, and recorded request cookies and headers. The failed-request scrubber rebuilds the payload from operation and error-code tags and event/build metadata. Default PII and tracing are off. |
| `expo-image` | yes | Fetches listing and avatar images from Supabase Storage. Sends nothing of its own. |
| `@expo-google-fonts/dm-sans` | no | Font files are bundled at build time; no runtime request to Google. |
| `@expo/vector-icons` | no | Icon fonts, bundled at build time. Was a transitive dependency of `expo` before SDK 57 and is now declared directly; nothing about its behaviour changed. |
| `expo-asset` | no | Resolves bundled assets. Required by `expo-font` under `@expo/vector-icons`. Production assets ship in the binary; no runtime fetch. |
| `expo-device` | no | Checks whether the app is on a physical device before notification registration. |
| `expo-font` | no | Loads the bundled DM Sans faces and the icon fonts behind `@expo/vector-icons`. A required peer of the latter since SDK 57; without it the app crashes outside Expo Go. Fonts ship in the binary, so nothing is fetched. |
| `@react-native-async-storage/async-storage` | no | Local storage. |
| `@react-native-masked-view/masked-view` | no | UI. |
| `@react-navigation/native` | no | UI. |
| `@react-navigation/native-stack` | no | UI. |
| `@tanstack/react-query` | no | In-memory cache; requests go through the Supabase client. |
| `aes-js` | no | Encrypts the session at rest, around SecureStore's 2KB cap. See Export compliance. |
| `expo` | no | App runtime. Update traffic is listed under `expo-updates`. |
| `expo-application` | no | Reads the installed native version for the minimum-version screen. |
| `expo-blur` | no | UI. |
| `expo-constants` | no | Reads the bundled EAS project ID for notification registration. |
| `expo-crypto` | no | Local randomness: the session key and client-generated ids. |
| `expo-haptics` | no | UI. |
| `expo-image-manipulator` | no | Resizes photos on device before upload. |
| `expo-image-picker` | no | Camera and photo library; the two permission strings are in `app.json`. |
| `expo-linear-gradient` | no | UI. |
| `expo-notifications` | yes | Obtains an Expo push token for the EAS project after permission. Axis registers it with the signed-in account and uses the Expo/APNs path for delivery. |
| `expo-secure-store` | no | Keychain. |
| `expo-splash-screen` | no | UI. |
| `expo-status-bar` | no | UI. |
| `expo-updates` | yes | Contacts Expo Update to check and download compatible bundles and assets. Requests carry the project, channel, platform, runtime and update selection metadata. Reconcile delivery and diagnostics with the signed build and deployed service during R14 and R25. |
| `react` | no | Runtime. |
| `react-native` | no | Runtime. |
| `react-native-safe-area-context` | no | UI. |
| `react-native-screens` | no | UI. |
| `react-native-url-polyfill` | no | Polyfill for the Supabase client. |
