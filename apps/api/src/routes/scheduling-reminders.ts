import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { sha256Hex } from '@tutoring/db';
import {
  calculateSessionOutcomePlan,
  evaluateTeacherCancelEligibility,
  formatSessionForTimeZone,
  generateBookableSlots,
  isValidIanaTimeZone,
  planTeacherClassReminders,
} from '@tutoring/shared';
import { requireAuth, requirePermission } from '../auth.js';
import { getClientIp, type AppContext } from '../context.js';

async function getEligibleGuardians(ctx: AppContext, learnerUserId: string) {
  const res = await ctx.db.query<{
    guardian_user_id: string;
    email: string;
    full_name: string;
    iana_time_zone: string;
    receive_reminders: boolean;
  }>(
    `SELECT gl.guardian_user_id, u.email, u.full_name, u.iana_time_zone, gl.receive_reminders
     FROM guardian_links gl
     JOIN users u ON u.id = gl.guardian_user_id
     WHERE gl.learner_user_id = $1 AND gl.revoked_at IS NULL AND gl.receive_reminders = TRUE`,
    [learnerUserId]
  );
  return res.rows;
}

export async function cancelStaleRemindersForBooking(ctx: AppContext, bookingId: string): Promise<void> {
  await Promise.all([
    ctx.db.query(
      `UPDATE class_reminders
       SET delivery_status = 'CANCELLED', updated_at = NOW()
       WHERE booking_id = $1 AND delivery_status = 'SCHEDULED'`,
      [bookingId]
    ),
    ctx.db.query(
      `UPDATE background_jobs
       SET status = 'COMPLETED', completed_at = NOW(), last_error = 'Cancelled due to booking cancel/reschedule'
       WHERE status IN ('PENDING', 'FAILED')
         AND payload_json->>'bookingId' = $1
         AND job_type IN ('DISPATCH_CLASS_REMINDER', 'ESCALATE_UNCONFIRMED_CLASS', 'SEND_BOOKING_REMINDER')`,
      [bookingId]
    ),
  ]);
}

export async function scheduleClassRemindersForBooking(
  ctx: AppContext,
  bookingId: string,
  nowMs = Date.now()
): Promise<{ scheduledCount: number; confirmationTokens: Record<string, string> }> {
  const bRes = await ctx.db.query(
    `SELECT b.*,
            tu.email AS teacher_email, tu.full_name AS teacher_name, tu.iana_time_zone AS teacher_tz, tu.phone_number AS teacher_phone,
            lu.email AS learner_email, lu.full_name AS learner_name, lu.iana_time_zone AS learner_tz
     FROM bookings b
     JOIN users tu ON tu.id = b.teacher_user_id
     JOIN users lu ON lu.id = b.learner_user_id
     WHERE b.id = $1`,
    [bookingId]
  );
  if (bRes.rows.length === 0) return { scheduledCount: 0, confirmationTokens: {} };
  const b = bRes.rows[0];
  if (b.status !== 'CONFIRMED') return { scheduledCount: 0, confirmationTokens: {} };

  const startsAtIso = new Date(b.starts_at_utc).toISOString();
  const startMs = Date.parse(startsAtIso);
  if (startMs <= nowMs) return { scheduledCount: 0, confirmationTokens: {} };

  // Ensure teacher confirmation tracking row exists (separately from reminder delivery!)
  await ctx.db.query(
    `INSERT INTO booking_teacher_confirmations (booking_id, teacher_user_id, response_status)
     VALUES ($1, $2, 'PENDING')
     ON CONFLICT (booking_id) DO NOTHING`,
    [bookingId, b.teacher_user_id]
  );

  const { policies } = await ctx.getPolicies();
  const planned = planTeacherClassReminders({
    startsAtUtcIso: startsAtIso,
    teacherTimeZone: b.teacher_tz || 'UTC',
    nowMs,
    earlierMinutesBefore: policies.teacherEarlierReminderMinutesBefore ?? 180,
    urgentMinutesBefore: policies.teacherUrgentReminderMinutesBefore ?? 30,
    escalationMinutesBefore: policies.teacherConfirmationEscalationMinutesBefore ?? 15,
    primaryUrgentChannel: policies.teacherPrimaryUrgentChannel ?? 'SMS',
    fallbackChannel: policies.teacherFallbackReminderChannel ?? 'VOICE',
  });

  let scheduledCount = 0;
  const confirmationTokens: Record<string, string> = {};

  for (const item of planned) {
    if (item.reminderKind === 'TEACHER_ESCALATION') {
      await ctx.enqueueJob({
        jobType: 'ESCALATE_UNCONFIRMED_CLASS',
        payload: { bookingId, teacherUserId: b.teacher_user_id },
        runAfter: new Date(item.scheduledForUtc),
        idempotencyKey: `escalate:${bookingId}:${item.dedupeKeySuffix}`,
      });
      continue;
    }

    const reminderId = crypto.randomUUID();
    const dedupeKey = `${bookingId}:TEACHER:${item.dedupeKeySuffix}`;
    const rawConfirmToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = sha256Hex(rawConfirmToken);

    const inserted = await ctx.db.query(
      `INSERT INTO class_reminders (
         id, booking_id, recipient_user_id, recipient_role, reminder_kind,
         scheduled_for_utc, primary_channel, fallback_channel, delivery_status,
         confirmation_token_hash, dedupe_key
       ) VALUES ($1,$2,$3,'TEACHER',$4,$5,$6,$7,'SCHEDULED',$8,$9)
       ON CONFLICT (dedupe_key) DO NOTHING
       RETURNING id`,
      [
        reminderId,
        bookingId,
        b.teacher_user_id,
        item.reminderKind,
        item.scheduledForUtc,
        item.primaryChannel,
        item.fallbackChannel,
        tokenHash,
        dedupeKey,
      ]
    );
    if (inserted.rows.length > 0) {
      scheduledCount++;
      confirmationTokens[item.reminderKind] = rawConfirmToken;
      await ctx.enqueueJob({
        jobType: 'DISPATCH_CLASS_REMINDER',
        payload: { reminderId, bookingId, confirmToken: rawConfirmToken },
        runAfter: new Date(item.scheduledForUtc),
        idempotencyKey: `dispatch:${dedupeKey}`,
      });
    }
  }

  // Student & eligible Guardian upcoming-class reminder (60m before or immediate if short notice > 2m before start)
  const studentAtMs = startMs - 60 * 60_000 > nowMs ? startMs - 60 * 60_000 : startMs - nowMs > 2 * 60_000 ? nowMs : 0;
  if (studentAtMs > 0) {
    const startMin = Math.floor(startMs / 60_000);
    const studentRemId = crypto.randomUUID();
    const studentDedupe = `${bookingId}:STUDENT:upcoming:${startMin}`;
    const insStudent = await ctx.db.query(
      `INSERT INTO class_reminders (
         id, booking_id, recipient_user_id, recipient_role, reminder_kind,
         scheduled_for_utc, primary_channel, fallback_channel, delivery_status, dedupe_key
       ) VALUES ($1,$2,$3,'STUDENT','STUDENT_UPCOMING',$4,'EMAIL','IN_APP','SCHEDULED',$5)
       ON CONFLICT (dedupe_key) DO NOTHING
       RETURNING id`,
      [studentRemId, bookingId, b.learner_user_id, new Date(studentAtMs).toISOString(), studentDedupe]
    );
    if (insStudent.rows.length > 0) {
      scheduledCount++;
      await ctx.enqueueJob({
        jobType: 'DISPATCH_CLASS_REMINDER',
        payload: { reminderId: studentRemId, bookingId },
        runAfter: new Date(studentAtMs),
        idempotencyKey: `dispatch:${studentDedupe}`,
      });
    }

    const guardians = await getEligibleGuardians(ctx, b.learner_user_id);
    for (const g of guardians) {
      const gRemId = crypto.randomUUID();
      const gDedupe = `${bookingId}:GUARDIAN:${g.guardian_user_id}:upcoming:${startMin}`;
      const insG = await ctx.db.query(
        `INSERT INTO class_reminders (
           id, booking_id, recipient_user_id, recipient_role, reminder_kind,
           scheduled_for_utc, primary_channel, fallback_channel, delivery_status, dedupe_key
         ) VALUES ($1,$2,$3,'GUARDIAN','GUARDIAN_UPCOMING',$4,'EMAIL','IN_APP','SCHEDULED',$5)
         ON CONFLICT (dedupe_key) DO NOTHING
         RETURNING id`,
        [gRemId, bookingId, g.guardian_user_id, new Date(studentAtMs).toISOString(), gDedupe]
      );
      if (insG.rows.length > 0) {
        scheduledCount++;
        await ctx.enqueueJob({
          jobType: 'DISPATCH_CLASS_REMINDER',
          payload: { reminderId: gRemId, bookingId },
          runAfter: new Date(studentAtMs),
          idempotencyKey: `dispatch:${gDedupe}`,
        });
      }
    }
  }

  return { scheduledCount, confirmationTokens };
}

