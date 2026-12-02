import type { HoursBalanceSummary, LedgerEntryType, PlatformPolicies } from './types.js';

export interface LedgerEntryLike {
  entryType: LedgerEntryType;
  minutesDelta: number; // positive or negative integer minutes
}

export function formatMinutesAsHours(minutes: number): string {
  const hours = minutes / 60;
  return `${hours.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')}h`;
}

export function formatMinorCurrency(amountMinor: number, currency = 'USD'): string {
  const major = amountMinor / 100;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).format(major);
  } catch {
    return `${currency} ${major.toFixed(2)}`;
  }
}

export function computeBalanceFromLedger(
  learnerId: string,
  entries: LedgerEntryLike[]
): HoursBalanceSummary {
  let availableMinutes = 0;
  let reservedMinutes = 0;
  let usedMinutes = 0;

  for (const e of entries) {
    switch (e.entryType) {
      case 'PURCHASE':
      case 'ADJUSTMENT':
        availableMinutes += e.minutesDelta;
        break;
      case 'REFUND':
      case 'EXPIRY':
        availableMinutes += e.minutesDelta; // stored as negative
        break;
      case 'RESERVATION':
        // minutesDelta is negative (moves from available to reserved)
        availableMinutes += e.minutesDelta;
        reservedMinutes -= e.minutesDelta;
        break;
      case 'RELEASE':
        // minutesDelta is positive (moves from reserved back to available)
        availableMinutes += e.minutesDelta;
        reservedMinutes -= e.minutesDelta;
        break;
      case 'CONSUMPTION':
        // minutesDelta is negative on reserved (moves from reserved to used)
        reservedMinutes += e.minutesDelta;
        usedMinutes -= e.minutesDelta;
        break;
    }
  }

  return {
    learnerId,
    availableMinutes,
    reservedMinutes,
    usedMinutes,
    availableHoursDisplay: formatMinutesAsHours(availableMinutes),
    reservedHoursDisplay: formatMinutesAsHours(reservedMinutes),
    usedHoursDisplay: formatMinutesAsHours(usedMinutes),
  };
}

export interface SessionOutcomeLedgerPlan {
  consumeMinutes: number;
  releaseMinutes: number;
  accrueTeacherCompensation: boolean;
  compensationRatio: number; // 0 to 1
  explanation: string;
}

/**
 * Determine how reserved minutes are consumed or released and whether teacher pay accrues
 * based on session outcome and configured policies.
 */
export function calculateSessionOutcomePlan(params: {
  reservedMinutes: number;
  outcome:
    | 'COMPLETED'
    | 'CANCELLED_BY_LEARNER'
    | 'CANCELLED_BY_TEACHER'
    | 'CANCELLED_BY_OPS'
    | 'NO_SHOW_LEARNER'
    | 'NO_SHOW_TEACHER';
  hoursUntilStart: number;
  policies: Pick<
    PlatformPolicies,
    'freeCancellationWindowHours' | 'lateCancellationChargePct' | 'learnerNoShowChargePct'
  >;
}): SessionOutcomeLedgerPlan {
  const { reservedMinutes, outcome, hoursUntilStart, policies } = params;

  switch (outcome) {
    case 'COMPLETED':
      return {
        consumeMinutes: reservedMinutes,
        releaseMinutes: 0,
        accrueTeacherCompensation: true,
        compensationRatio: 1,
        explanation: 'Session completed; full reserved duration consumed and teacher compensation accrued.',
      };
    case 'CANCELLED_BY_TEACHER':
    case 'CANCELLED_BY_OPS':
    case 'NO_SHOW_TEACHER':
      return {
        consumeMinutes: 0,
        releaseMinutes: reservedMinutes,
        accrueTeacherCompensation: false,
        compensationRatio: 0,
        explanation: `Outcome ${outcome}; full ${reservedMinutes} reserved minutes released back to learner.`,
      };
    case 'CANCELLED_BY_LEARNER': {
      if (hoursUntilStart >= policies.freeCancellationWindowHours) {
        return {
          consumeMinutes: 0,
          releaseMinutes: reservedMinutes,
          accrueTeacherCompensation: false,
          compensationRatio: 0,
          explanation: `Cancelled at least ${policies.freeCancellationWindowHours}h prior; full refund of reserved minutes.`,
        };
      }
      const chargeMinutes = Math.round((reservedMinutes * policies.lateCancellationChargePct) / 100);
      const releaseMinutes = reservedMinutes - chargeMinutes;
      return {
        consumeMinutes: chargeMinutes,
        releaseMinutes,
        accrueTeacherCompensation: chargeMinutes > 0,
        compensationRatio: chargeMinutes / reservedMinutes,
        explanation: `Late learner cancellation (< ${policies.freeCancellationWindowHours}h); ${policies.lateCancellationChargePct}% (${chargeMinutes} min) consumed, ${releaseMinutes} min released.`,
      };
    }
    case 'NO_SHOW_LEARNER': {
      const chargeMinutes = Math.round((reservedMinutes * policies.learnerNoShowChargePct) / 100);
      const releaseMinutes = reservedMinutes - chargeMinutes;
      return {
        consumeMinutes: chargeMinutes,
        releaseMinutes,
        accrueTeacherCompensation: chargeMinutes > 0,
        compensationRatio: chargeMinutes / reservedMinutes,
        explanation: `Learner no-show; ${policies.learnerNoShowChargePct}% (${chargeMinutes} min) consumed, ${releaseMinutes} min released.`,
      };
    }
  }
}
