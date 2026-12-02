-- 007_roles_recruitment_training_reminders_guardians.sql
-- Backward-compatible migration adding:
-- 1. Least-privilege recruitment/training/onboarding staff roles & teacher lifecycle states
-- 2. Teacher applicant email verification, assessments, interview confirmations & released feedback
-- 3. Versioned training modules, onboarding checklist & isolated practice classroom
-- 4. 48-hour teacher cancellation & mutual-agreement schedule-change workflow
-- 5. Multi-channel class reminders (SMS/Voice/Email/Push), teacher confirmations & escalations
-- 6. Learner-specific guardian invitations & granular guardian category permissions

-- 1. Expand user roles & add teacher lifecycle + email verification + phone/notification prefs
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN (
  'STUDENT', 'GUARDIAN', 'TEACHER',
  'OPS', 'INTERVIEWER', 'LEGAL', 'FINANCE', 'ADMIN',
  'RECRUITER', 'ASSESSOR', 'SELECTION_APPROVER', 'TRAINING_COORDINATOR', 'ONBOARDING_STAFF'
));

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS email_verification_token_hash TEXT,
  ADD COLUMN IF NOT EXISTS email_verification_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS phone_number TEXT,
  ADD COLUMN IF NOT EXISTS teacher_lifecycle_status TEXT CHECK (
    teacher_lifecycle_status IS NULL OR teacher_lifecycle_status IN ('APPLICANT', 'SELECTED_TRAINING', 'ACTIVE', 'SUSPENDED')
  ),
  ADD COLUMN IF NOT EXISTS notification_prefs_json JSONB NOT NULL DEFAULT '{"email":true,"sms":true,"voice":true,"push":true,"inApp":true}'::jsonb;

-- Backward compatibility: all existing users are email-verified; existing TEACHER accounts remain ACTIVE
UPDATE users SET email_verified_at = COALESCE(email_verified_at, created_at) WHERE email_verified_at IS NULL;
UPDATE users SET teacher_lifecycle_status = 'ACTIVE' WHERE role = 'TEACHER' AND teacher_lifecycle_status IS NULL;

-- Expand notifications channel constraint to support SMS and VOICE
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_channel_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_channel_check CHECK (
  channel IN ('EMAIL', 'PUSH', 'IN_APP', 'SMS', 'VOICE')
);

-- 2. Recruitment enhancements: link applicant user, structured V2 track, released feedback, assessments, interview confirmation
ALTER TABLE teacher_applications DROP CONSTRAINT IF EXISTS teacher_applications_stage_check;
ALTER TABLE teacher_applications ADD CONSTRAINT teacher_applications_stage_check CHECK (stage IN (
  'DRAFT', 'SUBMITTED', 'SCREENING', 'ASSESSMENT', 'INTERVIEW_ROUND_1', 'INTERVIEW_ROUND_2',
  'DEMO_LESSON', 'FINAL_REVIEW', 'SELECTED_TRAINING', 'CONTRACT_PENDING', 'CONTRACT_SIGNED',
  'ACCESS_ISSUED', 'ACTIVE', 'ON_HOLD', 'REJECTED', 'WITHDRAWN', 'SUSPENDED'
));

ALTER TABLE teacher_applications
  ADD COLUMN IF NOT EXISTS applicant_user_id UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS reference_code TEXT,
  ADD COLUMN IF NOT EXISTS onboarding_track TEXT NOT NULL DEFAULT 'LEGACY' CHECK (onboarding_track IN ('LEGACY', 'STRUCTURED_V2')),
  ADD COLUMN IF NOT EXISTS next_action_text TEXT,
  ADD COLUMN IF NOT EXISTS released_outcome TEXT,
  ADD COLUMN IF NOT EXISTS released_feedback TEXT,
  ADD COLUMN IF NOT EXISTS released_feedback_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS final_decision TEXT CHECK (final_decision IS NULL OR final_decision IN ('SELECTED', 'REJECTED', 'WAITLISTED')),
  ADD COLUMN IF NOT EXISTS final_decision_rationale TEXT,
  ADD COLUMN IF NOT EXISTS final_decision_by UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS final_decision_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_teacher_apps_applicant_user ON teacher_applications(applicant_user_id);

