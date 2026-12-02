# VALK — Value-Added Learning for Kids

A production-grade 1-on-1 live online tutoring platform connecting students and guardians with rigorously vetted educators across **laptop/desktop web (Next.js + PWA)**, **native Android (phones & tablets)**, and **native iOS (iPhone & iPad)** — backed by one unified TypeScript API, durable background worker, and PostgreSQL database.

## Monorepo Structure

| Workspace | Package Name | Purpose |
| :--- | :--- | :--- |
| `packages/shared` | `@tutoring/shared` | Shared TypeScript types, Zod validation schemas, RBAC permission matrix, sequential recruitment gate machine, margin projection math, IANA/DST time zone & `.ics` engine, integer-minute hours ledger rules, and reversible default policies. |
| `packages/db` | `@tutoring/db` | PostgreSQL SQL migrations (`migrations/001_initial_schema.sql`), overlap-prevention triggers, `pg` + embedded `PGlite` adapter, scrypt password hashing, RFC 6238 TOTP MFA, and deterministic role-based seed data. |
| `packages/adapters` | `@tutoring/adapters` | Provider adapter interfaces, fail-closed production config guard, HMAC webhook verifiers, private storage, payments, e-signature, video/recording, transcription, email, and Widevine/FairPlay offline DRM licensing. |
| `apps/api` | `@tutoring/api` | Single source of truth Fastify REST + WebSocket API enforcing server-side RBAC, Staff MFA, single-use invites, transactional booking locks, classroom tokens, consent workflows, private personal notes, and DRM entitlement checks. |
| `apps/worker` | `@tutoring/worker` | Durable PostgreSQL queue worker (`FOR UPDATE SKIP LOCKED`) for time-zone-aware booking reminders, async timestamped transcription, retries with backoff, and dead-letter alerting. |
| `apps/web` | `@tutoring/web` | Next.js 14 App Router web application (public website, vetted teacher directory, mobile-friendly EOI + status page, Student/Guardian portal, Teacher portal, Staff MFA portal, resizable Live Classroom & Replay/Notes workspaces, PWA manifest). |
| `apps/mobile` | `@tutoring/mobile` | React Native / Expo native app for Android phones/tablets and iPhone/iPad with adaptive tablet split-pane layouts, deep links, camera/mic/Bluetooth permissions, Apple Pencil / Android stylus whiteboard, private voice/ink notes, and native Kotlin (Widevine) + Swift (FairPlay) offline DRM modules. |

## Quickstart (Local Development)

```bash
# 1. Install dependencies
npm install

# 2. Build shared packages, API, worker, and web
npm run build

# 3. Run migrations & seed role-based demo accounts
npm run db:migrate
npm run db:seed

# 4. Run full automated acceptance test suite
npm test

# 5. Start services (in separate terminals)
npm run dev:api      # http://localhost:4000 (Health: /health, /ready)
npm run dev:worker   # Background job processor
npm run dev:web      # http://localhost:3000
npm run dev:mobile   # Expo Metro bundler for iOS / Android
```

Or run the full stack against PostgreSQL 16 via Docker Compose:

```bash
docker compose up --build
```

## Role-Based Seeded Demo Accounts

All seeded accounts share development password `Password123!`. Staff accounts enforce 6-digit TOTP MFA (use any authenticator app or `generateTotpCode(secret)` from `@tutoring/db`):

| Role | Email | Time Zone | Staff MFA Secret (Base32) |
| :--- | :--- | :--- | :--- |
| `ADMIN` | `admin@lumina.test` | `America/Toronto` | `JBSWY3DPEHPK3PXP` |
| `OPS` | `ops@lumina.test` | `America/Toronto` | `JBSWY3DPEHPK3PXQ` |
| `INTERVIEWER` | `interviewer@lumina.test` | `Asia/Kolkata` | `JBSWY3DPEHPK3PXR` |
| `LEGAL` | `legal@lumina.test` | `America/Toronto` | `JBSWY3DPEHPK3PXS` |
| `FINANCE` | `finance@lumina.test` | `America/Toronto` | `JBSWY3DPEHPK3PXT` |
| `TEACHER` | `teacher.maya@lumina.test` | `Asia/Kolkata` | N/A |
| `TEACHER` | `teacher.liam@lumina.test` | `America/Toronto` | N/A |
| `STUDENT` | `student.arjun@lumina.test` | `America/Toronto` | N/A (5h seeded balance + completed demo replay) |
| `GUARDIAN` | `guardian.meera@lumina.test` | `America/Toronto` | N/A (linked to Arjun) |
| `STUDENT` | `student.chloe@lumina.test` | `America/Toronto` | N/A |

Public applicant status demo URL: `/apply/status/demo-applicant-status-token`.

## Documentation Index

- [Architecture & Data Model](docs/ARCHITECTURE_AND_DATA_MODEL.md)
- [Reversible Defaults & Launch Policies](docs/REVERSIBLE_DEFAULTS_AND_POLICIES.md)
- [App Store / Play Store Compliance & Provider Integrations](docs/STORE_COMPLIANCE_AND_INTEGRATIONS.md)
- [Staging Deployment, Backup, Rollback & Physical Device QA Runbook](docs/STAGING_DEPLOYMENT_RUNBOOK.md)
