# App Store Connect worksheet for Axis 1.1

In **Apps**, open the existing Axis record and add iOS version `1.1.0`. Verify
the Apple ID and bundle ID in App Information before selecting a build.
This worksheet is proposed submission data. Record verification in the
[release ledger](../docs/STORE_READINESS.md).

## App information

| Field | Value |
| --- | --- |
| Existing app | Axis - Student Marketplace |
| Apple ID (`ascAppId`) | `6814599468` |
| Bundle ID | `org.dataaxis.axis` |
| Category and price | Shopping, free, no in-app purchases |
| Store copy | [Canadian English metadata](metadata/en-CA/), including What's New. Confirm the record's primary localization and review any other enabled localizations for stale copy. |
| Privacy Policy URL | https://dataaxis.org/privacy |
| Support URL | https://dataaxis.org/support |
| Marketing URL | https://dataaxis.org |
| Availability and export | Verify actual storefront availability. Canada only is the release plan. Confirm the export declaration against the final binary and distribution before changing availability. |
| App Store Version Release | Select and save **Manually release this version** before submitting to App Review. |

[Existing Canadian listing](https://apps.apple.com/ca/app/axis-student-marketplace/id6814599468) ·
[Apple's release options](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/select-an-app-store-version-release-option/)

## App Privacy

Answer **Yes** to collection and **No** to tracking. These are the eleven
declarations in the candidate's first-party manifest. Compare them with the
signed build, including SDK manifests and actual data handling, before
publishing. The linked Device ID is the retained Expo push token used to reach
an installation with Axis push notifications enabled.

| App Store Connect data type | Manifest suffix | Linked | Tracking | Purpose | Source |
| --- | --- | --- | --- | --- | --- |
| Contact Info → Email Address | `EmailAddress` | Yes | No | App Functionality | Sign-up, sign-in and verification |
| Contact Info → Name | `Name` | Yes | No | App Functionality | Profile name |
| Identifiers → User ID | `UserID` | Yes | No | App Functionality | Supabase auth ID |
| User Content → Photos or Videos | `PhotosorVideos` | Yes | No | App Functionality | Listing images and profile photo |
| User Content → Emails or Text Messages | `EmailsOrTextMessages` | Yes | No | App Functionality | Buyer and seller messages |
| User Content → Other User Content | `OtherUserContent` | Yes | No | App Functionality | Listing fields, bio, program, year, typed pickup spot and reports |
| Usage Data → Product Interaction | `ProductInteraction` | Yes | No | App Functionality | Views, saves and read receipts |
| Diagnostics → Crash Data | `CrashData` | No | No | App Functionality | Scrubbed Sentry crash events, with default PII and tracing disabled |
| Diagnostics → Other Diagnostic Data | `OtherDiagnosticData` | No | No | App Functionality | Sentry’s failed-request events retain the operation name and error code plus event and build metadata. The scrubber drops the rest of the event for this path. |
| Identifiers → Device ID | `DeviceID` | Yes | No | App Functionality | Push installation token tied to the signed-in recipient and relayed through Expo and APNs on iOS |
| Search History | `SearchHistory` | Yes | No | App Functionality | Query terms and filters saved to the account when the user enables a search alert |

Pickup information is typed by users. IDFA, location sensor data, payment data
and purchase history are outside the described flows. Check the signed build
and current service configurations for additional data types before publishing.

[Apple's App Privacy definitions](https://developer.apple.com/app-store/app-privacy-details/)

## Age rating

The minimum age for an Axis account is **16**. Complete the questionnaire from
the signed build and use **Override to Higher Age Rating → 16+** if Apple
calculates a lower rating on current OS versions. Verify and record the
Canadian result and the separate rating Apple displays for older OS versions.
Publish matching Terms and privacy language before submission.

| Question | Candidate answer and evidence |
| --- | --- |
| User-generated content | Yes. Members can post listings, write profiles and upload photos. |
| Messaging or chat | Yes. Buyers and sellers can exchange private messages. |
| Social media capabilities | Yes. Users interact with member-posted listings in a shared discovery feed. |
| Social media disabled by an under-13 control, if prompted | No. Sign-up uses an age attestation. |
| Parental controls or age assurance | No. An eligibility checkbox and email verification do not establish age. |
| Unrestricted web access | No. The app opens designated support and policy links. |
| Frequency and severity of sensitive content | Answer from the candidate and moderation policy. Axis has no built-in sensitive content. |

[Apple's age-rating instructions](https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating)

## Export compliance and review access

The app uses system encryption and a bundled standard AES implementation for
stored sessions. Confirm the build's export answers and the applicable
documentation with the account holder. The repo's existing declaration assumes
France is excluded. Review [export compliance](../docs/STORE_READINESS.md#export-compliance)
before widening distribution.

Confirm the content-rights answer against the current Terms, user-content
permissions and any third-party material in the submitted build. Axis does
not use IDFA. Enable Sign-In Required for App Review so reviewers can test
account-only flows, and use the two verified accounts described in
[Review Notes](REVIEW_NOTES.md). Guests can still browse the marketplace.

## Screenshots

Capture from the signed 1.1.0 candidate with seeded listings, photos and demo
accounts. Use Apple's current display slots and confirm how Media Manager
marks each slot satisfied for this version. Capture enough coverage for both
iPhone slot rules and the required iPad 13-inch display (`supportsTablet: true`).

| Display slot | Accepted portrait sizes | Upload and scaling |
| --- | --- | --- |
| iPhone with Dynamic Island (large display) | 1260 × 2736, 1290 × 2796, 1320 × 2868 | Preferred large iPhone set. |
| iPhone with Face ID (large display) | 1284 × 2778, 1242 × 2688 | Required if the Dynamic Island large set is absent. Apple can scale the Dynamic Island large set into this slot. |
| iPhone with Dynamic Island (medium display) | 1179 × 2556, 1206 × 2622 | Apple's required-device-size summary lists this slot. Apple can scale the Face ID large set into it. Verify the inherited images or upload a dedicated set. |
| iPad 13-inch display | 2064 × 2752, 2048 × 2732 | Required. Reverse dimensions for landscape captures. |

Show Home, Search, listing detail, messaging and posting. Use the actual iPad
layout. Use fictional content and omit personal data, credentials, Tickets
and features outside the signed candidate. Record the build number, devices
and uploaded slots. Publish accessibility labels only for the supported
common tasks verified separately on each device family.

[Apple screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/) ·
[Apple accessibility label criteria](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/overview-of-accessibility-nutrition-labels/)
