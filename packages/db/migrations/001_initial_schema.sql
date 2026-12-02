-- 001_initial_schema.sql
-- Production PostgreSQL schema for Online Tutoring Platform

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. Identity, Auth, MFA, Invitations, Guardian Relationships
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('STUDENT', 'GUARDIAN', 'TEACHER', 'OPS', 'INTERVIEWER', 'LEGAL', 'FINANCE', 'ADMIN')),
  iana_time_zone TEXT NOT NULL DEFAULT 'America/Toronto',
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_secret TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  client_type TEXT NOT NULL CHECK (client_type IN ('WEB', 'ANDROID', 'IOS')),
  device_id TEXT,
  mfa_verified BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

CREATE TABLE IF NOT EXISTS account_invitations (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  teacher_application_id UUID,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS guardian_links (
  id UUID PRIMARY KEY,
  guardian_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  learner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  relationship TEXT NOT NULL DEFAULT 'PARENT',
  can_purchase BOOLEAN NOT NULL DEFAULT TRUE,
  can_book BOOLEAN NOT NULL DEFAULT TRUE,
  can_approve_recording BOOLEAN NOT NULL DEFAULT TRUE,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  UNIQUE(guardian_user_id, learner_user_id)
);

-- 2. Policies, Catalog, Audit Logs, Idempotency, Notifications, Durable Job Queue
CREATE TABLE IF NOT EXISTS platform_policies (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  policies_json JSONB NOT NULL,
  margin_assumptions_json JSONB NOT NULL,
  updated_by UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS catalog_items (
  id UUID PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('SUBJECT', 'GRADE', 'CURRICULUM', 'LANGUAGE')),
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(category, name)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY,
  actor_user_id UUID REFERENCES users(id),
  actor_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  reason TEXT,
  old_value_json JSONB,
  new_value_json JSONB,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_body_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('EMAIL', 'PUSH', 'IN_APP')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  deep_link TEXT,
  status TEXT NOT NULL DEFAULT 'SENT',
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS background_jobs (
  id UUID PRIMARY KEY,
  job_type TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'DEAD_LETTER')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT,
  idempotency_key TEXT UNIQUE,
  locked_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_jobs_pending ON background_jobs(status, run_after);

-- 3. Teacher Recruitment & Onboarding
CREATE TABLE IF NOT EXISTS teacher_applications (
  id UUID PRIMARY KEY,
  status_token TEXT NOT NULL UNIQUE,
  applicant_email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  country TEXT,
  city TEXT,
  iana_time_zone TEXT NOT NULL DEFAULT 'America/Toronto',
  subjects_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  grade_levels_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  curricula_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  languages_json JSONB NOT NULL DEFAULT '["English"]'::jsonb,
  qualifications TEXT NOT NULL DEFAULT '',
  years_experience INTEGER NOT NULL DEFAULT 0,
  teaching_approach TEXT NOT NULL DEFAULT '',
  expected_rate_minor_per_hour INTEGER NOT NULL DEFAULT 4000,
  currency TEXT NOT NULL DEFAULT 'USD',
  preferred_schedule TEXT NOT NULL DEFAULT '',
  references_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  stage TEXT NOT NULL DEFAULT 'DRAFT' CHECK (stage IN (
    'DRAFT', 'SUBMITTED', 'SCREENING', 'INTERVIEW_ROUND_1', 'INTERVIEW_ROUND_2',
    'FINAL_REVIEW', 'CONTRACT_PENDING', 'CONTRACT_SIGNED', 'ACCESS_ISSUED', 'ACTIVE',
    'ON_HOLD', 'REJECTED', 'WITHDRAWN', 'SUSPENDED'
  )),
  owner_user_id UUID REFERENCES users(id),
  due_at TIMESTAMPTZ,
  clarification_requested_note TEXT,
  margin_approved BOOLEAN NOT NULL DEFAULT FALSE,
  legal_approved BOOLEAN NOT NULL DEFAULT FALSE,
  teacher_user_id UUID REFERENCES users(id),
  submitted_at TIMESTAMPTZ,
  stage_entered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teacher_apps_stage ON teacher_applications(stage);

CREATE TABLE IF NOT EXISTS application_documents (
  id UUID PRIMARY KEY,
  application_id UUID NOT NULL REFERENCES teacher_applications(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_key TEXT NOT NULL,
  sha256_hash TEXT NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS application_transitions (
  id UUID PRIMARY KEY,
  application_id UUID NOT NULL REFERENCES teacher_applications(id) ON DELETE CASCADE,
  from_stage TEXT NOT NULL,
  to_stage TEXT NOT NULL,
  actor_user_id UUID REFERENCES users(id),
  reason TEXT,
  is_exception_override BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS interview_assignments (
  id UUID PRIMARY KEY,
  application_id UUID NOT NULL REFERENCES teacher_applications(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL CHECK (round_number >= 1 AND round_number <= 5),
  interviewer_user_id UUID NOT NULL REFERENCES users(id),
  scheduled_starts_at_utc TIMESTAMPTZ,
  scheduled_ends_at_utc TIMESTAMPTZ,
  meeting_link TEXT,
  status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'RESCHEDULED', 'COMPLETED', 'APPROVED', 'REJECTED')),
  reminder_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(application_id, round_number)
);

CREATE TABLE IF NOT EXISTS interview_scorecards (
  id UUID PRIMARY KEY,
  application_id UUID NOT NULL REFERENCES teacher_applications(id) ON DELETE CASCADE,
  interview_assignment_id UUID REFERENCES interview_assignments(id) ON DELETE SET NULL,
  round_number INTEGER NOT NULL,
  interviewer_user_id UUID NOT NULL REFERENCES users(id),
  subject_expertise INTEGER NOT NULL CHECK (subject_expertise BETWEEN 1 AND 5),
  teaching_ability INTEGER NOT NULL CHECK (teaching_ability BETWEEN 1 AND 5),
  communication INTEGER NOT NULL CHECK (communication BETWEEN 1 AND 5),
  demonstration_lesson INTEGER NOT NULL CHECK (demonstration_lesson BETWEEN 1 AND 5),
  learner_fit INTEGER NOT NULL CHECK (learner_fit BETWEEN 1 AND 5),
  references_check INTEGER NOT NULL CHECK (references_check BETWEEN 1 AND 5),
  recommendation TEXT NOT NULL CHECK (recommendation IN ('STRONG_YES', 'YES', 'NO', 'HOLD')),
  private_notes TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS margin_reviews (
  id UUID PRIMARY KEY,
  application_id UUID NOT NULL REFERENCES teacher_applications(id) ON DELETE CASCADE,
  reviewer_user_id UUID NOT NULL REFERENCES users(id),
  teacher_expected_rate_minor INTEGER NOT NULL,
  applicable_package_rate_minor INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  assumptions_json JSONB NOT NULL,
  projected_gross_margin_minor INTEGER NOT NULL,
  projected_gross_margin_pct NUMERIC(6,2) NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED', 'COUNTER_OFFER')),
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS teacher_contracts (
  id UUID PRIMARY KEY,
  application_id UUID NOT NULL REFERENCES teacher_applications(id) ON DELETE CASCADE,
  template_id TEXT NOT NULL,
  template_version TEXT NOT NULL,
  provider_name TEXT NOT NULL,
  provider_envelope_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'SENT' CHECK (status IN ('DRAFT', 'SENT', 'VIEWED', 'SIGNED', 'DECLINED', 'VOIDED')),
  sent_by_user_id UUID REFERENCES users(id),
  signed_at TIMESTAMPTZ,
  executed_storage_key TEXT,
  legal_approved_by UUID REFERENCES users(id),
  legal_approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Approved Teacher Profiles & Availability
CREATE TABLE IF NOT EXISTS teacher_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  application_id UUID REFERENCES teacher_applications(id),
  headline TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  approved_qualifications TEXT NOT NULL DEFAULT '',
  subjects_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  grade_levels_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  curricula_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  languages_json JSONB NOT NULL DEFAULT '["English"]'::jsonb,
  teaching_approach TEXT NOT NULL DEFAULT '',
  iana_time_zone TEXT NOT NULL DEFAULT 'America/Toronto',
  hourly_compensation_minor INTEGER NOT NULL DEFAULT 4000,
  currency TEXT NOT NULL DEFAULT 'USD',
  default_duration_minutes INTEGER NOT NULL DEFAULT 60,
  lead_time_minutes INTEGER NOT NULL DEFAULT 120,
  buffer_minutes INTEGER NOT NULL DEFAULT 15,
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  is_suspended BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS teacher_availability_rules (
  id UUID PRIMARY KEY,
  teacher_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
  start_local_time TEXT NOT NULL,
  end_local_time TEXT NOT NULL,
  iana_time_zone TEXT NOT NULL,
  slot_duration_minutes INTEGER NOT NULL DEFAULT 60,
  buffer_minutes INTEGER NOT NULL DEFAULT 15,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS teacher_availability_exceptions (
  id UUID PRIMARY KEY,
  teacher_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('BLOCK', 'ONE_OFF_OPEN')),
  starts_at_utc TIMESTAMPTZ NOT NULL,
  ends_at_utc TIMESTAMPTZ NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at_utc > starts_at_utc)
);

-- 5. Learner Profiles & Course Matching
CREATE TABLE IF NOT EXISTS learner_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  age INTEGER,
  grade_level TEXT,
  subjects_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  curriculum TEXT,
  skill_level TEXT,
  goals TEXT,
  preferred_schedule TEXT,
  preferred_language TEXT NOT NULL DEFAULT 'English',
  learning_preferences TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS course_requests (
  id UUID PRIMARY KEY,
  learner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  subject TEXT NOT NULL,
  grade_or_level TEXT NOT NULL,
  curriculum TEXT,
  goals TEXT NOT NULL,
  preferred_schedule TEXT NOT NULL DEFAULT '',
  preferred_language TEXT NOT NULL DEFAULT 'English',
  preferences TEXT,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'MATCHING', 'RECOMMENDED', 'ACCEPTED', 'CLOSED', 'WITHDRAWN')),
  owner_user_id UUID REFERENCES users(id),
  ops_private_notes TEXT,
  accepted_teacher_id UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS course_recommendations (
  id UUID PRIMARY KEY,
  course_request_id UUID NOT NULL REFERENCES course_requests(id) ON DELETE CASCADE,
  teacher_user_id UUID NOT NULL REFERENCES users(id),
  recommended_by_user_id UUID NOT NULL REFERENCES users(id),
  rationale TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Tutoring Packages, Payments, Ledger, Bookings & Compensation
CREATE TABLE IF NOT EXISTS tutoring_packages (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  minutes_granted INTEGER NOT NULL CHECK (minutes_granted > 0),
  price_minor INTEGER NOT NULL CHECK (price_minor > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  expiry_days INTEGER NOT NULL DEFAULT 365,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  apple_product_id TEXT,
  google_product_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_orders (
  id UUID PRIMARY KEY,
  learner_user_id UUID NOT NULL REFERENCES users(id),
  purchaser_user_id UUID NOT NULL REFERENCES users(id),
  package_id UUID NOT NULL REFERENCES tutoring_packages(id),
  provider TEXT NOT NULL,
  provider_checkout_id TEXT UNIQUE,
  provider_payment_intent_id TEXT UNIQUE,
  minutes_granted INTEGER NOT NULL,
  amount_minor INTEGER NOT NULL,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'REFUNDED', 'DISCREPANCY', 'FAILED')),
  terms_snapshot_json JSONB NOT NULL,
  receipt_number TEXT,
  discrepancy_note TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id UUID PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  payload_json JSONB NOT NULL,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(provider, provider_event_id)
);

CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY,
  learner_user_id UUID NOT NULL REFERENCES users(id),
  booked_by_user_id UUID NOT NULL REFERENCES users(id),
  teacher_user_id UUID NOT NULL REFERENCES users(id),
  subject TEXT NOT NULL,
  starts_at_utc TIMESTAMPTZ NOT NULL,
  ends_at_utc TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN (
    'CONFIRMED', 'RESCHEDULED', 'COMPLETED', 'CANCELLED_BY_LEARNER',
    'CANCELLED_BY_TEACHER', 'CANCELLED_BY_OPS', 'NO_SHOW_LEARNER', 'NO_SHOW_TEACHER'
  )),
  rescheduled_from_booking_id UUID REFERENCES bookings(id),
  cancellation_reason TEXT,
  conflict_flag BOOLEAN NOT NULL DEFAULT FALSE,
  conflict_routed_to_ops BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at_utc > starts_at_utc)
);

CREATE INDEX IF NOT EXISTS idx_bookings_teacher_time ON bookings(teacher_user_id, starts_at_utc, ends_at_utc);
CREATE INDEX IF NOT EXISTS idx_bookings_learner_time ON bookings(learner_user_id, starts_at_utc, ends_at_utc);

-- Database-level trigger preventing overlapping CONFIRMED bookings for either teacher or learner
CREATE OR REPLACE FUNCTION prevent_overlapping_confirmed_bookings()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status = 'CONFIRMED' THEN
    IF EXISTS (
      SELECT 1 FROM bookings b
      WHERE b.id <> NEW.id
        AND b.status = 'CONFIRMED'
        AND b.teacher_user_id = NEW.teacher_user_id
        AND b.starts_at_utc < NEW.ends_at_utc
        AND b.ends_at_utc > NEW.starts_at_utc
    ) THEN
      RAISE EXCEPTION 'BOOKING_OVERLAP_TEACHER: Teacher already has a confirmed booking during this time slot'
        USING ERRCODE = '23P01';
    END IF;

    IF EXISTS (
      SELECT 1 FROM bookings b
      WHERE b.id <> NEW.id
        AND b.status = 'CONFIRMED'
        AND b.learner_user_id = NEW.learner_user_id
        AND b.starts_at_utc < NEW.ends_at_utc
        AND b.ends_at_utc > NEW.starts_at_utc
    ) THEN
      RAISE EXCEPTION 'BOOKING_OVERLAP_LEARNER: Learner already has a confirmed booking during this time slot'
        USING ERRCODE = '23P01';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_overlapping_bookings ON bookings;
CREATE TRIGGER trg_prevent_overlapping_bookings
BEFORE INSERT OR UPDATE ON bookings
FOR EACH ROW EXECUTE FUNCTION prevent_overlapping_confirmed_bookings();

CREATE TABLE IF NOT EXISTS hours_ledger (
  id UUID PRIMARY KEY,
  learner_user_id UUID NOT NULL REFERENCES users(id),
  entry_type TEXT NOT NULL CHECK (entry_type IN ('PURCHASE', 'RESERVATION', 'CONSUMPTION', 'RELEASE', 'REFUND', 'ADJUSTMENT', 'EXPIRY')),
  minutes_delta INTEGER NOT NULL,
  booking_id UUID REFERENCES bookings(id),
  payment_order_id UUID REFERENCES payment_orders(id),
  expires_at TIMESTAMPTZ,
  reason TEXT NOT NULL,
  actor_user_id UUID REFERENCES users(id),
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hours_ledger_learner ON hours_ledger(learner_user_id, created_at);

CREATE TABLE IF NOT EXISTS teacher_compensation_accruals (
  id UUID PRIMARY KEY,
  teacher_user_id UUID NOT NULL REFERENCES users(id),
  booking_id UUID NOT NULL UNIQUE REFERENCES bookings(id),
  minutes_credited INTEGER NOT NULL,
  rate_minor_per_hour INTEGER NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'ACCRUED' CHECK (status IN ('ACCRUED', 'REVIEWED', 'EXPORTED', 'PAID')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Live Classroom, Consent, Whiteboard, Q&A, Recordings, Transcripts, Personal Notes, Offline DRM
CREATE TABLE IF NOT EXISTS classroom_sessions (
  booking_id UUID PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
  room_provider TEXT NOT NULL DEFAULT 'MOCK_VIDEO',
  room_id TEXT NOT NULL,
  recording_consent_learner BOOLEAN,
  recording_consent_guardian BOOLEAN,
  recording_consent_teacher BOOLEAN,
  recording_status TEXT NOT NULL DEFAULT 'NOT_STARTED' CHECK (recording_status IN ('NOT_STARTED', 'DECLINED', 'RECORDING', 'PROCESSING', 'READY', 'PARTIAL', 'FAILED')),
  recording_storage_key TEXT,
  recording_duration_sec INTEGER,
  recording_error TEXT,
  recording_revoked_at TIMESTAMPTZ,
  transcript_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (transcript_status IN ('PENDING', 'PROCESSING', 'READY', 'FAILED')),
  transcript_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS consent_history (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id),
  role TEXT NOT NULL,
  consent_type TEXT NOT NULL,
  granted BOOLEAN NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whiteboard_snapshots (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  strokes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  snapshot_storage_key TEXT,
  saved_by_user_id UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS classroom_qa (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  asked_by_user_id UUID NOT NULL REFERENCES users(id),
  question_text TEXT NOT NULL,
  answer_text TEXT,
  answered_by_user_id UUID REFERENCES users(id),
  is_resolved BOOLEAN NOT NULL DEFAULT FALSE,
  timestamp_sec INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transcript_segments (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  seq_index INTEGER NOT NULL,
  start_sec INTEGER NOT NULL,
  end_sec INTEGER NOT NULL,
  speaker_label TEXT NOT NULL,
  text TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_transcript_booking ON transcript_segments(booking_id, seq_index);

CREATE TABLE IF NOT EXISTS personal_notes (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note_type TEXT NOT NULL CHECK (note_type IN ('TYPED', 'HANDWRITTEN', 'VOICE')),
  title TEXT NOT NULL,
  content_text TEXT,
  ink_strokes_json JSONB,
  audio_storage_key TEXT,
  audio_duration_sec INTEGER,
  timestamp_sec INTEGER,
  client_updated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_personal_notes_owner ON personal_notes(owner_user_id, booking_id);

CREATE TABLE IF NOT EXISTS offline_drm_licenses (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  app_installation_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('ANDROID_WIDEVINE', 'IOS_FAIRPLAY')),
  license_token_hash TEXT NOT NULL,
  key_id TEXT NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT,
  last_checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_drm_licenses_lookup ON offline_drm_licenses(user_id, booking_id, device_id);
