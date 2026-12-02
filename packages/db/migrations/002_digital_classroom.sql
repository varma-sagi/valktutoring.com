-- 002_digital_classroom.sql
-- Backward-compatible upgrade for Full Digital Classroom, Multiple Whiteboards,
-- Presentations/Screen Sharing State, Classroom Chat, and Assignments/Homework.

-- 1. Extend classroom_sessions with persistent live classroom state (survives tab switches & reconnects)
ALTER TABLE classroom_sessions
  ADD COLUMN IF NOT EXISTS active_material_mode TEXT NOT NULL DEFAULT 'WHITEBOARD'
    CHECK (active_material_mode IN ('WHITEBOARD', 'PRESENTATION', 'SCREEN_SHARE')),
  ADD COLUMN IF NOT EXISTS active_board_id UUID,
  ADD COLUMN IF NOT EXISTS active_presentation_id UUID,
  ADD COLUMN IF NOT EXISTS active_presentation_page INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS screen_share_policy TEXT NOT NULL DEFAULT 'ON_REQUEST'
    CHECK (screen_share_policy IN ('ALLOW_BY_DEFAULT', 'ON_REQUEST')),
  ADD COLUMN IF NOT EXISTS screen_share_presenter_user_id UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS screen_share_request_user_id UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS hand_raised_user_id UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS hand_raised_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ended_for_everyone_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ended_by_user_id UUID REFERENCES users(id);

-- 2. Multiple Tabbed Whiteboards per Lesson with Backend-Enforced Edit Control
CREATE TABLE IF NOT EXISTS classroom_whiteboards (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  edit_mode TEXT NOT NULL DEFAULT 'TEACHER_ONLY'
    CHECK (edit_mode IN ('TEACHER_ONLY', 'STUDENT_ONLY', 'COLLABORATIVE')),
  control_request_user_id UUID REFERENCES users(id),
  control_request_status TEXT CHECK (control_request_status IN ('PENDING', 'APPROVED', 'DECLINED')),
  strokes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  clear_backup_strokes_json JSONB,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  created_by_user_id UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_classroom_whiteboards_booking
  ON classroom_whiteboards(booking_id, sort_order) WHERE deleted_at IS NULL;

-- Associate whiteboard snapshots with specific boards for Lesson Recap
ALTER TABLE whiteboard_snapshots
  ADD COLUMN IF NOT EXISTS board_id UUID REFERENCES classroom_whiteboards(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS board_name TEXT;

-- 3. Private Presentation Materials (PDFs & Images)
CREATE TABLE IF NOT EXISTS classroom_materials (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  uploaded_by_user_id UUID NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_key TEXT NOT NULL,
  page_count INTEGER NOT NULL DEFAULT 1,
  shared_for_recap BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_classroom_materials_booking
  ON classroom_materials(booking_id, created_at DESC);

-- 4. Classroom Live Chat
CREATE TABLE IF NOT EXISTS classroom_chat_messages (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES users(id),
  message_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_classroom_chat_booking
  ON classroom_chat_messages(booking_id, created_at ASC);

-- 5. Assignments & Homework + Private Drafts / Submissions / Teacher Review
CREATE TABLE IF NOT EXISTS assignments (
  id UUID PRIMARY KEY,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  whiteboard_id UUID REFERENCES classroom_whiteboards(id) ON DELETE SET NULL,
  teacher_user_id UUID NOT NULL REFERENCES users(id),
  learner_user_id UUID NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  instructions TEXT NOT NULL,
  attachments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  due_at_utc TIMESTAMPTZ NOT NULL,
  allow_resubmission BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'ASSIGNED'
    CHECK (status IN ('ASSIGNED', 'SUBMITTED', 'NEEDS_REVISION', 'REVIEWED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assignments_learner ON assignments(learner_user_id, due_at_utc ASC);
CREATE INDEX IF NOT EXISTS idx_assignments_teacher ON assignments(teacher_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_assignments_booking ON assignments(booking_id);

CREATE TABLE IF NOT EXISTS assignment_submissions (
  id UUID PRIMARY KEY,
  assignment_id UUID NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  learner_user_id UUID NOT NULL REFERENCES users(id),
  version INTEGER NOT NULL DEFAULT 1,
  is_draft BOOLEAN NOT NULL DEFAULT TRUE,
  response_text TEXT,
  attachments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  submitted_at TIMESTAMPTZ,
  teacher_feedback TEXT,
  reviewed_by_user_id UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  outcome TEXT CHECK (outcome IN ('NEEDS_REVISION', 'REVIEWED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assignment_submissions_assignment
  ON assignment_submissions(assignment_id, version DESC);