async function escalateBookingToOps(ctx: AppContext, bookingId: string, reason: string) {
  await Promise.all([
    ctx.db.query(
      `UPDATE bookings SET conflict_routed_to_ops = TRUE, updated_at = NOW() WHERE id = $1`,
      [bookingId]
    ),
    ctx.db.query(
      `UPDATE booking_teacher_confirmations
       SET escalated_to_ops_at = COALESCE(escalated_to_ops_at, NOW()), escalation_reason = $1, updated_at = NOW()
       WHERE booking_id = $2`,
      [reason, bookingId]
    ),
  ]);

  const opsUsers = await ctx.db.query<{ id: string }>(
    `SELECT id FROM users WHERE role IN ('OPS', 'ADMIN') AND is_active = TRUE`
  );
  await Promise.all(
    opsUsers.rows.map((u) =>
      ctx.notifyUser({
        userId: u.id,
        channel: 'IN_APP',
        title: 'Class Operations Escalation',
        body: `Booking ${bookingId.slice(0, 8)} requires immediate attention: ${reason}`,
        deepLink: '/staff',
      })
    )
  );
}

export function registerSchedulingAndRemindersRoutes(app: FastifyInstance, ctx: AppContext) {
  // =========================================================================
  // 1. TEACHER DIRECT CANCELLATION (>= 48h, exact 48.000h eligible!)
  // =========================================================================
  app.post('/api/v1/bookings/:id/teacher-cancel', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body as { reason?: string; nowOverrideIso?: string }) ?? {};
    const user = req.authUser!;

    if (!body.reason || body.reason.trim().length < 5) {
      return reply.code(400).send({ error: 'REASON_REQUIRED', message: 'Cancellation reason (min 5 characters) is required' });
    }

    const access = await ctx.canAccessBooking(user, id);
    if (!access.allowed || !access.booking) return reply.code(403).send({ error: 'FORBIDDEN' });
    const booking = access.booking;

    if (user.role === 'TEACHER' && booking.teacher_user_id !== user.id) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    if (!['TEACHER', 'OPS', 'ADMIN'].includes(user.role)) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the assigned teacher or operations can use teacher-cancel' });
    }
    if (booking.status !== 'CONFIRMED') {
      return reply.code(409).send({ error: 'BOOKING_NOT_CONFIRMED', message: `Booking is already ${booking.status}` });
    }

    const { policies } = await ctx.getPolicies();
    const nowMs =
      body.nowOverrideIso && ctx.adapters.config.nodeEnv === 'test'
        ? Date.parse(body.nowOverrideIso)
        : Date.now();

    const eligibility = evaluateTeacherCancelEligibility({
      startsAtUtcIso: new Date(booking.starts_at_utc).toISOString(),
      nowMs,
      cutoffHours: policies.teacherDirectCancelCutoffHours ?? 48,
    });

    if (user.role === 'TEACHER' && !eligibility.canCancelDirectly) {
      return reply.code(409).send({
        error: 'WITHIN_48H_REQUIRES_AGREEMENT',
        message: `Classes starting within ${eligibility.cutoffHours} hours cannot be cancelled directly. Please submit a schedule-change request in the booking conversation for student agreement.`,
        cutoffAtUtcIso: eligibility.cutoffAtUtcIso,
        cutoffHours: eligibility.cutoffHours,
        msUntilStart: eligibility.msUntilStart,
      });
    }

    const plan = calculateSessionOutcomePlan({
      reservedMinutes: booking.duration_minutes,
      outcome: 'CANCELLED_BY_TEACHER',
      hoursUntilStart: eligibility.msUntilStart / 3600_000,
      policies,
    });

    await ctx.db.transaction(async (tx) => {
      const locked = await tx.query('SELECT status FROM bookings WHERE id = $1 FOR UPDATE', [id]);
      if (locked.rows.length === 0 || locked.rows[0].status !== 'CONFIRMED') {
        throw Object.assign(new Error('Booking is no longer confirmed'), { statusCode: 409 });
      }
      await tx.query(
        `UPDATE bookings SET status = 'CANCELLED_BY_TEACHER', cancellation_reason = $1, updated_at = NOW() WHERE id = $2`,
        [body.reason!.trim(), id]
      );
      if (plan.releaseMinutes > 0) {
        await tx.query(
          `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
           VALUES ($1,$2,'RELEASE',$3,$4,$5,$6,$7)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            crypto.randomUUID(),
            booking.learner_user_id,
            plan.releaseMinutes,
            id,
            `Teacher cancellation (>= ${eligibility.cutoffHours}h): ${body.reason!.trim()}`,
            user.id,
            `teacher-cancel-release:${id}`,
          ]
        );
      }
    });

    await cancelStaleRemindersForBooking(ctx, id);

    const reasonText = body.reason.trim();
    const guardians = await getEligibleGuardians(ctx, booking.learner_user_id);
    const rebookLink = `/student?rebookSubject=${encodeURIComponent(booking.subject)}`;

    await Promise.all([
      ctx.notifyUser({
        userId: booking.learner_user_id,
        channel: 'IN_APP',
        title: `Class Cancelled by Teacher: ${booking.subject}`,
        body: `Your teacher cancelled this class (${reasonText}). ${plan.releaseMinutes} minutes were released back to your balance — tap to rebook.`,
        deepLink: rebookLink,
      }),
      ...guardians.map((g) =>
        ctx.notifyUser({
          userId: g.guardian_user_id,
          channel: 'EMAIL',
          emailTo: g.email,
          title: `Class Cancelled by Teacher: ${booking.subject}`,
          body: `The scheduled ${booking.subject} session was cancelled by the teacher (${reasonText}). Reserved tutoring credits have been released for rebooking.`,
          deepLink: rebookLink,
        })
      ),
      ctx.auditLog({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'TEACHER_DIRECT_CANCELLED_BOOKING',
        entityType: 'booking',
        entityId: id,
        reason: reasonText,
        oldValue: { status: 'CONFIRMED' },
        newValue: { status: 'CANCELLED_BY_TEACHER', releasedMinutes: plan.releaseMinutes, msUntilStart: eligibility.msUntilStart },
        ipAddress: getClientIp(req),
      }),
    ]);

    return reply.send({
      ok: true,
      bookingId: id,
      status: 'CANCELLED_BY_TEACHER',
      releasedMinutes: plan.releaseMinutes,
      rebookLink,
    });
  });

  // =========================================================================
  // 2. < 48H MUTUAL-AGREEMENT SCHEDULE-CHANGE CONVERSATION & ATOMIC APPLY
  // =========================================================================
  app.get('/api/v1/change-requests', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const user = req.authUser!;
    const { viewerTimeZone } = req.query as { viewerTimeZone?: string };
    const zone = viewerTimeZone && isValidIanaTimeZone(viewerTimeZone) ? viewerTimeZone : user.ianaTimeZone;

    const params: unknown[] = [];
    let where = 'WHERE 1=1';
    if (user.role === 'TEACHER') {
      params.push(user.id);
      where += ` AND b.teacher_user_id = $${params.length}`;
    } else if (user.role === 'STUDENT') {
      params.push(user.id);
      where += ` AND b.learner_user_id = $${params.length}`;
    } else if (user.role === 'GUARDIAN') {
      params.push(user.id);
      where += ` AND b.learner_user_id IN (SELECT learner_user_id FROM guardian_links WHERE guardian_user_id = $${params.length} AND revoked_at IS NULL)`;
    } else if (!['OPS', 'ADMIN'].includes(user.role)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const res = await ctx.db.query(
      `SELECT r.*, b.subject, b.starts_at_utc AS booking_starts_at_utc, b.ends_at_utc AS booking_ends_at_utc,
              b.duration_minutes, b.status AS booking_status, b.teacher_user_id, b.learner_user_id,
              tu.full_name AS teacher_name, lu.full_name AS learner_name
       FROM booking_change_requests r
       JOIN bookings b ON b.id = r.booking_id
       JOIN users tu ON tu.id = b.teacher_user_id
       JOIN users lu ON lu.id = b.learner_user_id
       ${where}
       ORDER BY CASE WHEN r.status = 'OPEN' THEN 0 ELSE 1 END, r.updated_at DESC
       LIMIT 100`,
      params
    );

    const requestIds = res.rows.map((r) => r.id);
    const msgsByReq = new Map<string, any[]>();
    if (requestIds.length > 0) {
      const mRes = await ctx.db.query(
        `SELECT m.*, u.full_name AS sender_name
         FROM booking_change_messages m
         JOIN users u ON u.id = m.sender_user_id
         WHERE m.change_request_id = ANY($1::uuid[])
         ORDER BY m.created_at ASC`,
        [requestIds]
      );
      for (const m of mRes.rows) {
        const list = msgsByReq.get(m.change_request_id) ?? [];
        list.push(m);
        msgsByReq.set(m.change_request_id, list);
      }
    }

    const items = res.rows.map((r) => {
      const origDisplay = formatSessionForTimeZone(
        new Date(r.booking_starts_at_utc).toISOString(),
        new Date(r.booking_ends_at_utc).toISOString(),
        zone
      );
      const proposedDisplay =
        r.proposed_starts_at_utc && r.proposed_ends_at_utc
          ? formatSessionForTimeZone(
              new Date(r.proposed_starts_at_utc).toISOString(),
              new Date(r.proposed_ends_at_utc).toISOString(),
              zone
            )
          : null;
      return {
        ...r,
        originalDisplay: origDisplay,
        proposedDisplay,
        messages: msgsByReq.get(r.id) ?? [],
      };
    });

    return reply.send({ viewerTimeZone: zone, changeRequests: items });
  });

  app.get('/api/v1/bookings/:id/change-requests', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const access = await ctx.canAccessBooking(req.authUser!, id);
    if (!access.allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

    const res = await ctx.db.query(
      `SELECT * FROM booking_change_requests WHERE booking_id = $1 ORDER BY created_at DESC`,
      [id]
    );
    const msgs = await ctx.db.query(
      `SELECT m.*, u.full_name AS sender_name
       FROM booking_change_messages m
       JOIN users u ON u.id = m.sender_user_id
       WHERE m.change_request_id IN (SELECT id FROM booking_change_requests WHERE booking_id = $1)
       ORDER BY m.created_at ASC`,
      [id]
    );
    return reply.send({ requests: res.rows, messages: msgs.rows });
  });

  app.post('/api/v1/bookings/:id/change-requests', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const user = req.authUser!;
    const body = req.body as {
      requestKind?: 'RESCHEDULE' | 'CANCEL';
      proposedStartsAtUtc?: string;
      proposedEndsAtUtc?: string;
      reason?: string;
    };

    const access = await ctx.canAccessBooking(user, id);
    if (!access.allowed || !access.booking) return reply.code(403).send({ error: 'FORBIDDEN' });
    const booking = access.booking;

    if (booking.status !== 'CONFIRMED') {
      return reply.code(409).send({ error: 'BOOKING_NOT_CONFIRMED' });
    }
    if (!body?.reason || body.reason.trim().length < 5) {
      return reply.code(400).send({ error: 'REASON_REQUIRED', message: 'Reason (min 5 characters) is required' });
    }

    const requestKind = body.requestKind ?? 'RESCHEDULE';
    if (requestKind === 'RESCHEDULE') {
      if (!body.proposedStartsAtUtc || !body.proposedEndsAtUtc) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'proposedStartsAtUtc and proposedEndsAtUtc are required for reschedule proposals' });
      }
      const dur = Math.round((Date.parse(body.proposedEndsAtUtc) - Date.parse(body.proposedStartsAtUtc)) / 60_000);
      if (dur !== booking.duration_minutes) {
        return reply.code(400).send({ error: 'DURATION_MISMATCH', message: `Proposed slot must match booking duration (${booking.duration_minutes} minutes)` });
      }
    }

    // Guardians must have BOOK permission to initiate/accept schedule changes; students & teachers can always do so for their own booking
    if (user.role === 'GUARDIAN') {
      const canBook = await ctx.canActForLearner(user, booking.learner_user_id, 'BOOK');
      if (!canBook) return reply.code(403).send({ error: 'FORBIDDEN', message: 'Guardian does not have booking-change permission' });
    }

    const isTeacherSide = user.id === booking.teacher_user_id;
    const isStudentSide = user.id === booking.learner_user_id || user.role === 'GUARDIAN';
    if (!isTeacherSide && !isStudentSide && !['OPS', 'ADMIN'].includes(user.role)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const requestId = crypto.randomUUID();
    await ctx.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO booking_change_requests (
           id, booking_id, requested_by_user_id, requested_by_role, request_kind,
           proposal_version, proposed_starts_at_utc, proposed_ends_at_utc, reason,
           status, teacher_agreed_version, student_agreed_version
         ) VALUES ($1,$2,$3,$4,$5,1,$6,$7,$8,'OPEN',$9,$10)`,
        [
          requestId,
          id,
          user.id,
          user.role,
          requestKind,
          requestKind === 'RESCHEDULE' ? body.proposedStartsAtUtc : null,
          requestKind === 'RESCHEDULE' ? body.proposedEndsAtUtc : null,
          body.reason!.trim(),
          isTeacherSide ? 1 : null,
          isStudentSide ? 1 : null,
        ]
      );

      await tx.query(
        `INSERT INTO booking_change_messages (
           id, change_request_id, sender_user_id, sender_role, message_text,
           proposal_version, proposed_starts_at_utc, proposed_ends_at_utc
         ) VALUES ($1,$2,$3,$4,$5,1,$6,$7)`,
        [
          crypto.randomUUID(),
          requestId,
          user.id,
          user.role,
          body.reason!.trim(),
          requestKind === 'RESCHEDULE' ? body.proposedStartsAtUtc : null,
          requestKind === 'RESCHEDULE' ? body.proposedEndsAtUtc : null,
        ]
      );
    });

    const counterpartyId = isTeacherSide ? booking.learner_user_id : booking.teacher_user_id;
    const guardians = await getEligibleGuardians(ctx, booking.learner_user_id);

    await Promise.all([
      ctx.notifyUser({
        userId: counterpartyId,
        channel: 'IN_APP',
        title: `Schedule Change Proposal: ${booking.subject}`,
        body: `${user.fullName} requested a ${requestKind.toLowerCase()} for ${booking.subject}. Original class remains active until both parties agree.`,
        deepLink: isTeacherSide ? '/student' : '/teacher',
      }),
      ...guardians.map((g) =>
        ctx.notifyUser({
          userId: g.guardian_user_id,
          channel: 'IN_APP',
          title: `Schedule Change Requested: ${booking.subject}`,
          body: `${user.fullName} submitted a schedule change proposal. Original class remains active until agreed.`,
          deepLink: '/student',
        })
      ),
      ctx.auditLog({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'BOOKING_CHANGE_REQUEST_CREATED',
        entityType: 'booking_change_request',
        entityId: requestId,
        reason: body.reason.trim(),
        newValue: { bookingId: id, requestKind, proposalVersion: 1, proposedStartsAtUtc: body.proposedStartsAtUtc ?? null },
        ipAddress: getClientIp(req),
      }),
    ]);

    return reply.code(201).send({
      id: requestId,
      bookingId: id,
      requestKind,
      proposalVersion: 1,
      status: 'OPEN',
      originalBookingRemainsActive: true,
    });
  });

  app.post('/api/v1/change-requests/:requestId/respond', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { requestId } = req.params as { requestId: string };
    const user = req.authUser!;
    const body = (req.body as {
      action?: 'ACCEPT' | 'DECLINE' | 'COUNTER_PROPOSE' | 'MESSAGE';
      proposalVersion?: number;
      message?: string;
      requestKind?: 'RESCHEDULE' | 'CANCEL';
      proposedStartsAtUtc?: string;
      proposedEndsAtUtc?: string;
    }) ?? {};

    if (!['ACCEPT', 'DECLINE', 'COUNTER_PROPOSE', 'MESSAGE'].includes(body.action ?? '')) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'action must be ACCEPT, DECLINE, COUNTER_PROPOSE, or MESSAGE' });
    }

    const rRes = await ctx.db.query(
      `SELECT r.*, b.teacher_user_id, b.learner_user_id, b.subject, b.duration_minutes, b.status AS booking_status,
              b.starts_at_utc AS booking_starts_at_utc, b.ends_at_utc AS booking_ends_at_utc
       FROM booking_change_requests r
       JOIN bookings b ON b.id = r.booking_id
       WHERE r.id = $1`,
      [requestId]
    );
    if (rRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    const reqRow = rRes.rows[0];

    const isTeacherSide = user.id === reqRow.teacher_user_id;
    let isStudentSide = user.id === reqRow.learner_user_id;
    if (!isStudentSide && user.role === 'GUARDIAN') {
      isStudentSide = await ctx.canActForLearner(user, reqRow.learner_user_id, 'BOOK');
    }
    if (!isTeacherSide && !isStudentSide) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the teacher or student/authorized guardian may respond' });
    }

    if (reqRow.status !== 'OPEN' && body.action !== 'MESSAGE') {
      return reply.code(409).send({ error: 'REQUEST_NOT_OPEN', message: `Change request is already ${reqRow.status}` });
    }

    if (body.action === 'MESSAGE') {
      if (!body.message?.trim()) return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'message is required' });
      await ctx.db.query(
        `INSERT INTO booking_change_messages (id, change_request_id, sender_user_id, sender_role, message_text, proposal_version)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [crypto.randomUUID(), requestId, user.id, user.role, body.message.trim(), reqRow.proposal_version]
      );
      return reply.send({ ok: true, action: 'MESSAGE', proposalVersion: reqRow.proposal_version });
    }

    if (body.action === 'DECLINE') {
      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `UPDATE booking_change_requests SET status = 'DECLINED', resolved_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [requestId]
        );
        await tx.query(
          `INSERT INTO booking_change_messages (id, change_request_id, sender_user_id, sender_role, message_text, proposal_version)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [crypto.randomUUID(), requestId, user.id, user.role, body.message?.trim() || 'Declined proposal. Original class remains active.', reqRow.proposal_version]
        );
      });
      await ctx.notifyUser({
        userId: isTeacherSide ? reqRow.learner_user_id : reqRow.teacher_user_id,
        title: `Schedule Change Declined: ${reqRow.subject}`,
        body: `The schedule change request was declined. The original class remains active.`,
        deepLink: isTeacherSide ? '/student' : '/teacher',
      });
      return reply.send({ ok: true, status: 'DECLINED', originalBookingRemainsActive: true });
    }

    if (body.action === 'COUNTER_PROPOSE') {
      const nextKind = body.requestKind ?? reqRow.request_kind;
      if (nextKind === 'RESCHEDULE') {
        if (!body.proposedStartsAtUtc || !body.proposedEndsAtUtc) {
          return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'proposedStartsAtUtc and proposedEndsAtUtc are required for counter-proposal' });
        }
        const dur = Math.round((Date.parse(body.proposedEndsAtUtc) - Date.parse(body.proposedStartsAtUtc)) / 60_000);
        if (dur !== reqRow.duration_minutes) {
          return reply.code(400).send({ error: 'DURATION_MISMATCH', message: `Counter-proposal must match duration (${reqRow.duration_minutes} minutes)` });
        }
      }

      const nextVersion = Number(reqRow.proposal_version) + 1;
      await ctx.db.transaction(async (tx) => {
        // Reset the OTHER party's agreement whenever the proposal changes!
        await tx.query(
          `UPDATE booking_change_requests
           SET proposal_version = $1,
               request_kind = $2,
               proposed_starts_at_utc = $3,
               proposed_ends_at_utc = $4,
               teacher_agreed_version = $5,
               student_agreed_version = $6,
               updated_at = NOW()
           WHERE id = $7`,
          [
            nextVersion,
            nextKind,
            nextKind === 'RESCHEDULE' ? body.proposedStartsAtUtc : null,
            nextKind === 'RESCHEDULE' ? body.proposedEndsAtUtc : null,
            isTeacherSide ? nextVersion : null,
            isStudentSide ? nextVersion : null,
            requestId,
          ]
        );
        await tx.query(
          `INSERT INTO booking_change_messages (
             id, change_request_id, sender_user_id, sender_role, message_text,
             proposal_version, proposed_starts_at_utc, proposed_ends_at_utc
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            crypto.randomUUID(),
            requestId,
            user.id,
            user.role,
            body.message?.trim() || `Counter-proposed version ${nextVersion}`,
            nextVersion,
            nextKind === 'RESCHEDULE' ? body.proposedStartsAtUtc : null,
            nextKind === 'RESCHEDULE' ? body.proposedEndsAtUtc : null,
          ]
        );
      });

      await ctx.notifyUser({
        userId: isTeacherSide ? reqRow.learner_user_id : reqRow.teacher_user_id,
        title: `New Counter-Proposal (v${nextVersion}): ${reqRow.subject}`,
        body: `${user.fullName} proposed an alternative. Both parties must agree to version ${nextVersion} before the booking changes.`,
        deepLink: isTeacherSide ? '/student' : '/teacher',
      });

      return reply.send({
        ok: true,
        status: 'OPEN',
        proposalVersion: nextVersion,
        teacherAgreedVersion: isTeacherSide ? nextVersion : null,
        studentAgreedVersion: isStudentSide ? nextVersion : null,
        originalBookingRemainsActive: true,
      });
    }

    // ACCEPT: Enforce agreement on exact current proposal_version!
    if (body.proposalVersion !== undefined && Number(body.proposalVersion) !== Number(reqRow.proposal_version)) {
      return reply.code(409).send({
        error: 'PROPOSAL_VERSION_MISMATCH',
        message: `Proposal was updated to version ${reqRow.proposal_version}. Please review the latest proposal before accepting.`,
        currentProposalVersion: reqRow.proposal_version,
      });
    }

    const curVersion = Number(reqRow.proposal_version);
    const nextTeacherAgreed = isTeacherSide ? curVersion : reqRow.teacher_agreed_version;
    const nextStudentAgreed = isStudentSide ? curVersion : reqRow.student_agreed_version;
    const bothAgreed = nextTeacherAgreed === curVersion && nextStudentAgreed === curVersion;

    if (!bothAgreed) {
      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `UPDATE booking_change_requests
           SET teacher_agreed_version = $1, student_agreed_version = $2, updated_at = NOW()
           WHERE id = $3`,
          [nextTeacherAgreed, nextStudentAgreed, requestId]
        );
        await tx.query(
          `INSERT INTO booking_change_messages (id, change_request_id, sender_user_id, sender_role, message_text, proposal_version)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [crypto.randomUUID(), requestId, user.id, user.role, body.message?.trim() || `Agreed to proposal v${curVersion}`, curVersion]
        );
      });
      return reply.send({
        ok: true,
        status: 'OPEN',
        proposalVersion: curVersion,
        teacherAgreedVersion: nextTeacherAgreed,
        studentAgreedVersion: nextStudentAgreed,
        awaitingOtherParty: true,
        originalBookingRemainsActive: true,
      });
    }

    // Both parties agreed on the exact same proposal_version -> apply atomically!
    try {
      const applied = await ctx.db.transaction(async (tx) => {
        const lockIds = [reqRow.teacher_user_id, reqRow.learner_user_id].sort();
        for (const uid of lockIds) {
          await tx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [uid]);
        }

        const lockedBooking = await tx.query('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [reqRow.booking_id]);
        if (lockedBooking.rows.length === 0 || lockedBooking.rows[0].status !== 'CONFIRMED') {
          throw Object.assign(new Error('Original booking is no longer CONFIRMED'), { statusCode: 409 });
        }

        if (reqRow.request_kind === 'CANCEL') {
          await tx.query(
            `UPDATE bookings SET status = 'CANCELLED_BY_TEACHER', cancellation_reason = $1, updated_at = NOW() WHERE id = $2`,
            [`Mutually agreed cancellation: ${reqRow.reason}`, reqRow.booking_id]
          );
          await tx.query(
            `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
             VALUES ($1,$2,'RELEASE',$3,$4,$5,$6,$7)
             ON CONFLICT (idempotency_key) DO NOTHING`,
            [
              crypto.randomUUID(),
              reqRow.learner_user_id,
              reqRow.duration_minutes,
              reqRow.booking_id,
              `Mutually agreed cancellation (${requestId.slice(0, 8)})`,
              user.id,
              `mutual-cancel-release:${reqRow.booking_id}`,
            ]
          );
          await tx.query(
            `UPDATE booking_change_requests
             SET teacher_agreed_version = $1, student_agreed_version = $2, status = 'AGREED_AND_APPLIED', resolved_at = NOW(), updated_at = NOW()
             WHERE id = $3`,
            [curVersion, curVersion, requestId]
          );
          await tx.query(
            `INSERT INTO booking_change_messages (id, change_request_id, sender_user_id, sender_role, message_text, proposal_version)
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [crypto.randomUUID(), requestId, user.id, user.role, body.message?.trim() || `Agreed to cancel (v${curVersion}). Applied.`, curVersion]
          );
          return { kind: 'CANCEL' as const, replacementBookingId: null };
        }

        // RESCHEDULE atomically — if replacement overlaps, TX rolls back completely keeping original booking CONFIRMED!
        await tx.query(
          `UPDATE bookings SET status = 'RESCHEDULED', cancellation_reason = $1, updated_at = NOW() WHERE id = $2`,
          [`Mutually agreed reschedule (v${curVersion}): ${reqRow.reason}`, reqRow.booking_id]
        );

        const replacementId = crypto.randomUUID();
        await tx.query(
          `INSERT INTO bookings (
             id, learner_user_id, booked_by_user_id, teacher_user_id, subject,
             starts_at_utc, ends_at_utc, duration_minutes, status, rescheduled_from_booking_id,
             session_expectation_notes
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'CONFIRMED',$9,$10)`,
          [
            replacementId,
            reqRow.learner_user_id,
            user.id,
            reqRow.teacher_user_id,
            reqRow.subject,
            reqRow.proposed_starts_at_utc,
            reqRow.proposed_ends_at_utc,
            reqRow.duration_minutes,
            reqRow.booking_id,
            lockedBooking.rows[0].session_expectation_notes ?? null,
          ]
        );

        await tx.query(
          `INSERT INTO classroom_sessions (booking_id, room_provider, room_id) VALUES ($1,$2,$3)`,
          [replacementId, ctx.adapters.video.providerName, `room-${replacementId.slice(0, 12)}`]
        );

        await tx.query(
          `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
           VALUES ($1,$2,'RELEASE',$3,$4,'Released for agreed reschedule',$5,$6)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [crypto.randomUUID(), reqRow.learner_user_id, reqRow.duration_minutes, reqRow.booking_id, user.id, `cr-release:${reqRow.booking_id}`]
        );
        await tx.query(
          `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
           VALUES ($1,$2,'RESERVATION',$3,$4,'Reserved for agreed reschedule',$5,$6)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [crypto.randomUUID(), reqRow.learner_user_id, -reqRow.duration_minutes, replacementId, user.id, `cr-reserve:${replacementId}`]
        );

        await tx.query(
          `UPDATE booking_change_requests
           SET teacher_agreed_version = $1, student_agreed_version = $2, status = 'AGREED_AND_APPLIED',
               applied_booking_id = $3, resolved_at = NOW(), updated_at = NOW()
           WHERE id = $4`,
          [curVersion, curVersion, replacementId, requestId]
        );
        await tx.query(
          `INSERT INTO booking_change_messages (id, change_request_id, sender_user_id, sender_role, message_text, proposal_version)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [crypto.randomUUID(), requestId, user.id, user.role, body.message?.trim() || `Agreed to reschedule (v${curVersion}). Replacement class booked.`, curVersion]
        );

        return { kind: 'RESCHEDULE' as const, replacementBookingId: replacementId };
      });

      // Cancel stale reminders for old booking and schedule fresh reminders for replacement booking
      await cancelStaleRemindersForBooking(ctx, reqRow.booking_id);
      if (applied.replacementBookingId) {
        await scheduleClassRemindersForBooking(ctx, applied.replacementBookingId);
      }

      const guardians = await getEligibleGuardians(ctx, reqRow.learner_user_id);
      await Promise.all([
        ctx.notifyUser({
          userId: reqRow.teacher_user_id,
          title: `Schedule Change Applied: ${reqRow.subject}`,
          body: `Both parties agreed to version ${curVersion}. The ${applied.kind.toLowerCase()} has been applied.`,
          deepLink: '/teacher',
        }),
        ctx.notifyUser({
          userId: reqRow.learner_user_id,
          title: `Schedule Change Applied: ${reqRow.subject}`,
          body: `Both parties agreed to version ${curVersion}. The ${applied.kind.toLowerCase()} has been applied.`,
          deepLink: '/student',
        }),
        ...guardians.map((g) =>
          ctx.notifyUser({
            userId: g.guardian_user_id,
            title: `Schedule Change Applied: ${reqRow.subject}`,
            body: `The mutually agreed ${applied.kind.toLowerCase()} for ${reqRow.subject} has been applied.`,
            deepLink: '/student',
          })
        ),
        ctx.auditLog({
          actorUserId: user.id,
          actorRole: user.role,
          action: 'BOOKING_CHANGE_AGREED_AND_APPLIED',
          entityType: 'booking_change_request',
          entityId: requestId,
          newValue: { bookingId: reqRow.booking_id, kind: applied.kind, replacementBookingId: applied.replacementBookingId, proposalVersion: curVersion },
          ipAddress: getClientIp(req),
        }),
      ]);

      return reply.send({
        ok: true,
        status: 'AGREED_AND_APPLIED',
        proposalVersion: curVersion,
        originalBookingId: reqRow.booking_id,
        replacementBookingId: applied.replacementBookingId,
      });
    } catch (err: any) {
      if (err?.code === '23P01' || String(err?.message).includes('BOOKING_OVERLAP')) {
        await ctx.db.query(
          `UPDATE booking_change_requests SET status = 'APPLY_FAILED', updated_at = NOW() WHERE id = $1`,
          [requestId]
        );
        return reply.code(409).send({
          error: 'REPLACEMENT_SLOT_CONFLICT',
          message: 'Replacement slot is no longer available. The original booking remains intact and active.',
          originalBookingPreserved: true,
        });
      }
      throw err;
    }
  });

  // Operations audited override for urgent schedule change exceptions
  app.post(
    '/api/v1/staff/change-requests/:requestId/ops-override',
    { preHandler: requirePermission(ctx, 'bookings:ops_override') },
    async (req, reply) => {
      const { requestId } = req.params as { requestId: string };
      const body = req.body as {
        resolution?: 'FORCE_CANCEL' | 'FORCE_RESCHEDULE' | 'KEEP_ORIGINAL';
        reason?: string;
        newStartsAtUtc?: string;
        newEndsAtUtc?: string;
      };
      if (!body?.resolution || !body?.reason || body.reason.trim().length < 5) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'resolution and reason (min 5 chars) required' });
      }

      const rRes = await ctx.db.query(
        `SELECT r.*, b.teacher_user_id, b.learner_user_id, b.subject, b.duration_minutes, b.status AS booking_status, b.session_expectation_notes
         FROM booking_change_requests r JOIN bookings b ON b.id = r.booking_id
         WHERE r.id = $1`,
        [requestId]
      );
      if (rRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const reqRow = rRes.rows[0];

      let appliedBookingId: string | null = null;
      try {
        await ctx.db.transaction(async (tx) => {
          if (body.resolution === 'FORCE_CANCEL' && reqRow.booking_status === 'CONFIRMED') {
            await tx.query(
              `UPDATE bookings SET status = 'CANCELLED_BY_OPS', cancellation_reason = $1, updated_at = NOW() WHERE id = $2`,
              [body.reason!.trim(), reqRow.booking_id]
            );
            await tx.query(
              `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
               VALUES ($1,$2,'RELEASE',$3,$4,$5,$6,$7)
               ON CONFLICT (idempotency_key) DO NOTHING`,
              [crypto.randomUUID(), reqRow.learner_user_id, reqRow.duration_minutes, reqRow.booking_id, `Ops override cancel: ${body.reason!.trim()}`, req.authUser!.id, `ops-override-release:${reqRow.booking_id}`]
            );
          } else if (body.resolution === 'FORCE_RESCHEDULE' && reqRow.booking_status === 'CONFIRMED') {
            const nextStart = body.newStartsAtUtc ?? reqRow.proposed_starts_at_utc;
            const nextEnd = body.newEndsAtUtc ?? reqRow.proposed_ends_at_utc;
            if (!nextStart || !nextEnd) {
              throw Object.assign(new Error('newStartsAtUtc and newEndsAtUtc required'), { statusCode: 400 });
            }
            await tx.query(
              `UPDATE bookings SET status = 'RESCHEDULED', cancellation_reason = $1, updated_at = NOW() WHERE id = $2`,
              [`Ops override reschedule: ${body.reason!.trim()}`, reqRow.booking_id]
            );
            appliedBookingId = crypto.randomUUID();
            await tx.query(
              `INSERT INTO bookings (id, learner_user_id, booked_by_user_id, teacher_user_id, subject, starts_at_utc, ends_at_utc, duration_minutes, status, rescheduled_from_booking_id, session_expectation_notes)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'CONFIRMED',$9,$10)`,
              [appliedBookingId, reqRow.learner_user_id, req.authUser!.id, reqRow.teacher_user_id, reqRow.subject, nextStart, nextEnd, reqRow.duration_minutes, reqRow.booking_id, reqRow.session_expectation_notes ?? null]
            );
            await tx.query(
              `INSERT INTO classroom_sessions (booking_id, room_provider, room_id) VALUES ($1,$2,$3)`,
              [appliedBookingId, ctx.adapters.video.providerName, `room-${appliedBookingId.slice(0, 12)}`]
            );
            await tx.query(
              `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
               VALUES ($1,$2,'RELEASE',$3,$4,'Released for Ops reschedule',$5,$6) ON CONFLICT (idempotency_key) DO NOTHING`,
              [crypto.randomUUID(), reqRow.learner_user_id, reqRow.duration_minutes, reqRow.booking_id, req.authUser!.id, `ops-resch-rel:${reqRow.booking_id}`]
            );
            await tx.query(
              `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
               VALUES ($1,$2,'RESERVATION',$3,$4,'Reserved for Ops reschedule',$5,$6) ON CONFLICT (idempotency_key) DO NOTHING`,
              [crypto.randomUUID(), reqRow.learner_user_id, -reqRow.duration_minutes, appliedBookingId, req.authUser!.id, `ops-resch-res:${appliedBookingId}`]
            );
          }

          await tx.query(
            `UPDATE booking_change_requests
             SET status = 'OPS_RESOLVED', ops_override_by = $1, ops_override_reason = $2,
                 applied_booking_id = COALESCE($3, applied_booking_id), resolved_at = NOW(), updated_at = NOW()
             WHERE id = $4`,
            [req.authUser!.id, body.reason!.trim(), appliedBookingId, requestId]
          );
        });
      } catch (err: any) {
        if (err?.code === '23P01' || String(err?.message).includes('BOOKING_OVERLAP')) {
          return reply.code(409).send({ error: 'REPLACEMENT_SLOT_CONFLICT', message: 'Replacement slot conflicts; original booking preserved', originalBookingPreserved: true });
        }
        throw err;
      }

      if (body.resolution !== 'KEEP_ORIGINAL') {
        await cancelStaleRemindersForBooking(ctx, reqRow.booking_id);
        if (appliedBookingId) {
          await scheduleClassRemindersForBooking(ctx, appliedBookingId);
        }
      }

      const opsReasonText = body.reason.trim();
      const guardians = await getEligibleGuardians(ctx, reqRow.learner_user_id);
      await Promise.all([
        ctx.notifyUser({
          userId: reqRow.teacher_user_id,
          title: `Operations Resolution: ${reqRow.subject}`,
          body: `Class Operations resolved schedule-change request (${body.resolution}): ${opsReasonText}`,
          deepLink: '/teacher',
        }),
        ctx.notifyUser({
          userId: reqRow.learner_user_id,
          title: `Operations Resolution: ${reqRow.subject}`,
          body: `Class Operations resolved schedule-change request (${body.resolution}): ${opsReasonText}`,
          deepLink: '/student',
        }),
        ...guardians.map((g) =>
          ctx.notifyUser({
            userId: g.guardian_user_id,
            title: `Operations Resolution: ${reqRow.subject}`,
            body: `Class Operations resolved schedule-change request (${body.resolution}): ${opsReasonText}`,
            deepLink: '/student',
          })
        ),
        ctx.auditLog({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          action: 'OPS_CHANGE_REQUEST_OVERRIDE',
          entityType: 'booking_change_request',
          entityId: requestId,
          reason: opsReasonText,
          newValue: { resolution: body.resolution, appliedBookingId },
          ipAddress: getClientIp(req),
        }),
      ]);

      return reply.send({ ok: true, requestId, resolution: body.resolution, appliedBookingId });
    }
  );

  // =========================================================================
  // 3. TEACHER ATTENDANCE CONFIRMATIONS, SECURE TOKEN & VOICE DTMF WEBHOOK
  // =========================================================================
  app.post('/api/v1/bookings/:id/teacher-confirm', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = req.body as { status?: 'CONFIRMED' | 'UNABLE_TO_ATTEND'; note?: string };
    const user = req.authUser!;

    if (!['CONFIRMED', 'UNABLE_TO_ATTEND'].includes(body?.status ?? '')) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'status must be CONFIRMED or UNABLE_TO_ATTEND' });
    }

    const bRes = await ctx.db.query('SELECT * FROM bookings WHERE id = $1', [id]);
    if (bRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    const booking = bRes.rows[0];
    if (user.role === 'TEACHER' && booking.teacher_user_id !== user.id) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    if (!['TEACHER', 'OPS', 'ADMIN'].includes(user.role)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    await ctx.db.query(
      `INSERT INTO booking_teacher_confirmations (booking_id, teacher_user_id, response_status, response_channel, response_note, responded_at, updated_at)
       VALUES ($1,$2,$3,'IN_APP',$4,NOW(),NOW())
       ON CONFLICT (booking_id) DO UPDATE
       SET response_status = EXCLUDED.response_status,
           response_channel = EXCLUDED.response_channel,
           response_note = EXCLUDED.response_note,
           responded_at = NOW(),
           updated_at = NOW()`,
      [id, booking.teacher_user_id, body.status, body.note?.trim() ?? null]
    );

    if (body.status === 'UNABLE_TO_ATTEND') {
      await escalateBookingToOps(ctx, id, `Teacher reported UNABLE_TO_ATTEND in app${body.note ? `: ${body.note.trim()}` : ''}`);
    }

    await ctx.auditLog({
      actorUserId: user.id,
      actorRole: user.role,
      action: `TEACHER_ATTENDANCE_${body.status}`,
      entityType: 'booking',
      entityId: id,
      reason: body.note?.trim(),
      newValue: { responseStatus: body.status, channel: 'IN_APP' },
      ipAddress: getClientIp(req),
    });

    return reply.send({ ok: true, bookingId: id, responseStatus: body.status });
  });

  // Public secure confirmation link action (from SMS/Email reminder — tracks response separately from delivery!)
  app.post('/api/v1/reminders/confirm', async (req, reply) => {
    const body = req.body as { token?: string; status?: 'CONFIRMED' | 'UNABLE_TO_ATTEND'; note?: string };
    if (!body?.token || body.token.trim().length < 16) {
      return reply.code(400).send({ error: 'INVALID_TOKEN' });
    }
    const status = body.status ?? 'CONFIRMED';
    if (!['CONFIRMED', 'UNABLE_TO_ATTEND'].includes(status)) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR' });
    }

    const tokenHash = sha256Hex(body.token.trim());
    const remRes = await ctx.db.query(
      `SELECT r.*, b.teacher_user_id FROM class_reminders r
       JOIN bookings b ON b.id = r.booking_id
       WHERE r.confirmation_token_hash = $1`,
      [tokenHash]
    );
    if (remRes.rows.length === 0) {
      return reply.code(404).send({ error: 'INVALID_OR_UNKNOWN_TOKEN' });
    }
    const rem = remRes.rows[0];
    const channel = rem.used_channel ?? rem.primary_channel;

    await ctx.db.query(
      `INSERT INTO booking_teacher_confirmations (booking_id, teacher_user_id, response_status, response_channel, response_note, responded_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,NOW(),NOW())
       ON CONFLICT (booking_id) DO UPDATE
       SET response_status = EXCLUDED.response_status,
           response_channel = EXCLUDED.response_channel,
           response_note = EXCLUDED.response_note,
           responded_at = NOW(),
           updated_at = NOW()`,
      [rem.booking_id, rem.teacher_user_id, status, channel, body.note?.trim() ?? null]
    );

    if (status === 'UNABLE_TO_ATTEND') {
      await escalateBookingToOps(ctx, rem.booking_id, `Teacher responded UNABLE_TO_ATTEND via ${channel} reminder link`);
    }

    return reply.send({
      ok: true,
      bookingId: rem.booking_id,
      deliveryStatus: rem.delivery_status,
      responseStatus: status,
      responseChannel: channel,
    });
  });

  // Signed Voice DTMF Keypad Confirmation Webhook ('1' = Confirmed, '2' = Unable to attend)
  app.post('/api/v1/webhooks/voice-dtmf', async (req, reply) => {
    const rawBody = req.rawBody ?? JSON.stringify(req.body);
    const sig = req.headers['x-sms-voice-signature'] as string | undefined;
    if (!ctx.adapters.smsVoice.verifyDtmfWebhook(rawBody, sig)) {
      return reply.code(401).send({ error: 'INVALID_WEBHOOK_SIGNATURE' });
    }

    const body = req.body as { reminderId?: string; bookingId?: string; digit?: string };
    if (!['1', '2'].includes(body?.digit ?? '')) {
      return reply.code(400).send({ error: 'INVALID_DTMF_DIGIT', message: 'Expected keypad digit 1 (Confirm) or 2 (Unable to attend)' });
    }

    let bookingId = body.bookingId;
    let teacherUserId: string | null = null;
    if (body.reminderId) {
      const rRes = await ctx.db.query(
        `SELECT r.booking_id, b.teacher_user_id FROM class_reminders r JOIN bookings b ON b.id = r.booking_id WHERE r.id = $1`,
        [body.reminderId]
      );
      if (rRes.rows.length > 0) {
        bookingId = rRes.rows[0].booking_id;
        teacherUserId = rRes.rows[0].teacher_user_id;
      }
    }
    if (!bookingId) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (!teacherUserId) {
      const bRes = await ctx.db.query('SELECT teacher_user_id FROM bookings WHERE id = $1', [bookingId]);
      if (bRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      teacherUserId = bRes.rows[0].teacher_user_id;
    }

    const responseStatus = body.digit === '1' ? 'CONFIRMED' : 'UNABLE_TO_ATTEND';
    await ctx.db.query(
      `INSERT INTO booking_teacher_confirmations (booking_id, teacher_user_id, response_status, response_channel, response_note, responded_at, updated_at)
       VALUES ($1,$2,$3,'VOICE_DTMF',$4,NOW(),NOW())
       ON CONFLICT (booking_id) DO UPDATE
       SET response_status = EXCLUDED.response_status,
           response_channel = 'VOICE_DTMF',
           response_note = EXCLUDED.response_note,
           responded_at = NOW(),
           updated_at = NOW()`,
      [bookingId, teacherUserId, responseStatus, `Voice keypad pressed ${body.digit}`]
    );

    if (responseStatus === 'UNABLE_TO_ATTEND') {
      await escalateBookingToOps(ctx, bookingId, 'Teacher pressed 2 (Unable to attend) on automated voice confirmation call');
    }

    return reply.send({ ok: true, bookingId, responseStatus, responseChannel: 'VOICE_DTMF' });
  });

  // =========================================================================
  // 4. CLASS OPERATIONS MONITOR (Lessons, Reminders, Confirmations, Urgent Changes, No-Shows)
  // =========================================================================
  app.get(
    '/api/v1/staff/ops/monitor',
    { preHandler: requirePermission(ctx, 'reminders:monitor_all') },
    async (_req, reply) => {
      const [lessons, reminders, openChangeRequests, noShows] = await Promise.all([
        ctx.db.query(
          `SELECT b.id, b.subject, b.starts_at_utc, b.ends_at_utc, b.duration_minutes, b.status,
                  b.conflict_flag, b.conflict_routed_to_ops,
                  tu.full_name AS teacher_name, tu.email AS teacher_email, tu.phone_number AS teacher_phone,
                  lu.full_name AS learner_name, lu.email AS learner_email,
                  COALESCE(btc.response_status, 'PENDING') AS teacher_confirmation_status,
                  btc.response_channel, btc.responded_at, btc.escalated_to_ops_at, btc.escalation_reason
           FROM bookings b
           JOIN users tu ON tu.id = b.teacher_user_id
           JOIN users lu ON lu.id = b.learner_user_id
           LEFT JOIN booking_teacher_confirmations btc ON btc.booking_id = b.id
           WHERE b.status = 'CONFIRMED' OR b.conflict_routed_to_ops = TRUE
           ORDER BY b.starts_at_utc ASC
           LIMIT 100`
        ),
        ctx.db.query(
          `SELECT r.id, r.booking_id, r.recipient_role, r.reminder_kind, r.scheduled_for_utc,
                  r.primary_channel, r.fallback_channel, r.used_channel, r.delivery_status,
                  r.provider_message_id, r.delivery_error, r.sent_at,
                  u.full_name AS recipient_name, b.subject
           FROM class_reminders r
           JOIN users u ON u.id = r.recipient_user_id
           JOIN bookings b ON b.id = r.booking_id
           ORDER BY r.scheduled_for_utc DESC
           LIMIT 150`
        ),
        ctx.db.query(
          `SELECT cr.*, b.subject, b.starts_at_utc AS booking_starts_at_utc,
                  tu.full_name AS teacher_name, lu.full_name AS learner_name
           FROM booking_change_requests cr
           JOIN bookings b ON b.id = cr.booking_id
           JOIN users tu ON tu.id = b.teacher_user_id
           JOIN users lu ON lu.id = b.learner_user_id
           WHERE cr.status IN ('OPEN', 'APPLY_FAILED')
           ORDER BY cr.created_at DESC
           LIMIT 50`
        ),
        ctx.db.query(
          `SELECT b.id, b.subject, b.starts_at_utc, b.status, b.cancellation_reason,
                  tu.full_name AS teacher_name, lu.full_name AS learner_name
           FROM bookings b
           JOIN users tu ON tu.id = b.teacher_user_id
           JOIN users lu ON lu.id = b.learner_user_id
           WHERE b.status IN ('NO_SHOW_LEARNER', 'NO_SHOW_TEACHER')
           ORDER BY b.updated_at DESC
           LIMIT 50`
        ),
      ]);

      return reply.send({
        lessons: lessons.rows,
        reminders: reminders.rows,
        openChangeRequests: openChangeRequests.rows,
        noShows: noShows.rows,
      });
    }
  );

  // =========================================================================
  // 5. ACTIVE TEACHER UNIFIED CALENDAR (Day/Week/Month/Agenda) & TODAY SUMMARY
  // =========================================================================
  app.get('/api/v1/teacher/calendar', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const user = req.authUser!;
    if (!['TEACHER', 'OPS', 'ADMIN'].includes(user.role)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const q = req.query as {
      teacherId?: string;
      from?: string;
      to?: string;
      viewerTimeZone?: string;
    };
    const teacherId = user.role === 'TEACHER' ? user.id : q.teacherId ?? user.id;
    const zone = q.viewerTimeZone && isValidIanaTimeZone(q.viewerTimeZone) ? q.viewerTimeZone : user.ianaTimeZone;
    const fromIso = q.from ?? new Date(Date.now() - 7 * 86400_000).toISOString();
    const toIso = q.to ?? new Date(Date.now() + 30 * 86400_000).toISOString();

    const [rulesRes, overridesRes, bookingsRes, changeReqRes, hwRes] = await Promise.all([
      ctx.db.query(
        'SELECT id, day_of_week, start_local_time, end_local_time, iana_time_zone, slot_duration_minutes, buffer_minutes FROM teacher_availability_rules WHERE teacher_user_id = $1 AND is_active = TRUE',
        [teacherId]
      ),
      ctx.db.query(
        'SELECT id, kind, starts_at_utc, ends_at_utc, reason FROM teacher_availability_exceptions WHERE teacher_user_id = $1 ORDER BY starts_at_utc ASC',
        [teacherId]
      ),
      ctx.db.query(
        `SELECT b.*, lu.full_name AS learner_name,
                COALESCE(btc.response_status, 'PENDING') AS teacher_confirmation_status,
                cs.ended_for_everyone_at
         FROM bookings b
         JOIN users lu ON lu.id = b.learner_user_id
         LEFT JOIN booking_teacher_confirmations btc ON btc.booking_id = b.id
         LEFT JOIN classroom_sessions cs ON cs.booking_id = b.id
         WHERE b.teacher_user_id = $1
         ORDER BY b.starts_at_utc ASC`,
        [teacherId]
      ),
      ctx.db.query(
        `SELECT COUNT(*)::int AS c
         FROM booking_change_requests cr
         JOIN bookings b ON b.id = cr.booking_id
         WHERE b.teacher_user_id = $1 AND cr.status = 'OPEN'`,
        [teacherId]
      ),
      ctx.db.query(
        `SELECT COUNT(*)::int AS c
         FROM assignments
         WHERE teacher_user_id = $1 AND status = 'SUBMITTED'`,
        [teacherId]
      ),
    ]);

    const { policies } = await ctx.getPolicies();
    const confirmedBookings = bookingsRes.rows
      .filter((b) => b.status === 'CONFIRMED')
      .map((b) => ({
        startsAtUtc: new Date(b.starts_at_utc).toISOString(),
        endsAtUtc: new Date(b.ends_at_utc).toISOString(),
      }));

    const availableSlots = generateBookableSlots({
      rules: rulesRes.rows.map((r) => ({
        id: r.id,
        dayOfWeek: r.day_of_week,
        startLocalTime: r.start_local_time,
        endLocalTime: r.end_local_time,
        ianaTimeZone: r.iana_time_zone,
        slotDurationMinutes: r.slot_duration_minutes,
        bufferMinutes: r.buffer_minutes ?? 0,
      })),
      exceptions: overridesRes.rows.map((o) => ({
        id: o.id,
        kind: o.kind,
        startsAtUtc: new Date(o.starts_at_utc).toISOString(),
        endsAtUtc: new Date(o.ends_at_utc).toISOString(),
        reason: o.reason ?? undefined,
      })),
      existingBookings: confirmedBookings,
      rangeStartUtcIso: fromIso,
      rangeEndUtcIso: toIso,
      leadTimeMinutes: 0,
      ambiguousPolicy: policies.dstAmbiguousPolicy,
    });

    const calendarEvents: Array<Record<string, unknown>> = [];

    for (const s of availableSlots) {
      calendarEvents.push({
        id: `avail:${s.startsAtUtc}`,
        kind: 'AVAILABLE',
        title: 'Available Slot',
        startsAtUtc: s.startsAtUtc,
        endsAtUtc: s.endsAtUtc,
        viewerDisplay: formatSessionForTimeZone(s.startsAtUtc, s.endsAtUtc, zone),
      });
    }

    for (const o of overridesRes.rows) {
      if (o.kind === 'BLOCK') {
        const sIso = new Date(o.starts_at_utc).toISOString();
        const eIso = new Date(o.ends_at_utc).toISOString();
        calendarEvents.push({
          id: `block:${o.id}`,
          kind: 'BLOCKED',
          title: o.reason || 'Blocked / Leave',
          startsAtUtc: sIso,
          endsAtUtc: eIso,
          viewerDisplay: formatSessionForTimeZone(sIso, eIso, zone),
        });
      }
    }

    const nowMs = Date.now();
    const todayDateKey = formatSessionForTimeZone(new Date(nowMs).toISOString(), new Date(nowMs + 60_000).toISOString(), zone).localDate;

    let todayClassesCount = 0;
    let nextClass: any = null;
    let pendingConfirmationsCount = 0;

    for (const b of bookingsRes.rows) {
      const sIso = new Date(b.starts_at_utc).toISOString();
      const eIso = new Date(b.ends_at_utc).toISOString();
      const disp = formatSessionForTimeZone(sIso, eIso, zone);
      const cancelElig = evaluateTeacherCancelEligibility({
        startsAtUtcIso: sIso,
        nowMs,
        cutoffHours: policies.teacherDirectCancelCutoffHours ?? 48,
      });

      const kind =
        b.status === 'CONFIRMED'
          ? 'BOOKED'
          : b.status === 'COMPLETED'
            ? 'COMPLETED'
            : 'CANCELLED';

      const eventObj = {
        id: b.id,
        bookingId: b.id,
        kind,
        status: b.status,
        title: `${b.subject} — ${b.learner_name}`,
        subject: b.subject,
        learnerName: b.learner_name,
        sessionExpectationNotes: b.session_expectation_notes ?? null,
        startsAtUtc: sIso,
        endsAtUtc: eIso,
        durationMinutes: b.duration_minutes,
        teacherConfirmationStatus: b.teacher_confirmation_status,
        canCancelDirectly: cancelElig.canCancelDirectly,
        cancelCutoffAtUtc: cancelElig.cutoffAtUtcIso,
        canJoinLive: b.status === 'CONFIRMED' && !b.ended_for_everyone_at,
        viewerDisplay: disp,
      };
      calendarEvents.push(eventObj);

      if (b.status === 'CONFIRMED') {
        if (disp.localDate === todayDateKey) todayClassesCount++;
        if (Date.parse(eIso) >= nowMs && !nextClass) {
          nextClass = eventObj;
        }
        if (Date.parse(sIso) >= nowMs && b.teacher_confirmation_status === 'PENDING') {
          pendingConfirmationsCount++;
        }
      }
    }

    calendarEvents.sort((a, b) => Date.parse(String(a.startsAtUtc)) - Date.parse(String(b.startsAtUtc)));

    return reply.send({
      viewerTimeZone: zone,
      summary: {
        todayClassesCount,
        nextClass,
        pendingConfirmationsCount,
        pendingChangeRequestsCount: Number(changeReqRes.rows[0]?.c ?? 0),
        homeworkToReviewCount: Number(hwRes.rows[0]?.c ?? 0),
      },
      events: calendarEvents,
    });
  });
}
