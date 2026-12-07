import { z } from 'zod';
import { isValidIanaTimeZone } from './timezone.js';

export const ianaZoneSchema = z
  .string()
  .min(2)
  .max(64)
  .refine(isValidIanaTimeZone, { message: 'Must be a valid IANA time zone (e.g., America/Toronto, Asia/Kolkata)' });

export const registerLearnerSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  role: z.enum(['STUDENT', 'GUARDIAN']).default('STUDENT'),
  ianaTimeZone: ianaZoneSchema.default('America/Toronto'),
  age: z.number().int().min(4).max(120).optional(),
  gradeLevel: z.string().max(64).optional(),
  subjects: z.array(z.string().min(1).max(64)).default([]),
  curriculum: z.string().max(120).optional(),
  skillLevel: z.string().max(64).optional(),
  goals: z.string().max(1000).optional(),
  preferredSchedule: z.string().max(500).optional(),
  preferredLanguage: z.string().max(64).default('English'),
  learningPreferences: z.string().max(1000).optional(),
  guardianName: z.string().max(120).optional(),
  guardianEmail: z.string().email().optional(),
  guardianPhone: z.string().max(40).optional(),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  totpCode: z.string().length(6).optional(),
});

export const eoiDraftSchema = z.object({
  applicantEmail: z.string().email(),
  fullName: z.string().min(2).max(120),
  phone: z.string().max(40).optional(),
  country: z.string().max(80).optional(),
  city: z.string().max(80).optional(),
  ianaTimeZone: ianaZoneSchema.default('America/Toronto'),
  subjects: z.array(z.string().min(1)).default([]),
  gradeLevels: z.array(z.string().min(1)).default([]),
  curricula: z.array(z.string().min(1)).default([]),
  languages: z.array(z.string().min(1)).default(['English']),
  qualifications: z.string().max(3000).default(''),
  yearsExperience: z.number().int().min(0).max(70).default(0),
  teachingApproach: z.string().max(3000).default(''),
  expectedRateMinorPerHour: z.number().int().min(100).max(1000000).default(4000),
  currency: z.string().length(3).default('USD'),
  preferredSchedule: z.string().max(1000).default(''),
  references: z
    .array(
      z.object({
        name: z.string().min(1),
        relationship: z.string().min(1),
        contact: z.string().min(3),
      })
    )
    .default([]),
  submitNow: z.boolean().default(false),
});

export const interviewScorecardSchema = z.object({
  roundNumber: z.number().int().min(1).max(5),
  subjectExpertise: z.number().int().min(1).max(5),
  teachingAbility: z.number().int().min(1).max(5),
  communication: z.number().int().min(1).max(5),
  demonstrationLesson: z.number().int().min(1).max(5),
  learnerFit: z.number().int().min(1).max(5),
  referencesCheck: z.number().int().min(1).max(5),
  recommendation: z.enum(['STRONG_YES', 'YES', 'NO', 'HOLD']),
  privateNotes: z.string().min(5).max(4000),
});

export const marginReviewSchema = z.object({
  applicablePackageRateMinorPerHour: z.number().int().min(100),
  currency: z.string().length(3).default('USD'),
  decision: z.enum(['APPROVED', 'REJECTED', 'COUNTER_OFFER']),
  reason: z.string().min(5).max(2000),
  paymentProcessingPct: z.number().min(0).max(50).optional(),
  paymentFixedFeeMinor: z.number().int().min(0).optional(),
  platformInfraCostMinorPerHour: z.number().int().min(0).optional(),
  targetMinMarginPct: z.number().min(0).max(95).optional(),
});

export const availabilityRuleSchema = z.object({
  dayOfWeek: z.number().int().min(1).max(7),
  startLocalTime: z.string().regex(/^\d{2}:\d{2}$/),
  endLocalTime: z.string().regex(/^\d{2}:\d{2}$/),
  ianaTimeZone: ianaZoneSchema,
  slotDurationMinutes: z.number().int().min(30).max(180).default(60),
  bufferMinutes: z.number().int().min(0).max(60).default(15),
});

export const availabilityExceptionSchema = z.object({
  kind: z.enum(['BLOCK', 'ONE_OFF_OPEN']),
  startsAtUtc: z.string().datetime(),
  endsAtUtc: z.string().datetime(),
  reason: z.string().max(300).optional(),
});

