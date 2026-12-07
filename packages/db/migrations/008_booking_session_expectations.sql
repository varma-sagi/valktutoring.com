-- 008_booking_session_expectations.sql
-- Adds optional student session expectation / preparation notes to bookings
-- so teachers receive what the student wants to learn or clarify in booking notifications & reminders.

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS session_expectation_notes TEXT;
