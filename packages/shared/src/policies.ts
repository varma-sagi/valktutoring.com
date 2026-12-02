import type { MarginAssumptions, PlatformPolicies } from './types.js';

/**
 * Reversible default business policies.
 * All values are stored in the `platform_policies` PostgreSQL table and editable by ADMIN users
 * without code changes. Documented in docs/REVERSIBLE_DEFAULTS.md.
 */
export const DEFAULT_PLATFORM_POLICIES: PlatformPolicies = {
  guardianRequiredUnderAge: 18,
  guardianCanPurchase: true,
  guardianCanBook: true,
  guardianApprovalRequiredForRecording: true,
  freeCancellationWindowHours: 24,
  lateCancellationChargePct: 50,
  rescheduleWindowHours: 12,
  learnerNoShowChargePct: 100,
  defaultPackageExpiryDays: 365,
  defaultBookingDurationMinutes: 60,
  defaultLeadTimeMinutes: 120,
  defaultBufferMinutes: 15,
  classroomJoinWindowBeforeMinutes: 15,
  classroomJoinWindowAfterMinutes: 30,
  recordingConsentMode: 'ALL_PARTIES_REQUIRED',
  offlineDrmLicenseWindowHours: 72,
  mediaRetentionDays: 365,
  transcriptRetentionDays: 365,
  documentRetentionDays: 2555, // 7 years for executed teacher contracts
  notesRetentionDays: 1095, // 3 years
  defaultCurrency: 'USD',
  taxRateBps: 0, // Tax disabled by default until legal/tax registration per target market
  dstNonexistentPolicy: 'shift_forward',
  dstAmbiguousPolicy: 'first_occurrence',
  requiredInterviewRounds: 2,
  hoursApprovalManagerEmail: 'manager@valktutoring.com',
  teacherDirectCancelCutoffHours: 48,
  teacherEarlierReminderMinutesBefore: 180, // 3 hours before class (same day in teacher's time zone)
  teacherUrgentReminderMinutesBefore: 30, // 30 minutes before class via SMS or automated voice
  teacherConfirmationEscalationMinutesBefore: 15, // Escalate unconfirmed/failed/unable to Ops 15m before start
  teacherPrimaryUrgentChannel: 'SMS',
  teacherFallbackReminderChannel: 'VOICE',
};

export const DEFAULT_MARGIN_ASSUMPTIONS: MarginAssumptions = {
  paymentProcessingPct: 2.9,
  paymentFixedFeeMinor: 30,
  platformInfraCostMinorPerHour: 150,
  targetMinMarginPct: 30,
};
