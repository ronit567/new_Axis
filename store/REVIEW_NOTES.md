# App Review notes for Axis 1.1

Paste the text below the divider into **App Review Information → Notes** on
the existing Axis record after verifying the release gates. Put the first
demo login in **Sign-In Information** and append a second tested login under
**SECOND DEMO ACCOUNT** in Connect. Store credentials only in the authorized
private review fields and credential manager. Use the same access instructions
in TestFlight Beta App Review if requested, and keep both logins usable
through review.

---

APP PURPOSE AND UPDATE

Axis is an independent marketplace for the Western University community in
London, Ontario. Buyers and sellers arrange in-person exchanges. Axis does
not process payments or offer in-app purchases.

This update refreshes Home, Search, Listings, Messages and Profile. Chat
supports quoted replies and reactions. New messages can send an optional
push notification with a generic preview. The Tickets category is hidden.

BROWSE WITHOUT AN ACCOUNT (GUIDELINE 5.1.1(v))

On the first screen, tap "Browse without an account." Guests can browse the
feed, search and filter, and open listings with photos, descriptions, prices,
conditions and pickup spots. Seller identity and actions such as saving,
posting, messaging, reporting and blocking require sign-in.

DEMO ACCESS AND TEST STEPS

Sign-up uses a verification code sent to a Western-issued @uwo.ca or
@alumni.uwo.ca address and requires users to confirm they are at least 16.
Use the first demo login in Sign-In Information and the second at the end
of these notes. The two accounts have sample listings and a conversation.

1. Use Home or Search to open a listing. Use the centre "+" tab to post a
   listing with a photo. Camera or photo library access is requested when
   you choose that source.
2. Open a listing from the other account and choose "Message seller." In
   the conversation, press a message to reply or react.
3. On the receiving device, open Profile → Settings → Notifications, choose
   "Turn on notifications" and allow notifications in iOS. Background Axis,
   then send a message from the other account. Tap "New message" to open
   the conversation as its recipient.
4. In Profile → Settings → Account deletion, choose "Delete account" and
   type DELETE. Try this after the other signed-in flows. Deletion removes
   account data subject to the safety retention described in the Privacy
   Policy. Use the other account to continue testing.

USER-GENERATED CONTENT (GUIDELINE 1.2)

The Terms and Community Guidelines prohibit objectionable content. The
server filters objectionable text in listings, profiles and messages.
Use "Report or block" on a listing, seller profile or conversation. Reports
go to the moderation team and the reporter receives a confirmation email.
Photos are handled through reporting and review. Blocking hides the two
accounts from one another. Manage blocks in Settings → Blocked users.
Reach support at axis.app@outlook.com or Settings → Help & support.

SERVICES AND PRIVACY

Supabase provides sign-in, data and storage. Resend sends report emails.
Sentry receives scrubbed crash and failed-request diagnostics. Expo and Apple
Push Notification service deliver opted-in message notifications. Push previews omit names and
message text. The retained delivery token is disclosed as Device ID for app
functionality. Axis does not use these services for advertising or tracking.