export const courseRequestSchema = z.object({
  learnerId: z.string().uuid().optional(),
  subject: z.string().min(1).max(100),
  gradeOrLevel: z.string().min(1).max(100),
  curriculum: z.string().max(100).optional(),
  goals: z.string().min(5).max(2000),
  preferredSchedule: z.string().max(500).default(''),
  preferredLanguage: z.string().max(64).default('English'),
  preferences: z.string().max(1000).optional(),
});

export const createBookingSchema = z.object({
  learnerId: z.string().uuid().optional(),
  teacherId: z.string().uuid(),
  subject: z.string().min(1).max(100),
  startsAtUtc: z.string().datetime(),
  endsAtUtc: z.string().datetime(),
  viewerTimeZone: ianaZoneSchema.optional(),
  sessionExpectationNotes: z.string().trim().max(1500).optional(),
  idempotencyKey: z.string().min(4).max(128).optional(),
});

export const updateBookingExpectationsSchema = z.object({
  sessionExpectationNotes: z.string().trim().max(1500),
});

export const rescheduleBookingSchema = z.object({
  newStartsAtUtc: z.string().datetime(),
  newEndsAtUtc: z.string().datetime(),
  reason: z.string().max(500).optional(),
  idempotencyKey: z.string().min(4).max(128).optional(),
});

export const createNoteSchema = z.object({
  noteType: z.enum(['TYPED', 'HANDWRITTEN', 'VOICE']),
  title: z.string().min(1).max(200),
  contentText: z.string().max(50000).optional(),
  inkStrokesJson: z.unknown().optional(),
  audioStorageKey: z.string().max(500).optional(),
  audioDurationSec: z.number().int().min(0).max(7200).optional(),
  timestampSec: z.number().int().min(0).optional(),
  clientUpdatedAt: z.string().datetime().optional(),
});

export const drmLicenseRequestSchema = z.object({
  deviceId: z.string().min(8).max(128),
  appInstallationId: z.string().min(8).max(128),
  platform: z.enum(['ANDROID_WIDEVINE', 'IOS_FAIRPLAY']),
  challengeBase64: z.string().min(8).max(65536),
});

export const createWhiteboardSchema = z.object({
  name: z.string().min(1).max(80).default('New Board'),
});

export const updateWhiteboardSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  editMode: z.enum(['TEACHER_ONLY', 'STUDENT_ONLY', 'COLLABORATIVE']).optional(),
  activate: z.boolean().optional(),
});

export const CLASSROOM_MATERIAL_MIMES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
] as const;

export const uploadClassroomMaterialSchema = z.object({
  title: z.string().min(1).max(160),
  fileName: z.string().min(1).max(200),
  mimeType: z.enum(CLASSROOM_MATERIAL_MIMES),
  contentBase64: z.string().min(4),
  pageCount: z.number().int().min(1).max(500).default(1),
  sharedForRecap: z.boolean().default(true),
});

export const shareWebsiteMaterialSchema = z.object({
  title: z.string().min(1).max(160),
  url: z
    .string()
    .url()
    .max(2000)
    .refine((u) => /^https?:\/\//i.test(u), { message: 'Only http:// and https:// URLs are supported' }),
  sharedForRecap: z.boolean().default(true),
});

export const createAssignmentSchema = z.object({
  bookingId: z.string().uuid().optional(),
  whiteboardId: z.string().uuid().optional(),
  learnerId: z.string().uuid(),
  title: z.string().min(2).max(200),
  instructions: z.string().min(5).max(10000),
  dueAtUtc: z.string().datetime(),
  allowResubmission: z.boolean().default(true),
  attachments: z
    .array(
      z.object({
        fileName: z.string().min(1).max(200),
        mimeType: z.string().min(1).max(120),
        sizeBytes: z.number().int().min(1),
        storageKey: z.string().min(1).max(500),
      })
    )
    .default([]),
});

export const assignmentDraftOrSubmitSchema = z.object({
  responseText: z.string().max(20000).optional(),
  attachments: z
    .array(
      z.object({
        fileName: z.string().min(1).max(200),
        mimeType: z.string().min(1).max(120),
        sizeBytes: z.number().int().min(1),
        storageKey: z.string().min(1).max(500),
      })
    )
    .default([]),
});

export const reviewAssignmentSchema = z.object({
  outcome: z.enum(['REVIEWED', 'NEEDS_REVISION']),
  feedback: z.string().min(2).max(5000),
});