ALTER TABLE interview_assignments
  ADD COLUMN IF NOT EXISTS round_type TEXT NOT NULL DEFAULT 'INTERVIEW' CHECK (round_type IN ('INTERVIEW', 'TEACHING_DEMO')),
  ADD COLUMN IF NOT EXISTS applicant_confirmation_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    applicant_confirmation_status IN ('PENDING', 'CONFIRMED', 'CHANGE_REQUESTED')
  ),
  ADD COLUMN IF NOT EXISTS applicant_change_request_note TEXT,
  ADD COLUMN IF NOT EXISTS applicant_confirmed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS recruitment_assessments (
  id UUID PRIMARY KEY,
  application_id UUID NOT NULL REFERENCES teacher_applications(id) ON DELETE CASCADE,
  assessment_type TEXT NOT NULL CHECK (assessment_type IN ('SUBJECT_KNOWLEDGE', 'TEACHING_PEDAGOGY', 'TEACHING_DEMO')),
  title TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  assessor_user_id UUID REFERENCES users(id),
  due_at TIMESTAMPTZ,
  max_attempts INTEGER NOT NULL DEFAULT 1,
  retakes_approved INTEGER NOT NULL DEFAULT 0,
  attempts_used INTEGER NOT NULL DEFAULT 0,
  passing_score INTEGER NOT NULL DEFAULT 70,
  latest_submission_text TEXT,
  latest_submission_url TEXT,
  latest_submitted_at TIMESTAMPTZ,
  score INTEGER,
  status TEXT NOT NULL DEFAULT 'ASSIGNED' CHECK (status IN ('ASSIGNED', 'SUBMITTED', 'PASSED', 'FAILED', 'RETAKE_APPROVED')),
  internal_notes TEXT,
  released_feedback TEXT,
  graded_by_user_id UUID REFERENCES users(id),
  graded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_recruitment_assessments_app ON recruitment_assessments(application_id, created_at DESC);

-- 3. Selected Teacher Training, Onboarding Checklist & Isolated Practice Classroom
CREATE TABLE IF NOT EXISTS training_modules (
  id UUID PRIMARY KEY,
  code TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  module_type TEXT NOT NULL DEFAULT 'COURSE' CHECK (module_type IN ('COURSE', 'QUIZ', 'MOCK_LESSON', 'AGREEMENT')),
  content_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  passing_score INTEGER NOT NULL DEFAULT 80,
  is_required BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(code, version)
);

CREATE TABLE IF NOT EXISTS teacher_training_assignments (
  id UUID PRIMARY KEY,
  teacher_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  application_id UUID REFERENCES teacher_applications(id) ON DELETE SET NULL,
  module_id UUID NOT NULL REFERENCES training_modules(id),
  module_version INTEGER NOT NULL DEFAULT 1,
  assigned_by UUID REFERENCES users(id),
  due_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'ASSIGNED' CHECK (
    status IN ('ASSIGNED', 'IN_PROGRESS', 'SUBMITTED', 'PASSED', 'NEEDS_RETAKE', 'SIGNED_OFF')
  ),
  progress_pct INTEGER NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  attempts_used INTEGER NOT NULL DEFAULT 0,
  retakes_allowed INTEGER NOT NULL DEFAULT 2,
  quiz_score INTEGER,
  submission_text TEXT,
  submitted_at TIMESTAMPTZ,
  reviewer_user_id UUID REFERENCES users(id),
  feedback TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teacher_training_teacher ON teacher_training_assignments(teacher_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS teacher_onboarding_checklist (
  id UUID PRIMARY KEY,
  teacher_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  application_id UUID REFERENCES teacher_applications(id) ON DELETE SET NULL,
  item_key TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('AGREEMENT', 'DOCUMENT', 'TRAINING', 'QUIZ', 'PRACTICAL_SIGNOFF')),
  title TEXT NOT NULL,
  is_required BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SUBMITTED', 'COMPLETED', 'NEEDS_REVISION')),
  due_at TIMESTAMPTZ,
  evidence_text TEXT,
  evidence_storage_key TEXT,
  feedback TEXT,
  completed_at TIMESTAMPTZ,
  verified_by UUID REFERENCES users(id),
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(teacher_user_id, item_key)
);

CREATE TABLE IF NOT EXISTS practice_classroom_sessions (
  id UUID PRIMARY KEY,
  teacher_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Practice Sandbox Classroom',
  boards_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  materials_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  practice_homework_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  board_control_mode TEXT NOT NULL DEFAULT 'TEACHER_ONLY' CHECK (board_control_mode IN ('TEACHER_ONLY', 'STUDENT_ONLY', 'COLLABORATIVE')),
  audio_video_tested BOOLEAN NOT NULL DEFAULT FALSE,
  handover_tested BOOLEAN NOT NULL DEFAULT FALSE,
  homework_tested BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. 48-Hour Teacher Cancellation & Mutual-Agreement Schedule-Change Requests
CREATE TABLE IF NOT EXISTS booking_change_requests (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  requested_by_user_id UUID NOT NULL REFERENCES users(id),
  requested_by_role TEXT NOT NULL,
  request_kind TEXT NOT NULL CHECK (request_kind IN ('RESCHEDULE', 'CANCEL')),
  proposal_version INTEGER NOT NULL DEFAULT 1,
  proposed_starts_at_utc TIMESTAMPTZ,
  proposed_ends_at_utc TIMESTAMPTZ,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (
    status IN ('OPEN', 'AGREED_AND_APPLIED', 'DECLINED', 'CANCELLED', 'OPS_RESOLVED', 'APPLY_FAILED')
  ),
  teacher_agreed_version INTEGER,
  student_agreed_version INTEGER,
  applied_booking_id UUID REFERENCES bookings(id),
  ops_override_by UUID REFERENCES users(id),
  ops_override_reason TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_booking_change_req_booking ON booking_change_requests(booking_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_booking_change_req_status ON booking_change_requests(status, created_at DESC);

CREATE TABLE IF NOT EXISTS booking_change_messages (
  id UUID PRIMARY KEY,
  change_request_id UUID NOT NULL REFERENCES booking_change_requests(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES users(id),
  sender_role TEXT NOT NULL,
  message_text TEXT NOT NULL,
  proposal_version INTEGER NOT NULL,
  proposed_starts_at_utc TIMESTAMPTZ,
  proposed_ends_at_utc TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Multi-Channel Class Reminders, Delivery Tracking, Teacher Attendance Confirmation & Escalations
CREATE TABLE IF NOT EXISTS class_reminders (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_role TEXT NOT NULL CHECK (recipient_role IN ('TEACHER', 'STUDENT', 'GUARDIAN')),
  reminder_kind TEXT NOT NULL,
  scheduled_for_utc TIMESTAMPTZ NOT NULL,
  primary_channel TEXT NOT NULL CHECK (primary_channel IN ('EMAIL', 'SMS', 'VOICE', 'PUSH', 'IN_APP')),
  fallback_channel TEXT CHECK (fallback_channel IS NULL OR fallback_channel IN ('EMAIL', 'SMS', 'VOICE', 'PUSH', 'IN_APP')),
  used_channel TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (
    delivery_status IN ('SCHEDULED', 'SENT', 'DELIVERED', 'FAILED', 'FALLBACK_SENT', 'CANCELLED', 'SKIPPED_AFTER_START')
  ),
  provider_message_id TEXT,
  delivery_error TEXT,
  confirmation_token_hash TEXT UNIQUE,
  sent_at TIMESTAMPTZ,
  dedupe_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_class_reminders_booking ON class_reminders(booking_id, scheduled_for_utc ASC);
CREATE INDEX IF NOT EXISTS idx_class_reminders_status ON class_reminders(delivery_status, scheduled_for_utc ASC);

CREATE TABLE IF NOT EXISTS booking_teacher_confirmations (
  booking_id UUID PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
  teacher_user_id UUID NOT NULL REFERENCES users(id),
  response_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (response_status IN ('PENDING', 'CONFIRMED', 'UNABLE_TO_ATTEND')),
  response_channel TEXT,
  response_note TEXT,
  responded_at TIMESTAMPTZ,
  escalated_to_ops_at TIMESTAMPTZ,
  escalation_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Learner-Specific Guardian Invitations & Granular Guardian Permissions
ALTER TABLE guardian_links
  ADD COLUMN IF NOT EXISTS can_view_materials BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS can_view_recordings BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS can_view_billing BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS receive_reminders BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS guardian_invitations (
  id UUID PRIMARY KEY,
  learner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guardian_email TEXT NOT NULL,
  relationship TEXT NOT NULL DEFAULT 'PARENT',
  token_hash TEXT NOT NULL UNIQUE,
  can_purchase BOOLEAN NOT NULL DEFAULT TRUE,
  can_book BOOLEAN NOT NULL DEFAULT TRUE,
  can_approve_recording BOOLEAN NOT NULL DEFAULT TRUE,
  can_view_materials BOOLEAN NOT NULL DEFAULT TRUE,
  can_view_recordings BOOLEAN NOT NULL DEFAULT TRUE,
  can_view_billing BOOLEAN NOT NULL DEFAULT TRUE,
  receive_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED')),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_by_user_id UUID REFERENCES users(id),
  accepted_at TIMESTAMPTZ,
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_guardian_invites_learner ON guardian_invitations(learner_user_id, created_at DESC);
