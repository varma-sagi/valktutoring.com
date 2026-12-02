-- 006_hours_approvals_and_recordings.sql
-- Adds manager email approval workflow for manual student hour adjustments
-- and recording metadata (mime type / size bytes) for S3 playback.

CREATE TABLE IF NOT EXISTS hours_adjustment_requests (
  id UUID PRIMARY KEY,
  learner_user_id UUID NOT NULL REFERENCES users(id),
  requested_by_user_id UUID NOT NULL REFERENCES users(id),
  requested_by_role TEXT NOT NULL,
  minutes_delta INTEGER NOT NULL CHECK (minutes_delta <> 0),
  reason TEXT NOT NULL,
  manager_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'EXPIRED')),
  approval_token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  decided_by_email TEXT,
  decided_by_user_id UUID REFERENCES users(id),
  decision_note TEXT,
  decided_at TIMESTAMPTZ,
  ledger_entry_id UUID REFERENCES hours_ledger(id),
  email_message_id TEXT,
  email_delivery_status TEXT NOT NULL DEFAULT 'SENT',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hours_adj_requests_status_created
  ON hours_adjustment_requests(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_hours_adj_requests_learner
  ON hours_adjustment_requests(learner_user_id, created_at DESC);

ALTER TABLE classroom_sessions
  ADD COLUMN IF NOT EXISTS recording_mime_type TEXT,
  ADD COLUMN IF NOT EXISTS recording_size_bytes BIGINT;
