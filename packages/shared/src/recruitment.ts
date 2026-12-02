import type { MarginAssumptions, MarginProjection, RecruitmentStage } from './types.js';

export const ORDERED_RECRUITMENT_GATES: readonly RecruitmentStage[] = [
  'DRAFT',
  'SUBMITTED',
  'SCREENING',
  'ASSESSMENT',
  'INTERVIEW_ROUND_1',
  'INTERVIEW_ROUND_2',
  'DEMO_LESSON',
  'FINAL_REVIEW',
  'SELECTED_TRAINING',
  'CONTRACT_PENDING',
  'CONTRACT_SIGNED',
  'ACCESS_ISSUED',
  'ACTIVE',
] as const;

export const ALLOWED_TRANSITIONS: Record<RecruitmentStage, readonly RecruitmentStage[]> = {
  DRAFT: ['SUBMITTED', 'WITHDRAWN'],
  SUBMITTED: ['SCREENING', 'ON_HOLD', 'REJECTED', 'WITHDRAWN'],
  SCREENING: ['ASSESSMENT', 'INTERVIEW_ROUND_1', 'ON_HOLD', 'REJECTED', 'WITHDRAWN'],
  ASSESSMENT: ['INTERVIEW_ROUND_1', 'ON_HOLD', 'REJECTED', 'WITHDRAWN'],
  INTERVIEW_ROUND_1: ['INTERVIEW_ROUND_2', 'DEMO_LESSON', 'FINAL_REVIEW', 'ON_HOLD', 'REJECTED', 'WITHDRAWN'],
  INTERVIEW_ROUND_2: ['DEMO_LESSON', 'FINAL_REVIEW', 'ON_HOLD', 'REJECTED', 'WITHDRAWN'],
  DEMO_LESSON: ['FINAL_REVIEW', 'ON_HOLD', 'REJECTED', 'WITHDRAWN'],
  FINAL_REVIEW: ['SELECTED_TRAINING', 'CONTRACT_PENDING', 'ON_HOLD', 'REJECTED', 'WITHDRAWN'],
  SELECTED_TRAINING: ['CONTRACT_PENDING', 'ACTIVE', 'ON_HOLD', 'REJECTED', 'WITHDRAWN'],
  CONTRACT_PENDING: ['CONTRACT_SIGNED', 'ON_HOLD', 'REJECTED', 'WITHDRAWN'],
  CONTRACT_SIGNED: ['ACCESS_ISSUED', 'SELECTED_TRAINING', 'ON_HOLD', 'REJECTED'],
  ACCESS_ISSUED: ['ACTIVE', 'SUSPENDED'],
  ACTIVE: ['SUSPENDED'],
  ON_HOLD: [
    'SCREENING',
    'ASSESSMENT',
    'INTERVIEW_ROUND_1',
    'INTERVIEW_ROUND_2',
    'DEMO_LESSON',
    'FINAL_REVIEW',
    'SELECTED_TRAINING',
    'CONTRACT_PENDING',
    'REJECTED',
    'WITHDRAWN',
  ],
  REJECTED: [],
  WITHDRAWN: [],
  SUSPENDED: ['ACTIVE'],
};

export interface GateReadinessInput {
  currentStage: RecruitmentStage;
  targetStage: RecruitmentStage;
  requiredInterviewRounds: number;
  approvedRounds: number[];
  marginApproved: boolean;
  contractSigned: boolean;
  legalApproved: boolean;
  overrideAuthorized?: boolean;
  overrideReason?: string;
}

export interface GateCheckResult {
  allowed: boolean;
  reason?: string;
}

export function validateStageTransition(input: GateReadinessInput): GateCheckResult {
  const {
    currentStage,
    targetStage,
    requiredInterviewRounds,
    approvedRounds,
    marginApproved,
    contractSigned,
    legalApproved,
    overrideAuthorized,
    overrideReason,
  } = input;

  if (currentStage === targetStage) {
    return { allowed: false, reason: `Application is already in ${currentStage}` };
  }

  const allowedNext = ALLOWED_TRANSITIONS[currentStage] ?? [];
  if (!allowedNext.includes(targetStage)) {
    return {
      allowed: false,
      reason: `Cannot transition directly from ${currentStage} to ${targetStage}`,
    };
  }

  // Handle admin authorized exception override for gating rules (still audited & requires reason)
  if (overrideAuthorized && overrideReason && overrideReason.trim().length >= 10) {
    return { allowed: true };
  }

  if (targetStage === 'INTERVIEW_ROUND_2') {
    if (!approvedRounds.includes(1)) {
      return {
        allowed: false,
        reason: 'Interview Round 1 must be approved before opening Interview Round 2',
      };
    }
  }

  if (targetStage === 'FINAL_REVIEW') {
    for (let r = 1; r <= requiredInterviewRounds; r++) {
      if (!approvedRounds.includes(r)) {
        return {
          allowed: false,
          reason: `Interview Round ${r} must be approved before Final Review`,
        };
      }
    }
  }

  if (targetStage === 'CONTRACT_PENDING') {
    for (let r = 1; r <= requiredInterviewRounds; r++) {
      if (!approvedRounds.includes(r)) {
        return {
          allowed: false,
          reason: `All ${requiredInterviewRounds} interview rounds must be approved before dispatching a contract`,
        };
      }
    }
    if (!marginApproved) {
      return {
        allowed: false,
        reason: 'Financial margin evaluation must be approved before dispatching a contract',
      };
    }
  }

  if (targetStage === 'ACCESS_ISSUED') {
    for (let r = 1; r <= requiredInterviewRounds; r++) {
      if (!approvedRounds.includes(r)) {
        return {
          allowed: false,
          reason: `Interview Round ${r} is incomplete`,
        };
      }
    }
    if (!contractSigned) {
      return {
        allowed: false,
        reason: 'Signed contract is required before issuing teacher login access',
      };
    }
    if (!legalApproved) {
      return {
        allowed: false,
        reason: 'Legal approval is required before issuing teacher login access',
      };
    }
  }

  if (targetStage === 'ACTIVE' && currentStage !== 'SUSPENDED') {
    if (!contractSigned || !legalApproved) {
      return {
        allowed: false,
        reason: 'Completed contract and legal approval are required for Active status',
      };
    }
  }

  return { allowed: true };
}

export function calculateMarginProjection(
  teacherExpectedRateMinorPerHour: number,
  applicablePackageRateMinorPerHour: number,
  currency: string,
  assumptions: MarginAssumptions
): MarginProjection {
  const paymentFeeMinorPerHour = Math.round(
    (applicablePackageRateMinorPerHour * assumptions.paymentProcessingPct) / 100 +
      assumptions.paymentFixedFeeMinor
  );
  const infraCostMinorPerHour = assumptions.platformInfraCostMinorPerHour;
  const projectedGrossMarginMinorPerHour =
    applicablePackageRateMinorPerHour -
    teacherExpectedRateMinorPerHour -
    paymentFeeMinorPerHour -
    infraCostMinorPerHour;

  const projectedGrossMarginPct =
    applicablePackageRateMinorPerHour > 0
      ? Number(
          ((projectedGrossMarginMinorPerHour / applicablePackageRateMinorPerHour) * 100).toFixed(2)
        )
      : 0;

  return {
    teacherExpectedRateMinorPerHour,
    applicablePackageRateMinorPerHour,
    currency,
    paymentFeeMinorPerHour,
    infraCostMinorPerHour,
    projectedGrossMarginMinorPerHour,
    projectedGrossMarginPct,
    meetsTargetMargin: projectedGrossMarginPct >= assumptions.targetMinMarginPct,
  };
}
