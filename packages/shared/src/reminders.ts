import { DateTime } from 'luxon';

export const TEACHER_DIRECT_CANCEL_CUTOFF_HOURS = 48;

/**
 * Determines whether a teacher can cancel directly without mutual student agreement.
 * Exact 48.000 hours (>= 48 * 3600_000 ms) is explicitly eligible for direct cancellation.
 */
export function evaluateTeacherCancelEligibility(params: {
  startsAtUtcIso: string;
  nowMs?: number;
  cutoffHours?: number;
}): {
  canCancelDirectly: boolean;
  msUntilStart: number;
  cutoffAtUtcIso: string;
  cutoffHours: number;
} {
  const cutoffHours = params.cutoffHours ?? TEACHER_DIRECT_CANCEL_CUTOFF_HOURS;
  const startMs = Date.parse(params.startsAtUtcIso);
  const nowMs = params.nowMs ?? Date.now();
  const cutoffMs = cutoffHours * 3600_000;
  const msUntilStart = startMs - nowMs;
  return {
    canCancelDirectly: msUntilStart >= cutoffMs,
    msUntilStart,
    cutoffAtUtcIso: new Date(startMs - cutoffMs).toISOString(),
    cutoffHours,
  };
}

export interface PlannedClassReminder {
  reminderKind: 'TEACHER_SAME_DAY_EARLY' | 'TEACHER_URGENT_30M' | 'TEACHER_ESCALATION' | 'STUDENT_UPCOMING' | 'GUARDIAN_UPCOMING';
  scheduledForUtc: string;
  primaryChannel: 'EMAIL' | 'SMS' | 'VOICE' | 'PUSH' | 'IN_APP';
  fallbackChannel: 'EMAIL' | 'SMS' | 'VOICE' | 'PUSH' | 'IN_APP' | null;
  dedupeKeySuffix: string;
}

/**
 * Plans teacher class reminders on the day of class in the teacher's IANA time zone.
 *
 * Rules & Edge-Case Documentation:
 * 1. Normal booking: schedules at least two same-day reminders in the teacher's local date:
 *    - Earlier same-day reminder: `earlierMinutesBefore` before class (clamped to >= 00:05 local on the day of class so midnight-adjacent lessons stay on the same local day!).
 *    - Urgent reminder: 30 minutes before class via SMS or automated voice call, with fallback channel configured.
 * 2. Short-notice bookings (booked inside 3h or 30m before start):
 *    - Schedules only remaining feasible reminders strictly before `startsAtUtc` (never contacts after class begins).
 *    - If booked < 30m before start but > 2m before start, dispatches one immediate urgent reminder without duplicates.
 * 3. Escalation: runs at `escalationMinutesBefore` before class (if feasible before start) to route unconfirmed / failed / unable-to-attend teachers to Operations.
 */
export function planTeacherClassReminders(params: {
  startsAtUtcIso: string;
  teacherTimeZone: string;
  nowMs?: number;
  earlierMinutesBefore?: number;
  urgentMinutesBefore?: number;
  escalationMinutesBefore?: number;
  primaryUrgentChannel?: 'SMS' | 'VOICE';
  fallbackChannel?: 'EMAIL' | 'VOICE' | 'SMS' | 'PUSH';
}): PlannedClassReminder[] {
  const startMs = Date.parse(params.startsAtUtcIso);
  const nowMs = params.nowMs ?? Date.now();
  if (!Number.isFinite(startMs) || startMs <= nowMs) {
    return []; // Never contact teacher after class has already started
  }

  const earlierMin = params.earlierMinutesBefore ?? 180;
  const urgentMin = params.urgentMinutesBefore ?? 30;
  const escalationMin = params.escalationMinutesBefore ?? 15;
  const primaryUrgent = params.primaryUrgentChannel ?? 'SMS';
  const fallback = params.fallbackChannel ?? (primaryUrgent === 'SMS' ? 'VOICE' : 'EMAIL');

  const zone = params.teacherTimeZone || 'UTC';
  const startLocal = DateTime.fromMillis(startMs, { zone });
  const localDayStartMs = startLocal.startOf('day').plus({ minutes: 5 }).toMillis();

  const planned: PlannedClassReminder[] = [];
  const urgentAtMs = startMs - urgentMin * 60_000;

  // 1. Earlier same-day reminder (in teacher's local day, strictly before urgent reminder)
  let earlyAtMs = startMs - earlierMin * 60_000;
  if (earlyAtMs < localDayStartMs && localDayStartMs < urgentAtMs) {
    // Lesson is near midnight in teacher's time zone -> clamp earlier reminder onto same local day (00:05 local)
    earlyAtMs = localDayStartMs;
  }
  if (earlyAtMs > nowMs && earlyAtMs < urgentAtMs) {
    planned.push({
      reminderKind: 'TEACHER_SAME_DAY_EARLY',
      scheduledForUtc: new Date(earlyAtMs).toISOString(),
      primaryChannel: 'EMAIL',
      fallbackChannel: 'SMS',
      dedupeKeySuffix: `early:${Math.floor(startMs / 60_000)}`,
    });
  } else if (nowMs < urgentAtMs - 15 * 60_000 && earlyAtMs <= nowMs) {
    // Short-notice booking inside the earlier window but > 45m before class -> send one immediate earlier reminder now
    planned.push({
      reminderKind: 'TEACHER_SAME_DAY_EARLY',
      scheduledForUtc: new Date(nowMs).toISOString(),
      primaryChannel: 'EMAIL',
      fallbackChannel: 'SMS',
      dedupeKeySuffix: `early:${Math.floor(startMs / 60_000)}`,
    });
  }

  // 2. Urgent 30-minute SMS / Voice reminder (if feasible before class starts)
  if (urgentAtMs > nowMs) {
    planned.push({
      reminderKind: 'TEACHER_URGENT_30M',
      scheduledForUtc: new Date(urgentAtMs).toISOString(),
      primaryChannel: primaryUrgent,
      fallbackChannel: fallback,
      dedupeKeySuffix: `urgent30m:${Math.floor(startMs / 60_000)}`,
    });
  } else if (startMs - nowMs > 2 * 60_000) {
    // Booked within 30 minutes of start (at least 2m remaining) -> send single immediate urgent confirmation reminder
    planned.push({
      reminderKind: 'TEACHER_URGENT_30M',
      scheduledForUtc: new Date(nowMs).toISOString(),
      primaryChannel: primaryUrgent,
      fallbackChannel: fallback,
      dedupeKeySuffix: `urgent30m:${Math.floor(startMs / 60_000)}`,
    });
  }

  // 3. Escalation check to Operations if still unconfirmed before class
  const escalationAtMs = startMs - escalationMin * 60_000;
  if (escalationAtMs > nowMs) {
    planned.push({
      reminderKind: 'TEACHER_ESCALATION',
      scheduledForUtc: new Date(escalationAtMs).toISOString(),
      primaryChannel: 'IN_APP',
      fallbackChannel: null,
      dedupeKeySuffix: `escalate:${Math.floor(startMs / 60_000)}`,
    });
  }

  return planned;
}
