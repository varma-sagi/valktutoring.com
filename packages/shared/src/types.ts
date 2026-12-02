export type UserRole =
  | 'STUDENT'
  | 'GUARDIAN'
  | 'TEACHER'
  | 'OPS'
  | 'INTERVIEWER'
  | 'LEGAL'
  | 'FINANCE'
  | 'ADMIN'
  | 'RECRUITER'
  | 'ASSESSOR'
  | 'SELECTION_APPROVER'
  | 'TRAINING_COORDINATOR'
  | 'ONBOARDING_STAFF';

export const STAFF_ROLES: readonly UserRole[] = [
  'OPS',
  'INTERVIEWER',
  'LEGAL',
  'FINANCE',
  'ADMIN',
  'RECRUITER',
  'ASSESSOR',
  'SELECTION_APPROVER',
  'TRAINING_COORDINATOR',
  'ONBOARDING_STAFF',
] as const;

export type TeacherLifecycleStatus = 'APPLICANT' | 'SELECTED_TRAINING' | 'ACTIVE' | 'SUSPENDED';

export type RecruitmentStage =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'SCREENING'
  | 'ASSESSMENT'
  | 'INTERVIEW_ROUND_1'
  | 'INTERVIEW_ROUND_2'
  | 'DEMO_LESSON'
  | 'FINAL_REVIEW'
  | 'SELECTED_TRAINING'
  | 'CONTRACT_PENDING'
  | 'CONTRACT_SIGNED'
  | 'ACCESS_ISSUED'
  | 'ACTIVE'
  | 'ON_HOLD'
  | 'REJECTED'
  | 'WITHDRAWN'
  | 'SUSPENDED';

export type BookingStatus =
  | 'CONFIRMED'
  | 'RESCHEDULED'
  | 'COMPLETED'
  | 'CANCELLED_BY_LEARNER'
  | 'CANCELLED_BY_TEACHER'
  | 'CANCELLED_BY_OPS'
  | 'NO_SHOW_LEARNER'
  | 'NO_SHOW_TEACHER';

export type LedgerEntryType =
  | 'PURCHASE'
  | 'RESERVATION'
  | 'CONSUMPTION'
  | 'RELEASE'
  | 'REFUND'
  | 'ADJUSTMENT'
  | 'EXPIRY';

export type CourseRequestStatus =
  | 'SUBMITTED'
  | 'MATCHING'
  | 'RECOMMENDED'
  | 'ACCEPTED'
  | 'CLOSED'
  | 'WITHDRAWN';

export type RecordingStatus =
  | 'NOT_STARTED'
  | 'DECLINED'
  | 'RECORDING'
  | 'PROCESSING'
  | 'READY'
  | 'PARTIAL'
  | 'FAILED';

export type TranscriptStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';

export type NoteType = 'TYPED' | 'HANDWRITTEN' | 'VOICE';

export type PaymentProvider = 'STRIPE_HOSTED' | 'APPLE_IAP' | 'GOOGLE_PLAY' | 'MOCK_SANDBOX';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  ianaTimeZone: string;
  mfaEnabled: boolean;
  mfaVerified?: boolean;
  isActive: boolean;
  emailVerified?: boolean;
  teacherLifecycleStatus?: TeacherLifecycleStatus | null;
  phoneNumber?: string | null;
}

export interface HoursBalanceSummary {
  learnerId: string;
  availableMinutes: number;
  reservedMinutes: number;
  usedMinutes: number;
  availableHoursDisplay: string;
  reservedHoursDisplay: string;
  usedHoursDisplay: string;
}

export interface MarginAssumptions {
  paymentProcessingPct: number; // e.g., 2.9
  paymentFixedFeeMinor: number; // e.g., 30 cents
  platformInfraCostMinorPerHour: number; // e.g., 150 cents ($1.50/hr for video/recording/transcription)
  targetMinMarginPct: number; // e.g., 30%
}

export interface MarginProjection {
  teacherExpectedRateMinorPerHour: number;
  applicablePackageRateMinorPerHour: number;
  currency: string;
  paymentFeeMinorPerHour: number;
  infraCostMinorPerHour: number;
  projectedGrossMarginMinorPerHour: number;
  projectedGrossMarginPct: number;
  meetsTargetMargin: boolean;
}

export type WhiteboardTool =
  | 'pen'
  | 'highlighter'
  | 'eraser'
  | 'text'
  | 'rect'
  | 'circle'
  | 'line'
  | 'arrow'
  | 'pan';

