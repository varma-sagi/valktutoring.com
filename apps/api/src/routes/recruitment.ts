import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { sha256Hex } from '@tutoring/db';
import {
  calculateMarginProjection,
  eoiDraftSchema,
  hasPermission,
  interviewScorecardSchema,
  marginReviewSchema,
  validateStageTransition,
  type RecruitmentStage,
} from '@tutoring/shared';
import { requirePermission, requireRoles } from '../auth.js';
import { getClientIp, type AppContext } from '../context.js';

const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);
const MAX_DOC_SIZE_BYTES = 10 * 1024 * 1024; // 10MB

export function registerRecruitmentRoutes(app: FastifyInstance, ctx: AppContext) {
  // 1. Public EOI: Create draft or submit directly
  app.post('/api/v1/public/teacher-eoi', async (req, reply) => {
    const parsed = eoiDraftSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const id = crypto.randomUUID();
    const statusToken = crypto.randomBytes(20).toString('base64url');
    const stage: RecruitmentStage = d.submitNow ? 'SUBMITTED' : 'DRAFT';

    await ctx.db.query(
      `INSERT INTO teacher_applications (
         id, status_token, applicant_email, full_name, phone, country, city, iana_time_zone,
         subjects_json, grade_levels_json, curricula_json, languages_json, qualifications,
         years_experience, teaching_approach, expected_rate_minor_per_hour, currency,
         preferred_schedule, references_json, stage, submitted_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13,$14,$15,$16,$17,$18,$19::jsonb,$20,$21)`,
      [
        id,
        statusToken,
        d.applicantEmail.toLowerCase(),
        d.fullName,
        d.phone ?? null,
        d.country ?? null,
        d.city ?? null,
        d.ianaTimeZone,
        JSON.stringify(d.subjects),
        JSON.stringify(d.gradeLevels),
        JSON.stringify(d.curricula),
        JSON.stringify(d.languages),
        d.qualifications,
        d.yearsExperience,
        d.teachingApproach,
        d.expectedRateMinorPerHour,
        d.currency,
        d.preferredSchedule,
        JSON.stringify(d.references),
        stage,
        d.submitNow ? new Date().toISOString() : null,
      ]
    );

    if (d.submitNow) {
      await ctx.db.query(
        `INSERT INTO application_transitions (id, application_id, from_stage, to_stage, reason)
         VALUES ($1, $2, 'DRAFT', 'SUBMITTED', 'Applicant submitted Expression of Interest')`,
        [crypto.randomUUID(), id]
      );
    }

    return reply.code(201).send({
      id,
      statusToken,
      stage,
      statusPageUrl: `${ctx.adapters.config.publicWebUrl}/apply/status/${statusToken}`,
    });
  });

  // Update draft or submit existing draft
  app.put('/api/v1/public/teacher-eoi/:statusToken', async (req, reply) => {
    const { statusToken } = req.params as { statusToken: string };
    const existing = await ctx.db.query('SELECT * FROM teacher_applications WHERE status_token = $1', [
      statusToken,
    ]);
    if (existing.rows.length === 0) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Application not found' });
    }
    const appRow = existing.rows[0];
    if (appRow.stage !== 'DRAFT' && !appRow.clarification_requested_note) {
      return reply.code(409).send({
        error: 'APPLICATION_LOCKED',
        message: 'Only Draft applications or those with pending clarification requests can be edited',
      });
    }

    const parsed = eoiDraftSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const nextStage: RecruitmentStage =
      appRow.stage === 'DRAFT' && d.submitNow ? 'SUBMITTED' : appRow.stage;

    await ctx.db.query(
      `UPDATE teacher_applications
       SET full_name=$1, phone=$2, country=$3, city=$4, iana_time_zone=$5,
           subjects_json=$6::jsonb, grade_levels_json=$7::jsonb, curricula_json=$8::jsonb,
           languages_json=$9::jsonb, qualifications=$10, years_experience=$11,
           teaching_approach=$12, expected_rate_minor_per_hour=$13, currency=$14,
           preferred_schedule=$15, references_json=$16::jsonb, stage=$17,
           submitted_at = COALESCE(submitted_at, $18),
           clarification_requested_note = NULL,
           updated_at = NOW()
       WHERE id = $19`,
      [
        d.fullName,
        d.phone ?? null,
        d.country ?? null,
        d.city ?? null,
        d.ianaTimeZone,
        JSON.stringify(d.subjects),
        JSON.stringify(d.gradeLevels),
        JSON.stringify(d.curricula),
        JSON.stringify(d.languages),
        d.qualifications,
        d.yearsExperience,
        d.teachingApproach,
        d.expectedRateMinorPerHour,
        d.currency,
        d.preferredSchedule,
        JSON.stringify(d.references),
        nextStage,
        d.submitNow ? new Date().toISOString() : null,
        appRow.id,
      ]
    );

    if (appRow.stage === 'DRAFT' && nextStage === 'SUBMITTED') {
      await ctx.db.query(
        `INSERT INTO application_transitions (id, application_id, from_stage, to_stage, reason)
         VALUES ($1, $2, 'DRAFT', 'SUBMITTED', 'Applicant submitted draft EOI')`,
        [crypto.randomUUID(), appRow.id]
      );
    }

    return reply.send({ id: appRow.id, statusToken, stage: nextStage });
  });

  // Upload validated private supporting document for EOI
  app.post('/api/v1/public/teacher-eoi/:statusToken/documents', async (req, reply) => {
    const { statusToken } = req.params as { statusToken: string };
    const existing = await ctx.db.query('SELECT id FROM teacher_applications WHERE status_token = $1', [
      statusToken,
    ]);
    if (existing.rows.length === 0) {
      return reply.code(404).send({ error: 'NOT_FOUND' });
    }
    const body = req.body as { fileName?: string; mimeType?: string; contentBase64?: string };
    if (!body?.fileName || !body?.mimeType || !body?.contentBase64) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'fileName, mimeType, and contentBase64 are required' });
    }
    if (!ALLOWED_DOC_MIMES.has(body.mimeType)) {
      return reply.code(400).send({ error: 'INVALID_FILE_TYPE', message: 'Allowed types: PDF, PNG, JPEG, DOCX' });
    }
    const content = Buffer.from(body.contentBase64, 'base64');
    if (content.byteLength === 0 || content.byteLength > MAX_DOC_SIZE_BYTES) {
      return reply.code(400).send({ error: 'INVALID_FILE_SIZE', message: 'File must be between 1B and 10MB' });
    }

    const stored = await ctx.adapters.storage.putPrivateObject({
      prefix: `applications/${existing.rows[0].id}`,
      fileName: body.fileName,
      mimeType: body.mimeType,
      content,
    });
    const docId = crypto.randomUUID();
    await ctx.db.query(
      `INSERT INTO application_documents (id, application_id, file_name, mime_type, size_bytes, storage_key, sha256_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [docId, existing.rows[0].id, body.fileName, body.mimeType, stored.sizeBytes, stored.storageKey, stored.sha256]
    );
    return reply.code(201).send({
      id: docId,
      fileName: body.fileName,
      mimeType: body.mimeType,
      sizeBytes: stored.sizeBytes,
    });
  });

  // Public Applicant Status Page (strictly omits internal evaluations, scorecards, margin data)
  app.get('/api/v1/public/teacher-eoi/:statusToken', async (req, reply) => {
    const { statusToken } = req.params as { statusToken: string };
    const res = await ctx.db.query(
      `SELECT id, full_name, applicant_email, iana_time_zone, subjects_json, grade_levels_json,
              curricula_json, languages_json, stage, clarification_requested_note,
              submitted_at, stage_entered_at, updated_at
       FROM teacher_applications WHERE status_token = $1`,
      [statusToken]
    );
    if (res.rows.length === 0) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Application not found' });
    }
    const appRow = res.rows[0];
    const interviews = await ctx.db.query(
      `SELECT round_number, scheduled_starts_at_utc, scheduled_ends_at_utc, status
       FROM interview_assignments WHERE application_id = $1 ORDER BY round_number`,
      [appRow.id]
    );
    const docs = await ctx.db.query(
      `SELECT id, file_name, mime_type, size_bytes, uploaded_at
       FROM application_documents WHERE application_id = $1`,
      [appRow.id]
    );
    return reply.send({
      application: appRow,
      interviews: interviews.rows,
      documents: docs.rows,
    });
  });

  // 2. Staff Recruitment Queue
  app.get(
    '/api/v1/staff/applications',
    { preHandler: requirePermission(ctx, 'eoi:read_all') },
    async (req, reply) => {
      const { stage, search } = req.query as { stage?: string; search?: string };
      const canViewFinance = hasPermission(req.authUser!.role, 'eoi:view_financial_margin');

      const params: unknown[] = [];
      let where = 'WHERE 1=1';
      if (stage) {
        params.push(stage);
        where += ` AND a.stage = $${params.length}`;
      }
      if (search) {
        params.push(`%${search.toLowerCase()}%`);
        where += ` AND (LOWER(a.full_name) LIKE $${params.length} OR LOWER(a.applicant_email) LIKE $${params.length})`;
      }

      const res = await ctx.db.query(
        `SELECT a.*, u.full_name AS owner_name
         FROM teacher_applications a
         LEFT JOIN users u ON u.id = a.owner_user_id
         ${where}
         ORDER BY a.updated_at DESC`,
        params
      );

      const items = res.rows.map((r) => {
        const agingHours = Math.round((Date.now() - Date.parse(r.stage_entered_at)) / 3600_000);
        const rowCopy: Record<string, unknown> = {
          ...r,
          agingHours,
        };
        if (!canViewFinance) {
          delete rowCopy.expected_rate_minor_per_hour;
        }
        return rowCopy;
      });

      return reply.send({ applications: items });
    }
  );

  // Staff Application Detail (respects financial visibility)
  app.get(
    '/api/v1/staff/applications/:id',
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
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const user = req.authUser!;

      if (user.role === 'INTERVIEWER') {
        const assigned = await ctx.db.query(
          'SELECT 1 FROM interview_assignments WHERE application_id = $1 AND interviewer_user_id = $2',
          [id, user.id]
        );
        if (assigned.rows.length === 0) {
          return reply.code(403).send({
            error: 'FORBIDDEN',
            message: 'Interviewers can only view candidates assigned to them',
          });
        }
      } else if (user.role === 'ASSESSOR') {
        const assigned = await ctx.db.query(
          'SELECT 1 FROM recruitment_assessments WHERE application_id = $1 AND (assessor_user_id = $2 OR assessor_user_id IS NULL)',
          [id, user.id]
        );
        if (assigned.rows.length === 0) {
          return reply.code(403).send({
            error: 'FORBIDDEN',
            message: 'Assessors can only view candidates assigned to them',
          });
        }
      }

      const appRes = await ctx.db.query('SELECT * FROM teacher_applications WHERE id = $1', [id]);
      if (appRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });

      const application = { ...appRes.rows[0] };
      const canViewFinance = hasPermission(user.role, 'eoi:view_financial_margin');
      if (!canViewFinance) {
        delete application.expected_rate_minor_per_hour;
      }

      const [transitions, interviews, scorecards, docs, contracts, assessments] = await Promise.all([
        ctx.db.query(
          `SELECT t.*, u.full_name AS actor_name FROM application_transitions t
           LEFT JOIN users u ON u.id = t.actor_user_id
           WHERE t.application_id = $1 ORDER BY t.created_at ASC`,
          [id]
        ),
        ctx.db.query(
          `SELECT ia.*, u.full_name AS interviewer_name FROM interview_assignments ia
           JOIN users u ON u.id = ia.interviewer_user_id
           WHERE ia.application_id = $1 ORDER BY ia.round_number ASC`,
          [id]
        ),
        ctx.db.query(
          `SELECT sc.*, u.full_name AS interviewer_name FROM interview_scorecards sc
           JOIN users u ON u.id = sc.interviewer_user_id
           WHERE sc.application_id = $1 ORDER BY sc.round_number ASC, sc.created_at ASC`,
          [id]
        ),
        ctx.db.query('SELECT id, file_name, mime_type, size_bytes, uploaded_at FROM application_documents WHERE application_id = $1', [id]),
        ctx.db.query('SELECT * FROM teacher_contracts WHERE application_id = $1 ORDER BY created_at DESC', [id]),
        ctx.db.query(
          `SELECT ra.*, u.full_name AS assessor_name FROM recruitment_assessments ra
           LEFT JOIN users u ON u.id = ra.assessor_user_id
           WHERE ra.application_id = $1 ORDER BY ra.created_at ASC`,
          [id]
        ),
      ]);

      let marginReviews: any[] = [];
      if (canViewFinance) {
        const mRes = await ctx.db.query(
          `SELECT mr.*, u.full_name AS reviewer_name FROM margin_reviews mr
           JOIN users u ON u.id = mr.reviewer_user_id
           WHERE mr.application_id = $1 ORDER BY mr.created_at DESC`,
          [id]
        );
        marginReviews = mRes.rows;
      }

      return reply.send({
        application,
        transitions: transitions.rows,
        interviews: interviews.rows,
        scorecards: scorecards.rows,
        assessments: assessments.rows,
        documents: docs.rows,
        contracts: contracts.rows,
        marginReviews: canViewFinance ? marginReviews : undefined,
      });
    }
  );

  // Assign owner / deadline / request clarification
  app.patch(
    '/api/v1/staff/applications/:id/owner',
    { preHandler: requirePermission(ctx, 'eoi:screen') },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as { ownerUserId?: string; dueAt?: string; clarificationNote?: string };
      await ctx.db.query(
        `UPDATE teacher_applications
         SET owner_user_id = COALESCE($1, owner_user_id),
             due_at = COALESCE($2, due_at),
             clarification_requested_note = COALESCE($3, clarification_requested_note),
             updated_at = NOW()
         WHERE id = $4`,
        [body.ownerUserId ?? null, body.dueAt ?? null, body.clarificationNote ?? null, id]
      );
      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'APPLICATION_OWNER_OR_CLARIFICATION_UPDATED',
        entityType: 'teacher_application',
        entityId: id,
        newValue: body,
        ipAddress: getClientIp(req),
      });
      return reply.send({ ok: true });
    }
  );

  // Sequential Workflow Gate Transition
  app.post(
    '/api/v1/staff/applications/:id/transition',
    { preHandler: requireRoles(ctx, ['OPS', 'RECRUITER', 'SELECTION_APPROVER', 'LEGAL', 'FINANCE', 'ADMIN']) },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as {
        targetStage: RecruitmentStage;
        reason?: string;
        overrideGate?: boolean;
      };
      if (!body?.targetStage) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'targetStage is required' });
      }

      const appRes = await ctx.db.query('SELECT * FROM teacher_applications WHERE id = $1', [id]);
      if (appRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const appRow = appRes.rows[0];

      const { policies } = await ctx.getPolicies();
      const approvedRoundsRes = await ctx.db.query<{ round_number: number }>(
        `SELECT round_number FROM interview_assignments
         WHERE application_id = $1 AND status = 'APPROVED'`,
        [id]
      );
      const approvedRounds = approvedRoundsRes.rows.map((r) => r.round_number);

      const signedContractRes = await ctx.db.query(
        `SELECT 1 FROM teacher_contracts WHERE application_id = $1 AND status = 'SIGNED'`,
        [id]
      );
      const contractSigned = signedContractRes.rows.length > 0;

      const overrideAuthorized =
        Boolean(body.overrideGate) && hasPermission(req.authUser!.role, 'eoi:override_gate');

      const check = validateStageTransition({
        currentStage: appRow.stage,
        targetStage: body.targetStage,
        requiredInterviewRounds: policies.requiredInterviewRounds,
        approvedRounds,
        marginApproved: Boolean(appRow.margin_approved),
        contractSigned,
        legalApproved: Boolean(appRow.legal_approved),
        overrideAuthorized,
        overrideReason: body.reason,
      });

      if (!check.allowed) {
        return reply.code(409).send({ error: 'GATE_BLOCKED', message: check.reason });
      }

      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `UPDATE teacher_applications
           SET stage = $1, stage_entered_at = NOW(), updated_at = NOW()
           WHERE id = $2`,
          [body.targetStage, id]
        );
        await tx.query(
          `INSERT INTO application_transitions (id, application_id, from_stage, to_stage, actor_user_id, reason, is_exception_override)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            crypto.randomUUID(),
            id,
            appRow.stage,
            body.targetStage,
            req.authUser!.id,
            body.reason ?? null,
            overrideAuthorized,
          ]
        );
      });

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: overrideAuthorized ? 'RECRUITMENT_GATE_OVERRIDDEN' : 'RECRUITMENT_STAGE_TRANSITION',
        entityType: 'teacher_application',
        entityId: id,
        reason: body.reason,
        oldValue: { stage: appRow.stage },
        newValue: { stage: body.targetStage, overrideAuthorized },
        ipAddress: getClientIp(req),
      });

      return reply.send({ id, fromStage: appRow.stage, toStage: body.targetStage });
    }
  );

  // Schedule or reschedule an interview round (enforces prior round approval for round > 1)
  app.post(
    '/api/v1/staff/applications/:id/interviews',
    { preHandler: requirePermission(ctx, 'eoi:schedule_interview') },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as {
        roundNumber: number;
        interviewerUserId: string;
        scheduledStartsAtUtc: string;
        scheduledEndsAtUtc: string;
        meetingLink?: string;
      };
      if (!body?.roundNumber || !body?.interviewerUserId || !body?.scheduledStartsAtUtc || !body?.scheduledEndsAtUtc) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR' });
      }

      if (body.roundNumber > 1) {
        const prev = await ctx.db.query(
          `SELECT status FROM interview_assignments WHERE application_id = $1 AND round_number = $2`,
          [id, body.roundNumber - 1]
        );
        if (prev.rows.length === 0 || prev.rows[0].status !== 'APPROVED') {
          return reply.code(409).send({
            error: 'PRIOR_ROUND_NOT_APPROVED',
            message: `Interview Round ${body.roundNumber - 1} must be approved before opening Round ${body.roundNumber}`,
          });
        }
      }

      const assignmentId = crypto.randomUUID();
      await ctx.db.query(
        `INSERT INTO interview_assignments (id, application_id, round_number, interviewer_user_id, scheduled_starts_at_utc, scheduled_ends_at_utc, meeting_link, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'SCHEDULED')
         ON CONFLICT (application_id, round_number) DO UPDATE
         SET interviewer_user_id = EXCLUDED.interviewer_user_id,
             scheduled_starts_at_utc = EXCLUDED.scheduled_starts_at_utc,
             scheduled_ends_at_utc = EXCLUDED.scheduled_ends_at_utc,
             meeting_link = EXCLUDED.meeting_link,
             status = 'RESCHEDULED',
             updated_at = NOW()`,
        [
          assignmentId,
          id,
          body.roundNumber,
          body.interviewerUserId,
          body.scheduledStartsAtUtc,
          body.scheduledEndsAtUtc,
          body.meetingLink ?? `${ctx.adapters.config.publicWebUrl}/interviews/${id}/round-${body.roundNumber}`,
        ]
      );

      await ctx.notifyUser({
        userId: body.interviewerUserId,
        title: `Interview Round ${body.roundNumber} Assigned`,
        body: `You have been scheduled to interview candidate application ${id}.`,
        deepLink: `/staff/applications/${id}`,
      });

      return reply.code(201).send({ id: assignmentId, roundNumber: body.roundNumber });
    }
  );

  // Interviewer: list ONLY my assigned candidates
  app.get(
    '/api/v1/staff/interviews/mine',
    { preHandler: requireRoles(ctx, ['INTERVIEWER', 'ADMIN', 'OPS']) },
    async (req, reply) => {
      const res = await ctx.db.query(
        `SELECT ia.*, a.full_name, a.applicant_email, a.subjects_json, a.grade_levels_json, a.stage
         FROM interview_assignments ia
         JOIN teacher_applications a ON a.id = ia.application_id
         WHERE ia.interviewer_user_id = $1
         ORDER BY ia.scheduled_starts_at_utc ASC`,
        [req.authUser!.id]
      );
      return reply.send({ assignments: res.rows });
    }
  );

  // Submit 6-dimension Interview Scorecard
  app.post(
    '/api/v1/staff/applications/:id/scorecards',
    { preHandler: requirePermission(ctx, 'eoi:submit_scorecard') },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = interviewScorecardSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      }
      const sc = parsed.data;
      const user = req.authUser!;

      const assignRes = await ctx.db.query<{ id: string; interviewer_user_id: string }>(
        'SELECT id, interviewer_user_id FROM interview_assignments WHERE application_id = $1 AND round_number = $2',
        [id, sc.roundNumber]
      );
      if (user.role === 'INTERVIEWER') {
        if (assignRes.rows.length === 0 || assignRes.rows[0].interviewer_user_id !== user.id) {
          return reply.code(403).send({
            error: 'FORBIDDEN',
            message: 'You are not assigned to this candidate interview round',
          });
        }
      }

      const scId = crypto.randomUUID();
      await ctx.db.query(
        `INSERT INTO interview_scorecards (
           id, application_id, interview_assignment_id, round_number, interviewer_user_id,
           subject_expertise, teaching_ability, communication, demonstration_lesson,
           learner_fit, references_check, recommendation, private_notes
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          scId,
          id,
          assignRes.rows[0]?.id ?? null,
          sc.roundNumber,
          user.id,
          sc.subjectExpertise,
          sc.teachingAbility,
          sc.communication,
          sc.demonstrationLesson,
          sc.learnerFit,
          sc.referencesCheck,
          sc.recommendation,
          sc.privateNotes,
        ]
      );

      if (assignRes.rows.length > 0) {
        await ctx.db.query(
          `UPDATE interview_assignments SET status = 'COMPLETED', updated_at = NOW() WHERE id = $1`,
          [assignRes.rows[0].id]
        );
      }

      return reply.code(201).send({ id: scId });
    }
  );

  // Approve or Reject a completed interview round
  app.post(
    '/api/v1/staff/applications/:id/interviews/:round/decision',
    { preHandler: requireRoles(ctx, ['OPS', 'RECRUITER', 'SELECTION_APPROVER', 'ADMIN']) },
    async (req, reply) => {
      const { id, round } = req.params as { id: string; round: string };
      const roundNum = Number(round);
      const body = req.body as { decision: 'APPROVED' | 'REJECTED'; reason?: string };
      if (!['APPROVED', 'REJECTED'].includes(body?.decision)) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR' });
      }
      const scRes = await ctx.db.query(
        'SELECT 1 FROM interview_scorecards WHERE application_id = $1 AND round_number = $2',
        [id, roundNum]
      );
      if (scRes.rows.length === 0) {
        return reply.code(409).send({
          error: 'SCORECARD_REQUIRED',
          message: 'An interview scorecard must be submitted before approving or rejecting the round',
        });
      }
      await ctx.db.query(
        `UPDATE interview_assignments SET status = $1, updated_at = NOW()
         WHERE application_id = $2 AND round_number = $3`,
        [body.decision, id, roundNum]
      );
      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: `INTERVIEW_ROUND_${body.decision}`,
        entityType: 'teacher_application',
        entityId: id,
        reason: body.reason,
        newValue: { roundNumber: roundNum, decision: body.decision },
        ipAddress: getClientIp(req),
      });
      return reply.send({ ok: true, roundNumber: roundNum, status: body.decision });
    }
  );

  // Financial Margin Review (STRICTLY Finance & Admin)
  app.post(
    '/api/v1/staff/applications/:id/margin-review',
    { preHandler: requirePermission(ctx, 'eoi:approve_margin') },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = marginReviewSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      }
      const data = parsed.data;
      const appRes = await ctx.db.query(
        'SELECT expected_rate_minor_per_hour, currency FROM teacher_applications WHERE id = $1',
        [id]
      );
      if (appRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });

      const { marginAssumptions } = await ctx.getPolicies();
      const effectiveAssumptions = {
        paymentProcessingPct: data.paymentProcessingPct ?? marginAssumptions.paymentProcessingPct,
        paymentFixedFeeMinor: data.paymentFixedFeeMinor ?? marginAssumptions.paymentFixedFeeMinor,
        platformInfraCostMinorPerHour:
          data.platformInfraCostMinorPerHour ?? marginAssumptions.platformInfraCostMinorPerHour,
        targetMinMarginPct: data.targetMinMarginPct ?? marginAssumptions.targetMinMarginPct,
      };

      const projection = calculateMarginProjection(
        appRes.rows[0].expected_rate_minor_per_hour,
        data.applicablePackageRateMinorPerHour,
        data.currency,
        effectiveAssumptions
      );

      const reviewId = crypto.randomUUID();
      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO margin_reviews (
             id, application_id, reviewer_user_id, teacher_expected_rate_minor,
             applicable_package_rate_minor, currency, assumptions_json,
             projected_gross_margin_minor, projected_gross_margin_pct, decision, reason
           ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11)`,
          [
            reviewId,
            id,
            req.authUser!.id,
            projection.teacherExpectedRateMinorPerHour,
            projection.applicablePackageRateMinorPerHour,
            projection.currency,
            JSON.stringify(effectiveAssumptions),
            projection.projectedGrossMarginMinorPerHour,
            projection.projectedGrossMarginPct,
            data.decision,
            data.reason,
          ]
        );
        await tx.query(
          'UPDATE teacher_applications SET margin_approved = $1, updated_at = NOW() WHERE id = $2',
          [data.decision === 'APPROVED', id]
        );
      });

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'MARGIN_REVIEW_RECORDED',
        entityType: 'teacher_application',
        entityId: id,
        reason: data.reason,
        newValue: { decision: data.decision, projectedGrossMarginPct: projection.projectedGrossMarginPct },
        ipAddress: getClientIp(req),
      });

      return reply.code(201).send({ id: reviewId, projection, decision: data.decision });
    }
  );

  // Legal: List contract templates
  app.get(
    '/api/v1/staff/contracts/templates',
    { preHandler: requirePermission(ctx, 'eoi:manage_contracts') },
    async (_req, reply) => {
      return reply.send({ templates: ctx.adapters.esign.listTemplates() });
    }
  );

  // Legal: Send contract envelope via E-Sign Adapter
  app.post(
    '/api/v1/staff/applications/:id/contracts/send',
    { preHandler: requirePermission(ctx, 'eoi:manage_contracts') },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as { templateId: string; templateVersion: string };
      if (!body?.templateId || !body?.templateVersion) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'templateId and templateVersion required' });
      }
      const appRes = await ctx.db.query('SELECT * FROM teacher_applications WHERE id = $1', [id]);
      if (appRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const appRow = appRes.rows[0];

      // Verify gates up to FINAL_REVIEW / CONTRACT_PENDING
      const { policies } = await ctx.getPolicies();
      const approvedRoundsRes = await ctx.db.query<{ round_number: number }>(
        `SELECT round_number FROM interview_assignments WHERE application_id = $1 AND status = 'APPROVED'`,
        [id]
      );
      const approvedRounds = approvedRoundsRes.rows.map((r) => r.round_number);
      for (let r = 1; r <= policies.requiredInterviewRounds; r++) {
        if (!approvedRounds.includes(r)) {
          return reply.code(409).send({
            error: 'GATE_BLOCKED',
            message: `Interview Round ${r} must be approved before sending contract`,
          });
        }
      }
      if (!appRow.margin_approved) {
        return reply.code(409).send({
          error: 'GATE_BLOCKED',
          message: 'Finance margin approval is required before sending contract',
        });
      }

      const envelope = await ctx.adapters.esign.sendContractEnvelope({
        applicationId: id,
        recipientEmail: appRow.applicant_email,
        recipientName: appRow.full_name,
        templateId: body.templateId,
        templateVersion: body.templateVersion,
        compensationRateMinorPerHour: appRow.expected_rate_minor_per_hour,
        currency: appRow.currency,
      });

      const contractId = crypto.randomUUID();
      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO teacher_contracts (
             id, application_id, template_id, template_version, provider_name,
             provider_envelope_id, status, sent_by_user_id
           ) VALUES ($1,$2,$3,$4,$5,$6,'SENT',$7)`,
          [
            contractId,
            id,
            body.templateId,
            body.templateVersion,
            envelope.providerName,
            envelope.providerEnvelopeId,
            req.authUser!.id,
          ]
        );
        if (appRow.stage === 'FINAL_REVIEW') {
          await tx.query(
            `UPDATE teacher_applications SET stage = 'CONTRACT_PENDING', stage_entered_at = NOW(), updated_at = NOW() WHERE id = $1`,
            [id]
          );
          await tx.query(
            `INSERT INTO application_transitions (id, application_id, from_stage, to_stage, actor_user_id, reason)
             VALUES ($1, $2, 'FINAL_REVIEW', 'CONTRACT_PENDING', $3, 'Legal sent contract for signature')`,
            [crypto.randomUUID(), id, req.authUser!.id]
          );
        }
      });

      return reply.code(201).send({
        contractId,
        providerEnvelopeId: envelope.providerEnvelopeId,
        signingUrl: envelope.signingUrl,
        isMock: envelope.isMock,
      });
    }
  );

  // Verified E-Sign Webhook Callback (Idempotent & Safe to Retry)
  app.post('/api/v1/webhooks/esign', async (req, reply) => {
    const rawBody = req.rawBody ?? JSON.stringify(req.body);
    const sig = req.headers['x-esign-signature'] as string | undefined;
    if (!ctx.adapters.esign.verifyCallback(rawBody, sig)) {
      return reply.code(401).send({ error: 'INVALID_WEBHOOK_SIGNATURE' });
    }

    const event = req.body as {
      eventId: string;
      eventType: 'ENVELOPE_VIEWED' | 'ENVELOPE_SIGNED' | 'ENVELOPE_DECLINED';
      providerEnvelopeId: string;
    };
    if (!event?.eventId || !event?.providerEnvelopeId) {
      return reply.code(400).send({ error: 'INVALID_WEBHOOK_PAYLOAD' });
    }

    const dup = await ctx.db.query(
      `INSERT INTO webhook_events (id, provider, provider_event_id, event_type, signature_verified, payload_json)
       VALUES ($1, $2, $3, $4, TRUE, $5::jsonb)
       ON CONFLICT (provider, provider_event_id) DO NOTHING
       RETURNING id`,
      [crypto.randomUUID(), ctx.adapters.esign.providerName, event.eventId, event.eventType, rawBody]
    );
    if (dup.rows.length === 0) {
      return reply.send({ ok: true, idempotentDuplicate: true });
    }

    const cRes = await ctx.db.query('SELECT * FROM teacher_contracts WHERE provider_envelope_id = $1', [
      event.providerEnvelopeId,
    ]);
    if (cRes.rows.length === 0) {
      return reply.code(404).send({ error: 'CONTRACT_NOT_FOUND' });
    }
    const contract = cRes.rows[0];

    if (event.eventType === 'ENVELOPE_SIGNED') {
      const pdfBytes = await ctx.adapters.esign.downloadExecutedDocument(event.providerEnvelopeId);
      const stored = await ctx.adapters.storage.putPrivateObject({
        prefix: `contracts/${contract.application_id}`,
        fileName: `${contract.template_id}-executed.pdf`,
        mimeType: 'application/pdf',
        content: pdfBytes,
      });

      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `UPDATE teacher_contracts
           SET status = 'SIGNED', signed_at = NOW(), executed_storage_key = $1, updated_at = NOW()
           WHERE id = $2`,
          [stored.storageKey, contract.id]
        );
        await tx.query(
          `UPDATE teacher_applications
           SET stage = 'CONTRACT_SIGNED', stage_entered_at = NOW(), updated_at = NOW()
           WHERE id = $1 AND stage = 'CONTRACT_PENDING'`,
          [contract.application_id]
        );
        await tx.query(
          `INSERT INTO application_transitions (id, application_id, from_stage, to_stage, reason)
           VALUES ($1, $2, 'CONTRACT_PENDING', 'CONTRACT_SIGNED', 'Verified e-signature completion callback')`,
          [crypto.randomUUID(), contract.application_id]
        );
        await tx.query(
          'UPDATE webhook_events SET processed_at = NOW() WHERE provider = $1 AND provider_event_id = $2',
          [ctx.adapters.esign.providerName, event.eventId]
        );
      });
    } else {
      const nextStatus = event.eventType === 'ENVELOPE_VIEWED' ? 'VIEWED' : 'DECLINED';
      await ctx.db.query('UPDATE teacher_contracts SET status = $1, updated_at = NOW() WHERE id = $2', [
        nextStatus,
        contract.id,
      ]);
    }

    return reply.send({ ok: true });
  });

  // Legal Approval Gate before Access Issuance
  app.post(
    '/api/v1/staff/applications/:id/contracts/legal-approve',
    { preHandler: requirePermission(ctx, 'eoi:legal_approve') },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const cRes = await ctx.db.query(
        `SELECT id FROM teacher_contracts WHERE application_id = $1 AND status = 'SIGNED' LIMIT 1`,
        [id]
      );
      if (cRes.rows.length === 0) {
        return reply.code(409).send({
          error: 'CONTRACT_NOT_SIGNED',
          message: 'Executed signed contract must be on file before legal approval',
        });
      }
      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `UPDATE teacher_contracts SET legal_approved_by = $1, legal_approved_at = NOW(), updated_at = NOW() WHERE id = $2`,
          [req.authUser!.id, cRes.rows[0].id]
        );
        await tx.query(
          `UPDATE teacher_applications SET legal_approved = TRUE, updated_at = NOW() WHERE id = $1`,
          [id]
        );
      });
      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'LEGAL_CONTRACT_APPROVED',
        entityType: 'teacher_application',
        entityId: id,
        ipAddress: getClientIp(req),
      });
      return reply.send({ ok: true, legalApproved: true });
    }
  );

  // Download executed contract (STRICTLY Legal & Admin)
  app.get(
    '/api/v1/staff/contracts/:contractId/download',
    { preHandler: requirePermission(ctx, 'eoi:manage_contracts') },
    async (req, reply) => {
      const { contractId } = req.params as { contractId: string };
      const cRes = await ctx.db.query(
        'SELECT executed_storage_key, template_id FROM teacher_contracts WHERE id = $1',
        [contractId]
      );
      if (cRes.rows.length === 0 || !cRes.rows[0].executed_storage_key) {
        return reply.code(404).send({ error: 'NOT_FOUND' });
      }
      const bytes = await ctx.adapters.storage.getPrivateObject(cRes.rows[0].executed_storage_key);
      if (!bytes) return reply.code(404).send({ error: 'FILE_MISSING' });
      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', `attachment; filename="${cRes.rows[0].template_id}.pdf"`);
      return reply.send(bytes);
    }
  );

  // Issue Single-Use Short-Lived Teacher Login Invitation (Requires completed gates + legal approval)
  app.post(
    '/api/v1/staff/applications/:id/issue-access',
    { preHandler: requirePermission(ctx, 'eoi:issue_access') },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = (req.body as { overrideGate?: boolean; reason?: string }) ?? {};
      const appRes = await ctx.db.query('SELECT * FROM teacher_applications WHERE id = $1', [id]);
      if (appRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const appRow = appRes.rows[0];

      const { policies } = await ctx.getPolicies();
      const approvedRoundsRes = await ctx.db.query<{ round_number: number }>(
        `SELECT round_number FROM interview_assignments WHERE application_id = $1 AND status = 'APPROVED'`,
        [id]
      );
      const signedContractRes = await ctx.db.query(
        `SELECT 1 FROM teacher_contracts WHERE application_id = $1 AND status = 'SIGNED'`,
        [id]
      );

      const overrideAuthorized =
        Boolean(body.overrideGate) && hasPermission(req.authUser!.role, 'eoi:override_gate');

      const check = validateStageTransition({
        currentStage: appRow.stage,
        targetStage: 'ACCESS_ISSUED',
        requiredInterviewRounds: policies.requiredInterviewRounds,
        approvedRounds: approvedRoundsRes.rows.map((r) => r.round_number),
        marginApproved: Boolean(appRow.margin_approved),
        contractSigned: signedContractRes.rows.length > 0,
        legalApproved: Boolean(appRow.legal_approved),
        overrideAuthorized,
        overrideReason: body.reason,
      });

      if (!check.allowed) {
        return reply.code(409).send({ error: 'GATE_BLOCKED', message: check.reason });
      }

      const rawInviteToken = crypto.randomBytes(24).toString('base64url');
      const inviteId = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString(); // 24h short-lived single-use

      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO account_invitations (id, email, role, token_hash, teacher_application_id, expires_at, created_by)
           VALUES ($1, $2, 'TEACHER', $3, $4, $5, $6)`,
          [inviteId, appRow.applicant_email, sha256Hex(rawInviteToken), id, expiresAt, req.authUser!.id]
        );
        await tx.query(
          `UPDATE teacher_applications SET stage = 'ACCESS_ISSUED', stage_entered_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [id]
        );
        await tx.query(
          `INSERT INTO application_transitions (id, application_id, from_stage, to_stage, actor_user_id, reason, is_exception_override)
           VALUES ($1, $2, $3, 'ACCESS_ISSUED', $4, $5, $6)`,
          [
            crypto.randomUUID(),
            id,
            appRow.stage,
            req.authUser!.id,
            body.reason ?? 'Single-use teacher login invitation issued',
            overrideAuthorized,
          ]
        );
      });

      const inviteUrl = `${ctx.adapters.config.publicWebUrl}/accept-invite?token=${encodeURIComponent(rawInviteToken)}`;
      await ctx.adapters.email.sendEmail({
        to: appRow.applicant_email,
        subject: 'Your VALK Teacher Account Invitation (Expires in 24 Hours)',
        text: `Congratulations ${appRow.full_name}! Activate your teacher account using this single-use link: ${inviteUrl}`,
      });

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'TEACHER_ACCESS_ISSUED',
        entityType: 'teacher_application',
        entityId: id,
        reason: body.reason,
        newValue: { inviteId, expiresAt, overrideAuthorized },
        ipAddress: getClientIp(req),
      });

      return reply.code(201).send({
        inviteId,
        inviteToken: rawInviteToken,
        inviteUrl,
        expiresAt,
      });
    }
  );

  // Suspend Teacher: revoke sessions, unpublish profile, block new bookings, route existing bookings to Ops
  app.post(
    '/api/v1/staff/teachers/:teacherId/suspend',
    { preHandler: requirePermission(ctx, 'teacher:suspend') },
    async (req, reply) => {
      const { teacherId } = req.params as { teacherId: string };
      const body = req.body as { reason?: string };
      if (!body?.reason || body.reason.trim().length < 5) {
        return reply.code(400).send({ error: 'REASON_REQUIRED', message: 'Suspension reason is required' });
      }

      let affectedBookings = 0;
      await ctx.db.transaction(async (tx) => {
        await tx.query('UPDATE users SET is_active = FALSE, updated_at = NOW() WHERE id = $1', [
          teacherId,
        ]);
        await tx.query('UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [
          teacherId,
        ]);
        await tx.query(
          `UPDATE teacher_profiles SET is_published = FALSE, is_suspended = TRUE, updated_at = NOW() WHERE user_id = $1`,
          [teacherId]
        );
        await tx.query(
          `UPDATE teacher_applications SET stage = 'SUSPENDED', stage_entered_at = NOW(), updated_at = NOW() WHERE teacher_user_id = $1`,
          [teacherId]
        );
        const flagged = await tx.query(
          `UPDATE bookings
           SET conflict_flag = TRUE, conflict_routed_to_ops = TRUE, updated_at = NOW()
           WHERE teacher_user_id = $1 AND status = 'CONFIRMED' AND starts_at_utc > NOW()
           RETURNING id`,
          [teacherId]
        );
        affectedBookings = flagged.rows.length;
      });

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'TEACHER_SUSPENDED',
        entityType: 'teacher',
        entityId: teacherId,
        reason: body.reason,
        newValue: { affectedBookingsRoutedToOps: affectedBookings },
        ipAddress: getClientIp(req),
      });

      return reply.send({ ok: true, affectedBookingsRoutedToOps: affectedBookings });
    }
  );
}
