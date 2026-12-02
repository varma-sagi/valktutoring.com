import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { sha256Hex } from '@tutoring/db';
import { requireAuth, requirePermission, requireRoles } from '../auth.js';
import { getClientIp, type AppContext } from '../context.js';
import { computeBalanceFromLedger, type LedgerEntryType } from '@tutoring/shared';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatHoursLabel(minutes: number): string {
  const absHrs = Math.abs(minutes) / 60;
  const hrsStr = Number.isInteger(absHrs) ? `${absHrs}` : absHrs.toFixed(1);
  const sign = minutes >= 0 ? '+' : '−';
  return `${sign}${hrsStr}h (${minutes >= 0 ? '+' : ''}${minutes} min)`;
}

export function registerOperationsAndAdminRoutes(app: FastifyInstance, ctx: AppContext) {
  // 1. Operations Dashboard Queues Summary
  app.get(
    '/api/v1/staff/queues/summary',
    {
      preHandler: requireRoles(ctx, [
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
      ]),
    },
    async (_req, reply) => {
      const [
        screening,
        interviews,
        contracts,
        matching,
        bookingExceptions,
        pendingPayments,
        pendingHoursApprovals,
        discrepancies,
        failedMedia,
        pendingAssessments,
        trainingInProgress,
        openChangeRequests,
        unconfirmedUpcoming,
      ] = await Promise.all([
        ctx.db.query(`SELECT COUNT(*)::int AS c FROM teacher_applications WHERE stage IN ('SUBMITTED','SCREENING','ASSESSMENT')`),
        ctx.db.query(`SELECT COUNT(*)::int AS c FROM teacher_applications WHERE stage IN ('INTERVIEW_ROUND_1','INTERVIEW_ROUND_2','DEMO_LESSON','FINAL_REVIEW')`),
        ctx.db.query(`SELECT COUNT(*)::int AS c FROM teacher_applications WHERE stage IN ('CONTRACT_PENDING','CONTRACT_SIGNED')`),
        ctx.db.query(`SELECT COUNT(*)::int AS c FROM course_requests WHERE status IN ('SUBMITTED','MATCHING')`),
        ctx.db.query(`SELECT COUNT(*)::int AS c FROM bookings WHERE (conflict_flag = TRUE OR conflict_routed_to_ops = TRUE) AND status = 'CONFIRMED'`),
        ctx.db.query(`SELECT COUNT(*)::int AS c FROM payment_orders WHERE status = 'PENDING'`),
        ctx.db.query(`SELECT COUNT(*)::int AS c FROM hours_adjustment_requests WHERE status = 'PENDING_APPROVAL' AND expires_at > NOW()`),
        ctx.db.query(`SELECT COUNT(*)::int AS c FROM payment_orders WHERE status = 'DISCREPANCY'`),
        ctx.db.query(`SELECT COUNT(*)::int AS c FROM classroom_sessions WHERE recording_status = 'FAILED' OR transcript_status = 'FAILED'`),
        ctx.db.query(`SELECT COUNT(*)::int AS c FROM recruitment_assessments WHERE status IN ('ASSIGNED','SUBMITTED')`),
        ctx.db.query(`SELECT COUNT(*)::int AS c FROM users WHERE role = 'TEACHER' AND teacher_lifecycle_status = 'SELECTED_TRAINING'`),
        ctx.db.query(`SELECT COUNT(*)::int AS c FROM booking_change_requests WHERE status IN ('OPEN','APPLY_FAILED')`),
        ctx.db.query(
          `SELECT COUNT(*)::int AS c FROM bookings b
           LEFT JOIN booking_teacher_confirmations btc ON btc.booking_id = b.id
           WHERE b.status = 'CONFIRMED' AND b.starts_at_utc > NOW() AND COALESCE(btc.response_status, 'PENDING') <> 'CONFIRMED'`
        ),
      ]);

      return reply.send({
        queues: {
          screening: screening.rows[0].c,
          interviews: interviews.rows[0].c,
          contracts: contracts.rows[0].c,
          courseMatching: matching.rows[0].c,
          bookingExceptions: bookingExceptions.rows[0].c,
          pendingPayments: pendingPayments.rows[0].c,
          pendingHoursApprovals: pendingHoursApprovals.rows[0].c,
          paymentDiscrepancies: discrepancies.rows[0].c,
          failedMediaJobs: failedMedia.rows[0].c,
          pendingAssessments: pendingAssessments.rows[0].c,
          trainingInProgress: trainingInProgress.rows[0].c,
          openChangeRequests: openChangeRequests.rows[0].c,
          unconfirmedUpcoming: unconfirmedUpcoming.rows[0].c,
        },
      });
    }
  );

  // List Booking Exceptions & Conflicts
  app.get(
    '/api/v1/staff/bookings/exceptions',
    { preHandler: requirePermission(ctx, 'bookings:manage_all') },
    async (_req, reply) => {
      const res = await ctx.db.query(
        `SELECT b.*, lu.full_name AS learner_name, tu.full_name AS teacher_name
         FROM bookings b
         JOIN users lu ON lu.id = b.learner_user_id
         JOIN users tu ON tu.id = b.teacher_user_id
         WHERE b.conflict_flag = TRUE OR b.conflict_routed_to_ops = TRUE
         ORDER BY b.starts_at_utc ASC`
      );
      return reply.send({ exceptions: res.rows });
    }
  );

  // Operations: Assign Substitute Teacher to Booking (Mandatory reason + audit + notify)
  app.post(
    '/api/v1/staff/bookings/:bookingId/substitute',
    { preHandler: requirePermission(ctx, 'bookings:substitute_teacher') },
    async (req, reply) => {
      const { bookingId } = req.params as { bookingId: string };
      const body = req.body as { substituteTeacherId?: string; reason?: string };
      if (!body?.substituteTeacherId || !body?.reason || body.reason.trim().length < 5) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'substituteTeacherId and reason (min 5 chars) required' });
      }
      const existing = await ctx.db.query('SELECT * FROM bookings WHERE id = $1', [bookingId]);
      if (existing.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const oldBooking = existing.rows[0];

      await ctx.db.query(
        `UPDATE bookings
         SET teacher_user_id = $1, conflict_flag = FALSE, conflict_routed_to_ops = FALSE, updated_at = NOW()
         WHERE id = $2`,
        [body.substituteTeacherId, bookingId]
      );

      await Promise.all([
        ctx.auditLog({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          action: 'BOOKING_SUBSTITUTE_TEACHER_ASSIGNED',
          entityType: 'booking',
          entityId: bookingId,
          reason: body.reason,
          oldValue: { teacherUserId: oldBooking.teacher_user_id },
          newValue: { teacherUserId: body.substituteTeacherId },
          ipAddress: getClientIp(req),
        }),
        ctx.notifyUser({
          userId: oldBooking.learner_user_id,
          title: 'Substitute Teacher Assigned',
          body: `Operations has assigned a vetted substitute teacher for your ${oldBooking.subject} class. Reason: ${body.reason}`,
          deepLink: `/classroom/${bookingId}`,
        }),
        ctx.notifyUser({
          userId: body.substituteTeacherId,
          title: 'Assigned as Substitute Teacher',
          body: `You have been assigned to teach a ${oldBooking.subject} session.`,
          deepLink: `/classroom/${bookingId}`,
        }),
      ]);

      return reply.send({ ok: true, bookingId, substituteTeacherId: body.substituteTeacherId });
    }
  );

  // Finance: List Learners with Live Tutoring Hour Balances (for manual adjustment dropdown)
  app.get(
    '/api/v1/staff/learners',
    { preHandler: requirePermission(ctx, 'finance:adjust_hours') },
    async (_req, reply) => {
      const [usersRes, ledgerRes] = await Promise.all([
        ctx.db.query<{
          id: string;
          full_name: string;
          email: string;
          iana_time_zone: string;
          is_active: boolean;
          created_at: string;
        }>(
          `SELECT id, full_name, email, iana_time_zone, is_active, created_at
           FROM users
           WHERE role = 'STUDENT'
           ORDER BY full_name ASC`
        ),
        ctx.db.query<{ learner_user_id: string; entry_type: LedgerEntryType; minutes_delta: number }>(
          `SELECT learner_user_id, entry_type, minutes_delta FROM hours_ledger`
        ),
      ]);

      const ledgerByLearner = new Map<string, Array<{ entryType: LedgerEntryType; minutesDelta: number }>>();
      for (const row of ledgerRes.rows) {
        const list = ledgerByLearner.get(row.learner_user_id) ?? [];
        list.push({ entryType: row.entry_type, minutesDelta: row.minutes_delta });
        ledgerByLearner.set(row.learner_user_id, list);
      }

      const learners = usersRes.rows.map((u) => {
        const bal = computeBalanceFromLedger(u.id, ledgerByLearner.get(u.id) ?? []);
        return {
          id: u.id,
          fullName: u.full_name,
          email: u.email,
          ianaTimeZone: u.iana_time_zone,
          status: u.is_active ? 'ACTIVE' : 'INACTIVE',
          availableMinutes: bal.availableMinutes,
          reservedMinutes: bal.reservedMinutes,
          usedMinutes: bal.usedMinutes,
        };
      });

      return reply.send({ learners });
    }
  );

  // Direct bypass disabled: EVERY manual hours adjustment requires Manager email approval (including Admin)
  app.post(
    '/api/v1/staff/ledger/adjust',
    { preHandler: requirePermission(ctx, 'finance:adjust_hours') },
    async (_req, reply) => {
      return reply.code(403).send({
        error: 'MANAGER_APPROVAL_REQUIRED',
        message:
          'Direct manual hour adjustments are disabled. Submit a request via POST /api/v1/staff/hours-requests so the Manager can approve it by email.',
      });
    }
  );

  async function resolveManagerApprovalEmail(): Promise<string> {
    const { policies } = await ctx.getPolicies();
    const fromPolicy = typeof policies.hoursApprovalManagerEmail === 'string' ? policies.hoursApprovalManagerEmail.trim() : '';
    return fromPolicy || ctx.adapters.config.hoursApprovalManagerEmail || 'manager@valktutoring.com';
  }

  // Finance/Admin: List Hours Adjustment Approval Requests + Configured Manager Email
  app.get(
    '/api/v1/staff/hours-requests',
    { preHandler: requirePermission(ctx, 'finance:adjust_hours') },
    async (_req, reply) => {
      const [managerEmail, res] = await Promise.all([
        resolveManagerApprovalEmail(),
        ctx.db.query(
          `SELECT r.id, r.learner_user_id, r.requested_by_user_id, r.requested_by_role,
                  r.minutes_delta, r.reason, r.manager_email, r.status, r.expires_at,
                  r.decided_by_email, r.decision_note, r.decided_at, r.ledger_entry_id,
                  r.email_message_id, r.email_delivery_status, r.created_at,
                  lu.full_name AS learner_name, lu.email AS learner_email,
                  ru.full_name AS requested_by_name, ru.email AS requested_by_email
           FROM hours_adjustment_requests r
           JOIN users lu ON lu.id = r.learner_user_id
           JOIN users ru ON ru.id = r.requested_by_user_id
           ORDER BY
             CASE WHEN r.status = 'PENDING_APPROVAL' THEN 0 ELSE 1 END,
             r.created_at DESC
           LIMIT 100`
        ),
      ]);
      return reply.send({
        managerEmail,
        emailProvider: ctx.adapters.email.providerName,
        requests: res.rows,
      });
    }
  );

  // Admin/Finance: Update Manager Approval Email in Platform Policies (Audited)
  app.put(
    '/api/v1/staff/hours-requests/manager-email',
    { preHandler: requirePermission(ctx, 'finance:adjust_hours') },
    async (req, reply) => {
      const body = req.body as { managerEmail?: string };
      const nextEmail = body?.managerEmail?.trim().toLowerCase() ?? '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Please enter a valid manager email address.' });
      }
      const current = await ctx.getPolicies();
      const nextPolicies = { ...current.policies, hoursApprovalManagerEmail: nextEmail };
      await ctx.db.query(
        `INSERT INTO platform_policies (id, policies_json, margin_assumptions_json, updated_by, updated_at)
         VALUES (1, $1::jsonb, $2::jsonb, $3, NOW())
         ON CONFLICT (id) DO UPDATE
         SET policies_json = EXCLUDED.policies_json, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [JSON.stringify(nextPolicies), JSON.stringify(current.marginAssumptions), req.authUser!.id]
      );
      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'HOURS_APPROVAL_MANAGER_EMAIL_UPDATED',
        entityType: 'platform_policies',
        entityId: '1',
        oldValue: { hoursApprovalManagerEmail: current.policies.hoursApprovalManagerEmail ?? null },
        newValue: { hoursApprovalManagerEmail: nextEmail },
        ipAddress: getClientIp(req),
      });
      return reply.send({ ok: true, managerEmail: nextEmail });
    }
  );

  // Finance/Admin: Request Manual Hours Adjustment -> Emails Manager Signed Approve/Reject Links
  app.post(
    '/api/v1/staff/hours-requests',
    { preHandler: requirePermission(ctx, 'finance:adjust_hours') },
    async (req, reply) => {
      const body = req.body as {
        learnerId?: string;
        minutesDelta?: number;
        reason?: string;
        managerEmail?: string;
      };
      if (
        !body?.learnerId ||
        !Number.isInteger(body?.minutesDelta) ||
        body.minutesDelta === 0 ||
        !body?.reason ||
        body.reason.trim().length < 5
      ) {
        return reply.code(400).send({
          error: 'VALIDATION_ERROR',
          message: 'learnerId, non-zero integer minutesDelta, and reason (min 5 chars) are required',
        });
      }

      const learnerRes = await ctx.db.query<{ id: string; full_name: string; email: string }>(
        `SELECT id, full_name, email FROM users WHERE id = $1 AND role = 'STUDENT'`,
        [body.learnerId]
      );
      if (learnerRes.rows.length === 0) {
        return reply.code(404).send({ error: 'LEARNER_NOT_FOUND', message: 'Selected learner account was not found' });
      }
      const learner = learnerRes.rows[0];

      const defaultMgr = await resolveManagerApprovalEmail();
      const targetManagerEmail = body.managerEmail?.trim() ? body.managerEmail.trim().toLowerCase() : defaultMgr;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetManagerEmail)) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Valid managerEmail is required' });
      }

      const ledgerRows = await ctx.db.query<{ entry_type: LedgerEntryType; minutes_delta: number }>(
        'SELECT entry_type, minutes_delta FROM hours_ledger WHERE learner_user_id = $1',
        [learner.id]
      );
      const currentBal = computeBalanceFromLedger(
        learner.id,
        ledgerRows.rows.map((r) => ({ entryType: r.entry_type, minutesDelta: r.minutes_delta }))
      );

      const minutesDelta = body.minutesDelta!;
      const requestId = crypto.randomUUID();
      const rawToken = crypto.randomBytes(32).toString('base64url');
      const tokenHash = sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + 72 * 3600 * 1000).toISOString();
      const baseWeb = ctx.adapters.config.publicWebUrl.replace(/\/$/, '');
      const approveUrl = `${baseWeb}/approvals/hours?token=${encodeURIComponent(rawToken)}&action=approve`;
      const rejectUrl = `${baseWeb}/approvals/hours?token=${encodeURIComponent(rawToken)}&action=reject`;
      const deltaLabel = formatHoursLabel(minutesDelta);

      const subject = `[VALK Approval Required] ${deltaLabel} tutoring hours for ${learner.full_name}`;
      const textBody = [
        `VALK Tutoring — Manager Hours Approval Request`,
        ``,
        `Student: ${learner.full_name} (${learner.email})`,
        `Current Available Balance: ${currentBal.availableHoursDisplay} (${currentBal.availableMinutes} min)`,
        `Requested Adjustment: ${deltaLabel}`,
        `Projected Balance After Approval: ${((currentBal.availableMinutes + minutesDelta) / 60).toFixed(1)}h (${currentBal.availableMinutes + minutesDelta} min)`,
        `Requested By: ${req.authUser!.fullName} (${req.authUser!.role} · ${req.authUser!.email})`,
        `Reason: ${body.reason.trim()}`,
        ``,
        `Approve this request:`,
        approveUrl,
        ``,
        `Reject this request:`,
        rejectUrl,
        ``,
        `This approval link expires in 72 hours (${expiresAt}).`,
      ].join('\n');

      const htmlBody = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 580px; margin: 0 auto; color: #202124;">
          <div style="background: #1a73e8; color: #ffffff; padding: 18px 24px; border-radius: 12px 12px 0 0;">
            <h2 style="margin: 0; font-size: 18px;">VALK — Hours Adjustment Approval Required</h2>
          </div>
          <div style="border: 1px solid #dadce0; border-top: none; border-radius: 0 0 12px 12px; padding: 24px; background: #ffffff;">
            <p style="margin-top: 0; font-size: 14px; color: #3c4043;">
              A staff member has requested a manual tutoring hours adjustment that requires Manager approval before hours are credited.
            </p>
            <table style="width: 100%; border-collapse: collapse; font-size: 13px; margin: 16px 0;">
              <tr><td style="padding: 8px 0; color: #5f6368;">Student</td><td style="padding: 8px 0; font-weight: 600;">${escapeHtml(learner.full_name)} (${escapeHtml(learner.email)})</td></tr>
              <tr><td style="padding: 8px 0; color: #5f6368;">Requested Change</td><td style="padding: 8px 0; font-weight: 700; color: #1a73e8;">${escapeHtml(deltaLabel)}</td></tr>
              <tr><td style="padding: 8px 0; color: #5f6368;">Current Balance</td><td style="padding: 8px 0;">${escapeHtml(currentBal.availableHoursDisplay)} (${currentBal.availableMinutes} min)</td></tr>
              <tr><td style="padding: 8px 0; color: #5f6368;">Requested By</td><td style="padding: 8px 0;">${escapeHtml(req.authUser!.fullName)} (${escapeHtml(req.authUser!.role)})</td></tr>
              <tr><td style="padding: 8px 0; color: #5f6368;">Reason</td><td style="padding: 8px 0;">${escapeHtml(body.reason.trim())}</td></tr>
            </table>
            <div style="margin: 24px 0 12px;">
              <a href="${approveUrl}" style="display: inline-block; background: #1e8e3e; color: #ffffff; text-decoration: none; font-weight: 600; padding: 12px 22px; border-radius: 999px; margin-right: 10px;">Approve &amp; Credit Hours</a>
              <a href="${rejectUrl}" style="display: inline-block; background: #d93025; color: #ffffff; text-decoration: none; font-weight: 600; padding: 12px 22px; border-radius: 999px;">Reject Request</a>
            </div>
            <p style="font-size: 11px; color: #5f6368; margin-bottom: 0;">
              Link valid until ${escapeHtml(expiresAt)}. Single-use and immutably audited.
            </p>
          </div>
        </div>
      `;

      let emailMessageId: string | null = null;
      let emailDeliveryStatus = 'SENT';
      let emailError: string | null = null;
      let emailIsMock = true;

      try {
        const sent = await ctx.adapters.email.sendEmail({
          to: targetManagerEmail,
          subject,
          text: textBody,
          html: htmlBody,
        });
        emailMessageId = sent.messageId;
        emailIsMock = sent.isMock;
        emailDeliveryStatus = sent.isMock
          ? 'MOCK_SENT'
          : ctx.adapters.email.providerName === 'SMTP'
            ? 'SENT_VIA_SMTP'
            : 'SENT_VIA_SES';
      } catch (err: any) {
        emailDeliveryStatus = 'DELIVERY_FAILED';
        emailError = err?.message ?? 'Email delivery failed';
      }

      await ctx.db.query(
        `INSERT INTO hours_adjustment_requests (
           id, learner_user_id, requested_by_user_id, requested_by_role,
           minutes_delta, reason, manager_email, status, approval_token_hash,
           expires_at, email_message_id, email_delivery_status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING_APPROVAL',$8,$9,$10,$11)`,
        [
          requestId,
          learner.id,
          req.authUser!.id,
          req.authUser!.role,
          body.minutesDelta,
          body.reason.trim(),
          targetManagerEmail,
          tokenHash,
          expiresAt,
          emailMessageId,
          emailDeliveryStatus,
        ]
      );

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'HOURS_ADJUSTMENT_REQUESTED',
        entityType: 'hours_adjustment_request',
        entityId: requestId,
        reason: body.reason.trim(),
        newValue: {
          learnerId: learner.id,
          minutesDelta: body.minutesDelta,
          managerEmail: targetManagerEmail,
          emailDeliveryStatus,
        },
        ipAddress: getClientIp(req),
      });

      return reply.code(201).send({
        requestId,
        status: 'PENDING_APPROVAL',
        managerEmail: targetManagerEmail,
        expiresAt,
        emailDeliveryStatus,
        emailError,
        emailProvider: ctx.adapters.email.providerName,
        ...(emailIsMock ? { devApprovalUrl: approveUrl, devRejectUrl: rejectUrl } : {}),
      });
    }
  );

  // Manager Email Link: Read-Only Preview (safe against email security link scanners!)
  app.get('/api/v1/approvals/hours/preview', async (req, reply) => {
    const { token } = req.query as { token?: string };
    if (!token || token.trim().length < 16) {
      return reply.code(400).send({ error: 'INVALID_TOKEN', message: 'Approval token is missing or invalid.' });
    }
    const tokenHash = sha256Hex(token.trim());
    const res = await ctx.db.query(
      `SELECT r.id, r.learner_user_id, r.requested_by_role, r.minutes_delta, r.reason,
              r.manager_email, r.status, r.expires_at, r.decided_at, r.decision_note, r.created_at,
              lu.full_name AS learner_name, lu.email AS learner_email,
              ru.full_name AS requested_by_name, ru.email AS requested_by_email
       FROM hours_adjustment_requests r
       JOIN users lu ON lu.id = r.learner_user_id
       JOIN users ru ON ru.id = r.requested_by_user_id
       WHERE r.approval_token_hash = $1`,
      [tokenHash]
    );
    if (res.rows.length === 0) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Approval request was not found or link is invalid.' });
    }
    const row = res.rows[0];
    const isExpired = row.status === 'PENDING_APPROVAL' && Date.parse(row.expires_at) <= Date.now();
    const ledgerRows = await ctx.db.query<{ entry_type: LedgerEntryType; minutes_delta: number }>(
      'SELECT entry_type, minutes_delta FROM hours_ledger WHERE learner_user_id = $1',
      [row.learner_user_id]
    );
    const currentBal = computeBalanceFromLedger(
      row.learner_user_id,
      ledgerRows.rows.map((r) => ({ entryType: r.entry_type, minutesDelta: r.minutes_delta }))
    );

    return reply.send({
      request: {
        id: row.id,
        learnerId: row.learner_user_id,
        learnerName: row.learner_name,
        learnerEmail: row.learner_email,
        requestedByName: row.requested_by_name,
        requestedByEmail: row.requested_by_email,
        requestedByRole: row.requested_by_role,
        minutesDelta: row.minutes_delta,
        reason: row.reason,
        managerEmail: row.manager_email,
        status: isExpired ? 'EXPIRED' : row.status,
        expiresAt: row.expires_at,
        decidedAt: row.decided_at,
        decisionNote: row.decision_note,
        createdAt: row.created_at,
        currentAvailableMinutes: currentBal.availableMinutes,
        projectedAvailableMinutes: currentBal.availableMinutes + row.minutes_delta,
      },
    });
  });

  // Manager Email Link: Finalize Approval or Rejection (Single-Use, Atomic, Idempotent)
  app.post('/api/v1/approvals/hours/decide', async (req, reply) => {
    const body = req.body as { token?: string; decision?: 'APPROVE' | 'REJECT'; note?: string };
    if (!body?.token || !['APPROVE', 'REJECT'].includes(body?.decision ?? '')) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Valid token and decision (APPROVE or REJECT) are required.' });
    }

    const tokenHash = sha256Hex(body.token.trim());
    const decisionNote = body.note?.trim() || null;

    const txResult = await ctx.db.transaction(async (tx) => {
      const rRes = await tx.query(
        'SELECT * FROM hours_adjustment_requests WHERE approval_token_hash = $1 FOR UPDATE',
        [tokenHash]
      );
      if (rRes.rows.length === 0) return { notFound: true as const };
      const reqRow = rRes.rows[0];

      if (reqRow.status !== 'PENDING_APPROVAL') {
        return { alreadyDecided: true as const, currentStatus: reqRow.status as string };
      }
      if (Date.parse(reqRow.expires_at) <= Date.now()) {
        await tx.query(`UPDATE hours_adjustment_requests SET status = 'EXPIRED' WHERE id = $1`, [reqRow.id]);
        return { expired: true as const };
      }

      if (body.decision === 'REJECT') {
        await tx.query(
          `UPDATE hours_adjustment_requests
           SET status = 'REJECTED', decided_by_email = $1, decision_note = $2, decided_at = NOW()
           WHERE id = $3`,
          [reqRow.manager_email, decisionNote, reqRow.id]
        );
        return { ok: true as const, decision: 'REJECTED' as const, reqRow };
      }

      // APPROVE -> Credit hours atomically & idempotently
      const beforeRows = await tx.query<{ entry_type: LedgerEntryType; minutes_delta: number }>(
        'SELECT entry_type, minutes_delta FROM hours_ledger WHERE learner_user_id = $1',
        [reqRow.learner_user_id]
      );
      const before = computeBalanceFromLedger(
        reqRow.learner_user_id,
        beforeRows.rows.map((r) => ({ entryType: r.entry_type, minutesDelta: r.minutes_delta }))
      );

      const entryId = crypto.randomUUID();
      await tx.query(
        `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, reason, actor_user_id, idempotency_key)
         VALUES ($1, $2, 'ADJUSTMENT', $3, $4, $5, $6)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          entryId,
          reqRow.learner_user_id,
          reqRow.minutes_delta,
          `Manager-approved (${reqRow.manager_email}): ${reqRow.reason}${decisionNote ? ` — Note: ${decisionNote}` : ''}`,
          reqRow.requested_by_user_id,
          `hours-approval:${reqRow.id}`,
        ]
      );

      await tx.query(
        `UPDATE hours_adjustment_requests
         SET status = 'APPROVED', decided_by_email = $1, decision_note = $2, decided_at = NOW(), ledger_entry_id = $3
         WHERE id = $4`,
        [reqRow.manager_email, decisionNote, entryId, reqRow.id]
      );

      const afterRows = await tx.query<{ entry_type: LedgerEntryType; minutes_delta: number }>(
        'SELECT entry_type, minutes_delta FROM hours_ledger WHERE learner_user_id = $1',
        [reqRow.learner_user_id]
      );
      const after = computeBalanceFromLedger(
        reqRow.learner_user_id,
        afterRows.rows.map((r) => ({ entryType: r.entry_type, minutesDelta: r.minutes_delta }))
      );

      return { ok: true as const, decision: 'APPROVED' as const, reqRow, entryId, before, after };
    });

    if ('notFound' in txResult) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Invalid approval token.' });
    }
    if ('expired' in txResult) {
      return reply.code(410).send({ error: 'EXPIRED', message: 'This approval link has expired.' });
    }
    if ('alreadyDecided' in txResult) {
      return reply.code(409).send({
        error: 'ALREADY_DECIDED',
        message: `This request has already been ${(txResult.currentStatus ?? 'decided').toLowerCase()}.`,
      });
    }

    const reqRow = txResult.reqRow;
    const tasks: Array<Promise<unknown>> = [
      ctx.auditLog({
        actorUserId: reqRow.requested_by_user_id,
        actorRole: 'MANAGER_EMAIL_APPROVAL',
        action: txResult.decision === 'APPROVED' ? 'HOURS_ADJUSTMENT_APPROVED' : 'HOURS_ADJUSTMENT_REJECTED',
        entityType: 'hours_adjustment_request',
        entityId: reqRow.id,
        reason: decisionNote ?? reqRow.reason,
        oldValue:
          txResult.decision === 'APPROVED'
            ? { status: 'PENDING_APPROVAL', availableMinutes: txResult.before.availableMinutes }
            : { status: 'PENDING_APPROVAL' },
        newValue:
          txResult.decision === 'APPROVED'
            ? {
                status: 'APPROVED',
                approvedByEmail: reqRow.manager_email,
                availableMinutes: txResult.after.availableMinutes,
                minutesDelta: reqRow.minutes_delta,
                ledgerEntryId: txResult.entryId,
              }
            : { status: 'REJECTED', rejectedByEmail: reqRow.manager_email },
        ipAddress: getClientIp(req),
      }),
      ctx.notifyUser({
        userId: reqRow.requested_by_user_id,
        title: `Hours Request ${txResult.decision === 'APPROVED' ? 'Approved' : 'Rejected'} by Manager`,
        body: `Manager (${reqRow.manager_email}) ${txResult.decision.toLowerCase()} your request for ${formatHoursLabel(reqRow.minutes_delta)}.${decisionNote ? ` Note: ${decisionNote}` : ''}`,
        deepLink: '/staff',
      }),
    ];

    if (txResult.decision === 'APPROVED') {
      tasks.push(
        ctx.notifyUser({
          userId: reqRow.learner_user_id,
          title: 'Tutoring Hours Balance Updated',
          body: `${formatHoursLabel(reqRow.minutes_delta)} was approved and applied to your tutoring balance. Reason: ${reqRow.reason}`,
          deepLink: '/student',
        })
      );
    }

    await Promise.all(tasks);

    return reply.send({
      ok: true,
      requestId: reqRow.id,
      status: txResult.decision,
      ...(txResult.decision === 'APPROVED'
        ? { before: txResult.before, after: txResult.after, ledgerEntryId: txResult.entryId }
        : {}),
    });
  });

  // Finance: Payment Orders, Manual Confirmation (pre-gateway) & Refunds
  app.get(
    '/api/v1/staff/payments',
    { preHandler: requirePermission(ctx, 'finance:reconcile_payments') },
    async (req, reply) => {
      const { status } = req.query as { status?: string };
      const params: unknown[] = [];
      let where = '';
      if (status) {
        params.push(status);
        where = 'WHERE po.status = $1';
      }
      const res = await ctx.db.query(
        `SELECT po.*,
                u.full_name AS learner_name,
                u.email AS learner_email,
                pu.full_name AS purchaser_name,
                pu.email AS purchaser_email,
                tp.name AS package_name
         FROM payment_orders po
         JOIN users u ON u.id = po.learner_user_id
         LEFT JOIN users pu ON pu.id = po.purchaser_user_id
         LEFT JOIN tutoring_packages tp ON tp.id = po.package_id
         ${where}
         ORDER BY
           CASE WHEN po.status = 'PENDING' THEN 0 WHEN po.status = 'DISCREPANCY' THEN 1 ELSE 2 END,
           po.created_at DESC
         LIMIT 200`,
        params
      );
      return reply.send({ orders: res.rows });
    }
  );

  app.post(
    '/api/v1/staff/payments/:orderId/confirm-manual',
    { preHandler: requirePermission(ctx, 'finance:reconcile_payments') },
    async (req, reply) => {
      const { orderId } = req.params as { orderId: string };
      const body = req.body as { reason?: string; paymentReference?: string };
      const trimmedReason = body?.reason?.trim() ?? '';
      const trimmedRef = body?.paymentReference?.trim() ?? '';
      if (trimmedReason.length < 5) {
        return reply.code(400).send({
          error: 'REASON_REQUIRED',
          message: 'Please provide an audit reason / verification note (at least 5 characters).',
        });
      }

      const txResult = await ctx.db.transaction(async (tx) => {
        const oRes = await tx.query('SELECT * FROM payment_orders WHERE id = $1 FOR UPDATE', [orderId]);
        if (oRes.rows.length === 0) {
          return { notFound: true as const };
        }
        const order = oRes.rows[0];
        if (order.status === 'PAID' || order.status === 'REFUNDED') {
          return { alreadySettled: true as const, currentStatus: order.status as string };
        }

        const receiptNumber =
          order.receipt_number ?? `RCP-${new Date().getUTCFullYear()}-${order.id.slice(0, 8).toUpperCase()}`;
        const terms = (order.terms_snapshot_json ?? {}) as Record<string, unknown>;
        const expiryDays = Number(terms.expiryDays ?? 365);
        const expiresAt = new Date(Date.now() + expiryDays * 24 * 3600 * 1000).toISOString();
        const manualIntentId = `manual:${order.id}`;

        await tx.query(
          `UPDATE payment_orders
           SET status = 'PAID',
               provider_payment_intent_id = COALESCE(provider_payment_intent_id, $1),
               receipt_number = $2,
               paid_at = NOW(),
               discrepancy_note = NULL
           WHERE id = $3`,
          [manualIntentId, receiptNumber, order.id]
        );

        const refSuffix = trimmedRef ? ` [Ref: ${trimmedRef}]` : '';
        await tx.query(
          `INSERT INTO hours_ledger (
             id, learner_user_id, entry_type, minutes_delta, payment_order_id,
             expires_at, reason, actor_user_id, idempotency_key
           ) VALUES ($1, $2, 'PURCHASE', $3, $4, $5, $6, $7, $8)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            crypto.randomUUID(),
            order.learner_user_id,
            order.minutes_granted,
            order.id,
            expiresAt,
            `Manually confirmed ${String(terms.packageName ?? 'Tutoring Package')} (${receiptNumber})${refSuffix}: ${trimmedReason}`,
            req.authUser!.id,
            `purchase-order:${order.id}`,
          ]
        );

        const afterRows = await tx.query<{ entry_type: LedgerEntryType; minutes_delta: number }>(
          'SELECT entry_type, minutes_delta FROM hours_ledger WHERE learner_user_id = $1',
          [order.learner_user_id]
        );
        const balance = computeBalanceFromLedger(
          order.learner_user_id,
          afterRows.rows.map((r) => ({ entryType: r.entry_type, minutesDelta: r.minutes_delta }))
        );

        return {
          ok: true as const,
          order,
          previousStatus: order.status as string,
          receiptNumber,
          packageName: String(terms.packageName ?? 'Tutoring Package'),
          balance,
        };
      });

      if ('notFound' in txResult) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Payment order not found' });
      }
      if ('alreadySettled' in txResult) {
        return reply.code(409).send({
          error: 'ALREADY_SETTLED',
          message: `Order is already ${txResult.currentStatus} and cannot be confirmed again.`,
        });
      }

      const notifications: Array<Promise<unknown>> = [
        ctx.auditLog({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          action: 'PAYMENT_MANUALLY_CONFIRMED',
          entityType: 'payment_order',
          entityId: orderId,
          reason: trimmedReason,
          oldValue: { status: txResult.previousStatus },
          newValue: {
            status: 'PAID',
            receiptNumber: txResult.receiptNumber,
            minutesGranted: txResult.order.minutes_granted,
            paymentReference: trimmedRef || null,
          },
          ipAddress: getClientIp(req),
        }),
        ctx.notifyUser({
          userId: txResult.order.learner_user_id,
          title: 'Tutoring Hours Credited',
          body: `Your ${txResult.packageName} order (${txResult.receiptNumber}) was confirmed and ${txResult.order.minutes_granted} minutes have been added to your balance.`,
          deepLink: '/student',
        }),
      ];

      if (txResult.order.purchaser_user_id && txResult.order.purchaser_user_id !== txResult.order.learner_user_id) {
        notifications.push(
          ctx.notifyUser({
            userId: txResult.order.purchaser_user_id,
            title: 'Package Purchase Confirmed',
            body: `Order ${txResult.receiptNumber} (${txResult.packageName}) was confirmed and ${txResult.order.minutes_granted} minutes were credited.`,
            deepLink: '/student',
          })
        );
      }

      await Promise.all(notifications);

      return reply.send({
        ok: true,
        orderId,
        receiptNumber: txResult.receiptNumber,
        minutesGranted: txResult.order.minutes_granted,
        balance: txResult.balance,
      });
    }
  );

  app.post(
    '/api/v1/staff/payments/:orderId/refund',
    { preHandler: requirePermission(ctx, 'finance:refund') },
    async (req, reply) => {
      const { orderId } = req.params as { orderId: string };
      const body = req.body as { reason?: string };
      if (!body?.reason || body.reason.trim().length < 5) {
        return reply.code(400).send({ error: 'REASON_REQUIRED' });
      }
      const oRes = await ctx.db.query('SELECT * FROM payment_orders WHERE id = $1', [orderId]);
      if (oRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const order = oRes.rows[0];
      if (order.status !== 'PAID') {
        return reply.code(409).send({ error: 'NOT_REFUNDABLE', message: 'Only PAID orders can be refunded' });
      }

      const refund = await ctx.adapters.payments.issueRefund(
        order.provider_payment_intent_id ?? order.id,
        order.amount_minor + order.tax_minor,
        body.reason
      );

      await ctx.db.transaction(async (tx) => {
        await tx.query(`UPDATE payment_orders SET status = 'REFUNDED' WHERE id = $1`, [orderId]);
        await tx.query(
          `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, payment_order_id, reason, actor_user_id, idempotency_key)
           VALUES ($1, $2, 'REFUND', $3, $4, $5, $6, $7) ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            crypto.randomUUID(),
            order.learner_user_id,
            -order.minutes_granted,
            orderId,
            `Refunded order ${order.receipt_number ?? orderId}: ${body.reason}`,
            req.authUser!.id,
            `refund-order:${orderId}`,
          ]
        );
      });

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'PAYMENT_REFUNDED',
        entityType: 'payment_order',
        entityId: orderId,
        reason: body.reason,
        oldValue: { status: 'PAID' },
        newValue: { status: 'REFUNDED', providerRefundId: refund.providerRefundId },
        ipAddress: getClientIp(req),
      });

      return reply.send({ ok: true, refund });
    }
  );

  // Finance: Teacher Compensation Accruals + CSV Export
  app.get(
    '/api/v1/staff/compensation',
    { preHandler: requirePermission(ctx, 'finance:manage_compensation') },
    async (_req, reply) => {
      const res = await ctx.db.query(
        `SELECT tca.*, u.full_name AS teacher_name, u.email AS teacher_email, b.subject, b.starts_at_utc
         FROM teacher_compensation_accruals tca
         JOIN users u ON u.id = tca.teacher_user_id
         JOIN bookings b ON b.id = tca.booking_id
         ORDER BY tca.created_at DESC`
      );
      return reply.send({ accruals: res.rows });
    }
  );

  app.get(
    '/api/v1/staff/compensation/export.csv',
    { preHandler: requirePermission(ctx, 'finance:manage_compensation') },
    async (_req, reply) => {
      const res = await ctx.db.query(
        `SELECT tca.id, u.full_name, u.email, b.subject, tca.minutes_credited,
                tca.rate_minor_per_hour, tca.amount_minor, tca.currency, tca.status, tca.created_at
         FROM teacher_compensation_accruals tca
         JOIN users u ON u.id = tca.teacher_user_id
         JOIN bookings b ON b.id = tca.booking_id
         ORDER BY tca.created_at DESC`
      );
      const header = 'accrual_id,teacher_name,teacher_email,subject,minutes_credited,rate_minor_per_hour,amount_minor,currency,status,created_at';
      const rows = res.rows.map((r) =>
        [
          r.id,
          `"${String(r.full_name).replace(/"/g, '""')}"`,
          r.email,
          `"${String(r.subject).replace(/"/g, '""')}"`,
          r.minutes_credited,
          r.rate_minor_per_hour,
          r.amount_minor,
          r.currency,
          r.status,
          new Date(r.created_at).toISOString(),
        ].join(',')
      );
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', 'attachment; filename="teacher-compensation-accruals.csv"');
      return reply.send([header, ...rows].join('\n'));
    }
  );

  // Operations: Failed Recording / Transcript Jobs Queue & Authorized Retry
  app.get(
    '/api/v1/staff/media/failed',
    { preHandler: requirePermission(ctx, 'media:retry_jobs') },
    async (_req, reply) => {
      const res = await ctx.db.query(
        `SELECT cs.*, b.subject, b.starts_at_utc, lu.full_name AS learner_name, tu.full_name AS teacher_name
         FROM classroom_sessions cs
         JOIN bookings b ON b.id = cs.booking_id
         JOIN users lu ON lu.id = b.learner_user_id
         JOIN users tu ON tu.id = b.teacher_user_id
         WHERE cs.recording_status = 'FAILED' OR cs.transcript_status = 'FAILED'
         ORDER BY cs.updated_at DESC`
      );
      return reply.send({ failedSessions: res.rows });
    }
  );

  app.post(
    '/api/v1/staff/sessions/:bookingId/retry-media',
    { preHandler: requirePermission(ctx, 'media:retry_jobs') },
    async (req, reply) => {
      const { bookingId } = req.params as { bookingId: string };
      await ctx.db.query(
        `UPDATE classroom_sessions SET transcript_status = 'PROCESSING', transcript_error = NULL, updated_at = NOW() WHERE booking_id = $1`,
        [bookingId]
      );
      const jobId = await ctx.enqueueJob({
        jobType: 'TRANSCRIBE_RECORDING',
        payload: { bookingId, retryBy: req.authUser!.id },
      });
      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'MEDIA_TRANSCRIPT_RETRY_QUEUED',
        entityType: 'classroom_session',
        entityId: bookingId,
        newValue: { jobId },
        ipAddress: getClientIp(req),
      });
      return reply.send({ ok: true, jobId });
    }
  );

  // Admin: Platform Policies, Catalog, Audit Logs, Retention & User Account Data Export
  app.get(
    '/api/v1/admin/policies',
    { preHandler: requireRoles(ctx, ['OPS', 'FINANCE', 'LEGAL', 'ADMIN']) },
    async (_req, reply) => {
      const data = await ctx.getPolicies();
      return reply.send(data);
    }
  );

  app.put(
    '/api/v1/admin/policies',
    { preHandler: requirePermission(ctx, 'admin:manage_policies') },
    async (req, reply) => {
      const body = req.body as { policies?: Record<string, unknown>; marginAssumptions?: Record<string, unknown> };
      const current = await ctx.getPolicies();
      const nextPolicies = { ...current.policies, ...(body.policies ?? {}) };
      const nextMargin = { ...current.marginAssumptions, ...(body.marginAssumptions ?? {}) };

      await ctx.db.query(
        `INSERT INTO platform_policies (id, policies_json, margin_assumptions_json, updated_by, updated_at)
         VALUES (1, $1::jsonb, $2::jsonb, $3, NOW())
         ON CONFLICT (id) DO UPDATE
         SET policies_json = EXCLUDED.policies_json,
             margin_assumptions_json = EXCLUDED.margin_assumptions_json,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()`,
        [JSON.stringify(nextPolicies), JSON.stringify(nextMargin), req.authUser!.id]
      );

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'PLATFORM_POLICIES_UPDATED',
        entityType: 'platform_policies',
        entityId: '1',
        oldValue: current,
        newValue: { policies: nextPolicies, marginAssumptions: nextMargin },
        ipAddress: getClientIp(req),
      });

      return reply.send({ policies: nextPolicies, marginAssumptions: nextMargin });
    }
  );

  app.get(
    '/api/v1/admin/audit-logs',
    { preHandler: requirePermission(ctx, 'admin:view_audit_logs') },
    async (_req, reply) => {
      const res = await ctx.db.query(
        `SELECT al.*, u.full_name AS actor_name
         FROM audit_logs al LEFT JOIN users u ON u.id = al.actor_user_id
         ORDER BY al.created_at DESC LIMIT 200`
      );
      return reply.send({ logs: res.rows });
    }
  );

  // Admin: User Role & Access Management
  app.get(
    '/api/v1/admin/users',
    { preHandler: requirePermission(ctx, 'admin:manage_roles') },
    async (_req, reply) => {
      const res = await ctx.db.query(
        `SELECT id, email, full_name, role, teacher_lifecycle_status, iana_time_zone,
                phone_number, mfa_enabled, is_active, email_verified_at, created_at
         FROM users
         ORDER BY role ASC, full_name ASC
         LIMIT 300`
      );
      return reply.send({ users: res.rows });
    }
  );

  app.patch(
    '/api/v1/admin/users/:userId/role',
    { preHandler: requirePermission(ctx, 'admin:manage_roles') },
    async (req, reply) => {
      const { userId } = req.params as { userId: string };
      const body = req.body as { role?: string; isActive?: boolean; reason?: string };
      const validRoles = [
        'STUDENT', 'GUARDIAN', 'TEACHER', 'OPS', 'INTERVIEWER', 'LEGAL', 'FINANCE', 'ADMIN',
        'RECRUITER', 'ASSESSOR', 'SELECTION_APPROVER', 'TRAINING_COORDINATOR', 'ONBOARDING_STAFF',
      ];
      if (body?.role && !validRoles.includes(body.role)) {
        return reply.code(400).send({ error: 'INVALID_ROLE' });
      }
      const existing = await ctx.db.query('SELECT id, role, is_active FROM users WHERE id = $1', [userId]);
      if (existing.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });

      await ctx.db.query(
        `UPDATE users
         SET role = COALESCE($1, role),
             is_active = COALESCE($2, is_active),
             updated_at = NOW()
         WHERE id = $3`,
        [body?.role ?? null, body?.isActive ?? null, userId]
      );

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'ADMIN_USER_ROLE_UPDATED',
        entityType: 'user',
        entityId: userId,
        reason: body?.reason?.trim(),
        oldValue: existing.rows[0],
        newValue: { role: body?.role ?? existing.rows[0].role, isActive: body?.isActive ?? existing.rows[0].is_active },
        ipAddress: getClientIp(req),
      });

      return reply.send({ ok: true, userId });
    }
  );

  // Admin: Catalog (Subjects, Curricula, Grades, Languages) Management
  app.get(
    '/api/v1/admin/catalog',
    { preHandler: requirePermission(ctx, 'admin:manage_catalog') },
    async (_req, reply) => {
      const res = await ctx.db.query('SELECT * FROM catalog_items ORDER BY category ASC, name ASC');
      return reply.send({ items: res.rows });
    }
  );

  app.post(
    '/api/v1/admin/catalog',
    { preHandler: requirePermission(ctx, 'admin:manage_catalog') },
    async (req, reply) => {
      const body = req.body as {
        category?: 'SUBJECT' | 'CURRICULUM' | 'GRADE' | 'LANGUAGE';
        kind?: 'SUBJECT' | 'CURRICULUM' | 'GRADE' | 'LANGUAGE';
        name?: string;
      };
      const category = body?.category ?? body?.kind;
      if (!['SUBJECT', 'CURRICULUM', 'GRADE', 'LANGUAGE'].includes(category ?? '') || !body?.name?.trim()) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'category and name are required' });
      }
      const id = crypto.randomUUID();
      await ctx.db.query(
        `INSERT INTO catalog_items (id, category, name, is_active) VALUES ($1,$2,$3,TRUE)
         ON CONFLICT (category, name) DO UPDATE SET is_active = TRUE`,
        [id, category, body.name.trim()]
      );
      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'ADMIN_CATALOG_ITEM_CREATED',
        entityType: 'catalog_item',
        entityId: id,
        newValue: { category, name: body.name.trim() },
        ipAddress: getClientIp(req),
      });
      return reply.code(201).send({ id, category, name: body.name.trim() });
    }
  );

  // Notifications inbox
  app.get('/api/v1/notifications', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const res = await ctx.db.query(
      'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50',
      [req.authUser!.id]
    );
    return reply.send({ notifications: res.rows });
  });

  // Account Self-Service Data Export (Privacy / GDPR / PIPEDA / DPDP readiness)
  app.get('/api/v1/account/export', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const uid = req.authUser!.id;
    const [user, bookings, ledger, notes, consents] = await Promise.all([
      ctx.db.query('SELECT id, email, full_name, role, iana_time_zone, created_at FROM users WHERE id = $1', [uid]),
      ctx.db.query('SELECT * FROM bookings WHERE learner_user_id = $1 OR teacher_user_id = $1', [uid]),
      ctx.db.query('SELECT * FROM hours_ledger WHERE learner_user_id = $1', [uid]),
      ctx.db.query('SELECT * FROM personal_notes WHERE owner_user_id = $1', [uid]),
      ctx.db.query('SELECT * FROM consent_history WHERE user_id = $1', [uid]),
    ]);
    return reply.send({
      exportedAt: new Date().toISOString(),
      user: user.rows[0],
      bookings: bookings.rows,
      hoursLedger: ledger.rows,
      personalNotes: notes.rows,
      consentHistory: consents.rows,
    });
  });

  // Health & Readiness endpoints for AWS ECS ALB target groups
  app.get('/health', async (_req, reply) => {
    return reply.send({ status: 'ok', service: 'valk-api', timestamp: new Date().toISOString() });
  });

  app.get('/ready', async (_req, reply) => {
    try {
      await ctx.db.query('SELECT 1');
      return reply.send({
        status: 'ready',
        db: 'connected',
        providers: {
          payments: ctx.adapters.payments.providerName,
          esign: ctx.adapters.esign.providerName,
          video: ctx.adapters.video.providerName,
          storage: ctx.adapters.storage.providerName,
          email: ctx.adapters.email.providerName,
          drm: ctx.adapters.drm.providerName,
        },
      });
    } catch (err) {
      return reply.code(503).send({ status: 'degraded', error: String(err) });
    }
  });
}
