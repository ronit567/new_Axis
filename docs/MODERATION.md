# Moderation

Axis tells users, in `CommunityGuidelinesScreen`, `TermsOfServiceScreen` and
[dataaxis.org/guidelines](https://dataaxis.org/guidelines), that every report is
reviewed and that violating content is removed. This document is the process
behind that. It does not publish a response time, and nothing user-facing should.

Everything below runs in the **Supabase SQL editor**, as the project owner. Take
commands from this file, never from an email or a report: names, titles and notes
are text written by users.

## Quick reference

Replace each `<...>`. Ids come from the queue. Every command takes your name and
a reason, and writes a row to `mod.actions`.

```sql
-- What is waiting, newest first
select * from reports_queue where status = 'open';

-- What was reported, as it was at the time
select * from private.report_evidence where report_id = '<report>';

-- Take one listing down
select mod.remove_listing('<listing>', '<your name>', '<why>', '<report>');

-- Stop someone for a number of days, or for good
select mod.suspend('<user>', 7, '<your name>', '<why>', '<report>');
select mod.ban('<user>', '<your name>', '<why>', '<report>');

-- Undo a suspension or ban
select mod.lift('<user>', '<your name>', '<why>');

-- Is any photo work stuck?
select * from mod.photo_status();

-- Close the report
select mod.resolve('<report>', '<your name>', 'resolved', '<what was done>');
select mod.resolve('<report>', '<your name>', 'dismissed', '<why no action>');
```

The report id at the end is optional. Leave it out when nobody filed a report.

## Handling a report

1. **Open it.** The `report-alert` email gives the report id. `[urgent]` in the
   subject means a threat, harassment, explicit content or a possible minor:
   handle those now, not at the next check.
2. **Read the evidence.** `private.report_evidence` holds a copy from the moment
   of filing. It includes both people, the listing and up to 100 messages,
   starting with the reported conversation. The queue shows filed details first.
   Compare `current_*` for changes. For older reports, check `target_mismatch`
   and `original_target_user_id` before acting on the listing's seller.
   Photos go into the private `evidence` bucket under the report id. Check
   `evidence_status` before relying on the copy (see "Copies and photos").
3. **Decide,** against the published
   [community guidelines](https://dataaxis.org/guidelines), not personal taste.

   | Situation | Action |
   | --- | --- |
   | No violation | `mod.resolve` as `dismissed` |
   | One bad listing | `mod.remove_listing` |
   | Repeated, or meant to mislead or hurt | `mod.remove_listing`, then `mod.suspend` |
   | Fraud, serious harassment, or a second suspension | `mod.ban` |
   | Threat, or anything sexual involving a minor | `mod.ban` at once, then see below |

   A suspension or ban hides listings but leaves their photos online. If a photo
   is the problem, see "Taking photos offline".

4. **Close it** with `mod.resolve`. The note is for the team; the person who
   reported cannot read it.
5. **Never say who reported.** Reports are confidential, and the app says so.

### Threats and minors

Ban first. Then keep the report `open` until you have decided whether to contact
the police or Western Special Constable Service, because an open report is never
deleted. For someone who may be under 16, suspend while you check.

Do not download, copy or forward sexual images of a minor. Leave them where they
are and contact the police.

## What each command does

| Command | Effect | Undo |
| --- | --- | --- |
| `mod.remove_listing` | Hides the listing from everyone, its seller included, and queues its photos for removal, after any report copies finish. The answer says how many are waiting | None. The seller can post again |
| `mod.skip_photo_copies` | Gives up on a report's photo copies that keep failing, so the originals can be removed. The worker does not list them again | None. Copies already made stay |
| `mod.suspend` | Until the end date the person cannot post, edit, message, react, save, follow, report or upload, and their listings are hidden and their phones get no alerts. They can still read and delete their account. It ends by itself | `mod.lift` |
| `mod.ban` | The same with no end date, every session is ended, and their phones are disconnected | `mod.lift` |
| `mod.lift` | Ends a suspension or ban. Listings come back, except removed ones | |
| `mod.resolve` | Closes the report | Set `status` back to `open` |

A suspension or ban works from the next write, without waiting for the person to
sign in again. It is tied to the address as well as the account, so it still
applies after the account is deleted, including when that happened before you
decided.

Nobody is told automatically. The app shows a suspended or banned person why
their action was refused, and gives the contact address. The seller of a removed
listing sees nothing, so email them if they should know.

Someone who is banned cannot sign in to delete their account. If they ask by
email, confirm the address and delete the user in the dashboard. The ban stays,
and their listing photos and profile photo are queued for removal.

To change wording on a profile rather than act against the person:

```sql
update public.profiles set bio = '', name = '<neutral placeholder>' where id = '<user>';
```

Do not delete a row from `profiles` or `auth.users` to remove content. That
deletes everything the account owns, and on its own it leaves no ban.

## Copies and photos

Once a report is accepted, an evidence-copy failure does not discard it.
`evidence_status` in `reports_queue` says what you have:

| `evidence_status` | Meaning | What to do |
| --- | --- | --- |
| `complete` | Everything was copied. `photos_expected` is 0 when there were no photos | Nothing |
| `photos waiting` | Copies are on their way | Nothing, unless it stays past the next hour |
| `photos stalled` | A copy failed three times or more. See `photo_attempts` and `photo_last_attempt` | Check the `report-alert` logs. If the file cannot be copied, look at it now, then `mod.skip_photo_copies` |
| `photos not listed` | The text was copied, but the list of photos failed, or other work on the same photos was under way (`40P01`). `evidence_error` says why | Retried when the alert goes out, then every hour, from the saved copy. Until then every original it names is kept, even if the listing or account is deleted |
| `photos unavailable` | Some photos were already gone, or were skipped. `photos_unavailable` says how many | Decide on what is there |
| `no copy` | Nothing was copied. `evidence_error` says why | It is **not** retried: the listing and messages may have changed since. Look at them now. The `current_*` columns show today's values, not what was reported |

Removing a listing, deleting one, deleting an account and taking a photo off a
listing or profile all queue the photos, whether or not the app asks for it,
and `photo-cleanup` removes the files within about a minute. **Until a file is
removed, its own address still opens.** A photo a report needs waits for its copy
first. A photo that its listing or profile shows is never removed: the request is
remembered, and the file goes when nothing shows it any more. That includes a file
deleted in the Storage dashboard, so take it off the listing or profile first.

`mod.photo_status()` shows the whole queue in one row. An hour after any report or
removal, every count should be 0 and both `..._worker_ready` columns true:

- `held_stalled`: copies that keep failing. Find them with
  `evidence_status = 'photos stalled'`.
- `to_remove_stalled`: photos that should be gone and are not. Check the
  `photo-cleanup` logs.
- `reports_without_copy`: open reports marked `no copy`.

`select private.run_report_maintenance();` and
`select private.dispatch_photo_cleanup();` ask the two workers to run now.
Do not delete rows from `storage.objects` by hand: that leaves the file behind.

### Taking photos offline

**`mod.suspend` and `mod.ban` do not remove any photo.** They hide the listings in
the app, and a lift brings them back complete. But listing photos have public
addresses, so anyone who already has one can still open it. When the photo itself
has to go, remove the listing as well. Removal cannot be undone.

```sql
-- One listing
select mod.remove_listing('<listing>', '<your name>', '<why>', '<report>');

-- Everything a banned person posted
select mod.remove_listing(id, '<your name>', '<why>')
  from public.listings where seller_id = '<user>' and removed_at is null;

-- Their profile photo
update public.profiles set avatar_url = null where id = '<user>';
```

Then check that it worked:

1. `mod.photo_status()` shows `to_remove` and `held_for_copy` back at 0. A photo
   waiting for a report copy stays online until the copy exists.
2. Open the photo's address in a private window. A phone or browser that has
   already loaded it can keep showing its own copy for about an hour, and nobody
   can take back a copy someone saved.

Profile photos have no public address. The app opens them through temporary links,
which stop working once the file is removed.

## Finding someone

```sql
-- By address, with or without an account
select * from mod.lookup('name@uwo.ca');

-- Everything decided about a person, or everything recent
select * from mod.actions where user_id = '<user>' order by at;
select * from mod.actions order by at desc limit 50;

-- Who is suspended or banned now
select * from private.sanctions where until is null or until > now();
```

An address with a "+" part counts as the same address without it.

## When someone appeals

Appeals arrive at the published contact address. Read `mod.actions` and the
evidence, and where possible have the other person on the team decide. Then
`mod.lift`, or answer that the decision stands. Answer either way.

## Keeping the queue

One person owns the queue each day. Check it morning and evening even when alert
emails are arriving: if mail stops, this check is what notices. A report is
always saved, even when its email cannot be sent.

Setup for the emails is in the headers of
`supabase/migrations/0043_report_alerts.sql` and
`supabase/functions/report-alert/index.ts`. File a test report after any change
to it and confirm that both emails arrive.

## How long things are kept

| What | Kept |
| --- | --- |
| An open report and its evidence | Until it is closed |
| A closed report, its evidence and photo copies | 180 days after closing |
| `mod.actions` | Two years from each decision. Keep notes factual |
| A suspension or ban | Until it ends or is lifted. Holds a hash of the address, not the address |

The hourly report job removes old decisions and closed reports, retries photo
copies and deletes expired files. Current bans stay in force independently
of the decision log. A new report also runs cleanup.

## What is enforced automatically

These run in the database, for every version of the app.

| Control | Covers |
| --- | --- |
| Text filter (`0032`) | Listing titles and descriptions, messages, profile names and bios |
| Limits on size, price, photos and pace (`0058`) | Listings, profiles, messages |
| Report limits (`0036`, `0059`) | How many, and no duplicates while one is open |
| Mutual blocking (`0002`) | Feed, search, profile and messages, both directions |
| Suspensions and bans (`0060`) | Every write, phone alerts, and who sees the listings |

### Adding a banned term

```sql
insert into public.banned_terms (term) values ('<term>');
```

Matching is whole-word and ignores capitals, so "Cocker Spaniel" and "Dickens"
are safe. Prefer specific terms over broad stems. It takes effect on the next
write.

Photos are not screened automatically. They are handled through reports.
