# App Store / Play Store Compliance & External Integrations

## Mobile Store Checkout Policy Analysis (Apple App Store & Google Play)

Before enabling real money purchases in Android and iOS builds, the checkout flow must match each store's current rules:

| Purchase Type | Apple App Store Guideline | Google Play Payments Policy | Selected Flow |
| :--- | :--- | :--- | :--- |
| **Live 1-on-1 Tutoring Hour Packages** (real-time person-to-person service between two individuals) | **Guideline 3.1.3(d) Person-to-Person Services**: Apps facilitating real-time person-to-person experiences between two individuals (specifically citing *tutoring*) **may use purchase methods other than In-App Purchase** (e.g., Stripe Hosted Checkout). | **Google Play Payments Policy (Exemptions)**: Live real-time 1-on-1 tutoring services delivered directly between individuals are eligible for external payment processors outside Google Play Billing. | **Stripe Hosted Checkout** with verified webhook fulfillment (`POST /api/v1/webhooks/payments`). |
| **Standalone Recorded Lesson / Pre-recorded Course Access** (if ever sold independently of live 1-on-1 sessions) | **Guideline 3.1.1 In-App Purchase**: Digital content consumed in-app requires Apple IAP. | **Google Play Billing** required for standalone digital media unlocks. | Included **only as complimentary replay** of attended 1-on-1 sessions (never sold as a standalone digital unlock in v1). Product IDs (`apple_product_id`, `google_product_id`) are modeled in `tutoring_packages` so IAP can be enabled cleanly if standalone digital products are added later. |

> **Action Required Before Store Submission**: Verify the exact v1 App Review notes with Apple App Review and Google Play Console declarations confirming that recordings are complimentary session archives of live 1-on-1 tutoring and not standalone digital content purchases. Test every supported checkout path in Stripe Test Mode, Apple Sandbox, and Google Play License Testing prior to production launch.

## Provider Adapters: Verified Mock vs. Production Credentials Needed

| Capability | Adapter Interface (`packages/adapters`) | Current Status | Production Credentials & Approvals Needed |
| :--- | :--- | :--- | :--- |
| **Database** | `packages/db` (`pg` + `PGlite`) | Verified locally via PGlite & CI Postgres 16 | Managed AWS RDS PostgreSQL 16 URL + KMS encryption + IAM backup policy |
| **Payments** | `PaymentAdapter` | Labeled local mock + HMAC webhook verification verified in automated tests | Stripe account, live API keys, webhook signing secret, tax registration approval |
| **E-Signatures** | `ESignAdapter` | Labeled local mock + HMAC callback + private PDF archive verified | DocuSign / Dropbox Sign production account, approved legal templates, HMAC secret |
| **Live Video & Recording** | `VideoAdapter` | Short-lived server JWT token + WebSocket classroom sync + recording webhook verified | LiveKit Cloud / Daily.co / Twilio Video account, egress recording to private S3 bucket |
| **Transcription** | `TranscriptionAdapter` | Async worker job + searchable timestamped segments verified | Deepgram or OpenAI Whisper API credentials + data processing agreement (DPA) |
| **Private Object Storage** | `PrivateStorageAdapter` | Local private store + signed short-lived stream URLs verified | AWS S3 private bucket (Block Public Access ON, SSE-KMS, lifecycle retention rules) |
| **Email & Calendar Invites** | `EmailAdapter` | Local outbox + RFC 5545 `.ics` verified | AWS SES verified sending domain (DKIM/SPF/DMARC), production sandbox lift |
| **Offline Mobile DRM** | `OfflineDrmAdapter` + Native Kotlin/Swift modules | Cryptographic device/account/install binding, expiry, AES-GCM ciphertext, revocation verified; native modules authored | Managed Multi-DRM vendor (AWS MediaPackage SPEKE / Axinom / BuyDRM), Google Widevine license agreement, Apple FairPlay Streaming Deployment Package (FPS SDK) & physical Android/iOS device QA |
| **Mobile Distribution** | `.github/workflows/ci.yml` + `apps/mobile/eas.json` | Typechecked; AAB & macOS Xcode Archive pipelines configured | Google Play Developer account + upload keystore + service account JSON; Apple Developer Program enrollment + Distribution Certificate + Provisioning Profiles + App Store Connect API Key |
