# Axis releases and operational controls

## Native builds and EAS Update

The first OTA-capable binary is Axis 1.1. The installed 1.0 binary can keep using the API under the default controls. It has no Expo Updates client or minimum-version screen.

| EAS build profile | Update channel | EAS environment |
| --- | --- | --- |
| `development` | Metro development | `development` |
| `preview`, `preview-simulator` | `preview` | `preview` |
| `production` | `production` | `production` |

The Expo fingerprint policy ties each update to the compatible native runtime on its platform. Native dependencies, native config, entitlements, or SDK changes require a new binary before distributing updates for the new runtime. Use OTA for small compatible JS and asset fixes. Updates download at launch without holding up the embedded or cached bundle. Quit and relaunch to pick up a downloaded update. [Expo runtime versions](https://docs.expo.dev/eas-update/runtime-versions/)

The OTA command clears the Metro transform cache and verifies the approved public Supabase URL and key in both exported bundles before invoking EAS. Deployment settings remain separate for preview and production.

### Publisher access

Before enabling OTA for release, the Expo project owner must record the two approved publishers by name and Expo account. The project currently points to `ronitttt`. If it is still personal, coordinate an approved transfer to an Axis organization or conversion so each publisher uses an individual account. Confirm the project ID and native credentials after the change. Give the two publishers the necessary Owner or Release Manager roles, require 2FA, and keep all other accounts at Runner or Viewer on the Axis organization. Expo Developers can publish to unprotected branches. Review personal access tokens, robot accounts, and GitHub-driven workflows for publishing access too. [Expo account roles](https://docs.expo.dev/accounts/account-types/#manage-access)

With EAS CLI 24 or later, verify that `preview` and `production` point to separate intended branches, then protect both channels. Protection covers publishing to their linked branches, republishing, rollbacks, and edits to channel routing. Recheck protections after any ownership transfer. Verify that each named publisher can publish to the preview channel and that a lower-privilege account is denied there. Record the verification before the first release. [Expo protected channels](https://docs.expo.dev/eas/protected-resources/#protected-channels)

### Preview rehearsal

1. Deploy the candidate migrations to a staging Supabase project. Confirm the existing Before User Created hook and point the `preview` EAS environment at staging. Check that the two existing `EXPO_PUBLIC_SUPABASE_*` variables resolve for that environment. The app uses only the public Supabase URL and anon key.
2. From the candidate commit, preflight the native Expo config and run a local bundle export. For a dry run with the actual preview environment and the same Supabase validation as a release build, run:

   ```sh
   eas env:exec preview 'EAS_BUILD=true EAS_BUILD_PROFILE=preview npx expo config --type introspect'
   eas env:exec preview 'npm run ota -- preview dry-run https://<approved-preview-ref>.supabase.co'
   npx expo-updates fingerprint:generate --platform ios
   npx expo-updates fingerprint:generate --platform android
   ```

3. On the authorized staging run, install the internal `preview` build. Publish a small observable change using `npm run ota -- preview publish https://<approved-preview-ref>.supabase.co "Axis preview rehearsal"`. Verify the update group’s runtime matches the installed preview build on each target platform. Cold launch with a connection, then quit and reopen. Repeat offline to verify the cached or embedded bundle opens. Verify a production build is still on the production channel.
4. Rehearse rolling back on preview. Republish the last good update for that runtime with `eas update:republish --group <known-good-preview-group>` or select the embedded update with `eas update:rollback`. Confirm the result on device before closing the rehearsal. [Expo update rollbacks](https://docs.expo.dev/eas-update/rollbacks/)
5. For a later authorized production release, run `npm run ota -- production publish https://<approved-production-ref>.supabase.co "Describe the reviewed fix"` from the reviewed Git commit. Build and update environment values must match for that channel, and staging exports use a different Supabase project. Publish a fresh production bundle so it points to the intended project. Record the commit, platform runtimes, update group, and known-good rollback group. [EAS Update setup](https://docs.expo.dev/eas-update/getting-started/)

The publish command clears inherited Supabase variables and loads them from the chosen EAS environment. Pass the expected project origin from the approved Supabase rollout record independently of EAS configuration. The command checks the URL and public key, reads the deployed controls RPC with that key, exports with local dotenv loading disabled, and uploads those exact bundles to the matching channel. The export-only dry run validates the supplied URL and key format without contacting EAS or Supabase. Compare both candidate fingerprints to the corresponding installed builds before publishing.

## Operational switches

Deploy server safety (#129), search, saved push, and then release controls (`20261231220001_release_controls.sql`) in that order. `20261231232500_report_and_edit_locks.sql` follows server safety and does not depend on the others; see the server safety rollout in `supabase/README.md`. Leave all switches at their defaults until existing listing edit requests have migrated under server safety. Only a database administrator edits the singleton row in `private.release_controls`. The RPC `public.get_release_controls()` is read-only and exposes the same five fields to guests and signed-in users. The app checks for up to two seconds before mounting its routes. It opens normally if the first response is unavailable. Foreground and periodic refresh failures keep the last successful controls for that app session.

| Field | Default | Effect |
| --- | --- | --- |
| `minimum_version` | `1.0.0` | Shows the update screen when a 1.1+ native binary has a lower store version. Set only after the target version is available to affected users in their store. This is a client compatibility gate. 1.0 and raw API callers have no trusted native version for the server to verify. |
| `signup_paused` | `false` | Stops inserts into `auth.users`, including admin-created accounts. Existing accounts can sign in, confirm email, reset a password, and delete their account. Legacy clients may show the Auth service’s generic signup error. The domain and cooldown hook still runs independently. |
| `posting_paused` | `false` | Stops new listings and republication. Owners can still update existing listings subject to the normal rules, mark them sold, and delete them. |
| `messaging_paused` | `false` | Stops message sends, replies, and adding or changing reactions. Existing messages, read receipts, and reaction removal are available. |
| `paused_categories` | Empty | Stops publication, republication, and moving an active listing into selected categories. Existing listings remain visible. The server-safety hidden-category rule continues to apply independently. |

Use `textbooks`, `furniture`, `electronics`, `clothing`, `sports`, or `other` as category keys. The `tickets` key pauses only republication of legacy Tickets listings. Server safety handles new Tickets listings and edits into that category.

On staging, capture the existing row, change only the field under test, and use `RETURNING` to confirm the new value. For example:

```sql
select * from private.release_controls where singleton;

update private.release_controls
   set paused_categories = array['electronics']
 where singleton
 returning *;
```

After changing a switch, verify the matching operation using the preview app and a direct request as the relevant API role. Exercise an unrelated operation to confirm it still works. Repeat with the controls RPC unavailable in staging. Verify a cold launch continues, a running app keeps its last good controls, and the database still denies paused operations. Raise the minimum above the preview binary’s version, verify the update screen when the RPC responds, restore the recorded value, and verify the app opens again. Restore the recorded row after the rehearsal and verify the normal flows. Keep the row present so database write guards can read it.
