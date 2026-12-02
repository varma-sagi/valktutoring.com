# Reversible Defaults & Launch Policies

All unresolved business rules have been implemented with **reversible, database-stored defaults** in `platform_policies` (`packages/shared/src/policies.ts`) and can be updated at runtime by `ADMIN` users via `PUT /api/v1/admin/policies` without code deployments.

## Reversible Defaults Table

| Policy Key | Default Value | Business Effect & Reversibility |
| :--- | :--- | :--- |
| `guardianRequiredUnderAge` | `18` | Requires guardian details at registration and guardian consent for recording minors. Editable per jurisdiction (e.g., 13/16/18). |
| `guardianCanPurchase` / `guardianCanBook` | `true` / `true` | Allows linked guardians to buy hours and book/reschedule classes for linked learners. |
| `guardianApprovalRequiredForRecording` | `true` | Minor learner classes cannot enter `RECORDING` state until learner, guardian, and teacher all consent. |
| `freeCancellationWindowHours` | `24` | Learner cancellation ≥24h before start releases 100% reserved minutes. |
| `lateCancellationChargePct` | `50` | Learner cancellation <24h before start consumes 50% minutes, releases 50%, and accrues 50% teacher pay. |
| `rescheduleWindowHours` | `12` | Minimum notice required for self-service rescheduling (Ops/Admin can override). |
| `learnerNoShowChargePct` | `100` | Consumes 100% reserved minutes and accrues 100% teacher pay on learner no-show. |
| `defaultPackageExpiryDays` | `365` | Prepaid tutoring hours expire 365 days after purchase. |
| `defaultBookingDurationMinutes` | `60` | Default 1-on-1 class duration (configurable 30–180 min per teacher rule). |
| `defaultLeadTimeMinutes` / `defaultBufferMinutes` | `120` / `15` | Minimum advance booking lead time and post-class buffer. |
| `classroomJoinWindowBeforeMinutes` / `After` | `15` / `30` | Server-enforced join window for minting short-lived video tokens. |
| `recordingConsentMode` | `ALL_PARTIES_REQUIRED` | Explicit opt-in consent from all required participants before recording starts; supports decline/mid-session revocation (`PARTIAL`). |
| `offlineDrmLicenseWindowHours` | `72` | Time-limited offline Widevine/FairPlay viewing window; forces online renewal or blocks playback when expired offline. |
| `mediaRetentionDays` / `transcriptRetentionDays` | `365` / `365` | Automated retention period before classroom media/transcripts are purged. |
| `documentRetentionDays` / `notesRetentionDays` | `2555` / `1095` | 7-year retention for executed teacher contracts; 3-year retention for personal notes. |
| `defaultCurrency` / `taxRateBps` | `USD` / `0` | Tax is set to `0` bps until target-market tax registration (GST/HST, US sales tax, India GST) is approved. |
| `dstNonexistentPolicy` / `dstAmbiguousPolicy` | `shift_forward` / `first_occurrence` | Deterministic handling of DST spring-forward gaps and fall-back overlaps. |
| `requiredInterviewRounds` | `2` | Sequential interview rounds required before Final Review and Contract dispatch. |
| Margin Assumptions | `2.9% + $0.30` payment fee, `$1.50/hr` infra, `30%` min margin | Configurable by Finance/Admin per review or globally. |

## Launch Policy & Legal Review Required Before Real Money or Recording Learners

Before flipping `NODE_ENV=production` in target markets (Canada, US, India, UK/EU), legal and business stakeholders must review and sign off on:

1. **Minor Privacy & Recording Laws**: COPPA (US under 13), PIPEDA / provincial youth privacy rules (Canada), DPDP Act (India verifiable parental consent under 18), GDPR-K (EU/UK). Confirm all-party recording consent notices and retention periods.
2. **Taxation & Invoicing**: Configure applicable tax rates (Ontario HST, India GST, US state digital/education service exemptions) and tax-compliant receipt numbering before enabling real charges.
3. **Refunds & Package Expiry**: Consumer protection laws in some provinces/states restrict expiry of prepaid credits; verify `defaultPackageExpiryDays` compliance per jurisdiction.
4. **Teacher Classification & Payouts**: Review independent contractor templates (`TPL-INDEPENDENT-TUTOR-CA`, `TPL-INDEPENDENT-TUTOR-INTL`) with employment counsel. Automated payouts are intentionally withheld until payout rules, KYC/tax forms (W-9/W-8BEN/PAN), and Stripe Connect/Wise credentials are supplied.
5. **DRM Capture Limitation Disclosure**: Offline DRM (Widevine + FairPlay) encrypts media at rest, excludes backups/shared storage, binds playback to account/device/install, and enables `FLAG_SECURE` on Android, **but no client-side DRM can prevent external camera capture or hardware HDMI capture**. Disclose this in teacher/student terms of service.
