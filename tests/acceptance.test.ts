import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  createDbClient,
  DEMO_COMPLETED_BOOKING_ID,
  DEMO_PACKAGES,
  DEMO_USERS,
  generateTotpCode,
  seedDatabase,
  type DbClient,
} from '@tutoring/db';
import {
  createPlatformAdapters,
  loadAndValidateConfig,
  signWebhookPayload,
  type PlatformAdapters,
} from '@tutoring/adapters';
import {
  evaluateTeacherCancelEligibility,
  formatSessionForTimeZone,
  generateCalendarIcs,
  planTeacherClassReminders,
  resolveLocalDateTime,
} from '@tutoring/shared';
import { buildApiServer } from '../apps/api/src/app.js';
import { drainPendingJobs } from '../apps/worker/src/processor.js';

describe('Lumina Tutoring Platform — End-to-End Acceptance Suite', () => {
  let db: DbClient;
  let adapters: PlatformAdapters;
  let app: FastifyInstance;

  async function loginAs(
    email: string,
    password: string,
    opts?: { mfaSecret?: string | null; clientType?: 'WEB' | 'ANDROID' | 'IOS'; deviceId?: string }
  ): Promise<string> {
    const totpCode = opts?.mfaSecret ? generateTotpCode(opts.mfaSecret) : undefined;
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: {
        'x-client-type': opts?.clientType ?? 'WEB',
        ...(opts?.deviceId ? { 'x-device-id': opts.deviceId } : {}),
      },
      payload: { email, password, totpCode },
    });
    expect(res.statusCode).toBe(200);
    return res.json().token as string;
  }

  beforeAll(async () => {
    db = await createDbClient({ pgliteDataDir: ':memory:' });
    await seedDatabase(db);
    adapters = createPlatformAdapters({
      NODE_ENV: 'test',
      ALLOW_MOCK_PROVIDERS: 'true',
      STORAGE_LOCAL_DIR: '.local-data/test-storage',
    });
    app = await buildApiServer({ db, adapters, rateLimitMax: 5000 });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await db.close();
  });

  it('1. Enforces Staff MFA and Fail-Closed Production Config', async () => {
    // Staff login without TOTP code must be rejected
    const noMfa = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: DEMO_USERS.ops.email, password: DEMO_USERS.ops.password },
    });
    expect(noMfa.statusCode).toBe(401);
    expect(noMfa.json().error).toBe('MFA_CODE_REQUIRED');

    // Production config must fail closed if mock providers or secrets are missing
    expect(() =>
      loadAndValidateConfig({ NODE_ENV: 'production', ALLOW_MOCK_PROVIDERS: 'true' })
    ).toThrow(/FAIL-CLOSED/);
    expect(() =>
      loadAndValidateConfig({ NODE_ENV: 'production', ALLOW_MOCK_PROVIDERS: 'false' })
    ).toThrow(/Missing or weak required production secrets/);
  });

  it('2. Teacher Recruitment: EOI -> Sequential Gates -> Scorecards -> Restricted Margin -> E-Sign -> Legal -> Activation -> Availability -> Suspension', async () => {
    const opsToken = await loginAs(DEMO_USERS.ops.email, DEMO_USERS.ops.password, {
      mfaSecret: DEMO_USERS.ops.mfaSecret,
    });
    const interviewerToken = await loginAs(
      DEMO_USERS.interviewer.email,
      DEMO_USERS.interviewer.password,
      { mfaSecret: DEMO_USERS.interviewer.mfaSecret }
    );
    const financeToken = await loginAs(DEMO_USERS.finance.email, DEMO_USERS.finance.password, {
      mfaSecret: DEMO_USERS.finance.mfaSecret,
    });
    const legalToken = await loginAs(DEMO_USERS.legal.email, DEMO_USERS.legal.password, {
      mfaSecret: DEMO_USERS.legal.mfaSecret,
    });

    // Public EOI Draft -> Upload Private Doc -> Submit
    const draftRes = await app.inject({
      method: 'POST',
      url: '/api/v1/public/teacher-eoi',
      payload: {
        applicantEmail: 'new.teacher.elena@lumina.test',
        fullName: 'Dr. Elena Rostova',
        ianaTimeZone: 'America/Toronto',
        subjects: ['Mathematics', 'Chemistry'],
        gradeLevels: ['Grade 11-12'],
        curricula: ['IB Diploma'],
        languages: ['English'],
        qualifications: 'PhD Mathematics, University of Waterloo',
        yearsExperience: 8,
        teachingApproach: 'Socratic proof walkthroughs and structured practice.',
        expectedRateMinorPerHour: 3600,
        currency: 'USD',
        preferredSchedule: 'Mon-Thu evenings EST',
        references: [{ name: 'Prof. Lin', relationship: 'Advisor', contact: 'lin@example.edu' }],
        submitNow: false,
      },
    });
    expect(draftRes.statusCode).toBe(201);
    const { id: appId, statusToken } = draftRes.json();

    const docRes = await app.inject({
      method: 'POST',
      url: `/api/v1/public/teacher-eoi/${statusToken}/documents`,
      payload: {
        fileName: 'cv-elena.pdf',
        mimeType: 'application/pdf',
        contentBase64: Buffer.from('%PDF-1.4 resume').toString('base64'),
      },
    });
    expect(docRes.statusCode).toBe(201);

    const submitRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/public/teacher-eoi/${statusToken}`,
      payload: {
        applicantEmail: 'new.teacher.elena@lumina.test',
        fullName: 'Dr. Elena Rostova',
        ianaTimeZone: 'America/Toronto',
        subjects: ['Mathematics', 'Chemistry'],
        gradeLevels: ['Grade 11-12'],
        curricula: ['IB Diploma'],
        languages: ['English'],
        qualifications: 'PhD Mathematics, University of Waterloo',
        yearsExperience: 8,
        teachingApproach: 'Socratic proof walkthroughs and structured practice.',
        expectedRateMinorPerHour: 3600,
        currency: 'USD',
        preferredSchedule: 'Mon-Thu evenings EST',
        submitNow: true,
      },
    });
    expect(submitRes.statusCode).toBe(200);
    expect(submitRes.json().stage).toBe('SUBMITTED');

    // Move SUBMITTED -> SCREENING -> INTERVIEW_ROUND_1
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/staff/applications/${appId}/transition`,
          headers: { authorization: `Bearer ${opsToken}` },
          payload: { targetStage: 'SCREENING' },
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/staff/applications/${appId}/transition`,
          headers: { authorization: `Bearer ${opsToken}` },
          payload: { targetStage: 'INTERVIEW_ROUND_1' },
        })
      ).statusCode
    ).toBe(200);

    // GATE CHECK: Attempting to open Round 2 BEFORE approving Round 1 must be blocked!
    const prematureRound2 = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${appId}/transition`,
      headers: { authorization: `Bearer ${opsToken}` },
      payload: { targetStage: 'INTERVIEW_ROUND_2' },
    });
    expect(prematureRound2.statusCode).toBe(409);
    expect(prematureRound2.json().error).toBe('GATE_BLOCKED');

    // GATE CHECK: Unassigned interviewer cannot view candidate yet
    const unassignedView = await app.inject({
      method: 'GET',
      url: `/api/v1/staff/applications/${appId}`,
      headers: { authorization: `Bearer ${interviewerToken}` },
    });
    expect(unassignedView.statusCode).toBe(403);

    // Schedule Round 1 & verify Interviewer sees candidate WITHOUT financial rate visibility
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/staff/applications/${appId}/interviews`,
          headers: { authorization: `Bearer ${opsToken}` },
          payload: {
            roundNumber: 1,
            interviewerUserId: DEMO_USERS.interviewer.id,
            scheduledStartsAtUtc: new Date(Date.now() + 3600_000).toISOString(),
            scheduledEndsAtUtc: new Date(Date.now() + 7200_000).toISOString(),
          },
        })
      ).statusCode
    ).toBe(201);

    const assignedView = await app.inject({
      method: 'GET',
      url: `/api/v1/staff/applications/${appId}`,
      headers: { authorization: `Bearer ${interviewerToken}` },
    });
    expect(assignedView.statusCode).toBe(200);
    expect(assignedView.json().application.expected_rate_minor_per_hour).toBeUndefined();
    expect(assignedView.json().marginReviews).toBeUndefined();

    // Submit Round 1 Scorecard & Approve Round 1
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/staff/applications/${appId}/scorecards`,
          headers: { authorization: `Bearer ${interviewerToken}` },
          payload: {
            roundNumber: 1,
            subjectExpertise: 5,
            teachingAbility: 5,
            communication: 5,
            demonstrationLesson: 5,
            learnerFit: 4,
            referencesCheck: 5,
            recommendation: 'STRONG_YES',
            privateNotes: 'Outstanding pedagogical clarity.',
          },
        })
      ).statusCode
    ).toBe(201);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/staff/applications/${appId}/interviews/1/decision`,
          headers: { authorization: `Bearer ${opsToken}` },
          payload: { decision: 'APPROVED' },
        })
      ).statusCode
    ).toBe(200);

    // Advance to Round 2, schedule, scorecard, approve -> Final Review
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/staff/applications/${appId}/transition`,
          headers: { authorization: `Bearer ${opsToken}` },
          payload: { targetStage: 'INTERVIEW_ROUND_2' },
        })
      ).statusCode
    ).toBe(200);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/staff/applications/${appId}/interviews`,
          headers: { authorization: `Bearer ${opsToken}` },
          payload: {
            roundNumber: 2,
            interviewerUserId: DEMO_USERS.interviewer.id,
            scheduledStartsAtUtc: new Date(Date.now() + 10800_000).toISOString(),
            scheduledEndsAtUtc: new Date(Date.now() + 14400_000).toISOString(),
          },
        })
      ).statusCode
    ).toBe(201);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/staff/applications/${appId}/scorecards`,
          headers: { authorization: `Bearer ${interviewerToken}` },
          payload: {
            roundNumber: 2,
            subjectExpertise: 5,
            teachingAbility: 5,
            communication: 5,
            demonstrationLesson: 5,
            learnerFit: 5,
            referencesCheck: 5,
            recommendation: 'STRONG_YES',
            privateNotes: 'Passed demo lesson with flying colors.',
          },
        })
      ).statusCode
    ).toBe(201);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/staff/applications/${appId}/interviews/2/decision`,
          headers: { authorization: `Bearer ${opsToken}` },
          payload: { decision: 'APPROVED' },
        })
      ).statusCode
    ).toBe(200);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/staff/applications/${appId}/transition`,
          headers: { authorization: `Bearer ${opsToken}` },
          payload: { targetStage: 'FINAL_REVIEW' },
        })
      ).statusCode
    ).toBe(200);

    // GATE CHECK: Ops cannot submit margin review (Finance-only) and Legal cannot send contract before margin approval
    const opsMarginDenied = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${appId}/margin-review`,
      headers: { authorization: `Bearer ${opsToken}` },
      payload: {
        applicablePackageRateMinorPerHour: 6500,
        decision: 'APPROVED',
        reason: 'Unauthorized attempt',
      },
    });
    expect(opsMarginDenied.statusCode).toBe(403);

    const prematureContract = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${appId}/contracts/send`,
      headers: { authorization: `Bearer ${legalToken}` },
      payload: { templateId: 'TPL-INDEPENDENT-TUTOR-CA', templateVersion: '2026.1' },
    });
    expect(prematureContract.statusCode).toBe(409);

    // Finance Margin Review Approved
    const marginRes = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${appId}/margin-review`,
      headers: { authorization: `Bearer ${financeToken}` },
      payload: {
        applicablePackageRateMinorPerHour: 6500,
        decision: 'APPROVED',
        reason: 'Healthy 39% projected gross margin',
      },
    });
    expect(marginRes.statusCode).toBe(201);
    expect(marginRes.json().projection.meetsTargetMargin).toBe(true);

    // Legal Dispatches Contract
    const sendContract = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${appId}/contracts/send`,
      headers: { authorization: `Bearer ${legalToken}` },
      payload: { templateId: 'TPL-INDEPENDENT-TUTOR-CA', templateVersion: '2026.1' },
    });
    expect(sendContract.statusCode).toBe(201);
    const { providerEnvelopeId, contractId } = sendContract.json();

    // GATE CHECK: Cannot issue access before contract is signed & legally approved
    const prematureAccess = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${appId}/issue-access`,
      headers: { authorization: `Bearer ${opsToken}` },
      payload: {},
    });
    expect(prematureAccess.statusCode).toBe(409);

    // Verified E-Sign Webhook Callback (plus duplicate idempotency check!)
    const esignPayload = JSON.stringify({
      eventId: 'evt-esign-elena-1',
      eventType: 'ENVELOPE_SIGNED',
      providerEnvelopeId,
    });
    const esignSig = signWebhookPayload(esignPayload, adapters.config.esignWebhookSecret);
    const cb1 = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/esign',
      headers: { 'content-type': 'application/json', 'x-esign-signature': esignSig },
      payload: esignPayload,
    });
    expect(cb1.statusCode).toBe(200);
    const cbDup = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/esign',
      headers: { 'content-type': 'application/json', 'x-esign-signature': esignSig },
      payload: esignPayload,
    });
    expect(cbDup.statusCode).toBe(200);
    expect(cbDup.json().idempotentDuplicate).toBe(true);

    // Legal downloads executed PDF & grants legal approval
    const pdfRes = await app.inject({
      method: 'GET',
      url: `/api/v1/staff/contracts/${contractId}/download`,
      headers: { authorization: `Bearer ${legalToken}` },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.body).toContain('SIGNED_AND_VERIFIED');

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/staff/applications/${appId}/contracts/legal-approve`,
          headers: { authorization: `Bearer ${legalToken}` },
          payload: {},
        })
      ).statusCode
    ).toBe(200);

    // Ops issues single-use short-lived login invitation -> Teacher activates -> Single-use replay blocked
    const issueRes = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${appId}/issue-access`,
      headers: { authorization: `Bearer ${opsToken}` },
      payload: {},
    });
    expect(issueRes.statusCode).toBe(201);
    const { inviteToken } = issueRes.json();

    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/accept-invite',
      payload: { token: inviteToken, password: 'StrongPassword123!' },
    });
    expect(acceptRes.statusCode).toBe(200);
    const { token: teacherToken, userId: newTeacherId } = acceptRes.json();

    // Single-use invariant
    const replayInvite = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/accept-invite',
      payload: { token: inviteToken, password: 'StrongPassword123!' },
    });
    expect(replayInvite.statusCode).toBe(409);

    // Activated teacher publishes availability & appears in public directory without exposing compensation
    const addRule = await app.inject({
      method: 'POST',
      url: '/api/v1/teacher/availability/rules',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        dayOfWeek: 3,
        startLocalTime: '18:00',
        endLocalTime: '20:00',
        ianaTimeZone: 'America/Toronto',
        slotDurationMinutes: 60,
        bufferMinutes: 15,
      },
    });
    expect(addRule.statusCode).toBe(201);

    const dirRes = await app.inject({ method: 'GET', url: '/api/v1/public/teachers?subject=Chemistry' });
    expect(dirRes.statusCode).toBe(200);
    const elenaPublic = dirRes.json().teachers.find((t: any) => t.id === newTeacherId);
    expect(elenaPublic).toBeDefined();
    expect(elenaPublic.hourly_compensation_minor).toBeUndefined();

    // Suspend teacher: revokes sessions & removes from public directory
    const suspendRes = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/teachers/${newTeacherId}/suspend`,
      headers: { authorization: `Bearer ${opsToken}` },
      payload: { reason: 'Temporary leave audit verification' },
    });
    expect(suspendRes.statusCode).toBe(200);

    const revokedCheck = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(revokedCheck.statusCode).toBe(401);
  });

  it('3. Time Zones & DST: Toronto (EST/EDT) vs India (IST +05:30), Spring-Forward Nonexistent & Fall-Back Ambiguous', () => {
    // Same UTC instant formatted in Toronto and India (exact 9.5h / 10.5h difference)
    const utcStart = '2026-07-15T14:00:00.000Z';
    const utcEnd = '2026-07-15T15:00:00.000Z';
    const toronto = formatSessionForTimeZone(utcStart, utcEnd, 'America/Toronto');
    const india = formatSessionForTimeZone(utcStart, utcEnd, 'Asia/Kolkata');

    expect(toronto.localTimeRange).toContain('10:00 AM');
    expect(toronto.zoneAbbr).toBe('EDT');
    expect(toronto.fullLabel).toContain('EDT');
    expect(toronto.fullLabel).not.toMatch(/GMT[+-]|UTC[+-]/);
    expect(india.localTimeRange).toContain('7:30 PM');
    expect(india.zoneAbbr).toBe('IST');
    expect(india.displayZone).toBe('IST (India)');
    expect(india.fullLabel).toContain('IST');
    expect(india.fullLabel).not.toMatch(/GMT[+-]|UTC[+-]/);

    // Spring-forward nonexistent wall time: 2026-03-08 02:30 America/Toronto does not exist!
    const springShift = resolveLocalDateTime(2026, 3, 8, 2, 30, 'America/Toronto', {
      nonexistentPolicy: 'shift_forward',
    });
    expect(springShift.dstAdjustment).toBe('NONEXISTENT_SHIFTED');
    expect(springShift.dateTime?.hour).toBe(3);
    expect(springShift.dateTime?.minute).toBe(30);

    const springSkip = resolveLocalDateTime(2026, 3, 8, 2, 30, 'America/Toronto', {
      nonexistentPolicy: 'skip',
    });
    expect(springSkip.dateTime).toBeNull();

    // Fall-back ambiguous wall time: 2026-11-01 01:30 America/Toronto occurs twice (EDT UTC-4 and EST UTC-5)
    const fallFirst = resolveLocalDateTime(2026, 11, 1, 1, 30, 'America/Toronto', {
      ambiguousPolicy: 'first_occurrence',
    });
    const fallSecond = resolveLocalDateTime(2026, 11, 1, 1, 30, 'America/Toronto', {
      ambiguousPolicy: 'second_occurrence',
    });
    expect(fallFirst.dstAdjustment).toBe('AMBIGUOUS_FIRST_OCCURRENCE');
    expect(fallSecond.dstAdjustment).toBe('AMBIGUOUS_SECOND_OCCURRENCE');
    expect(fallSecond.dateTime!.toMillis() - fallFirst.dateTime!.toMillis()).toBe(3600_000);

    // Calendar ICS generation includes UTC instants and labeled viewer zone
    const ics = generateCalendarIcs({
      bookingId: 'test-ics-1',
      summary: 'Physics 1-on-1',
      description: 'Kinematics',
      startsAtUtcIso: utcStart,
      endsAtUtcIso: utcEnd,
      viewerTimeZone: 'Asia/Kolkata',
      joinDeepLink: 'http://localhost:3000/classroom/test-ics-1',
    });
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('DTSTART:20260715T140000Z');
    expect(ics).toContain('IST');
    expect(ics).not.toMatch(/GMT[+-]|UTC[+-]/);
  });

  it('4. Payments Idempotency, Concurrent Double-Booking Race, Reschedule Failure Preservation, Cancellation & No-Show Rules', async () => {
    const arjunWebToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password, {
      clientType: 'WEB',
    });
    const chloeToken = await loginAs(DEMO_USERS.otherStudent.email, DEMO_USERS.otherStudent.password, {
      clientType: 'WEB',
    });
    const teacherToken = await loginAs(
      DEMO_USERS.teacherActive.email,
      DEMO_USERS.teacherActive.password,
      { clientType: 'WEB' }
    );

    // Purchase 5h package for Chloe + verify duplicate webhook NEVER double-credits
    const coRes = await app.inject({
      method: 'POST',
      url: '/api/v1/payments/checkout',
      headers: { authorization: `Bearer ${chloeToken}` },
      payload: { packageId: DEMO_PACKAGES.starter5h.id },
    });
    expect(coRes.statusCode).toBe(201);
    const { orderId, amountMinor, taxMinor, currency } = coRes.json();

    const payPayload = JSON.stringify({
      eventId: 'evt-pay-chloe-1',
      eventType: 'PAYMENT_SUCCEEDED',
      orderId,
      providerPaymentIntentId: 'pi_mock_chloe_1',
      amountMinor: amountMinor + taxMinor,
      currency,
    });
    const paySig = signWebhookPayload(payPayload, adapters.config.paymentWebhookSecret);

    // Deliver the exact same payment webhook TWICE (and a third out-of-order event with different eventId for same order)
    const w1 = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/payments',
      headers: { 'content-type': 'application/json', 'x-payment-signature': paySig },
      payload: payPayload,
    });
    const w2 = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/payments',
      headers: { 'content-type': 'application/json', 'x-payment-signature': paySig },
      payload: payPayload,
    });
    expect(w1.statusCode).toBe(200);
    expect(w2.statusCode).toBe(200);
    expect(w2.json().duplicate).toBe(true);

    const chloeBal = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger/balance',
      headers: { authorization: `Bearer ${chloeToken}` },
    });
    expect(chloeBal.json().balance.availableMinutes).toBe(300); // Exactly 300 min, NOT 600!

    // CONCURRENT RACE TEST: Arjun and Chloe simultaneously race for the exact same teacher slot!
    const slotStart = new Date(Date.now() + 72 * 3600_000).toISOString();
    const slotEnd = new Date(Date.now() + 73 * 3600_000).toISOString();

    const [r1, r2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/bookings',
        headers: { authorization: `Bearer ${arjunWebToken}` },
        payload: {
          teacherId: DEMO_USERS.teacherActive.id,
          subject: 'Physics',
          startsAtUtc: slotStart,
          endsAtUtc: slotEnd,
        },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/bookings',
        headers: { authorization: `Bearer ${chloeToken}` },
        payload: {
          teacherId: DEMO_USERS.teacherActive.id,
          subject: 'Physics',
          startsAtUtc: slotStart,
          endsAtUtc: slotEnd,
        },
      }),
    ]);

    const codes = [r1.statusCode, r2.statusCode].sort();
    expect(codes).toEqual([201, 409]);

    const winnerRes = r1.statusCode === 201 ? r1 : r2;
    const winnerToken = r1.statusCode === 201 ? arjunWebToken : chloeToken;
    const loserToken = r1.statusCode === 201 ? chloeToken : arjunWebToken;
    const winningBookingId = winnerRes.json().id;

    // Book a second non-overlapping slot for loser, then test RESCHEDULE FAILURE keeps original intact
    const slot2Start = new Date(Date.now() + 96 * 3600_000).toISOString();
    const slot2End = new Date(Date.now() + 97 * 3600_000).toISOString();
    const secondBooking = await app.inject({
      method: 'POST',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${loserToken}` },
      payload: {
        teacherId: DEMO_USERS.teacherActive.id,
        subject: 'Mathematics',
        startsAtUtc: slot2Start,
        endsAtUtc: slot2End,
      },
    });
    expect(secondBooking.statusCode).toBe(201);
    const secondBookingId = secondBooking.json().id;

    // Attempt to reschedule secondBooking onto winningBooking's occupied slot -> must fail & preserve original!
    const failedReschedule = await app.inject({
      method: 'POST',
      url: `/api/v1/bookings/${secondBookingId}/reschedule`,
      headers: { authorization: `Bearer ${loserToken}` },
      payload: { newStartsAtUtc: slotStart, newEndsAtUtc: slotEnd, reason: 'Conflict test' },
    });
    expect(failedReschedule.statusCode).toBe(409);
    expect(failedReschedule.json().originalBookingPreserved).toBe(true);

    // Verify original secondBooking is still CONFIRMED
    const checkList = await app.inject({
      method: 'GET',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${loserToken}` },
    });
    expect(checkList.json().bookings.find((b: any) => b.id === secondBookingId).status).toBe('CONFIRMED');

    // Free Cancellation (>24h out) releases full 60 minutes
    const freeCancel = await app.inject({
      method: 'POST',
      url: `/api/v1/bookings/${secondBookingId}/outcome`,
      headers: { authorization: `Bearer ${loserToken}` },
      payload: { outcome: 'CANCELLED_BY_LEARNER' },
    });
    expect(freeCancel.statusCode).toBe(200);
    expect(freeCancel.json().ledgerPlan.releaseMinutes).toBe(60);
    expect(freeCancel.json().ledgerPlan.consumeMinutes).toBe(0);

    // Learner No-Show consumes 100% and accrues teacher compensation
    const noShowRes = await app.inject({
      method: 'POST',
      url: `/api/v1/bookings/${winningBookingId}/outcome`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { outcome: 'NO_SHOW_LEARNER' },
    });
    expect(noShowRes.statusCode).toBe(200);
    expect(noShowRes.json().ledgerPlan.consumeMinutes).toBe(60);
    expect(noShowRes.json().teacherCompensationAccrual.creditedMinutes).toBe(60);
  });

  it('5. Cross-Device Flow (Book Web -> Attend Android -> Review & Notes on iPad), Privacy Isolation & Offline DRM Lifecycle', async () => {
    const arjunWebToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password, {
      clientType: 'WEB',
    });
    const arjunAndroidToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password, {
      clientType: 'ANDROID',
      deviceId: 'android-pixel-8-001',
    });
    const arjunIpadToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password, {
      clientType: 'IOS',
      deviceId: 'ipad-pro-m4-001',
    });
    const guardianToken = await loginAs(DEMO_USERS.guardian.email, DEMO_USERS.guardian.password, {
      clientType: 'WEB',
    });
    const teacherToken = await loginAs(
      DEMO_USERS.teacherActive.email,
      DEMO_USERS.teacherActive.password,
      { clientType: 'WEB' }
    );
    const chloeToken = await loginAs(DEMO_USERS.otherStudent.email, DEMO_USERS.otherStudent.password, {
      clientType: 'WEB',
    });
    const opsToken = await loginAs(DEMO_USERS.ops.email, DEMO_USERS.ops.password, {
      mfaSecret: DEMO_USERS.ops.mfaSecret,
    });

    // STEP A: Book on Laptop Web
    const startUtc = new Date(Date.now() + 120 * 3600_000).toISOString();
    const endUtc = new Date(Date.now() + 121 * 3600_000).toISOString();
    const bookRes = await app.inject({
      method: 'POST',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${arjunWebToken}` },
      payload: {
        teacherId: DEMO_USERS.teacherActive.id,
        subject: 'Physics',
        startsAtUtc: startUtc,
        endsAtUtc: endUtc,
      },
    });
    expect(bookRes.statusCode).toBe(201);
    const bookingId = bookRes.json().id;

    // STEP B: Attend Live Classroom on Android (same booking visible, short-lived token minted, consent, whiteboard, Q&A)
    const androidBookings = await app.inject({
      method: 'GET',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${arjunAndroidToken}` },
    });
    expect(androidBookings.json().bookings.some((b: any) => b.id === bookingId)).toBe(true);

    // Unauthorized user (Chloe) cannot mint classroom token!
    const chloeJoinDenied = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/join-token`,
      headers: { authorization: `Bearer ${chloeToken}` },
      payload: { ignoreJoinWindowForTest: true },
    });
    expect(chloeJoinDenied.statusCode).toBe(403);

    const joinRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/join-token`,
      headers: { authorization: `Bearer ${arjunAndroidToken}` },
      payload: { ignoreJoinWindowForTest: true },
    });
    expect(joinRes.statusCode).toBe(200);
    expect(joinRes.json().token).toBeTruthy();

    // Recording Consent Workflow: minor learner requires learner + guardian + teacher consent
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/consent`,
      headers: { authorization: `Bearer ${arjunAndroidToken}` },
      payload: { granted: true },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/consent`,
      headers: { authorization: `Bearer ${guardianToken}` },
      payload: { granted: true },
    });
    const teacherConsent = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/consent`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { granted: true },
    });
    expect(teacherConsent.json().recordingStatus).toBe('RECORDING');

    // Save Whiteboard Snapshot + Ask & Answer Q&A
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${bookingId}/whiteboard`,
          headers: { authorization: `Bearer ${arjunAndroidToken}` },
          payload: { strokes: [{ id: 's1', tool: 'pen', color: '#000', width: 3, points: [{ x: 10, y: 10 }, { x: 80, y: 80 }] }] },
        })
      ).statusCode
    ).toBe(201);

    const qaCreate = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/qa`,
      headers: { authorization: `Bearer ${arjunAndroidToken}` },
      payload: { questionText: 'How does conservation of momentum apply here?' },
    });
    expect(qaCreate.statusCode).toBe(201);

    // Complete class & process verified Recording Webhook -> Worker generates Transcript
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/bookings/${bookingId}/outcome`,
          headers: { authorization: `Bearer ${teacherToken}` },
          payload: { outcome: 'COMPLETED' },
        })
      ).statusCode
    ).toBe(200);

    const recPayload = JSON.stringify({
      eventId: 'evt-rec-1',
      bookingId,
      status: 'READY',
      durationSec: 3600,
    });
    const recSig = signWebhookPayload(recPayload, adapters.config.videoWebhookSecret);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/webhooks/recording',
          headers: { 'content-type': 'application/json', 'x-video-signature': recSig },
          payload: recPayload,
        })
      ).statusCode
    ).toBe(200);

    // Duplicate recording webhook must be idempotent
    const recDup = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/recording',
      headers: { 'content-type': 'application/json', 'x-video-signature': recSig },
      payload: recPayload,
    });
    expect(recDup.json().idempotentDuplicate).toBe(true);

    // Run Background Worker to process async transcription job!
    const jobs = await drainPendingJobs(db, adapters);
    expect(jobs.some((j) => j.jobType === 'TRANSCRIBE_RECORDING' && j.status === 'COMPLETED')).toBe(true);

    // STEP C: Review Replay, Searchable Transcript & Create Typed + Handwritten + Voice Notes on iPad
    const replayIpad = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${bookingId}/replay?q=whiteboard`,
      headers: { authorization: `Bearer ${arjunIpadToken}` },
    });
    expect(replayIpad.statusCode).toBe(200);
    expect(replayIpad.json().recording.status).toBe('READY');
    expect(replayIpad.json().recording.streamingUrl).toContain('/api/v1/files/stream');
    expect(replayIpad.json().recording.offlineDownloadEligible).toBe(true);
    expect(replayIpad.json().transcriptStatus).toBe('READY');
    expect(replayIpad.json().transcript.length).toBeGreaterThan(0);

    // Unauthorized learner cannot access replay/transcript
    const chloeReplayDenied = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${bookingId}/replay`,
      headers: { authorization: `Bearer ${chloeToken}` },
    });
    expect(chloeReplayDenied.statusCode).toBe(403);

    // Create Typed, Handwritten (Apple Pencil strokes), and Voice private notes on iPad
    const typedNote = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/notes`,
      headers: { authorization: `Bearer ${arjunIpadToken}` },
      payload: { noteType: 'TYPED', title: 'Momentum Key Takeaway', contentText: 'p = mv conserved in isolated systems', timestampSec: 120 },
    });
    expect(typedNote.statusCode).toBe(201);
    const typedNoteId = typedNote.json().id;

    const handwrittenNote = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/notes`,
      headers: { authorization: `Bearer ${arjunIpadToken}` },
      payload: {
        noteType: 'HANDWRITTEN',
        title: 'Apple Pencil Vector Diagram',
        inkStrokesJson: [{ id: 'ink-1', tool: 'pen', color: '#1d4ed8', width: 3, points: [{ x: 10, y: 20, pressure: 0.8 }] }],
        timestampSec: 180,
      },
    });
    expect(handwrittenNote.statusCode).toBe(201);

    const voiceNote = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/notes/voice-upload`,
      headers: { authorization: `Bearer ${arjunIpadToken}` },
      payload: {
        title: 'Quick Voice Recap',
        mimeType: 'audio/m4a',
        audioBase64: Buffer.from('MOCK_M4A_AUDIO').toString('base64'),
        durationSec: 22,
        timestampSec: 210,
      },
    });
    expect(voiceNote.statusCode).toBe(201);

    // Verify Laptop Web sees the exact same 3 notes saved on iPad!
    const webNotes = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${bookingId}/notes`,
      headers: { authorization: `Bearer ${arjunWebToken}` },
    });
    expect(webNotes.json().notes.length).toBe(3);

    // STRICT PRIVACY CHECK: Neither the teacher nor another student can read Arjun's personal note!
    const teacherReadPrivateNote = await app.inject({
      method: 'GET',
      url: `/api/v1/notes/${typedNoteId}`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(teacherReadPrivateNote.statusCode).toBe(403);

    // STEP D: Offline DRM Licensing Lifecycle (FairPlay iPad + Binding + Expiry + Revocation)
    const drmRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/drm/license`,
      headers: { authorization: `Bearer ${arjunIpadToken}` },
      payload: {
        deviceId: 'ipad-pro-m4-001',
        appInstallationId: 'install-ipad-uuid-01',
        platform: 'IOS_FAIRPLAY',
        challengeBase64: 'RkFJUlBMQVlfU1BDX0NIQUxMRU5HRQ==',
      },
    });
    expect(drmRes.statusCode).toBe(201);
    const { licenseId, licensePayloadBase64 } = drmRes.json();

    // Encrypted media download returns ciphertext (never clear media)
    const encPkg = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${bookingId}/drm/encrypted-package?licenseId=${licenseId}`,
      headers: { authorization: `Bearer ${arjunIpadToken}` },
    });
    expect(encPkg.statusCode).toBe(200);
    expect(encPkg.body.startsWith('LUMINA_DRM_V1:')).toBe(true);
    expect(encPkg.body).not.toContain('PROTECTED_CLASSROOM_STREAM');

    // Local offline license binding checks (simulating airplane mode!)
    expect(
      adapters.drm.verifyLicenseBinding({
        licensePayloadBase64,
        expectedUserId: DEMO_USERS.student.id,
        expectedDeviceId: 'ipad-pro-m4-001',
        expectedAppInstallationId: 'install-ipad-uuid-01',
        expectedBookingId: bookingId,
      }).valid
    ).toBe(true);

    // Copied media on different device/install or switched account MUST FAIL!
    expect(
      adapters.drm.verifyLicenseBinding({
        licensePayloadBase64,
        expectedUserId: DEMO_USERS.otherStudent.id,
        expectedDeviceId: 'ipad-pro-m4-001',
        expectedAppInstallationId: 'install-ipad-uuid-01',
        expectedBookingId: bookingId,
      })
    ).toEqual({ valid: false, reason: 'ACCOUNT_MISMATCH' });

    expect(
      adapters.drm.verifyLicenseBinding({
        licensePayloadBase64,
        expectedUserId: DEMO_USERS.student.id,
        expectedDeviceId: 'copied-device-999',
        expectedAppInstallationId: 'install-ipad-uuid-01',
        expectedBookingId: bookingId,
      })
    ).toEqual({ valid: false, reason: 'DEVICE_MISMATCH' });

    // Offline expiry enforcement (simulate clock past 72h offline window)
    expect(
      adapters.drm.verifyLicenseBinding({
        licensePayloadBase64,
        expectedUserId: DEMO_USERS.student.id,
        expectedDeviceId: 'ipad-pro-m4-001',
        expectedAppInstallationId: 'install-ipad-uuid-01',
        expectedBookingId: bookingId,
        nowMs: Date.now() + 80 * 3600_000,
      })
    ).toEqual({ valid: false, reason: 'LICENSE_EXPIRED' });

    // Revocation after reconnect invalidates local download!
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/drm/revoke`,
      headers: { authorization: `Bearer ${opsToken}` },
      payload: { reason: 'Recording removed by retention policy', revokeRecording: true },
    });

    const reconnectCheck = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/drm/entitlement-check`,
      headers: { authorization: `Bearer ${arjunIpadToken}` },
      payload: {
        licenseId,
        deviceId: 'ipad-pro-m4-001',
        appInstallationId: 'install-ipad-uuid-01',
      },
    });
    expect(reconnectCheck.statusCode).toBe(200);
    expect(reconnectCheck.json().entitled).toBe(false);
    expect(reconnectCheck.json().action).toBe('PURGE_LOCAL_DOWNLOAD');
  });

  it('6. Seeded Demo Session Replay & Health Endpoints Respond Correctly', async () => {
    const arjunToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password);
    const demoReplay = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/replay`,
      headers: { authorization: `Bearer ${arjunToken}` },
    });
    expect(demoReplay.statusCode).toBe(200);
    expect(demoReplay.json().transcript.length).toBe(4);
    expect(demoReplay.json().whiteboardSnapshots.length).toBe(1);

    const ready = await app.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json().status).toBe('ready');
  });

  it('7. Digital Classroom: Multi-Board, Clear/Undo-Clear, Backend-Enforced Handover, Screen Share Lock, Private Presentations, Guardian Block & End-For-Everyone', async () => {
    const arjunToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password, { clientType: 'WEB' });
    const teacherToken = await loginAs(DEMO_USERS.teacherActive.email, DEMO_USERS.teacherActive.password, { clientType: 'WEB' });
    const guardianToken = await loginAs(DEMO_USERS.guardian.email, DEMO_USERS.guardian.password, { clientType: 'WEB' });

    // Book a confirmed lesson for live classroom testing
    const startUtc = new Date(Date.now() + 180 * 3600_000).toISOString();
    const endUtc = new Date(Date.now() + 181 * 3600_000).toISOString();
    const bookRes = await app.inject({
      method: 'POST',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: {
        teacherId: DEMO_USERS.teacherActive.id,
        subject: 'AP Calculus BC',
        startsAtUtc: startUtc,
        endsAtUtc: endUtc,
      },
    });
    expect(bookRes.statusCode).toBe(201);
    const bookingId = bookRes.json().id;

    // 1. Default live classroom access is restricted to booked teacher & student (Guardian blocked!)
    const guardianJoin = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/join-token`,
      headers: { authorization: `Bearer ${guardianToken}` },
      payload: { ignoreJoinWindowForTest: true },
    });
    expect(guardianJoin.statusCode).toBe(403);
    expect(guardianJoin.json().error).toBe('GUARDIAN_LIVE_CLASSROOM_RESTRICTED');

    const guardianState = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${bookingId}/state`,
      headers: { authorization: `Bearer ${guardianToken}` },
    });
    expect(guardianState.statusCode).toBe(403);

    // 2. Teacher & Student join and fetch initial state with Board 1
    const teacherJoin = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/join-token`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { ignoreJoinWindowForTest: true },
    });
    expect(teacherJoin.statusCode).toBe(200);
    expect(teacherJoin.json().participantRole).toBe('TEACHER');

    const state1 = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${bookingId}/state`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(state1.statusCode).toBe(200);
    expect(state1.json().boards.length).toBe(1);
    const board1Id = state1.json().boards[0].id;

    // Teacher draws on Board 1 (test stroke deduplication by repeating same stroke id)
    const strokeA = {
      id: 'stroke-b1-1',
      tool: 'pen',
      color: '#1A73E8',
      width: 3,
      points: [{ x: 100, y: 120 }, { x: 240, y: 220 }],
      authorId: DEMO_USERS.teacherActive.id,
      createdAt: new Date().toISOString(),
    };
    const putB1 = await app.inject({
      method: 'PUT',
      url: `/api/v1/sessions/${bookingId}/boards/${board1Id}/strokes`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { strokes: [strokeA, strokeA] },
    });
    expect(putB1.statusCode).toBe(200);
    expect(putB1.json().board.strokes.length).toBe(1); // Deduplicated!

    // 3. Create Board 2 and rename it
    const createB2 = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/boards`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { name: 'Board 2' },
    });
    expect(createB2.statusCode).toBe(201);
    const board2Id = createB2.json().board.id;

    const renameB2 = await app.inject({
      method: 'PATCH',
      url: `/api/v1/sessions/${bookingId}/boards/${board2Id}`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { name: 'Integration Practice' },
    });
    expect(renameB2.statusCode).toBe(200);
    expect(renameB2.json().board.name).toBe('Integration Practice');

    // 4. Backend-enforced whiteboard handover & revocation
    // Student cannot draw on TEACHER_ONLY board
    const studentBlocked = await app.inject({
      method: 'PUT',
      url: `/api/v1/sessions/${bookingId}/boards/${board2Id}/strokes`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: {
        strokes: [{ id: 's-unauth', tool: 'pen', color: '#D93025', width: 3, points: [{ x: 10, y: 10 }, { x: 50, y: 50 }], authorId: DEMO_USERS.student.id, createdAt: new Date().toISOString() }],
      },
    });
    expect(studentBlocked.statusCode).toBe(403);
    expect(studentBlocked.json().error).toBe('WHITEBOARD_CONTROL_REVOKED');

    // Student requests control -> Teacher approves STUDENT_ONLY
    const reqCtrl = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/boards/${board2Id}/control-request`,
      headers: { authorization: `Bearer ${arjunToken}` },
    });
    expect(reqCtrl.statusCode).toBe(200);
    expect(reqCtrl.json().board.controlRequestStatus).toBe('PENDING');

    const approveCtrl = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/boards/${board2Id}/control-decision`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { decision: 'APPROVE', mode: 'STUDENT_ONLY' },
    });
    expect(approveCtrl.statusCode).toBe(200);
    expect(approveCtrl.json().board.editMode).toBe('STUDENT_ONLY');

    // Student stroke now succeeds!
    const studentStroke = {
      id: 'stroke-b2-student',
      tool: 'rect',
      color: '#1E8E3E',
      width: 3,
      x: 100,
      y: 100,
      endX: 300,
      endY: 250,
      authorId: DEMO_USERS.student.id,
      createdAt: new Date().toISOString(),
    };
    const studentDrawOk = await app.inject({
      method: 'PUT',
      url: `/api/v1/sessions/${bookingId}/boards/${board2Id}/strokes`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { strokes: [studentStroke] },
    });
    expect(studentDrawOk.statusCode).toBe(200);
    expect(studentDrawOk.json().board.strokes.length).toBe(1);

    // Teacher revokes control back to TEACHER_ONLY -> stale student client edit MUST BE REJECTED!
    const revokeCtrl = await app.inject({
      method: 'PATCH',
      url: `/api/v1/sessions/${bookingId}/boards/${board2Id}`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { editMode: 'TEACHER_ONLY' },
    });
    expect(revokeCtrl.statusCode).toBe(200);

    const staleStudentDraw = await app.inject({
      method: 'PUT',
      url: `/api/v1/sessions/${bookingId}/boards/${board2Id}/strokes`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { strokes: [studentStroke, { ...studentStroke, id: 'stale-stroke-2' }] },
    });
    expect(staleStudentDraw.statusCode).toBe(403);
    expect(staleStudentDraw.json().error).toBe('WHITEBOARD_CONTROL_REVOKED');

    // 5. Clear active board ONLY + Undo Clear + Save Snapshot + Delete Board
    const clearB2 = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/boards/${board2Id}/clear`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(clearB2.statusCode).toBe(200);
    expect(clearB2.json().board.strokes.length).toBe(0);
    expect(clearB2.json().board.canUndoClear).toBe(true);

    // Verify Board 1 was completely untouched by clearing Board 2!
    const afterClearState = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${bookingId}/state`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    const b1Check = afterClearState.json().boards.find((b: any) => b.id === board1Id);
    expect(b1Check.strokes.length).toBe(1);

    // Undo Clear restores Board 2's strokes!
    const undoClear = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/boards/${board2Id}/undo-clear`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(undoClear.statusCode).toBe(200);
    expect(undoClear.json().board.strokes.length).toBe(1);

    // Save snapshot of Board 2
    const snapRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/boards/${board2Id}/snapshot`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {},
    });
    expect(snapRes.statusCode).toBe(201);
    expect(snapRes.json().boardName).toBe('Integration Practice');

    // 6. Screen Share Policy, Single-Presenter Conflict (409), & Explicit Handover
    const studentShareDenied = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/screen-share`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { action: 'START' },
    });
    expect(studentShareDenied.statusCode).toBe(403);
    expect(studentShareDenied.json().error).toBe('SCREEN_SHARE_APPROVAL_REQUIRED');

    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/screen-share`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { action: 'REQUEST' },
    });
    const approveShare = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/screen-share`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'APPROVE' },
    });
    expect(approveShare.statusCode).toBe(200);
    expect(approveShare.json().screenSharePresenterUserId).toBe(DEMO_USERS.student.id);

    // Second participant cannot silently replace active screen share!
    const conflictShare = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/screen-share`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'START' },
    });
    expect(conflictShare.statusCode).toBe(409);
    expect(conflictShare.json().error).toBe('SCREEN_SHARE_ACTIVE');

    // Explicit handover transfers presenter cleanly
    const handoverShare = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/screen-share`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'HANDOVER', targetUserId: DEMO_USERS.teacherActive.id },
    });
    expect(handoverShare.statusCode).toBe(200);
    expect(handoverShare.json().screenSharePresenterUserId).toBe(DEMO_USERS.teacherActive.id);

    // 7. Private Presentation Upload & Active Page Sync + Reconnect Persistence
    const badMime = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/materials`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        title: 'Bad Exec',
        fileName: 'bad.exe',
        mimeType: 'application/x-msdownload',
        contentBase64: Buffer.from('nope').toString('base64'),
      },
    });
    expect(badMime.statusCode).toBe(400);

    const uploadPdf = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/materials`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        title: 'Calculus Slides Week 4',
        fileName: 'calc-week4.pdf',
        mimeType: 'application/pdf',
        contentBase64: Buffer.from('%PDF-1.4 DEMO PRESENTATION').toString('base64'),
        pageCount: 5,
        sharedForRecap: true,
      },
    });
    expect(uploadPdf.statusCode).toBe(201);
    const matId = uploadPdf.json().material.id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/presentation-state`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { activeMaterialMode: 'PRESENTATION', activePresentationId: matId, activePresentationPage: 3 },
    });

    // Reconnect check: state preserves active presentation page, boards, and revoked mode
    const reconnectedState = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${bookingId}/state`,
      headers: { authorization: `Bearer ${arjunToken}` },
    });
    expect(reconnectedState.statusCode).toBe(200);
    expect(reconnectedState.json().sessionState.activeMaterialMode).toBe('PRESENTATION');
    expect(reconnectedState.json().sessionState.activePresentationPage).toBe(3);
    expect(reconnectedState.json().boards.length).toBe(2);

    // 8. Raise Hand, Chat, & Teacher "End Lesson for Everyone"
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/raise-hand`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { raised: true },
    });
    const chatRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/chat`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { messageText: 'Can we review u-substitution on page 3?' },
    });
    expect(chatRes.statusCode).toBe(201);

    const endAll = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/end-for-everyone`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(endAll.statusCode).toBe(200);

    // Joining after End Lesson for Everyone is blocked (409 LESSON_ENDED)
    const joinAfterEnd = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${bookingId}/join-token`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { ignoreJoinWindowForTest: true },
    });
    expect(joinAfterEnd.statusCode).toBe(409);
    expect(joinAfterEnd.json().error).toBe('LESSON_ENDED');

    // Lesson Recap contains saved boards, shared materials, and capture-coverage disclosure (even for Guardian!)
    const guardianRecap = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${bookingId}/replay`,
      headers: { authorization: `Bearer ${guardianToken}` },
    });
    expect(guardianRecap.statusCode).toBe(200);
    expect(guardianRecap.json().savedBoards.length).toBe(2);
    expect(guardianRecap.json().sharedMaterials.length).toBe(1);
    expect(guardianRecap.json().recording.captureCoverageNote).toContain('whiteboards');
  });

  it('8. Assignments & Homework: Private Draft Isolation, Submission, Revision Loop, Teacher Review & Guardian Read-Only Tracking', async () => {
    const arjunToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password, { clientType: 'WEB' });
    const teacherToken = await loginAs(DEMO_USERS.teacherActive.email, DEMO_USERS.teacherActive.password, { clientType: 'WEB' });
    const guardianToken = await loginAs(DEMO_USERS.guardian.email, DEMO_USERS.guardian.password, { clientType: 'WEB' });
    const chloeToken = await loginAs(DEMO_USERS.otherStudent.email, DEMO_USERS.otherStudent.password, { clientType: 'WEB' });

    // Teacher creates assignment linked to seeded completed booking
    const dueIso = new Date(Date.now() + 4 * 86400_000).toISOString();
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/assignments',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        bookingId: DEMO_COMPLETED_BOOKING_ID,
        learnerId: DEMO_USERS.student.id,
        title: 'Kinematics Problem Set 1',
        instructions: 'Solve problems 1-5 and upload a photo of your handwritten derivations.',
        dueAtUtc: dueIso,
        allowResubmission: true,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const assignmentId = createRes.json().assignment.id;

    // Student uploads a handwritten photo attachment and saves a PRIVATE DRAFT
    const uploadAtt = await app.inject({
      method: 'POST',
      url: '/api/v1/assignments/attachments/upload',
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: {
        fileName: 'handwritten-draft.png',
        mimeType: 'image/png',
        contentBase64: Buffer.from('FAKE_PNG_HANDWRITTEN_WORK').toString('base64'),
      },
    });
    expect(uploadAtt.statusCode).toBe(201);
    const draftAttachment = uploadAtt.json();

    const saveDraft = await app.inject({
      method: 'PUT',
      url: `/api/v1/assignments/${assignmentId}/draft`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: {
        responseText: 'WIP private draft — still checking question 4',
        attachments: [draftAttachment],
      },
    });
    expect(saveDraft.statusCode).toBe(200);

    // STRICT PRIVACY CHECKS:
    // 1. Student sees their own private draft + due date formatted in EST/EDT
    const arjunList = await app.inject({
      method: 'GET',
      url: '/api/v1/assignments?viewerTimeZone=America/Toronto',
      headers: { authorization: `Bearer ${arjunToken}` },
    });
    const arjunItem = arjunList.json().assignments.find((a: any) => a.id === assignmentId);
    expect(arjunItem.draft?.response_text).toContain('WIP private draft');
    expect(arjunItem.dueDisplay.fullLabel).not.toMatch(/GMT[+-]|UTC[+-]/);

    // 2. Teacher CANNOT see student's unsubmitted draft or draft attachment!
    const teacherDetail = await app.inject({
      method: 'GET',
      url: `/api/v1/assignments/${assignmentId}`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(teacherDetail.statusCode).toBe(200);
    expect(teacherDetail.json().assignment.draft).toBeUndefined();
    expect(teacherDetail.json().assignment.submissions.length).toBe(0);

    const teacherDraftAtt = await app.inject({
      method: 'GET',
      url: `/api/v1/assignments/${assignmentId}/attachments/url?storageKey=${encodeURIComponent(draftAttachment.storageKey)}`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(teacherDraftAtt.statusCode).toBe(403);

    // 3. Linked Guardian sees status ASSIGNED but NEVER student's private draft, and cannot submit!
    const guardianList = await app.inject({
      method: 'GET',
      url: '/api/v1/assignments',
      headers: { authorization: `Bearer ${guardianToken}` },
    });
    const guardianItem = guardianList.json().assignments.find((a: any) => a.id === assignmentId);
    expect(guardianItem.status).toBe('ASSIGNED');
    expect(guardianItem.draft).toBeUndefined();

    const guardianSubmitBlocked = await app.inject({
      method: 'POST',
      url: `/api/v1/assignments/${assignmentId}/submit`,
      headers: { authorization: `Bearer ${guardianToken}` },
      payload: { responseText: 'Guardian trying to submit' },
    });
    expect(guardianSubmitBlocked.statusCode).toBe(403);

    // 4. Unrelated student (Chloe) gets 403 FORBIDDEN!
    const chloeAccess = await app.inject({
      method: 'GET',
      url: `/api/v1/assignments/${assignmentId}`,
      headers: { authorization: `Bearer ${chloeToken}` },
    });
    expect(chloeAccess.statusCode).toBe(403);

    // 5. Student submits homework -> Teacher returns for revision -> Student resubmits -> Teacher approves
    const submit1 = await app.inject({
      method: 'POST',
      url: `/api/v1/assignments/${assignmentId}/submit`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: {
        responseText: 'Final answers for problems 1-5 attached.',
        attachments: [draftAttachment],
      },
    });
    expect(submit1.statusCode).toBe(201);
    expect(submit1.json().submission.version).toBe(1);

    const returnRev = await app.inject({
      method: 'POST',
      url: `/api/v1/assignments/${assignmentId}/review`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { outcome: 'NEEDS_REVISION', feedback: 'Great work on 1-4; please check sign of acceleration on #5.' },
    });
    expect(returnRev.statusCode).toBe(200);
    expect(returnRev.json().status).toBe('NEEDS_REVISION');

    const submit2 = await app.inject({
      method: 'POST',
      url: `/api/v1/assignments/${assignmentId}/submit`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { responseText: 'Corrected problem #5 sign to -9.8 m/s^2.' },
    });
    expect(submit2.statusCode).toBe(201);
    expect(submit2.json().submission.version).toBe(2);

    const approveRev = await app.inject({
      method: 'POST',
      url: `/api/v1/assignments/${assignmentId}/review`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { outcome: 'REVIEWED', feedback: 'Spot on! Ready for next week.' },
    });
    expect(approveRev.statusCode).toBe(200);
    expect(approveRev.json().status).toBe('REVIEWED');

    // Guardian now sees REVIEWED status & teacher feedback in both assignments list and Lesson Recap!
    const guardianAfter = await app.inject({
      method: 'GET',
      url: `/api/v1/assignments/${assignmentId}`,
      headers: { authorization: `Bearer ${guardianToken}` },
    });
    expect(guardianAfter.statusCode).toBe(200);
    expect(guardianAfter.json().assignment.status).toBe('REVIEWED');
    expect(guardianAfter.json().assignment.submissions[0].teacher_feedback).toContain('Spot on!');
  });

  it('9. In-App Office (PPTX, DOCX, XLSX, CSV) & Live Website Classroom Presentations', async () => {
    const teacherToken = await loginAs(DEMO_USERS.teacherActive.email, DEMO_USERS.teacherActive.password, { clientType: 'WEB' });
    const arjunToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password, { clientType: 'WEB' });

    // Minimal Stored-ZIP helper to craft real valid PPTX, DOCX, and XLSX buffers
    function buildStoredZip(files: Array<{ name: string; content: string }>): Buffer {
      const localParts: Buffer[] = [];
      const cdParts: Buffer[] = [];
      let offset = 0;
      for (const f of files) {
        const nameBuf = Buffer.from(f.name, 'utf8');
        const dataBuf = Buffer.from(f.content, 'utf8');
        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(0, 8); // stored
        lh.writeUInt32LE(dataBuf.length, 18);
        lh.writeUInt32LE(dataBuf.length, 22);
        lh.writeUInt16LE(nameBuf.length, 26);
        localParts.push(lh, nameBuf, dataBuf);

        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(0, 10);
        cd.writeUInt32LE(dataBuf.length, 20);
        cd.writeUInt32LE(dataBuf.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt32LE(offset, 42);
        cdParts.push(cd, nameBuf);

        offset += lh.length + nameBuf.length + dataBuf.length;
      }
      const cdBuf = Buffer.concat(cdParts);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(files.length, 8);
      eocd.writeUInt16LE(files.length, 10);
      eocd.writeUInt32LE(cdBuf.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...localParts, cdBuf, eocd]);
    }

    // 1. PowerPoint (.pptx) with 2 slides
    const pptxBuf = buildStoredZip([
      { name: 'ppt/slides/slide1.xml', content: '<p:sld><a:p><a:t>Kinematics Overview</a:t></a:p><a:p><a:t>Velocity and Acceleration</a:t></a:p></p:sld>' },
      { name: 'ppt/slides/slide2.xml', content: '<p:sld><a:p><a:t>Free Fall Lab</a:t></a:p><a:p><a:t>g = 9.8 m/s^2</a:t></a:p></p:sld>' },
    ]);
    const pptRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/materials`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        title: 'Physics Deck',
        fileName: 'physics.pptx',
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        contentBase64: pptxBuf.toString('base64'),
        sharedForRecap: true,
      },
    });
    expect(pptRes.statusCode).toBe(201);
    expect(pptRes.json().material.materialKind).toBe('PPT');
    expect(pptRes.json().material.pageCount).toBe(2);
    expect(pptRes.json().material.preview.slides[0].title).toBe('Kinematics Overview');
    expect(pptRes.json().material.preview.slides[1].bullets[0]).toContain('9.8');

    // 2. Word (.docx)
    const docxBuf = buildStoredZip([
      { name: 'word/document.xml', content: '<w:document><w:body><w:p><w:r><w:t>Lab Report Guide</w:t></w:r></w:p><w:p><w:r><w:t>Measure time intervals accurately.</w:t></w:r></w:p></w:body></w:document>' },
    ]);
    const docRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/materials`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        title: 'Lab Handout',
        fileName: 'lab.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        contentBase64: docxBuf.toString('base64'),
      },
    });
    expect(docRes.statusCode).toBe(201);
    expect(docRes.json().material.materialKind).toBe('WORD');
    expect(docRes.json().material.preview.paragraphs[0]).toBe('Lab Report Guide');

    // 3. Excel (.xlsx) with shared strings + CSV
    const xlsxBuf = buildStoredZip([
      { name: 'xl/workbook.xml', content: '<workbook><sheets><sheet name="Trial Data" sheetId="1"/></sheets></workbook>' },
      { name: 'xl/sharedStrings.xml', content: '<sst><si><t>Time (s)</t></si><si><t>Distance (m)</t></si></sst>' },
      { name: 'xl/worksheets/sheet1.xml', content: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2"><v>2</v></c><c r="B2"><v>19.6</v></c></row></sheetData></worksheet>' },
    ]);
    const xlsRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/materials`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        title: 'Experiment Sheet',
        fileName: 'trials.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        contentBase64: xlsxBuf.toString('base64'),
      },
    });
    expect(xlsRes.statusCode).toBe(201);
    expect(xlsRes.json().material.materialKind).toBe('EXCEL');
    expect(xlsRes.json().material.preview.sheets[0].name).toBe('Trial Data');
    expect(xlsRes.json().material.preview.sheets[0].rows[0]).toEqual(['Time (s)', 'Distance (m)']);
    expect(xlsRes.json().material.preview.sheets[0].rows[1]).toEqual(['2', '19.6']);

    const csvRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/materials`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        title: 'Grades CSV',
        fileName: 'scores.csv',
        mimeType: 'text/csv',
        contentBase64: Buffer.from('Topic,Score\nAlgebra,95\nCalculus,98').toString('base64'),
      },
    });
    expect(csvRes.statusCode).toBe(201);
    expect(csvRes.json().material.materialKind).toBe('EXCEL');
    expect(csvRes.json().material.preview.sheets[0].rows.length).toBe(3);

    // 4. Live Website Presenter (rejects javascript: URLs, accepts https://)
    const badSite = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/materials/website`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { title: 'Bad XSS', url: 'javascript:alert(1)' },
    });
    expect(badSite.statusCode).toBe(400);

    const goodSite = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/materials/website`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { title: 'Desmos Calculator', url: 'https://www.desmos.com/calculator' },
    });
    expect(goodSite.statusCode).toBe(201);
    expect(goodSite.json().material.materialKind).toBe('WEBSITE');
    expect(goodSite.json().material.externalUrl).toBe('https://www.desmos.com/calculator');

    // Student sees all 5 newly presented items synced in classroom state & Lesson Recap!
    const studentState = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/state`,
      headers: { authorization: `Bearer ${arjunToken}` },
    });
    expect(studentState.statusCode).toBe(200);
    const kinds = new Set(studentState.json().materials.map((m: any) => m.materialKind));
    expect(kinds.has('PPT')).toBe(true);
    expect(kinds.has('WORD')).toBe(true);
    expect(kinds.has('EXCEL')).toBe(true);
    expect(kinds.has('WEBSITE')).toBe(true);
  });

  it('10. Admin/Finance Manual Hours Management & Idempotent Manual Purchase Confirmation', async () => {
    const adminToken = await loginAs(DEMO_USERS.admin.email, DEMO_USERS.admin.password, {
      mfaSecret: DEMO_USERS.admin.mfaSecret,
    });
    const opsToken = await loginAs(DEMO_USERS.ops.email, DEMO_USERS.ops.password, {
      mfaSecret: DEMO_USERS.ops.mfaSecret,
    });
    const arjunToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password);

    // Non-finance staff (OPS) cannot access finance learner balances or confirm payments
    const opsLearnersDenied = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/learners',
      headers: { authorization: `Bearer ${opsToken}` },
    });
    expect(opsLearnersDenied.statusCode).toBe(403);

    // Admin fetches learners list with live balances
    const learnersBeforeRes = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/learners',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(learnersBeforeRes.statusCode).toBe(200);
    const arjunBefore = learnersBeforeRes.json().learners.find((l: any) => l.id === DEMO_USERS.student.id);
    expect(arjunBefore).toBeDefined();
    const initialAvailable = arjunBefore.availableMinutes;

    // Student creates a PENDING package checkout order (before real payment gateway is wired)
    const coRes = await app.inject({
      method: 'POST',
      url: '/api/v1/payments/checkout',
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { packageId: DEMO_PACKAGES.starter5h.id },
    });
    expect(coRes.statusCode).toBe(201);
    const { orderId, amountMinor, taxMinor, currency } = coRes.json();

    // Admin sees the PENDING order in /api/v1/staff/payments and queues summary
    const [paymentsRes, queuesRes] = await Promise.all([
      app.inject({
        method: 'GET',
        url: '/api/v1/staff/payments?status=PENDING',
        headers: { authorization: `Bearer ${adminToken}` },
      }),
      app.inject({
        method: 'GET',
        url: '/api/v1/staff/queues/summary',
        headers: { authorization: `Bearer ${adminToken}` },
      }),
    ]);
    expect(paymentsRes.statusCode).toBe(200);
    const pendingOrder = paymentsRes.json().orders.find((o: any) => o.id === orderId);
    expect(pendingOrder).toBeDefined();
    expect(pendingOrder.package_name).toBe(DEMO_PACKAGES.starter5h.name);
    expect(queuesRes.json().queues.pendingPayments).toBeGreaterThanOrEqual(1);

    // Manual confirmation requires a reason (min 5 chars)
    const badConfirm = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/payments/${orderId}/confirm-manual`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { reason: 'ok' },
    });
    expect(badConfirm.statusCode).toBe(400);

    // Admin confirms the pending order manually -> credits 300 minutes & issues receipt
    const confirmRes = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/payments/${orderId}/confirm-manual`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        paymentReference: 'UPI-REF-998877',
        reason: 'Verified bank transfer received for Starter 5 Hours package',
      },
    });
    expect(confirmRes.statusCode).toBe(200);
    expect(confirmRes.json().receiptNumber).toMatch(/^RCP-/);
    expect(confirmRes.json().minutesGranted).toBe(300);
    expect(confirmRes.json().balance.availableMinutes).toBe(initialAvailable + 300);

    // Duplicate manual confirm is rejected (409) and never double-credits
    const dupConfirm = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/payments/${orderId}/confirm-manual`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { reason: 'Duplicate click check' },
    });
    expect(dupConfirm.statusCode).toBe(409);

    // Late webhook arriving later for the same manually-confirmed order must also NOT double-credit!
    const lateWebhookBody = JSON.stringify({
      eventId: `evt-late-after-manual-${orderId}`,
      eventType: 'PAYMENT_SUCCEEDED',
      orderId,
      providerPaymentIntentId: `pi_late_${orderId.slice(0, 8)}`,
      amountMinor: amountMinor + taxMinor,
      currency,
    });
    const lateWebhookSig = signWebhookPayload(lateWebhookBody, adapters.config.paymentWebhookSecret);
    const lateWebhookRes = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/payments',
      headers: { 'content-type': 'application/json', 'x-payment-signature': lateWebhookSig },
      payload: lateWebhookBody,
    });
    expect(lateWebhookRes.statusCode).toBe(200);
    expect(lateWebhookRes.json().alreadySettled).toBe(true);

    // Direct manual adjustment bypass is blocked for EVERYONE (including Admin) -> requires Manager email approval!
    const directAdjustBlocked = await app.inject({
      method: 'POST',
      url: '/api/v1/staff/ledger/adjust',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        learnerId: DEMO_USERS.student.id,
        minutesDelta: 60,
        reason: 'Direct bypass attempt without manager email approval',
      },
    });
    expect(directAdjustBlocked.statusCode).toBe(403);
    expect(directAdjustBlocked.json().error).toBe('MANAGER_APPROVAL_REQUIRED');

    // Admin updates Manager approval email & submits a +60 min hours adjustment request
    const mgrUpdateRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/staff/hours-requests/manager-email',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { managerEmail: 'director@valktutoring.com' },
    });
    expect(mgrUpdateRes.statusCode).toBe(200);
    expect(mgrUpdateRes.json().managerEmail).toBe('director@valktutoring.com');

    const reqHoursRes = await app.inject({
      method: 'POST',
      url: '/api/v1/staff/hours-requests',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        learnerId: DEMO_USERS.student.id,
        minutesDelta: 60,
        reason: 'Manual 1-hour welcome credit from Admin pending manager email approval',
      },
    });
    expect(reqHoursRes.statusCode).toBe(201);
    const reqJson = reqHoursRes.json();
    expect(reqJson.status).toBe('PENDING_APPROVAL');
    expect(reqJson.managerEmail).toBe('director@valktutoring.com');
    expect(reqJson.devApprovalUrl).toContain('/approvals/hours?token=');

    // Hours must NOT be credited yet before Manager approves!
    const learnersBeforeApprove = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/learners',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const arjunPending = learnersBeforeApprove.json().learners.find((l: any) => l.id === DEMO_USERS.student.id);
    expect(arjunPending.availableMinutes).toBe(initialAvailable + 300);

    // Manager opens signed email link (preview is read-only) and clicks Approve
    const approvalToken = new URL(reqJson.devApprovalUrl).searchParams.get('token')!;
    const previewRes = await app.inject({
      method: 'GET',
      url: `/api/v1/approvals/hours/preview?token=${encodeURIComponent(approvalToken)}`,
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json().request.status).toBe('PENDING_APPROVAL');
    expect(previewRes.json().request.minutesDelta).toBe(60);

    const approveRes = await app.inject({
      method: 'POST',
      url: '/api/v1/approvals/hours/decide',
      payload: { token: approvalToken, decision: 'APPROVE', note: 'Approved by Director via email link' },
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().status).toBe('APPROVED');
    expect(approveRes.json().after.availableMinutes).toBe(initialAvailable + 360);

    // Reusing the same approval link must fail (409) and never double-credit!
    const reuseApprove = await app.inject({
      method: 'POST',
      url: '/api/v1/approvals/hours/decide',
      payload: { token: approvalToken, decision: 'APPROVE' },
    });
    expect(reuseApprove.statusCode).toBe(409);

    const learnersAfterRes = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/learners',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const arjunAfter = learnersAfterRes.json().learners.find((l: any) => l.id === DEMO_USERS.student.id);
    expect(arjunAfter.availableMinutes).toBe(initialAvailable + 360);
  });

  it('11. Admin/Ops Teacher Availability Management & Session Recording Upload / Range Playback', async () => {
    const opsToken = await loginAs(DEMO_USERS.ops.email, DEMO_USERS.ops.password, {
      mfaSecret: DEMO_USERS.ops.mfaSecret,
    });
    const teacherToken = await loginAs(DEMO_USERS.teacherActive.email, DEMO_USERS.teacherActive.password);
    const arjunToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password);

    // Ops lists teachers and adds a recurring availability window on Dr. Maya's behalf
    const teachersRes = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/teachers',
      headers: { authorization: `Bearer ${opsToken}` },
    });
    expect(teachersRes.statusCode).toBe(200);
    const maya = teachersRes.json().teachers.find((t: any) => t.id === DEMO_USERS.teacherActive.id);
    expect(maya).toBeDefined();

    const addRuleRes = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/teachers/${DEMO_USERS.teacherActive.id}/availability/rules`,
      headers: { authorization: `Bearer ${opsToken}` },
      payload: {
        dayOfWeek: 6,
        startLocalTime: '14:00',
        endLocalTime: '16:00',
        ianaTimeZone: 'Asia/Kolkata',
        slotDurationMinutes: 60,
        bufferMinutes: 15,
      },
    });
    expect(addRuleRes.statusCode).toBe(201);
    const createdRuleId = addRuleRes.json().id;

    // Verify Teacher immediately sees the rule added by Ops, then Ops deletes it cleanly
    const teacherAvailRes = await app.inject({
      method: 'GET',
      url: '/api/v1/teacher/availability',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(teacherAvailRes.statusCode).toBe(200);
    expect(teacherAvailRes.json().rules.some((r: any) => r.id === createdRuleId)).toBe(true);

    const delRuleRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/staff/teachers/${DEMO_USERS.teacherActive.id}/availability/rules/${createdRuleId}`,
      headers: { authorization: `Bearer ${opsToken}` },
    });
    expect(delRuleRes.statusCode).toBe(200);

    // Session Recording persistence (upload-url -> binary upload -> replay playback with HTTP 206 Range seeking)
    const upUrlRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/recording/upload-url`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { fileName: 'lesson-demo.webm', mimeType: 'video/webm' },
    });
    expect(upUrlRes.statusCode).toBe(200);

    const sampleVideo = Buffer.from('WEBM_DEMO_RECORDING_BYTES_0123456789_PLAYBACK_OK', 'utf8');
    const uploadRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/recording/upload?mimeType=video/webm&durationSec=42`,
      headers: {
        authorization: `Bearer ${teacherToken}`,
        'content-type': 'video/webm',
      },
      payload: sampleVideo,
    });
    expect(uploadRes.statusCode).toBe(201);
    expect(uploadRes.json().recordingStatus).toBe('READY');
    expect(uploadRes.json().durationSec).toBe(42);

    // Student opens Lesson Recap and receives a valid signed streaming URL that supports HTTP 206 Range requests
    const replayRes = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/replay`,
      headers: { authorization: `Bearer ${arjunToken}` },
    });
    expect(replayRes.statusCode).toBe(200);
    expect(replayRes.json().recording.status).toBe('READY');
    expect(replayRes.json().recording.mimeType).toBe('video/webm');
    const streamPath = new URL(replayRes.json().recording.streamingUrl).pathname + new URL(replayRes.json().recording.streamingUrl).search;

    const rangeRes = await app.inject({
      method: 'GET',
      url: streamPath,
      headers: {
        authorization: `Bearer ${arjunToken}`,
        range: 'bytes=0-15',
      },
    });
    expect(rangeRes.statusCode).toBe(206);
    expect(rangeRes.headers['accept-ranges']).toBe('bytes');
    expect(rangeRes.headers['content-range']).toBe(`bytes 0-15/${sampleVideo.byteLength}`);
    expect(rangeRes.rawPayload.toString('utf8')).toBe('WEBM_DEMO_RECORD');

    // Session lifecycle differentiation, Reopen after End Session, and Revert accidental No-Show
    const slotStart = new Date(Date.now() + 96 * 3600_000).toISOString();
    const slotEnd = new Date(Date.now() + 97 * 3600_000).toISOString();
    const bkRes = await app.inject({
      method: 'POST',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: {
        teacherId: DEMO_USERS.teacherActive.id,
        subject: 'Chemistry Lifecycle Check',
        startsAtUtc: slotStart,
        endsAtUtc: slotEnd,
        idempotencyKey: `lifecycle-${slotStart}`,
      },
    });
    expect(bkRes.statusCode).toBe(201);
    const lifecycleBookingId = bkRes.json().id;

    // Teacher joins -> session becomes IN_PROGRESS (exit without ending keeps it rejoinable!)
    const join1 = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${lifecycleBookingId}/join-token`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { ignoreJoinWindowForTest: true },
    });
    expect(join1.statusCode).toBe(200);

    const listInProgress = await app.inject({
      method: 'GET',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    const inProgRow = listInProgress.json().bookings.find((b: any) => b.id === lifecycleBookingId);
    expect(inProgRow.sessionPhase).toBe('IN_PROGRESS');
    expect(inProgRow.canJoinLive).toBe(true);

    // Teacher clicks End Session -> SESSION_ENDED (cannot join), then Reopen Session -> rejoinable again!
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${lifecycleBookingId}/end-for-everyone`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    const listEnded = await app.inject({
      method: 'GET',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    const endedRow = listEnded.json().bookings.find((b: any) => b.id === lifecycleBookingId);
    expect(endedRow.sessionPhase).toBe('SESSION_ENDED');
    expect(endedRow.canJoinLive).toBe(false);

    const reopenRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${lifecycleBookingId}/reopen`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(reopenRes.statusCode).toBe(200);
    const joinAfterReopen = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${lifecycleBookingId}/join-token`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { ignoreJoinWindowForTest: true },
    });
    expect(joinAfterReopen.statusCode).toBe(200);

    // Teacher accidentally marks No-Show -> then Reverts back to Active/Confirmed -> exact balance restored!
    const balBeforeNoShow = (
      await app.inject({ method: 'GET', url: '/api/v1/ledger/balance', headers: { authorization: `Bearer ${arjunToken}` } })
    ).json().balance;

    const noShowRes = await app.inject({
      method: 'POST',
      url: `/api/v1/bookings/${lifecycleBookingId}/outcome`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { outcome: 'NO_SHOW_LEARNER' },
    });
    expect(noShowRes.statusCode).toBe(200);

    const revertRes = await app.inject({
      method: 'POST',
      url: `/api/v1/bookings/${lifecycleBookingId}/revert`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { reason: 'Clicked No-Show by mistake' },
    });
    expect(revertRes.statusCode).toBe(200);
    expect(revertRes.json().status).toBe('CONFIRMED');
    expect(revertRes.json().balance.availableMinutes).toBe(balBeforeNoShow.availableMinutes);
    expect(revertRes.json().balance.reservedMinutes).toBe(balBeforeNoShow.reservedMinutes);
    expect(revertRes.json().balance.usedMinutes).toBe(balBeforeNoShow.usedMinutes);

    // Live Voice-to-Text Conversation Transcript + Saved Session Chat persisted in Lesson Recap
    const [vt1, vt2, chat1] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${lifecycleBookingId}/transcript`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { text: 'Let us balance the redox equation step by step.', startSec: 5, endSec: 12 },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${lifecycleBookingId}/transcript`,
        headers: { authorization: `Bearer ${arjunToken}` },
        payload: { text: 'Got it, so we add electrons to the right side.', startSec: 14, endSec: 20 },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${lifecycleBookingId}/chat`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { messageText: 'Homework reminder: review Chapter 4 problems 1-5.' },
      }),
    ]);
    expect(vt1.statusCode).toBe(201);
    expect(vt2.statusCode).toBe(201);
    expect(chat1.statusCode).toBe(201);

    const recapCheck = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${lifecycleBookingId}/replay`,
      headers: { authorization: `Bearer ${arjunToken}` },
    });
    expect(recapCheck.statusCode).toBe(200);
    expect(recapCheck.json().transcript.length).toBe(2);
    expect(recapCheck.json().transcript[0].text).toContain('redox equation');
    expect(recapCheck.json().chatMessages.length).toBe(1);
    expect(recapCheck.json().chatMessages[0].message_text).toContain('Chapter 4 problems');
  });

  it('12. Teacher Applicant Lifecycle: Register -> Verify Email -> EOI -> Assessment (with Retake) & Interviews -> Selection -> Same-Account Training & Practice Sandbox -> Activation Gate -> Active Teaching', async () => {
    // 1. Register new teacher applicant
    const applicantEmail = 'applicant.lin@lumina.test';
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register-teacher',
      payload: {
        fullName: 'Dr. Lin Chen',
        email: applicantEmail,
        password: 'Password123!',
        ianaTimeZone: 'America/Toronto',
        phoneNumber: '+1-416-555-0144',
      },
    });
    expect(regRes.statusCode).toBe(201);
    const applicantToken = regRes.json().token as string;
    const applicantUserId = regRes.json().user.id as string;
    const verifyToken = regRes.json().devVerificationToken as string;
    expect(regRes.json().user.teacherLifecycleStatus).toBe('APPLICANT');
    expect(regRes.json().user.emailVerified).toBe(false);

    // Unverified applicant can save EOI draft, but CANNOT submit until email is verified
    const eoiPayload = {
      fullName: 'Dr. Lin Chen',
      phone: '+1-416-555-0144',
      country: 'Canada',
      city: 'Toronto',
      ianaTimeZone: 'America/Toronto',
      subjects: ['Mathematics', 'Calculus'],
      gradeLevels: ['Grade 11-12'],
      curricula: ['IB Diploma', 'AP'],
      languages: ['English', 'Mandarin'],
      qualifications: 'Ph.D. Mathematics, Ontario Certified Teacher',
      yearsExperience: 8,
      teachingApproach: 'Visual proof-first mastery with active recall checks.',
      expectedRateMinorPerHour: 4200,
      currency: 'USD',
      preferredSchedule: 'Weekday evenings',
    };
    const draftRes = await app.inject({
      method: 'POST',
      url: '/api/v1/applicant/eoi',
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: { ...eoiPayload, submitNow: false },
    });
    expect([200, 201]).toContain(draftRes.statusCode);
    expect(draftRes.json().stage).toBe('DRAFT');
    expect(draftRes.json().referenceCode).toMatch(/^VALK-EOI-\d{4}-[A-Z0-9]+$/);

    const blockedSubmit = await app.inject({
      method: 'POST',
      url: '/api/v1/applicant/eoi',
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: { ...eoiPayload, submitNow: true },
    });
    expect(blockedSubmit.statusCode).toBe(403);
    expect(blockedSubmit.json().error).toBe('EMAIL_VERIFICATION_REQUIRED');

    // Resend verification email rotates token cleanly -> verify email -> submit EOI + upload supporting doc
    const resendRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/resend-verification',
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: {},
    });
    expect(resendRes.statusCode).toBe(200);
    const freshVerifyToken = (resendRes.json().devVerificationToken as string) || verifyToken;

    const verifyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/verify-email',
      payload: { token: freshVerifyToken },
    });
    expect(verifyRes.statusCode).toBe(200);

    const submitEoi = await app.inject({
      method: 'POST',
      url: '/api/v1/applicant/eoi',
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: { ...eoiPayload, submitNow: true },
    });
    expect(submitEoi.statusCode).toBe(200);
    expect(submitEoi.json().stage).toBe('SUBMITTED');
    const applicationId = submitEoi.json().id as string;

    const docRes = await app.inject({
      method: 'POST',
      url: '/api/v1/applicant/eoi/documents',
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: {
        fileName: 'lin-chen-cv.pdf',
        mimeType: 'application/pdf',
        contentBase64: Buffer.from('%PDF-1.4 Lin Chen CV').toString('base64'),
      },
    });
    expect(docRes.statusCode).toBe(201);

    // Applicant CANNOT publish availability while APPLICANT
    const blockedAvail1 = await app.inject({
      method: 'POST',
      url: '/api/v1/teacher/availability/rules',
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: { dayOfWeek: 2, startLocalTime: '17:00', endLocalTime: '19:00', ianaTimeZone: 'America/Toronto', slotDurationMinutes: 60 },
    });
    expect(blockedAvail1.statusCode).toBe(403);
    expect(blockedAvail1.json().error).toBe('TEACHER_NOT_ACTIVE');

    // 2. Recruitment Coordinator assigns assessment + moves to SCREENING -> ASSESSMENT
    const recruiterToken = await loginAs(DEMO_USERS.recruiter.email, DEMO_USERS.recruiter.password, {
      mfaSecret: DEMO_USERS.recruiter.mfaSecret,
    });
    const assessorToken = await loginAs(DEMO_USERS.assessor.email, DEMO_USERS.assessor.password, {
      mfaSecret: DEMO_USERS.assessor.mfaSecret,
    });
    const approverToken = await loginAs(DEMO_USERS.selectionApprover.email, DEMO_USERS.selectionApprover.password, {
      mfaSecret: DEMO_USERS.selectionApprover.mfaSecret,
    });
    const trainerToken = await loginAs(DEMO_USERS.trainingCoordinator.email, DEMO_USERS.trainingCoordinator.password, {
      mfaSecret: DEMO_USERS.trainingCoordinator.mfaSecret,
    });
    const onboardingToken = await loginAs(DEMO_USERS.onboardingStaff.email, DEMO_USERS.onboardingStaff.password, {
      mfaSecret: DEMO_USERS.onboardingStaff.mfaSecret,
    });

    const tScreen = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${applicationId}/transition`,
      headers: { authorization: `Bearer ${recruiterToken}` },
      payload: { targetStage: 'SCREENING', reason: 'Strong IB math credentials' },
    });
    expect(tScreen.statusCode).toBe(200);

    const createAsmt = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${applicationId}/assessments`,
      headers: { authorization: `Bearer ${recruiterToken}` },
      payload: {
        assessmentType: 'SUBJECT_KNOWLEDGE',
        title: 'IB HL Calculus Assessment',
        instructions: 'Solve and explain the fundamental theorem of calculus proof.',
        assessorUserId: DEMO_USERS.assessor.id,
        dueAt: new Date(Date.now() + 3 * 86400_000).toISOString(),
        maxAttempts: 1,
        passingScore: 75,
      },
    });
    expect(createAsmt.statusCode).toBe(201);
    const assessmentId = createAsmt.json().id as string;

    // Applicant submits attempt 1 -> Assessor grades as FAIL with approved retake + internal notes!
    const sub1 = await app.inject({
      method: 'POST',
      url: `/api/v1/applicant/assessments/${assessmentId}/submit`,
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: { submissionText: 'Attempt 1 draft proof.' },
    });
    expect(sub1.statusCode).toBe(200);
    expect(sub1.json().attemptsUsed).toBe(1);

    const grade1 = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/assessments/${assessmentId}/grade`,
      headers: { authorization: `Bearer ${assessorToken}` },
      payload: {
        score: 62,
        status: 'RETAKE_APPROVED',
        approveRetake: true,
        internalNotes: 'CONFIDENTIAL_STAFF_NOTE_DO_NOT_LEAK',
        releasedFeedback: 'Please include epsilon-delta justification in your retake.',
      },
    });
    expect(grade1.statusCode).toBe(200);

    // Applicant view MUST NOT expose internalNotes!
    const applicantView1 = await app.inject({
      method: 'GET',
      url: '/api/v1/applicant/me',
      headers: { authorization: `Bearer ${applicantToken}` },
    });
    expect(applicantView1.statusCode).toBe(200);
    expect(JSON.stringify(applicantView1.json())).not.toContain('CONFIDENTIAL_STAFF_NOTE_DO_NOT_LEAK');
    expect(applicantView1.json().assessments[0].released_feedback).toContain('epsilon-delta');

    // Attempt 2 passes
    const sub2 = await app.inject({
      method: 'POST',
      url: `/api/v1/applicant/assessments/${assessmentId}/submit`,
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: { submissionText: 'Attempt 2 complete rigorous epsilon-delta proof.' },
    });
    expect(sub2.statusCode).toBe(200);
    expect(sub2.json().attemptsUsed).toBe(2);

    const grade2 = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/assessments/${assessmentId}/grade`,
      headers: { authorization: `Bearer ${assessorToken}` },
      payload: { score: 94, status: 'PASSED', releasedFeedback: 'Excellent mathematical clarity.' },
    });
    expect(grade2.statusCode).toBe(200);

    // 3. Schedule Round 1 & Round 2 interviews sequentially + Applicant confirms slot + Interviewer submits scorecards
    await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${applicationId}/transition`,
      headers: { authorization: `Bearer ${recruiterToken}` },
      payload: { targetStage: 'INTERVIEW_ROUND_1', reason: 'Passed subject assessment' },
    });

    const interviewerToken = await loginAs(DEMO_USERS.interviewer.email, DEMO_USERS.interviewer.password, {
      mfaSecret: DEMO_USERS.interviewer.mfaSecret,
    });

    const iv1 = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${applicationId}/interviews`,
      headers: { authorization: `Bearer ${recruiterToken}` },
      payload: {
        roundNumber: 1,
        interviewerUserId: DEMO_USERS.interviewer.id,
        scheduledStartsAtUtc: new Date(Date.now() + 2 * 86400_000).toISOString(),
        scheduledEndsAtUtc: new Date(Date.now() + 2 * 86400_000 + 45 * 60_000).toISOString(),
      },
    });
    expect(iv1.statusCode).toBe(201);

    // Applicant confirms Round 1 interview
    const confirmIv1 = await app.inject({
      method: 'POST',
      url: `/api/v1/applicant/interviews/${iv1.json().id}/respond`,
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: { action: 'CONFIRM' },
    });
    expect(confirmIv1.statusCode).toBe(200);

    await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${applicationId}/scorecards`,
      headers: { authorization: `Bearer ${interviewerToken}` },
      payload: {
        roundNumber: 1,
        subjectExpertise: 5,
        teachingAbility: 5,
        communication: 5,
        demonstrationLesson: 5,
        learnerFit: 5,
        referencesCheck: 5,
        recommendation: 'STRONG_YES',
        privateNotes: 'PRIVATE_INTERVIEWER_NOTE_NEVER_SHOW_APPLICANT',
      },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${applicationId}/interviews/1/decision`,
      headers: { authorization: `Bearer ${recruiterToken}` },
      payload: { decision: 'APPROVED', reason: 'Strong round 1' },
    });

    await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${applicationId}/transition`,
      headers: { authorization: `Bearer ${recruiterToken}` },
      payload: { targetStage: 'INTERVIEW_ROUND_2', reason: 'Advance to round 2 demo' },
    });
    const iv2 = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${applicationId}/interviews`,
      headers: { authorization: `Bearer ${recruiterToken}` },
      payload: {
        roundNumber: 2,
        interviewerUserId: DEMO_USERS.interviewer.id,
        scheduledStartsAtUtc: new Date(Date.now() + 3 * 86400_000).toISOString(),
        scheduledEndsAtUtc: new Date(Date.now() + 3 * 86400_000 + 45 * 60_000).toISOString(),
      },
    });
    expect(iv2.statusCode).toBe(201);
    await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${applicationId}/scorecards`,
      headers: { authorization: `Bearer ${interviewerToken}` },
      payload: {
        roundNumber: 2,
        subjectExpertise: 5,
        teachingAbility: 5,
        communication: 4,
        demonstrationLesson: 5,
        learnerFit: 5,
        referencesCheck: 5,
        recommendation: 'STRONG_YES',
        privateNotes: 'Excellent teaching demonstration.',
      },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${applicationId}/interviews/2/decision`,
      headers: { authorization: `Bearer ${recruiterToken}` },
      payload: { decision: 'APPROVED', reason: 'Passed demo' },
    });

    await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${applicationId}/transition`,
      headers: { authorization: `Bearer ${recruiterToken}` },
      payload: { targetStage: 'FINAL_REVIEW', reason: 'All interviews passed' },
    });

    // 4. Selection Approver records final SELECTED decision -> unlocks SAME account into SELECTED_TRAINING!
    const selRes = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/applications/${applicationId}/selection-decision`,
      headers: { authorization: `Bearer ${approverToken}` },
      payload: {
        decision: 'SELECTED',
        rationale: 'Top-tier assessment and demonstration scores.',
        releasedFeedback: 'Congratulations! Welcome to VALK teacher onboarding and training.',
      },
    });
    expect(selRes.statusCode).toBe(200);
    expect(selRes.json().stage).toBe('SELECTED_TRAINING');

    // Same account is STILL blocked from publishing availability while in SELECTED_TRAINING!
    const blockedAvail2 = await app.inject({
      method: 'POST',
      url: '/api/v1/teacher/availability/rules',
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: { dayOfWeek: 3, startLocalTime: '17:00', endLocalTime: '19:00', ianaTimeZone: 'America/Toronto', slotDurationMinutes: 60 },
    });
    expect(blockedAvail2.statusCode).toBe(403);
    expect(blockedAvail2.json().error).toBe('TEACHER_NOT_ACTIVE');

    // Onboarding staff CANNOT activate before checklist & training gates are complete!
    const earlyActivate = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/onboarding/${applicantUserId}/activate`,
      headers: { authorization: `Bearer ${onboardingToken}` },
      payload: {},
    });
    expect(earlyActivate.statusCode).toBe(409);
    expect(earlyActivate.json().error).toBe('ONBOARDING_GATES_INCOMPLETE');

    // 5. Teacher uses Isolated Practice Classroom (must NOT touch real bookings or hours_ledger!)
    const bookingsBefore = await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM bookings');
    const ledgerBefore = await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM hours_ledger');

    const getPractice = await app.inject({
      method: 'GET',
      url: '/api/v1/teacher/practice-classroom',
      headers: { authorization: `Bearer ${applicantToken}` },
    });
    expect(getPractice.statusCode).toBe(200);
    expect(getPractice.json().isIsolatedSandbox).toBe(true);

    const savePractice = await app.inject({
      method: 'PUT',
      url: '/api/v1/teacher/practice-classroom',
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: {
        boards: [{ id: 'p1', name: 'Calculus Sandbox', content: 'd/dx(x^2) = 2x' }],
        materials: [{ id: 'm1', title: 'Mock Slides', url: 'https://example.org/slides' }],
        practiceHomework: [{ id: 'h1', title: 'Mock Practice Set', instructions: 'Try 3 integrals' }],
        boardControlMode: 'COLLABORATIVE',
        audioVideoTested: true,
        handoverTested: true,
        homeworkTested: true,
      },
    });
    expect(savePractice.statusCode).toBe(200);

    const bookingsAfter = await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM bookings');
    const ledgerAfter = await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM hours_ledger');
    expect(bookingsAfter.rows[0].c).toBe(bookingsBefore.rows[0].c);
    expect(ledgerAfter.rows[0].c).toBe(ledgerBefore.rows[0].c);

    // 6. Complete all checklist items & training modules -> Trainer signs off -> Onboarding Staff activates!
    const onboardingState = await app.inject({
      method: 'GET',
      url: '/api/v1/teacher/onboarding',
      headers: { authorization: `Bearer ${applicantToken}` },
    });
    expect(onboardingState.statusCode).toBe(200);
    for (const item of onboardingState.json().checklist) {
      const ciRes = await app.inject({
        method: 'POST',
        url: `/api/v1/teacher/onboarding/checklist/${item.item_key}`,
        headers: { authorization: `Bearer ${applicantToken}` },
        payload: { evidenceText: `Completed ${item.title}` },
      });
      expect(ciRes.statusCode).toBe(200);
      if (ciRes.json().status !== 'COMPLETED') {
        const verRes = await app.inject({
          method: 'POST',
          url: `/api/v1/staff/onboarding/${applicantUserId}/verify-item/${item.item_key}`,
          headers: { authorization: `Bearer ${onboardingToken}` },
          payload: { status: 'COMPLETED', feedback: 'Verified' },
        });
        expect(verRes.statusCode).toBe(200);
      }
    }

    for (const mod of onboardingState.json().trainingAssignments) {
      const mSub = await app.inject({
        method: 'POST',
        url: `/api/v1/teacher/training/${mod.id}/submit`,
        headers: { authorization: `Bearer ${applicantToken}` },
        payload: { submissionText: 'Completed module and practice lesson.', quizScore: 95, progressPct: 100 },
      });
      expect(mSub.statusCode).toBe(200);
      const mRev = await app.inject({
        method: 'POST',
        url: `/api/v1/staff/training/${mod.id}/review`,
        headers: { authorization: `Bearer ${trainerToken}` },
        payload: { decision: 'SIGNED_OFF', feedback: 'Ready for live lessons' },
      });
      expect(mRev.statusCode).toBe(200);
    }

    const activateRes = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/onboarding/${applicantUserId}/activate`,
      headers: { authorization: `Bearer ${onboardingToken}` },
      payload: {},
    });
    expect(activateRes.statusCode).toBe(200);
    expect(activateRes.json().teacherLifecycleStatus).toBe('ACTIVE');

    // Now the SAME account can publish bookable availability!
    const nowAllowedAvail = await app.inject({
      method: 'POST',
      url: '/api/v1/teacher/availability/rules',
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: { dayOfWeek: 4, startLocalTime: '17:00', endLocalTime: '20:00', ianaTimeZone: 'America/Toronto', slotDurationMinutes: 60 },
    });
    expect(nowAllowedAvail.statusCode).toBe(201);

    // Existing previously activated teacher (Dr. Maya) still signs in & accesses teaching normally!
    const mayaToken = await loginAs(DEMO_USERS.teacherActive.email, DEMO_USERS.teacherActive.password);
    const mayaMe = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${mayaToken}` },
    });
    expect(mayaMe.statusCode).toBe(200);
    expect(mayaMe.json().user.teacherLifecycleStatus).toBe('ACTIVE');
  });

  it('13. Teacher Calendar, Concurrent-Safe Slot Edit, Exact 48h Direct Cancel vs <48h Mutual-Agreement Versioned Proposals & Audited Ops Override', async () => {
    const teacherToken = await loginAs(DEMO_USERS.teacherActive.email, DEMO_USERS.teacherActive.password);
    const arjunToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password);
    const opsToken = await loginAs(DEMO_USERS.ops.email, DEMO_USERS.ops.password, { mfaSecret: DEMO_USERS.ops.mfaSecret });

    // Unit check exact 48.000h boundary
    const baseNow = Date.parse('2026-12-10T10:00:00.000Z');
    expect(evaluateTeacherCancelEligibility({ startsAtUtcIso: '2026-12-12T10:00:00.000Z', nowMs: baseNow }).canCancelDirectly).toBe(true);
    expect(evaluateTeacherCancelEligibility({ startsAtUtcIso: '2026-12-12T09:59:59.000Z', nowMs: baseNow }).canCancelDirectly).toBe(false);

    // Teacher edits & removes an unbooked rule safely while existing bookings remain untouched
    const ruleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/teacher/availability/rules',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { dayOfWeek: 6, startLocalTime: '10:00', endLocalTime: '12:00', ianaTimeZone: 'Asia/Kolkata', slotDurationMinutes: 60 },
    });
    expect(ruleRes.statusCode).toBe(201);
    const ruleId = ruleRes.json().id as string;

    const editRule = await app.inject({
      method: 'PUT',
      url: `/api/v1/teacher/availability/rules/${ruleId}`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { dayOfWeek: 6, startLocalTime: '11:00', endLocalTime: '13:00', ianaTimeZone: 'Asia/Kolkata', slotDurationMinutes: 60 },
    });
    expect(editRule.statusCode).toBe(200);
    const delRule = await app.inject({
      method: 'DELETE',
      url: `/api/v1/teacher/availability/rules/${ruleId}`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(delRule.statusCode).toBe(200);

    // Ensure Arjun has plenty of credits for bookings
    const startExact48 = new Date(Date.now() + 48 * 3600_000 + 60_000).toISOString();
    const endExact48 = new Date(Date.parse(startExact48) + 60 * 60_000).toISOString();
    const b48 = await app.inject({
      method: 'POST',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { teacherId: DEMO_USERS.teacherActive.id, subject: 'Physics 48h Exact', startsAtUtc: startExact48, endsAtUtc: endExact48 },
    });
    expect(b48.statusCode).toBe(201);
    const b48Id = b48.json().id as string;

    // Exact 48.000h boundary using deterministic nowOverrideIso in test mode -> allowed!
    const exact48Now = new Date(Date.parse(startExact48) - 48 * 3600_000).toISOString();
    const cancelExact48 = await app.inject({
      method: 'POST',
      url: `/api/v1/bookings/${b48Id}/teacher-cancel`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { reason: 'Conference schedule conflict exactly 48h prior', nowOverrideIso: exact48Now },
    });
    expect(cancelExact48.statusCode).toBe(200);
    expect(cancelExact48.json().status).toBe('CANCELLED_BY_TEACHER');
    expect(cancelExact48.json().releasedMinutes).toBe(60);

    // Book a class < 48h from now (e.g., 24h from now) -> direct teacher cancel MUST be rejected (409)!
    const start24 = new Date(Date.now() + 24 * 3600_000).toISOString();
    const end24 = new Date(Date.parse(start24) + 60 * 60_000).toISOString();
    const b24 = await app.inject({
      method: 'POST',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { teacherId: DEMO_USERS.teacherActive.id, subject: 'Physics Inside 48h', startsAtUtc: start24, endsAtUtc: end24 },
    });
    expect(b24.statusCode).toBe(201);
    const b24Id = b24.json().id as string;

    const blockedCancel24 = await app.inject({
      method: 'POST',
      url: `/api/v1/bookings/${b24Id}/teacher-cancel`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { reason: 'Trying to cancel inside 48 hours' },
    });
    expect(blockedCancel24.statusCode).toBe(409);
    expect(blockedCancel24.json().error).toBe('WITHIN_48H_REQUIRES_AGREEMENT');

    // Teacher opens <48h schedule-change proposal v1
    const prop1Start = new Date(Date.now() + 72 * 3600_000).toISOString();
    const prop1End = new Date(Date.parse(prop1Start) + 60 * 60_000).toISOString();
    const crRes = await app.inject({
      method: 'POST',
      url: `/api/v1/bookings/${b24Id}/change-requests`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { requestKind: 'RESCHEDULE', proposedStartsAtUtc: prop1Start, proposedEndsAtUtc: prop1End, reason: 'Medical appointment conflict' },
    });
    expect(crRes.statusCode).toBe(201);
    const requestId = crRes.json().id as string;

    // Student counter-proposes v2 -> resets teacher agreement!
    const prop2Start = '2027-04-12T15:00:00.000Z';
    const prop2End = '2027-04-12T16:00:00.000Z';
    const counterRes = await app.inject({
      method: 'POST',
      url: `/api/v1/change-requests/${requestId}/respond`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { action: 'COUNTER_PROPOSE', proposedStartsAtUtc: prop2Start, proposedEndsAtUtc: prop2End, message: 'Can we move to 4 days out instead?' },
    });
    expect(counterRes.statusCode).toBe(200);
    expect(counterRes.json().proposalVersion).toBe(2);
    expect(counterRes.json().teacherAgreedVersion).toBeNull();
    expect(counterRes.json().studentAgreedVersion).toBe(2);

    // Stale version accept fails (409 PROPOSAL_VERSION_MISMATCH)
    const staleAccept = await app.inject({
      method: 'POST',
      url: `/api/v1/change-requests/${requestId}/respond`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'ACCEPT', proposalVersion: 1 },
    });
    expect(staleAccept.statusCode).toBe(409);
    expect(staleAccept.json().error).toBe('PROPOSAL_VERSION_MISMATCH');

    // Create a conflicting booking at prop2Start so atomic apply FAILS and preserves original booking!
    const blockerRes = await app.inject({
      method: 'POST',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { teacherId: DEMO_USERS.teacherActive.id, subject: 'Blocker Slot', startsAtUtc: prop2Start, endsAtUtc: prop2End },
    });
    expect(blockerRes.statusCode).toBe(201);

    const failApply = await app.inject({
      method: 'POST',
      url: `/api/v1/change-requests/${requestId}/respond`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'ACCEPT', proposalVersion: 2 },
    });
    expect(failApply.statusCode).toBe(409);
    expect(failApply.json().originalBookingPreserved).toBe(true);

    // Verify original booking b24Id is STILL CONFIRMED untouched!
    const origCheck = await db.query<{ status: string }>('SELECT status FROM bookings WHERE id = $1', [b24Id]);
    expect(origCheck.rows[0].status).toBe('CONFIRMED');

    // Now test clean mutual agreement apply on a free slot (prop3Start)
    const prop3Start = '2027-04-14T15:00:00.000Z';
    const prop3End = '2027-04-14T16:00:00.000Z';
    const cr2 = await app.inject({
      method: 'POST',
      url: `/api/v1/bookings/${b24Id}/change-requests`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { requestKind: 'RESCHEDULE', proposedStartsAtUtc: prop3Start, proposedEndsAtUtc: prop3End, reason: 'New open time agreed' },
    });
    expect(cr2.statusCode).toBe(201);
    const accept2 = await app.inject({
      method: 'POST',
      url: `/api/v1/change-requests/${cr2.json().id}/respond`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { action: 'ACCEPT', proposalVersion: 1 },
    });
    expect(accept2.statusCode).toBe(200);
    expect(accept2.json().status).toBe('AGREED_AND_APPLIED');
    expect(accept2.json().replacementBookingId).toBeTruthy();

    // Verify Ops Override works & audits
    const cr3 = await app.inject({
      method: 'POST',
      url: `/api/v1/bookings/${accept2.json().replacementBookingId}/change-requests`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { requestKind: 'CANCEL', reason: 'Emergency escalation to ops' },
    });
    expect(cr3.statusCode).toBe(201);
    const opsOverride = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/change-requests/${cr3.json().id}/ops-override`,
      headers: { authorization: `Bearer ${opsToken}` },
      payload: { resolution: 'FORCE_CANCEL', reason: 'Verified teacher medical emergency' },
    });
    expect(opsOverride.statusCode).toBe(200);

    // Active Teacher Calendar endpoint returns structured summary & events in viewer TZ
    const calRes = await app.inject({
      method: 'GET',
      url: '/api/v1/teacher/calendar?viewerTimeZone=America/Toronto',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(calRes.statusCode).toBe(200);
    expect(calRes.json().viewerTimeZone).toBe('America/Toronto');
    expect(calRes.json().summary).toBeDefined();
  });

  it('14. Multi-Channel Class Reminders (Fallback Channel, Deduplication, Separate Delivery vs Response, DTMF Keypad, Escalation, Stale Cancel, Short-Notice & Midnight Fallback)', async () => {
    // 1. Unit check midnight-adjacent (00:30 local) & short-notice & already-started fallback planning
    const midnightPlan = planTeacherClassReminders({
      startsAtUtcIso: '2026-12-15T05:45:00.000Z', // 00:45 EST in America/Toronto
      teacherTimeZone: 'America/Toronto',
      nowMs: Date.parse('2026-12-14T18:00:00.000Z'),
    });
    const earlyMidnight = midnightPlan.find((p) => p.reminderKind === 'TEACHER_SAME_DAY_EARLY');
    const urgentMidnight = midnightPlan.find((p) => p.reminderKind === 'TEACHER_URGENT_30M');
    expect(earlyMidnight).toBeDefined();
    expect(urgentMidnight).toBeDefined();
    // Earlier reminder clamped onto same local date (00:05 EST = 05:05Z), strictly before 00:15 EST urgent
    expect(Date.parse(earlyMidnight!.scheduledForUtc)).toBeLessThan(Date.parse(urgentMidnight!.scheduledForUtc));

    // Short notice (booked 15 minutes before start -> only urgent immediate reminder, no duplicate, never after start)
    const shortPlan = planTeacherClassReminders({
      startsAtUtcIso: '2026-12-15T15:15:00.000Z',
      teacherTimeZone: 'America/Toronto',
      nowMs: Date.parse('2026-12-15T15:00:00.000Z'),
    });
    expect(shortPlan.filter((p) => p.reminderKind === 'TEACHER_URGENT_30M').length).toBe(1);
    expect(shortPlan.filter((p) => p.reminderKind === 'TEACHER_SAME_DAY_EARLY').length).toBe(0);

    // Already started -> empty (never contacts after class begins!)
    expect(
      planTeacherClassReminders({
        startsAtUtcIso: '2026-12-15T14:55:00.000Z',
        teacherTimeZone: 'America/Toronto',
        nowMs: Date.parse('2026-12-15T15:00:00.000Z'),
      })
    ).toEqual([]);

    // 2. Full end-to-end booking -> simulate primary SMS failure -> fallback VOICE fires -> DTMF keypad confirms!
    const arjunToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password);
    const opsToken = await loginAs(DEMO_USERS.ops.email, DEMO_USERS.ops.password, { mfaSecret: DEMO_USERS.ops.mfaSecret });

    const startFuture = new Date(Date.now() + 8 * 3600_000).toISOString();
    const endFuture = new Date(Date.parse(startFuture) + 60 * 60_000).toISOString();
    const bookRes = await app.inject({
      method: 'POST',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { teacherId: DEMO_USERS.teacherActive.id, subject: 'Reminder Fallback Test', startsAtUtc: startFuture, endsAtUtc: endFuture },
    });
    expect(bookRes.statusCode).toBe(201);
    const bookingId = bookRes.json().id as string;

    // Verify at least 2 teacher reminders scheduled (early + urgent 30m) + student & guardian reminders
    const remRows = await db.query('SELECT * FROM class_reminders WHERE booking_id = $1', [bookingId]);
    const teacherRems = remRows.rows.filter((r) => r.recipient_role === 'TEACHER');
    expect(teacherRems.length).toBeGreaterThanOrEqual(2);
    const urgentRem = teacherRems.find((r) => r.reminder_kind === 'TEACHER_URGENT_30M');
    expect(urgentRem).toBeDefined();

    // Force all scheduled jobs for this booking due now + simulate primary SMS failure so fallback VOICE triggers!
    adapters.smsVoice.simulateFailureForNext?.('SMS', 1);
    await db.query(
      `UPDATE background_jobs SET run_after = NOW() - INTERVAL '1 minute' WHERE payload_json->>'bookingId' = $1 AND job_type = 'DISPATCH_CLASS_REMINDER'`,
      [bookingId]
    );
    await drainPendingJobs(db, adapters, 50);

    const urgentAfter = await db.query('SELECT * FROM class_reminders WHERE id = $1', [urgentRem.id]);
    expect(urgentAfter.rows[0].delivery_status).toBe('FALLBACK_SENT');
    expect(urgentAfter.rows[0].used_channel).toBe('VOICE');

    // Delivery is tracked separately from teacher response (which is still PENDING!)
    const confBefore = await db.query('SELECT * FROM booking_teacher_confirmations WHERE booking_id = $1', [bookingId]);
    expect(confBefore.rows[0].response_status).toBe('PENDING');

    // Trigger escalation job while still PENDING -> routes booking to Ops!
    await db.query(
      `UPDATE background_jobs SET run_after = NOW() - INTERVAL '1 minute' WHERE payload_json->>'bookingId' = $1 AND job_type = 'ESCALATE_UNCONFIRMED_CLASS'`,
      [bookingId]
    );
    await drainPendingJobs(db, adapters, 20);
    const bEscalated = await db.query('SELECT conflict_routed_to_ops FROM bookings WHERE id = $1', [bookingId]);
    expect(bEscalated.rows[0].conflict_routed_to_ops).toBe(true);

    // Teacher confirms via signed Voice DTMF keypad webhook (digit '1') -> response becomes CONFIRMED!
    const dtmfPayload = JSON.stringify({ reminderId: urgentRem.id, digit: '1' });
    const dtmfSig = signWebhookPayload(dtmfPayload, adapters.config.videoWebhookSecret);
    const dtmfRes = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/voice-dtmf',
      headers: { 'content-type': 'application/json', 'x-sms-voice-signature': dtmfSig },
      payload: dtmfPayload,
    });
    expect(dtmfRes.statusCode).toBe(200);
    expect(dtmfRes.json().responseStatus).toBe('CONFIRMED');
    expect(dtmfRes.json().responseChannel).toBe('VOICE_DTMF');

    // Verify Class Ops Monitor returns lessons, reminder delivery rows, and confirmation statuses
    const monRes = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/ops/monitor',
      headers: { authorization: `Bearer ${opsToken}` },
    });
    expect(monRes.statusCode).toBe(200);
    expect(monRes.json().lessons.some((l: any) => l.id === bookingId && l.teacher_confirmation_status === 'CONFIRMED')).toBe(true);

    // 3. Stale reminder cancellation: book another class and cancel it -> pending reminders become CANCELLED!
    const startCancel = new Date(Date.now() + 60 * 3600_000).toISOString();
    const endCancel = new Date(Date.parse(startCancel) + 60 * 60_000).toISOString();
    const bCancel = await app.inject({
      method: 'POST',
      url: '/api/v1/bookings',
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { teacherId: DEMO_USERS.teacherActive.id, subject: 'Stale Reminder Cancel Test', startsAtUtc: startCancel, endsAtUtc: endCancel },
    });
    expect(bCancel.statusCode).toBe(201);
    const cId = bCancel.json().id as string;

    await app.inject({
      method: 'POST',
      url: `/api/v1/bookings/${cId}/outcome`,
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: { outcome: 'CANCELLED_BY_LEARNER', reason: 'Plans changed' },
    });
    const staleRows = await db.query(`SELECT delivery_status FROM class_reminders WHERE booking_id = $1`, [cId]);
    expect(staleRows.rows.length).toBeGreaterThan(0);
    expect(staleRows.rows.every((r) => r.delivery_status === 'CANCELLED')).toBe(true);
  });

  it('15. Student Invites Two Guardians with Granular Permissions, Live Classroom Blocked, and Immediate Revocation', async () => {
    const arjunToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password);

    // Register two independent guardian accounts
    const g1Reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { role: 'GUARDIAN', fullName: 'Guardian One (Full)', email: 'guardian.one@lumina.test', password: 'Password123!', ianaTimeZone: 'America/Toronto' },
    });
    expect(g1Reg.statusCode).toBe(201);
    const g1Token = g1Reg.json().token as string;
    const g1Id = g1Reg.json().user.id as string;

    const g2Reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { role: 'GUARDIAN', fullName: 'Guardian Two (Limited)', email: 'guardian.two@lumina.test', password: 'Password123!', ianaTimeZone: 'America/Toronto' },
    });
    expect(g2Reg.statusCode).toBe(201);
    const g2Token = g2Reg.json().token as string;

    // Arjun invites Guardian 1 (billing & recordings allowed) and Guardian 2 (billing & recordings & materials restricted!)
    const inv1 = await app.inject({
      method: 'POST',
      url: '/api/v1/learners/guardian-invitations',
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: {
        guardianEmail: 'guardian.one@lumina.test',
        relationship: 'FATHER',
        canViewMaterials: true,
        canViewRecordings: true,
        canViewBilling: true,
        canApproveRecording: true,
      },
    });
    expect(inv1.statusCode).toBe(201);

    const inv2 = await app.inject({
      method: 'POST',
      url: '/api/v1/learners/guardian-invitations',
      headers: { authorization: `Bearer ${arjunToken}` },
      payload: {
        guardianEmail: 'guardian.two@lumina.test',
        relationship: 'AUNT',
        canViewMaterials: false,
        canViewRecordings: false,
        canViewBilling: false,
        canApproveRecording: false,
      },
    });
    expect(inv2.statusCode).toBe(201);

    // Guardian 2 CANNOT accept Guardian 1's invitation (email bound!)
    const wrongAccept = await app.inject({
      method: 'POST',
      url: '/api/v1/guardian/invitations/accept',
      headers: { authorization: `Bearer ${g2Token}` },
      payload: { token: inv1.json().devInviteToken },
    });
    expect(wrongAccept.statusCode).toBe(403);

    // Each guardian accepts their own learner-specific invitation
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/guardian/invitations/accept', headers: { authorization: `Bearer ${g1Token}` }, payload: { token: inv1.json().devInviteToken } })).statusCode
    ).toBe(200);
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/guardian/invitations/accept', headers: { authorization: `Bearer ${g2Token}` }, payload: { token: inv2.json().devInviteToken } })).statusCode
    ).toBe(200);

    // Guardian 1 CAN view billing; Guardian 2 is BLOCKED (403) from billing!
    expect(
      (await app.inject({ method: 'GET', url: `/api/v1/ledger/balance?learnerId=${DEMO_USERS.student.id}`, headers: { authorization: `Bearer ${g1Token}` } })).statusCode
    ).toBe(200);
    expect(
      (await app.inject({ method: 'GET', url: `/api/v1/ledger/balance?learnerId=${DEMO_USERS.student.id}`, headers: { authorization: `Bearer ${g2Token}` } })).statusCode
    ).toBe(403);

    // Guardian 1 CAN view recordings/transcripts; Guardian 2 has recordings & materials redacted!
    const rep1 = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/replay`,
      headers: { authorization: `Bearer ${g1Token}` },
    });
    expect(rep1.statusCode).toBe(200);
    expect(rep1.json().recording.status).not.toBe('RESTRICTED');
    expect(rep1.json().recording.streamingUrl).toBeTruthy();

    const rep2 = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/replay`,
      headers: { authorization: `Bearer ${g2Token}` },
    });
    expect(rep2.statusCode).toBe(200);
    expect(rep2.json().recording.status).toBe('RESTRICTED');
    expect(rep2.json().recording.streamingUrl).toBeNull();
    expect(rep2.json().transcript).toEqual([]);
    expect(rep2.json().sharedMaterials).toEqual([]);

    // NEITHER guardian can enter a live classroom even with direct copied booking ID!
    const liveJoinG1 = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${DEMO_COMPLETED_BOOKING_ID}/join-token`,
      headers: { authorization: `Bearer ${g1Token}` },
      payload: {},
    });
    expect(liveJoinG1.statusCode).toBe(403);
    expect(liveJoinG1.json().error).toBe('GUARDIAN_LIVE_CLASSROOM_RESTRICTED');

    // Revoke Guardian 1 -> access is IMMEDIATELY denied (403)!
    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/learners/guardians/${g1Id}`,
      headers: { authorization: `Bearer ${arjunToken}` },
    });
    expect(revokeRes.statusCode).toBe(200);

    const deniedAfterRevoke = await app.inject({
      method: 'GET',
      url: `/api/v1/ledger/balance?learnerId=${DEMO_USERS.student.id}`,
      headers: { authorization: `Bearer ${g1Token}` },
    });
    expect(deniedAfterRevoke.statusCode).toBe(403);
  });

  it('16. Least-Privilege Staff RBAC, Admin Role/Catalog/Policy Controls & Secret-Free Audit Trail', async () => {
    const recruiterToken = await loginAs(DEMO_USERS.recruiter.email, DEMO_USERS.recruiter.password, { mfaSecret: DEMO_USERS.recruiter.mfaSecret });
    const adminToken = await loginAs(DEMO_USERS.admin.email, DEMO_USERS.admin.password, { mfaSecret: DEMO_USERS.admin.mfaSecret });

    // Recruiter CANNOT activate teachers, override ops bookings, or change admin roles (403!)
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/admin/users', headers: { authorization: `Bearer ${recruiterToken}` } })).statusCode
    ).toBe(403);
    expect(
      (await app.inject({ method: 'POST', url: `/api/v1/staff/onboarding/${DEMO_USERS.teacherActive.id}/activate`, headers: { authorization: `Bearer ${recruiterToken}` }, payload: {} })).statusCode
    ).toBe(403);

    // Admin manages catalog items, policies, and views secret-free audit logs
    const addCat = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/catalog',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { kind: 'SUBJECT', name: 'AP Computer Science A' },
    });
    expect(addCat.statusCode).toBe(201);

    const updPol = await app.inject({
      method: 'PUT',
      url: '/api/v1/admin/policies',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { policies: { teacherDirectCancelCutoffHours: 48, teacherUrgentReminderMinutesBefore: 30 } },
    });
    expect(updPol.statusCode).toBe(200);

    const logsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/audit-logs',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(logsRes.statusCode).toBe(200);
    const serializedLogs = JSON.stringify(logsRes.json().logs);
    expect(serializedLogs).not.toContain('Password123!');
    expect(serializedLogs).not.toContain('mfa_secret');
  });

  it('17. Booking Session Expectation Notes: Teacher Email Notification, Class Reminders, Live Update & Reschedule Preservation', async () => {
    const studentToken = await loginAs(DEMO_USERS.student.email, DEMO_USERS.student.password);
    const teacherToken = await loginAs(DEMO_USERS.teacherActive.email, DEMO_USERS.teacherActive.password);

    // Spy on outgoing emails to verify teacher booking notification + reminders carry student prep notes
    const sentEmails: Array<{ to: string; subject: string; text: string; ics?: string }> = [];
    const origSendEmail = adapters.email.sendEmail.bind(adapters.email);
    adapters.email.sendEmail = async (params) => {
      sentEmails.push({
        to: params.to,
        subject: params.subject,
        text: params.text,
        ics: params.icsAttachment?.content,
      });
      return origSendEmail(params);
    };

    try {
      const startMs = Date.now() + 240 * 3600_000;
      const startsAtUtc = new Date(startMs).toISOString();
      const endsAtUtc = new Date(startMs + 60 * 60_000).toISOString();
      const initialNotes =
        'Focus on Projectile Motion numericals from Chapter 4 and clarify 2 friction problems from last lesson.';

      // 1. Student books a slot with session expectation notes
      const bookRes = await app.inject({
        method: 'POST',
        url: '/api/v1/bookings',
        headers: { authorization: `Bearer ${studentToken}` },
        payload: {
          teacherId: DEMO_USERS.teacherActive.id,
          subject: 'Physics',
          startsAtUtc,
          endsAtUtc,
          viewerTimeZone: 'America/Toronto',
          sessionExpectationNotes: initialNotes,
        },
      });
      expect(bookRes.statusCode).toBe(201);
      const booked = bookRes.json();
      expect(booked.sessionExpectationNotes).toBe(initialNotes);

      // 2. Teacher receives immediate booking email + ICS invite containing the student's prep notes
      const teacherBookingEmail = sentEmails.find(
        (e) => e.to === DEMO_USERS.teacherActive.email && e.subject.includes('New Booking Confirmed')
      );
      expect(teacherBookingEmail).toBeDefined();
      expect(teacherBookingEmail!.text).toContain(initialNotes);
      expect(teacherBookingEmail!.ics).toContain('Projectile Motion numericals');

      // 3. Teacher sees expectation notes in bookings list, calendar, and classroom join-token
      const teacherBookings = await app.inject({
        method: 'GET',
        url: '/api/v1/bookings',
        headers: { authorization: `Bearer ${teacherToken}` },
      });
      expect(teacherBookings.statusCode).toBe(200);
      const foundBooking = teacherBookings.json().bookings.find((b: any) => b.id === booked.id);
      expect(foundBooking?.sessionExpectationNotes).toBe(initialNotes);

      const calRes = await app.inject({
        method: 'GET',
        url: '/api/v1/teacher/calendar',
        headers: { authorization: `Bearer ${teacherToken}` },
      });
      expect(calRes.statusCode).toBe(200);
      const calEvent = calRes.json().events.find((e: any) => e.bookingId === booked.id);
      expect(calEvent?.sessionExpectationNotes).toBe(initialNotes);

      const joinRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${booked.id}/join-token`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { ignoreJoinWindowForTest: true },
      });
      expect(joinRes.statusCode).toBe(200);
      expect(joinRes.json().sessionExpectationNotes).toBe(initialNotes);

      // 4. Student updates expectation notes before class -> teacher receives email update
      const updatedNotes =
        'Updated focus: Circular Motion banking angle derivation + quick clarification on last week friction Q3.';
      const patchRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/bookings/${booked.id}/expectations`,
        headers: { authorization: `Bearer ${studentToken}` },
        payload: { sessionExpectationNotes: updatedNotes },
      });
      expect(patchRes.statusCode).toBe(200);
      expect(patchRes.json().sessionExpectationNotes).toBe(updatedNotes);

      const teacherUpdateEmail = sentEmails.find(
        (e) => e.to === DEMO_USERS.teacherActive.email && e.subject.includes('Updated Session Expectations')
      );
      expect(teacherUpdateEmail).toBeDefined();
      expect(teacherUpdateEmail!.text).toContain(updatedNotes);

      // 5. Class reminder dispatch delivers updated prep notes in teacher's reminder email
      await db.query(
        `UPDATE background_jobs
         SET run_after = NOW() - INTERVAL '1 minute'
         WHERE job_type = 'DISPATCH_CLASS_REMINDER' AND payload_json->>'bookingId' = $1`,
        [booked.id]
      );
      await drainPendingJobs(db, adapters);

      const teacherReminderEmail = sentEmails.find(
        (e) => e.to === DEMO_USERS.teacherActive.email && e.subject.includes('Class Reminder: Physics')
      );
      expect(teacherReminderEmail).toBeDefined();
      expect(teacherReminderEmail!.text).toContain(updatedNotes);

      // 6. Rescheduling preserves session expectation notes on the replacement booking
      const newStart = new Date(startMs + 24 * 3600_000).toISOString();
      const newEnd = new Date(startMs + 25 * 3600_000).toISOString();
      const reschRes = await app.inject({
        method: 'POST',
        url: `/api/v1/bookings/${booked.id}/reschedule`,
        headers: { authorization: `Bearer ${studentToken}` },
        payload: { newStartsAtUtc: newStart, newEndsAtUtc: newEnd, reason: 'Moving by 1 day' },
      });
      expect(reschRes.statusCode).toBe(200);
      const newBookingId = reschRes.json().newBookingId;

      const afterReschBookings = await app.inject({
        method: 'GET',
        url: '/api/v1/bookings',
        headers: { authorization: `Bearer ${teacherToken}` },
      });
      const moved = afterReschBookings.json().bookings.find((b: any) => b.id === newBookingId);
      expect(moved?.sessionExpectationNotes).toBe(updatedNotes);
    } finally {
      adapters.email.sendEmail = origSendEmail;
    }
  });
});
