# Staging, Deployment, Backup, Monitoring & Physical Device QA Runbook

## 1. AWS ECS Fargate + Managed PostgreSQL Deployment

Container images are defined in `Dockerfile.api`, `Dockerfile.worker`, and `Dockerfile.web`, with an ECS Fargate task definition template in `infra/ecs/task-definitions.json`.

### Pre-Deployment Checklist
1. Store all required production secrets in **AWS Secrets Manager** (never commit secrets or bake into Docker images): `DATABASE_URL`, `SESSION_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `ESIGN_WEBHOOK_SECRET`, `VIDEO_WEBHOOK_SECRET`, `VIDEO_SIGNING_SECRET`, `DRM_SIGNING_SECRET`, `S3_PRIVATE_BUCKET`.
2. Ensure `NODE_ENV=production`, `ALLOW_MOCK_PROVIDERS=false`, and `ALLOW_DEV_AUTH_BYPASS=false`. The API and worker fail closed if any required secret is missing or mock mode is enabled.
3. Run database migrations as a one-off ECS task before rolling the new API/worker revisions:
   ```bash
   npm run db:migrate
   ```
4. Deploy `lumina-api` (ALB health check `/health`, readiness `/ready`), `lumina-worker`, and `lumina-web` with rolling zero-downtime deployment (`minimumHealthyPercent: 100`, `maximumPercent: 200`).

## 2. Backups & Disaster Recovery (PostgreSQL & S3)
- **Automated RDS Backups**: Enable 30-day automated snapshots + Point-in-Time Recovery (PITR) on Multi-AZ RDS PostgreSQL 16.
- **S3 Versioning & Encryption**: Enable S3 bucket versioning + SSE-KMS on the private bucket holding contracts, recordings, attachments, and voice notes.
- **Restore Procedure**:
  1. Restore RDS snapshot or PITR timestamp to a new cluster instance.
  2. Verify row counts on `hours_ledger`, `bookings`, and `teacher_contracts`.
  3. Update `DATABASE_URL` in Secrets Manager and force a new ECS deployment.

## 3. Monitoring, Structured Logging & Alerting
- **Health Endpoints**: `GET /health` (liveness) and `GET /ready` (DB connectivity + active provider modes).
- **Critical Alerts (CloudWatch / PagerDuty)**:
  - `background_jobs` rows transitioning to `DEAD_LETTER` (failed reminders or transcription jobs after 5 retries).
  - `payment_orders` with `status = 'DISCREPANCY'`.
  - HTTP `5xx` rate > 1% over 5 minutes on `lumina-api`.
  - Webhook signature verification failures (`401 INVALID_WEBHOOK_SIGNATURE` spikes).
- **Log Redaction**: Never log passwords, session tokens, TOTP secrets, signed URLs, or private document contents.

## 4. Rollback Procedure
1. **Application Rollback**: In AWS ECS, revert service task definition to the previous known-good revision (`N-1`).
2. **Database Migration Policy**: Follow expand-and-contract migrations so `N-1` code remains compatible with newly added columns/tables. If a destructive rollback is required, restore from the pre-deploy RDS snapshot taken immediately before migration.

## 5. Physical Android & iOS Device QA Checklist (Items Requiring Physical Hardware)

Because the local build environment lacks Xcode, Android SDK/Java, physical mobile devices, and vendor Widevine/FairPlay certificates, the following steps must be executed on physical Android and iOS devices (including iPad + Apple Pencil and an Android tablet + active stylus) prior to production release:

- [ ] **Permissions & Hardware**: Verify native Camera, Microphone, Push Notification, and Bluetooth headset audio routing prompts and recovery on Android 14+ and iOS 17+.
- [ ] **Secure Deep Links**: Open `lumina://classroom/<id>` and Universal Link / App Link when signed out -> verify redirect back to the exact session immediately after sign-in.
- [ ] **Stylus & Handwriting**: Test Apple Pencil (iPad) and Samsung S-Pen / USI stylus (Android tablet) pressure sensitivity on Live Whiteboard and Replay Handwritten Notes, plus mouse/keyboard on laptop web.
- [ ] **Voice Notes & Recovery**: Record, play back, rename, and delete private voice notes; toggle airplane mode mid-edit and confirm unsynced draft recovery.
- [ ] **Protected Offline DRM Playback (Widevine L1/L3 & FairPlay)**:
  - [ ] Download an eligible completed session on physical Android & iOS devices; confirm `READY` appears only after both encrypted media and offline license succeed.
  - [ ] Force-quit app, enable Airplane Mode, relaunch, and play recording smoothly.
  - [ ] Interrupt a download mid-transfer (drop Wi-Fi) and verify resume/retry completes cleanly.
  - [ ] Confirm files are completely absent from Android Files/Gallery/Downloads, iOS Files/Photos, iCloud Backup, and Android Auto Backup (`adb backup` / device inspector).
  - [ ] Copy encrypted media file to another device/player and verify playback fails.
  - [ ] Test sign-out and account switch: verify local downloads are purged/blocked immediately.
  - [ ] Advance device clock past offline license expiry while in Airplane Mode: verify playback stays blocked offline.
  - [ ] Revoke access from Staff portal, reconnect device, and verify local download is invalidated and purged on reconnect.
- [ ] **Signed Release Artifacts**: Run `ci.yml` with Google Play keystore and Apple Distribution certificates to generate signed `.aab` and `.ipa`, smoke-test on internal devices, and submit to Google Play Internal Testing & TestFlight **only with explicit release approval**.