export type WhiteboardEditMode = 'TEACHER_ONLY' | 'STUDENT_ONLY' | 'COLLABORATIVE';

export type ClassroomMaterialMode = 'WHITEBOARD' | 'PRESENTATION' | 'SCREEN_SHARE';

export type ScreenSharePolicy = 'ALLOW_BY_DEFAULT' | 'ON_REQUEST';

export type AssignmentStatus = 'ASSIGNED' | 'SUBMITTED' | 'NEEDS_REVISION' | 'REVIEWED';

/**
 * Normalized virtual whiteboard coordinate system (1200 x 750)
 * Keeps marks aligned across phones, tablets, and laptops regardless of viewport size.
 */
export const WHITEBOARD_VIRTUAL_WIDTH = 1200;
export const WHITEBOARD_VIRTUAL_HEIGHT = 750;

export interface WhiteboardStroke {
  id: string;
  tool: Exclude<WhiteboardTool, 'pan'>;
  color: string;
  width: number;
  points?: Array<{ x: number; y: number; pressure?: number }>;
  text?: string;
  x?: number;
  y?: number;
  endX?: number;
  endY?: number;
  authorId: string;
  createdAt: string;
}

export interface ClassroomWhiteboard {
  id: string;
  bookingId: string;
  name: string;
  sortOrder: number;
  editMode: WhiteboardEditMode;
  controlRequestUserId: string | null;
  controlRequestStatus: 'PENDING' | 'APPROVED' | 'DECLINED' | null;
  strokes: WhiteboardStroke[];
  hasClearBackup: boolean;
  version: number;
  updatedAt: string;
}

export type MaterialKind = 'PDF' | 'IMAGE' | 'PPT' | 'WORD' | 'EXCEL' | 'WEBSITE';

export interface ParsedSlide {
  index: number;
  title: string;
  bullets: string[];
}

export interface ParsedSheet {
  name: string;
  rows: string[][];
}

export interface ParsedMaterialPreview {
  kind: MaterialKind;
  slides?: ParsedSlide[];
  paragraphs?: string[];
  sheets?: ParsedSheet[];
  externalUrl?: string;
  note?: string;
}

export interface ClassroomMaterial {
  id: string;
  bookingId: string;
  uploadedByUserId: string;
  title: string;
  fileName: string;
  mimeType: string;
  materialKind: MaterialKind;
  externalUrl?: string | null;
  preview?: ParsedMaterialPreview | null;
  sizeBytes: number;
  pageCount: number;
  sharedForRecap: boolean;
  createdAt: string;
}

export interface AssignmentAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
}

export interface TranscriptSegment {
  id: string;
  startSec: number;
  endSec: number;
  speakerLabel: string;
  text: string;
}

export interface PlatformPolicies {
  guardianRequiredUnderAge: number;
  guardianCanPurchase: boolean;
  guardianCanBook: boolean;
  guardianApprovalRequiredForRecording: boolean;
  freeCancellationWindowHours: number;
  lateCancellationChargePct: number;
  rescheduleWindowHours: number;
  learnerNoShowChargePct: number;
  defaultPackageExpiryDays: number;
  defaultBookingDurationMinutes: number;
  defaultLeadTimeMinutes: number;
  defaultBufferMinutes: number;
  classroomJoinWindowBeforeMinutes: number;
  classroomJoinWindowAfterMinutes: number;
  recordingConsentMode: 'ALL_PARTIES_REQUIRED' | 'OPT_OUT_NOTICE';
  offlineDrmLicenseWindowHours: number;
  mediaRetentionDays: number;
  transcriptRetentionDays: number;
  documentRetentionDays: number;
  notesRetentionDays: number;
  defaultCurrency: string;
  taxRateBps: number; // basis points, e.g., 1300 = 13.00% HST
  dstNonexistentPolicy: 'shift_forward' | 'skip';
  dstAmbiguousPolicy: 'first_occurrence' | 'second_occurrence';
  requiredInterviewRounds: number;
  hoursApprovalManagerEmail?: string;
  teacherDirectCancelCutoffHours?: number;
  teacherEarlierReminderMinutesBefore?: number;
  teacherUrgentReminderMinutesBefore?: number;
  teacherConfirmationEscalationMinutesBefore?: number;
  teacherPrimaryUrgentChannel?: 'SMS' | 'VOICE';
  teacherFallbackReminderChannel?: 'EMAIL' | 'VOICE' | 'SMS' | 'PUSH';
}
