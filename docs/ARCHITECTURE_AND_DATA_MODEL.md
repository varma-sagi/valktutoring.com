# Architecture & Data Model

## System Architecture

```text
+-------------------+   +----------------------+   +----------------------+
| Laptop/Desktop    |   | Android Native App   |   | iOS Native App       |
| Next.js Web + PWA |   | Phone & Tablet (AAB) |   | iPhone & iPad (.ipa) |
| (Resizable Panes) |   | Widevine Media3 DRM  |   | FairPlay AVContentKey|
+---------+---------+   +-----------+----------+   +-----------+----------+
          |                         |                          |
          +-------------------------+--------------------------+
                                    | HTTPS + WSS (Cookie / Bearer Token)
                                    v
                   +----------------+-----------------+
                   |    Unified Backend API (Fastify) |
                   |  - Server-side RBAC + Staff MFA  |
                   |  - Booking Locks & Ledger Engine |
                   |  - Short-Lived Video/Stream Auth |
                   |  - WebSocket Classroom Sync      |
                   +--------+----------------+--------+
                            |                |
                            v                v
                 +----------+----+    +------+-----------+
                 | PostgreSQL 16 |<---| Background Worker|
                 | (RDS Managed) |    | - Reminders/ICS  |
                 |  + Job Queue  |    | - Transcription  |
                 +---------------+    | - Retry & DLQ    |
                                      +------------------+
                                               |
                 +-----------------------------+-----------------------------+
                 | Provider Adapter Layer (Sandbox + Production Fail-Closed) |
                 | Payments | E-Sign | Video/Rec | Transcribe | S3 | SES |DRM|
                 +-----------------------------------------------------------+
```

## Core Relational Data Model (`packages/db/migrations/001_initial_schema.sql`)

1. **Identity & Access Control**: `users`, `sessions`, `account_invitations` (single-use short-lived), `guardian_links` (server-enforced purchase/booking/recording scopes).
2. **Governance & Reliability**: `platform_policies`, `catalog_items`, `audit_logs` (actor, action, entity, reason, old/new JSON — never logs secrets or uploaded files), `idempotency_keys`, `webhook_events` (`UNIQUE(provider, provider_event_id)`), `notifications`, `background_jobs` (durable queue with `FOR UPDATE SKIP LOCKED`).
3. **Teacher Recruitment**: `teacher_applications`, `application_documents`, `application_transitions`, `interview_assignments`, `interview_scorecards`, `margin_reviews` (restricted to `FINANCE`/`ADMIN`), `teacher_contracts`.
4. **Discovery & Scheduling**: `teacher_profiles` (published only when `is_published=TRUE AND is_suspended=FALSE`), `teacher_availability_rules` (stored in teacher's IANA time zone), `teacher_availability_exceptions` (`BLOCK` / `ONE_OFF_OPEN`).
5. **Learners & Matching**: `learner_profiles`, `course_requests`, `course_recommendations`.
6. **Payments, Ledger & Bookings**: `tutoring_packages`, `payment_orders` (integer minor currency units + terms snapshot), `hours_ledger` (append-only integer minutes with `PURCHASE`, `RESERVATION`, `CONSUMPTION`, `RELEASE`, `REFUND`, `ADJUSTMENT`, `EXPIRY`), `bookings` (UTC instants + DB trigger `trg_prevent_overlapping_bookings` preventing overlapping confirmed bookings for either teacher or learner), `teacher_compensation_accruals`.
7. **Live Classroom, Replay, Notes & Offline DRM**: `classroom_sessions`, `consent_history`, `whiteboard_snapshots`, `classroom_qa`, `transcript_segments`, `personal_notes` (strictly scoped to `owner_user_id`), `offline_drm_licenses` (bound to `user_id`, `device_id`, `app_installation_id`, `booking_id`, `key_id`, `expires_at`, `revoked_at`).

## Server-Side Security Invariants

- **Fail-Closed Production Startup**: `loadAndValidateConfig()` throws on boot in `NODE_ENV=production` if `ALLOW_MOCK_PROVIDERS=true`, `ALLOW_DEV_AUTH_BYPASS=true`, `DATABASE_URL` is missing, or any signing/webhook secret is unset or weak.
- **Staff MFA Enforcement**: Every staff role (`OPS`, `INTERVIEWER`, `LEGAL`, `FINANCE`, `ADMIN`) must pass RFC 6238 6-digit TOTP verification before receiving an MFA-verified session; `requireAuth`/`requirePermission` rejects unverified staff tokens with `403 STAFF_MFA_REQUIRED`.
- **Financial & Personal Privacy Isolation**:
  - `INTERVIEWER`, `OPS`, and `LEGAL` never receive `expected_rate_minor_per_hour` or `margin_reviews`.
  - `personal_notes` queries strictly enforce `owner_user_id = req.authUser.id`; even the assigned teacher or guardian cannot read a student's private study notes.
  - Recordings and executed contracts live in private storage and are never served via public URLs.
