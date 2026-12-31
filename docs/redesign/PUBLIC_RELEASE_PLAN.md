# Axis public release plan

Make Axis the easiest way for a Western student to find something nearby, agree on a price and arrange a campus pickup. Start with Western and iOS. Keep guest browsing open, require verified student accounts for marketplace actions, and keep the exchange in person.

## Current position

The seeded iPhone captures of commit `2071647` received visual sign-off from both reviewers. Astra scored them 10/10 and Claude scored them 9.7/10, with no remaining material visual issues. The requested pair of perfect scores was not reached. The review covers nine captured screen states. Test interaction quality, accessibility and release readiness separately.

TypeScript, the architecture guard and 625 automated tests passed. The simulator walkthrough used a disposable Supabase project and temporary local workarounds for the older Swift compiler and session persistence. These workarounds are excluded from the branch. A clean signed iOS build with working session persistence remains a release requirement. Use Xcode 26.4 or later with Expo SDK 57. [Expo SDK compatibility](https://docs.expo.dev/versions/v57.0.0/)

## 1. Make conversations useful for buying and selling

**In the redesign preview.** Swipe right on a message to start a quoted reply, or press the message to open Reply and reactions. The composer previews the quote, and a quote can jump to its original when the original is loaded. People can change or remove their reaction. The existing left swipe still reveals timestamps, and the actions are labelled for VoiceOver. Copy remains a follow-up.

Carry the quoted reply through the optimistic send and retry path. Show a neutral fallback for a message that is unavailable. Keep reactions scoped to conversation participants and preserve the existing behavior for blocks, reports, deleted accounts and signed-out devices. Keep older app versions able to read and send messages while new versions adopt the new fields.

The 1.1.0 candidate includes the push registration, dispatch and tap-routing code. Apply the staging setup in [Push notifications](../PUSH_NOTIFICATIONS.md), then verify opt-in, device registration, sign-out, foreground and background delivery, and opening the exact conversation from a notification. Confirm notifications respect blocks and preferences. Use real iPhones for the final check. [Expo push setup](https://docs.expo.dev/push-notifications/push-notifications-setup/)

**Done when** two seeded accounts can exchange messages, reply, react, reconnect and retry without duplicates or losing the draft, and a notification returns to the right conversation.

## 2. Make listing and pickup simpler

- Polish posting from photo selection through confirmation. Keep the draft on cancel or interruption, make each upload failure recoverable, and show the listing as soon as it is posted.
- Preserve the current text-based offer until a structured offer can support accept, decline, counter, expiry and sold listings. Pilot structured offers after chat reliability is proven.
- Make Active, Reserved and Sold clear on the listing, in the seller's inventory, and when an old conversation is reopened.
- Suggest recognizable public campus pickup spots. Keep exact personal locations and contact details optional and private.
- Start discovery with fresh inventory and related listings. Add recently viewed and saved searches if pilot feedback supports them. Keep Trending behind an activity threshold so a quiet feed stays useful.

## 3. Make the app feel good in motion

| Journey | What to polish | What to verify |
|---|---|---|
| Browse to detail and back | Give the photo a smooth transition where supported and restore the user's place in the feed. | Fast taps, slow photos, navigation during loading and Reduce Motion. |
| Save and sell | Use one light acknowledgement on a successful action. Keep upload progress, retries and completion clear. | Optimistic save rollback, interrupted upload, draft restore and duplicate taps. |
| Chat | Keep the composer and message list steady while typing, replying and loading older messages. Keep reaction feedback brief. | Keyboard open and close, replies from history, rapid sends, long message bubbles, and two-account delivery. |
| Navigation and sheets | Use consistent press feedback, interruption-safe transitions and stable tab state. | Small iPhone, supported older iOS, iPad resizing, VoiceOver, large text and Reduce Motion. |

Test loading, empty, offline, error and success states alongside populated screens. Record real interactions for review so the council can assess timing and responsiveness directly.

Run Home and navigation motion, listing and gallery motion, and chat interactions as parallel tracks with named file owners. Integrate them in one seeded iPhone build, verify gestures across screen boundaries, then send recordings of that build for design review.

The redesign preview fades content on tab changes and moves the tab selection highlight on tap. Home keeps the greeting, campus and category pills visible while the search row and feed heading tuck away. Search and filters are available through the bottom Search tab and return to Home when scrolling back up. Listing detail opens with a short fade and a photo settle. The gallery tracks swipes and carries the selected photo back from fullscreen. Added motion respects Reduce Motion.

## 4. Pilot the update at Western

1. **Prepare a signed candidate.** Keep the preview stack isolated. Verify migrations against a staging copy, run app and database tests, and confirm useful crash reports from the signed build. Check the App Store Connect record against the already-released app and reconcile the older [store readiness ledger](../STORE_READINESS.md).
2. **Run a small TestFlight pilot.** Start with roughly 15–25 Western students, including people willing to post real items. Get useful inventory across books, furniture, tech and clothing before inviting a broader group. Ask testers to browse as a guest, verify their account, list an item, message a seller and complete or cancel a meetup. [Apple’s TestFlight guide](https://developer.apple.com/testflight/)
3. **Prove the safety workflow.** Verify report and block behavior between two accounts. Confirm who receives reports, who responds, what happens to flagged photos, and that published support contact works. Check account deletion and the live privacy, terms and store metadata against the candidate. [Apple’s App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
4. **Watch the marketplace, then widen.** Use pilot results to see whether students can post, receive a reply and complete exchanges. Track listing completion, first replies, completed exchanges, upload and send failures, crashes, and open reports. Avoid collecting message contents for analytics. Use the pilot baseline to set thresholds before announcing the update.
5. **Publish when the core flows hold up.** Refresh App Store screenshots and notes from the actual signed build, prepare working review accounts, and plan a Western-first announcement with listings people can act on. Consider Apple’s phased release for automatic updates and pause if a serious issue emerges. [Phased release for version updates](https://developer.apple.com/help/app-store-connect/update-your-app/release-a-version-update-in-phases)

## Defer until there is repeat usage

Seller ratings, following, promoted listings, advertising and other campuses. Ratings need a credible way to verify completed exchanges and handle disputes. Promotion needs enough real demand to be useful. Keep ordinary use free and prioritize reliable in-person exchanges.

## Next implementation slice

Review the chat and motion changes in the signed-in preview. Before TestFlight, verify reconnect and retry across two accounts, check smaller iPhones and VoiceOver, and test push delivery with real devices. Keep release history focused on implementation and the agreed brief, with exploratory mockup commits staying local.
