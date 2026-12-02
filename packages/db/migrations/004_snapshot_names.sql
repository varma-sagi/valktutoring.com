-- 004_snapshot_names.sql
-- Adds optional user-editable snapshot_name to whiteboard_snapshots for better lesson organization.

ALTER TABLE whiteboard_snapshots
  ADD COLUMN IF NOT EXISTS snapshot_name TEXT;
