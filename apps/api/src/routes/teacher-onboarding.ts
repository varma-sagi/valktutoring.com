import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  eoiDraftSchema,
  hasPermission,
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
const MAX_DOC_SIZE_BYTES = 10 * 1024 * 1024;

export function registerTeacherOnboardingRoutes(app: FastifyInstance, ctx: AppContext) {
  // =========================================================================
  // 1. TEACHER APPLICANT PORTAL (Same account: APPLICANT -> SELECTED_TRAINING -> ACTIVE)
  // =========================================================================

  app.get('/api/v1/applicant/me', { preHandler: requireRoles(ctx, ['TEACHER']) }, async (req, reply) => {
    const user = req.authUser!;
    const appRes = await ctx.db.query(
      `SELECT id, status_token, reference_code, applicant_email, full_name, phone, country, city, iana_time_zone,
              subjects_json, grade_levels_json, curricula_json, languages_json, qualifications,
              years_experience, teaching_approach, expected_rate_minor_per_hour, currency,
              preferred_schedule, references_json, stage, onboarding_track, due_at,
              clarification_requested_note, next_action_text,
              released_outcome, released_feedback, released_feedback_at,
              submitted_at, stage_entered_at, updated_at
       FROM teacher_applications
       WHERE applicant_user_id = $1 OR LOWER(applicant_email) = LOWER($2)
       ORDER BY created_at DESC
       LIMIT 1`,
      [user.id, user.email]
    );
    const application = appRes.rows[0] ?? null;

    if (!application) {
      return reply.send({
        user,
        application: null,
        assessments: [],
        interviews: [],
        documents: [],
      });
    }

    // Strict applicant-safe projection: NEVER returns internal_notes, scorecards, or margin_reviews!
    const [assessmentsRes, interviewsRes, docsRes] = await Promise.all([
      ctx.db.query(
        `SELECT id, assessment_type, title, instructions, due_at, max_attempts, retakes_approved,
                attempts_used, passing_score, latest_submission_text, latest_submission_url,
                latest_submitted_at, score, status, released_feedback, graded_at
         FROM recruitment_assessments
         WHERE application_id = $1
         ORDER BY created_at ASC`,
        [application.id]
      ),
      ctx.db.query(
        `SELECT id, round_number, round_type, scheduled_starts_at_utc, scheduled_ends_at_utc,
                meeting_link, status, applicant_confirmation_status, applicant_change_request_note,
                applicant_confirmed_at
         FROM interview_assignments
         WHERE application_id = $1
         ORDER BY round_number ASC`,
        [application.id]
      ),
      ctx.db.query(
        `SELECT id, file_name, mime_type, size_bytes, uploaded_at
         FROM application_documents
         WHERE application_id = $1
         ORDER BY uploaded_at DESC`,
        [application.id]
      ),
    ]);

    return reply.send({
      user,
      application,
      assessments: assessmentsRes.rows,
      interviews: interviewsRes.rows,
      documents: docsRes.rows,
    });
  });

  // Create or update Applicant EOI Draft / Submit (requires verified email for submission!)
  app.post('/api/v1/applicant/eoi', { preHandler: requireRoles(ctx, ['TEACHER']) }, async (req, reply) => {
    const user = req.authUser!;
    const rawBody = (req.body as Record<string, unknown>) ?? {};
    const parsed = eoiDraftSchema.safeParse({
      ...rawBody,
      applicantEmail: user.email,
      fullName: rawBody.fullName ?? user.fullName,
      ianaTimeZone: rawBody.ianaTimeZone ?? user.ianaTimeZone,
    });
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const d = parsed.data;
    if (d.submitNow && !user.emailVerified) {
      return reply.code(403).send({
        error: 'EMAIL_VERIFICATION_REQUIRED',
        message: 'Please verify your email address before submitting your Expression of Interest.',
      });
    }

    const existing = await ctx.db.query(
      'SELECT * FROM teacher_applications WHERE applicant_user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [user.id]
    );

    if (existing.rows.length > 0) {
      const appRow = existing.rows[0];
      if (appRow.stage !== 'DRAFT' && !appRow.clarification_requested_note) {
        return reply.code(409).send({
          error: 'APPLICATION_LOCKED',
          message: 'Only Draft applications or those with pending information requests can be edited.',
        });
      }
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
             next_action_text = $19,
             updated_at = NOW()
         WHERE id = $20`,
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
          nextStage === 'SUBMITTED' ? 'Under initial screening by Recruitment Coordinator' : 'Complete and submit your EOI draft',
          appRow.id,
        ]
      );
      if (appRow.stage === 'DRAFT' && nextStage === 'SUBMITTED') {
        await ctx.db.query(
          `INSERT INTO application_transitions (id, application_id, from_stage, to_stage, actor_user_id, reason)
           VALUES ($1, $2, 'DRAFT', 'SUBMITTED', $3, 'Applicant submitted verified EOI')`,
          [crypto.randomUUID(), appRow.id, user.id]
        );
      }
      return reply.send({
        id: appRow.id,
        referenceCode: appRow.reference_code,
        statusToken: appRow.status_token,
        stage: nextStage,
      });
    }

    const id = crypto.randomUUID();
    const statusToken = crypto.randomBytes(20).toString('base64url');
    const referenceCode = `VALK-EOI-${new Date().getUTCFullYear()}-${id.slice(0, 6).toUpperCase()}`;
    const stage: RecruitmentStage = d.submitNow ? 'SUBMITTED' : 'DRAFT';

    await ctx.db.query(
      `INSERT INTO teacher_applications (
         id, status_token, reference_code, applicant_user_id, onboarding_track,
         applicant_email, full_name, phone, country, city, iana_time_zone,
         subjects_json, grade_levels_json, curricula_json, languages_json, qualifications,
         years_experience, teaching_approach, expected_rate_minor_per_hour, currency,
         preferred_schedule, references_json, stage, next_action_text, submitted_at
       ) VALUES ($1,$2,$3,$4,'STRUCTURED_V2',$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15,$16,$17,$18,$19,$20,$21::jsonb,$22,$23,$24)`,
      [
        id,
        statusToken,
        referenceCode,
        user.id,
        user.email.toLowerCase(),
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
        stage === 'SUBMITTED'
          ? 'Application received — awaiting Recruitment Coordinator screening.'
          : 'Save supporting documents and submit your Expression of Interest.',
        d.submitNow ? new Date().toISOString() : null,
      ]
    );

    if (d.submitNow) {
      await ctx.db.query(
        `INSERT INTO application_transitions (id, application_id, from_stage, to_stage, actor_user_id, reason)
         VALUES ($1, $2, 'DRAFT', 'SUBMITTED', $3, 'Applicant submitted verified EOI')`,
        [crypto.randomUUID(), id, user.id]
      );
    }

    return reply.code(201).send({
      id,
      referenceCode,
      statusToken,
      stage,
    });
  });

  app.post('/api/v1/applicant/eoi/documents', { preHandler: requireRoles(ctx, ['TEACHER']) }, async (req, reply) => {
    const user = req.authUser!;
    const appRes = await ctx.db.query(
      'SELECT id FROM teacher_applications WHERE applicant_user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [user.id]
    );
    if (appRes.rows.length === 0) {
      return reply.code(404).send({ error: 'EOI_NOT_FOUND', message: 'Save an EOI draft before uploading documents.' });
    }
    const body = req.body as { fileName?: string; mimeType?: string; contentBase64?: string };
    if (!body?.fileName || !body?.mimeType || !body?.contentBase64) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'fileName, mimeType, and contentBase64 required' });
    }
    if (!ALLOWED_DOC_MIMES.has(body.mimeType)) {
      return reply.code(400).send({ error: 'INVALID_FILE_TYPE', message: 'Allowed types: PDF, PNG, JPEG, DOCX' });
    }
    const content = Buffer.from(body.contentBase64, 'base64');
    if (content.byteLength === 0 || content.byteLength > MAX_DOC_SIZE_BYTES) {
      return reply.code(400).send({ error: 'INVALID_FILE_SIZE' });
    }
    const stored = await ctx.adapters.storage.putPrivateObject({
      prefix: `applications/${appRes.rows[0].id}`,
      fileName: body.fileName,
      mimeType: body.mimeType,
      content,
    });
    const docId = crypto.randomUUID();
    await ctx.db.query(
      `INSERT INTO application_documents (id, application_id, file_name, mime_type, size_bytes, storage_key, sha256_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [docId, appRes.rows[0].id, body.fileName, body.mimeType, stored.sizeBytes, stored.storageKey, stored.sha256]
    );
    return reply.code(201).send({ id: docId, fileName: body.fileName, sizeBytes: stored.sizeBytes });
  });

  // Applicant submits Subject/Teaching Assessment or Demo Deliverable
  app.post(
    '/api/v1/applicant/assessments/:assessmentId/submit',
    { preHandler: requireRoles(ctx, ['TEACHER']) },
    async (req, reply) => {
      const { assessmentId } = req.params as { assessmentId: string };
      const body = req.body as { submissionText?: string; submissionUrl?: string };
      if (!body?.submissionText || body.submissionText.trim().length < 5) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'submissionText (min 5 chars) is required' });
      }
      const res = await ctx.db.query(
        `SELECT ra.*, ta.applicant_user_id, ta.applicant_email
         FROM recruitment_assessments ra
         JOIN teacher_applications ta ON ta.id = ra.application_id
         WHERE ra.id = $1`,
        [assessmentId]
      );
      if (res.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const row = res.rows[0];
      if (row.applicant_user_id !== req.authUser!.id && row.applicant_email.toLowerCase() !== req.authUser!.email.toLowerCase()) {
        return reply.code(403).send({ error: 'FORBIDDEN' });
      }
      if (row.due_at && Date.parse(row.due_at) < Date.now() && row.status !== 'RETAKE_APPROVED') {
        return reply.code(409).send({ error: 'DEADLINE_PASSED', message: 'Assessment deadline has passed. Request an extension or retake.' });
      }
      const allowedAttempts = Number(row.max_attempts) + Number(row.retakes_approved);
      if (Number(row.attempts_used) >= allowedAttempts) {
        return reply.code(409).send({
          error: 'NO_ATTEMPTS_REMAINING',
          message: 'Maximum assessment attempts reached. An assessor must approve a retake first.',
        });
      }

      const nextAttempts = Number(row.attempts_used) + 1;
      await ctx.db.query(
        `UPDATE recruitment_assessments
         SET latest_submission_text = $1,
             latest_submission_url = $2,
             latest_submitted_at = NOW(),
             attempts_used = $3,
             status = 'SUBMITTED',
             updated_at = NOW()
         WHERE id = $4`,
        [body.submissionText.trim(), body.submissionUrl?.trim() ?? null, nextAttempts, assessmentId]
      );
      return reply.send({ ok: true, assessmentId, attemptsUsed: nextAttempts, status: 'SUBMITTED' });
    }
  );

  // Applicant confirms or requests reschedule for a scheduled interview / teaching demo
  app.post(
    '/api/v1/applicant/interviews/:interviewId/respond',
    { preHandler: requireRoles(ctx, ['TEACHER']) },
    async (req, reply) => {
      const { interviewId } = req.params as { interviewId: string };
      const body = req.body as { action?: 'CONFIRM' | 'REQUEST_CHANGE'; note?: string };
      if (!['CONFIRM', 'REQUEST_CHANGE'].includes(body?.action ?? '')) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'action must be CONFIRM or REQUEST_CHANGE' });
      }
      const res = await ctx.db.query(
        `SELECT ia.*, ta.applicant_user_id, ta.applicant_email, ta.owner_user_id, ta.full_name
         FROM interview_assignments ia
         JOIN teacher_applications ta ON ta.id = ia.application_id
         WHERE ia.id = $1`,
        [interviewId]
      );
      if (res.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const row = res.rows[0];
      if (row.applicant_user_id !== req.authUser!.id && row.applicant_email.toLowerCase() !== req.authUser!.email.toLowerCase()) {
        return reply.code(403).send({ error: 'FORBIDDEN' });
      }

      const nextStatus = body.action === 'CONFIRM' ? 'CONFIRMED' : 'CHANGE_REQUESTED';
      await ctx.db.query(
        `UPDATE interview_assignments
         SET applicant_confirmation_status = $1,
             applicant_change_request_note = $2,
             applicant_confirmed_at = CASE WHEN $1 = 'CONFIRMED' THEN NOW() ELSE applicant_confirmed_at END,
             updated_at = NOW()
         WHERE id = $3`,
        [nextStatus, body.note?.trim() ?? null, interviewId]
      );

      if (row.owner_user_id) {
        await ctx.notifyUser({
          userId: row.owner_user_id,
          title: `Interview ${nextStatus === 'CONFIRMED' ? 'Confirmed' : 'Change Requested'} by ${row.full_name}`,
          body:
            nextStatus === 'CONFIRMED'
              ? `${row.full_name} confirmed Round ${row.round_number}.`
              : `${row.full_name} requested a time change for Round ${row.round_number}: ${body.note ?? 'No note'}`,
          deepLink: '/staff',
        });
      }
      return reply.send({ ok: true, interviewId, applicantConfirmationStatus: nextStatus });
    }
  );

  // =========================================================================
  // 2. STAFF RECRUITMENT COORDINATOR, ASSESSOR & SELECTION APPROVER
  // =========================================================================

  // Coordinator assigns owner, sets deadline, or requests additional info
  app.post(
    '/api/v1/staff/applications/:id/coordinate',
    { preHandler: requirePermission(ctx, 'eoi:screen') },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = (req.body as {
        ownerUserId?: string;
        dueAt?: string;
        requestMoreInfoNote?: string;
        nextActionText?: string;
      }) ?? {};
      const existing = await ctx.db.query('SELECT * FROM teacher_applications WHERE id = $1', [id]);
      if (existing.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });

      await ctx.db.query(
        `UPDATE teacher_applications
         SET owner_user_id = COALESCE($1, owner_user_id),
             due_at = COALESCE($2, due_at),
             clarification_requested_note = COALESCE($3, clarification_requested_note),
             next_action_text = COALESCE($4, next_action_text),
             updated_at = NOW()
         WHERE id = $5`,
        [
          body.ownerUserId ?? null,
          body.dueAt ?? null,
          body.requestMoreInfoNote ?? null,
          body.nextActionText ?? null,
          id,
        ]
      );

      if (existing.rows[0].applicant_user_id && body.requestMoreInfoNote) {
        await ctx.notifyUser({
          userId: existing.rows[0].applicant_user_id,
          title: 'Additional Information Requested on Your Application',
          body: body.requestMoreInfoNote,
          deepLink: '/applicant',
        });
      }

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'APPLICATION_COORDINATOR_UPDATED',
        entityType: 'teacher_application',
        entityId: id,
        reason: body.requestMoreInfoNote ?? 'Updated coordinator assignment/deadline',
        newValue: body,
        ipAddress: getClientIp(req),
      });

      return reply.send({ ok: true, applicationId: id });
    }
  );

  // Assign Subject / Teaching / Demo Assessment to Candidate
  app.post(
    '/api/v1/staff/applications/:id/assessments',
    { preHandler: requirePermission(ctx, 'eoi:manage_assessments') },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as {
        assessmentType?: 'SUBJECT_KNOWLEDGE' | 'TEACHING_PEDAGOGY' | 'TEACHING_DEMO';
        title?: string;
        instructions?: string;
        assessorUserId?: string;
        dueAt?: string;
        maxAttempts?: number;
        passingScore?: number;
      };
      if (!body?.assessmentType || !body?.title) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'assessmentType and title are required' });
      }
      const appRes = await ctx.db.query('SELECT * FROM teacher_applications WHERE id = $1', [id]);
      if (appRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });

      const assessmentId = crypto.randomUUID();
      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO recruitment_assessments (
             id, application_id, assessment_type, title, instructions, assessor_user_id,
             due_at, max_attempts, passing_score
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            assessmentId,
            id,
            body.assessmentType,
            body.title!.trim(),
            body.instructions?.trim() ?? '',
            body.assessorUserId ?? null,
            body.dueAt ?? new Date(Date.now() + 5 * 86400_000).toISOString(),
            body.maxAttempts ?? 1,
            body.passingScore ?? 70,
          ]
        );
        if (['SUBMITTED', 'SCREENING'].includes(appRes.rows[0].stage)) {
          await tx.query(
            `UPDATE teacher_applications
             SET stage = 'ASSESSMENT', next_action_text = $1, stage_entered_at = NOW(), updated_at = NOW()
             WHERE id = $2`,
            [`Complete assessment: ${body.title!.trim()}`, id]
          );
          await tx.query(
            `INSERT INTO application_transitions (id, application_id, from_stage, to_stage, actor_user_id, reason)
             VALUES ($1, $2, $3, 'ASSESSMENT', $4, $5)`,
            [crypto.randomUUID(), id, appRes.rows[0].stage, req.authUser!.id, `Assigned assessment: ${body.title}`]
          );
        }
      });

      if (appRes.rows[0].applicant_user_id) {
        await ctx.notifyUser({
          userId: appRes.rows[0].applicant_user_id,
          title: `New Assessment Assigned: ${body.title}`,
          body: `Complete your ${body.assessmentType.replace(/_/g, ' ')} assessment in the Applicant Portal.`,
          deepLink: '/applicant',
        });
      }

      return reply.code(201).send({ id: assessmentId, applicationId: id, assessmentType: body.assessmentType });
    }
  );

  // Assessor Queue (Assessors see assigned candidates; Recruiters/Admin see all)
  app.get(
    '/api/v1/staff/assessments',
    { preHandler: requireRoles(ctx, ['ASSESSOR', 'RECRUITER', 'OPS', 'SELECTION_APPROVER', 'ADMIN']) },
    async (req, reply) => {
      const user = req.authUser!;
      const params: unknown[] = [];
      let where = '';
      if (user.role === 'ASSESSOR') {
        params.push(user.id);
        where = 'WHERE (ra.assessor_user_id = $1 OR ra.assessor_user_id IS NULL)';
      }
      const res = await ctx.db.query(
        `SELECT ra.*, ta.full_name AS applicant_name, ta.applicant_email, ta.stage AS application_stage
         FROM recruitment_assessments ra
         JOIN teacher_applications ta ON ta.id = ra.application_id
         ${where}
         ORDER BY ra.updated_at DESC`,
        params
      );
      return reply.send({ assessments: res.rows });
    }
  );

  // Assessor grades assessment, records private internal notes, releases applicant-approved feedback, or approves retake
  app.post(
    '/api/v1/staff/assessments/:assessmentId/grade',
    { preHandler: requirePermission(ctx, 'eoi:grade_assessments') },
    async (req, reply) => {
      const { assessmentId } = req.params as { assessmentId: string };
      const body = req.body as {
        score?: number;
        internalNotes?: string;
        releasedFeedback?: string;
        approveRetake?: boolean;
      };
      const res = await ctx.db.query(
        `SELECT ra.*, ta.applicant_user_id
         FROM recruitment_assessments ra
         JOIN teacher_applications ta ON ta.id = ra.application_id
         WHERE ra.id = $1`,
        [assessmentId]
      );
      if (res.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const row = res.rows[0];

      if (body?.approveRetake) {
        const nextRetakes = Number(row.retakes_approved) + 1;
        await ctx.db.query(
          `UPDATE recruitment_assessments
           SET retakes_approved = $1, status = 'RETAKE_APPROVED',
               internal_notes = COALESCE($2, internal_notes),
               released_feedback = COALESCE($3, released_feedback),
               updated_at = NOW()
           WHERE id = $4`,
          [nextRetakes, body.internalNotes ?? null, body.releasedFeedback ?? null, assessmentId]
        );
        return reply.send({ ok: true, status: 'RETAKE_APPROVED', retakesApproved: nextRetakes });
      }

      if (typeof body?.score !== 'number' || body.score < 0 || body.score > 100) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'score (0-100) is required' });
      }
      const passed = body.score >= Number(row.passing_score);
      const nextStatus = passed ? 'PASSED' : 'FAILED';

      await ctx.db.query(
        `UPDATE recruitment_assessments
         SET score = $1, status = $2, internal_notes = $3, released_feedback = $4,
             graded_by_user_id = $5, graded_at = NOW(), updated_at = NOW()
         WHERE id = $6`,
        [
          Math.round(body.score),
          nextStatus,
          body.internalNotes?.trim() ?? null,
          body.releasedFeedback?.trim() ?? null,
          req.authUser!.id,
          assessmentId,
        ]
      );

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: `ASSESSMENT_${nextStatus}`,
        entityType: 'recruitment_assessment',
        entityId: assessmentId,
        newValue: { score: Math.round(body.score), status: nextStatus },
        ipAddress: getClientIp(req),
      });

      if (row.applicant_user_id) {
        await ctx.notifyUser({
          userId: row.applicant_user_id,
          title: `Assessment Result: ${row.title} (${nextStatus})`,
          body: body.releasedFeedback?.trim() || `Your assessment was graded (${nextStatus}).`,
          deepLink: '/applicant',
        });
      }

      return reply.send({ ok: true, assessmentId, score: Math.round(body.score), status: nextStatus });
    }
  );

  // Selection Approver: Final Hiring Decision + Rationale + Auto-Unlock Same-Account Training & Onboarding
  app.post(
    '/api/v1/staff/applications/:id/selection-decision',
    { preHandler: requirePermission(ctx, 'eoi:selection_decide') },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as {
        decision?: 'SELECTED' | 'REJECTED' | 'WAITLISTED';
        rationale?: string;
        releasedFeedback?: string;
        overrideGate?: boolean;
      };
      if (!['SELECTED', 'REJECTED', 'WAITLISTED'].includes(body?.decision ?? '') || !body?.rationale || body.rationale.trim().length < 5) {
        return reply.code(400).send({
          error: 'VALIDATION_ERROR',
          message: 'decision (SELECTED|REJECTED|WAITLISTED) and rationale (min 5 chars) are required',
        });
      }

      const appRes = await ctx.db.query('SELECT * FROM teacher_applications WHERE id = $1', [id]);
      if (appRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const appRow = appRes.rows[0];

      const overrideAuthorized =
        Boolean(body.overrideGate) && hasPermission(req.authUser!.role, 'eoi:override_gate');

      if (body.decision === 'SELECTED' && !overrideAuthorized) {
        // Server-side gate: verify assessments (if assigned) are PASSED and at least 1 interview scorecard/approval exists
        const [failedAssess, approvedInterviews] = await Promise.all([
          ctx.db.query(
            `SELECT id, title, status FROM recruitment_assessments WHERE application_id = $1 AND status <> 'PASSED'`,
            [id]
          ),
          ctx.db.query(
            `SELECT round_number FROM interview_assignments WHERE application_id = $1 AND status = 'APPROVED'`,
            [id]
          ),
        ]);
        if (failedAssess.rows.length > 0) {
          return reply.code(409).send({
            error: 'ASSESSMENTS_INCOMPLETE',
            message: `All assigned assessments must be PASSED before selection (${failedAssess.rows.map((a) => a.title).join(', ')}).`,
          });
        }
        if (approvedInterviews.rows.length === 0) {
          return reply.code(409).send({
            error: 'INTERVIEWS_INCOMPLETE',
            message: 'At least one completed and approved interview round is required before selection.',
          });
        }
      }

      const nextStage: RecruitmentStage =
        body.decision === 'SELECTED'
          ? 'SELECTED_TRAINING'
          : body.decision === 'REJECTED'
            ? 'REJECTED'
            : 'ON_HOLD';
      const releasedOutcome =
        body.decision === 'SELECTED'
          ? 'Selected for Onboarding & Training'
          : body.decision === 'REJECTED'
            ? 'Not Selected at This Time'
            : 'Waitlisted';

      const teacherUserId: string | null = appRow.applicant_user_id ?? appRow.teacher_user_id ?? null;

      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `UPDATE teacher_applications
           SET stage = $1,
               final_decision = $2,
               final_decision_rationale = $3,
               final_decision_by = $4,
               final_decision_at = NOW(),
               released_outcome = $5,
               released_feedback = $6,
               released_feedback_at = NOW(),
               next_action_text = $7,
               teacher_user_id = COALESCE(teacher_user_id, applicant_user_id),
               stage_entered_at = NOW(),
               updated_at = NOW()
           WHERE id = $8`,
          [
            nextStage,
            body.decision,
            body.rationale!.trim(),
            req.authUser!.id,
            releasedOutcome,
            body.releasedFeedback?.trim() ?? null,
            body.decision === 'SELECTED'
              ? 'Complete your onboarding checklist, training modules, and Practice Classroom mock lesson.'
              : null,
            id,
          ]
        );

        await tx.query(
          `INSERT INTO application_transitions (id, application_id, from_stage, to_stage, actor_user_id, reason, is_exception_override)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [crypto.randomUUID(), id, appRow.stage, nextStage, req.authUser!.id, body.rationale!.trim(), overrideAuthorized]
        );

        // Unlock Same-Account Selected Teacher Training, Onboarding Checklist & Practice Classroom!
        if (body.decision === 'SELECTED' && teacherUserId) {
          await tx.query(
            `UPDATE users SET teacher_lifecycle_status = 'SELECTED_TRAINING', updated_at = NOW() WHERE id = $1`,
            [teacherUserId]
          );

          // Provision unpublished teacher profile (ONLY active teachers can publish availability!)
          await tx.query(
            `INSERT INTO teacher_profiles (
               user_id, application_id, headline, bio, approved_qualifications, subjects_json,
               grade_levels_json, curricula_json, languages_json, teaching_approach, iana_time_zone,
               hourly_compensation_minor, currency, is_published, is_suspended
             ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11,$12,$13,FALSE,FALSE)
             ON CONFLICT (user_id) DO NOTHING`,
            [
              teacherUserId,
              id,
              `${(appRow.subjects_json as string[])?.join(' & ') || 'Private'} Tutor`,
              appRow.teaching_approach || '',
              appRow.qualifications || '',
              JSON.stringify(appRow.subjects_json ?? []),
              JSON.stringify(appRow.grade_levels_json ?? []),
              JSON.stringify(appRow.curricula_json ?? []),
              JSON.stringify(appRow.languages_json ?? ['English']),
              appRow.teaching_approach || '',
              appRow.iana_time_zone || 'America/Toronto',
              appRow.expected_rate_minor_per_hour ?? 4000,
              appRow.currency ?? 'USD',
            ]
          );

          // Default onboarding checklist
          const defaultItems: Array<[string, string, string]> = [
            ['teacher_agreement', 'AGREEMENT', 'Sign Independent Educator & Safeguarding Agreement'],
            ['id_and_credentials', 'DOCUMENT', 'Upload Government ID & Degree/Teaching Credentials'],
            ['training_modules_complete', 'TRAINING', 'Complete All Assigned Required Training Modules'],
            ['safeguarding_quiz', 'QUIZ', 'Pass Safeguarding & Privacy Readiness Quiz (>=80%)'],
            ['practical_mock_signoff', 'PRACTICAL_SIGNOFF', 'Complete Practice Classroom Mock Lesson & Coordinator Sign-Off'],
          ];
          const defaultDue = new Date(Date.now() + 10 * 86400_000).toISOString();
          for (const [key, itemType, title] of defaultItems) {
            await tx.query(
              `INSERT INTO teacher_onboarding_checklist (id, teacher_user_id, application_id, item_key, item_type, title, is_required, status, due_at)
               VALUES ($1, $2, $3, $4, $5, $6, TRUE, 'PENDING', $7)
               ON CONFLICT (teacher_user_id, item_key) DO NOTHING`,
              [crypto.randomUUID(), teacherUserId, id, key, itemType, title, defaultDue]
            );
          }

          // Assign latest active version of every required training module
          const reqMods = await tx.query<{ id: string; version: number }>(
            `SELECT DISTINCT ON (code) id, version
             FROM training_modules
             WHERE is_required = TRUE AND is_active = TRUE
             ORDER BY code, version DESC`
          );
          for (const mod of reqMods.rows) {
            const existsMod = await tx.query(
              `SELECT 1 FROM teacher_training_assignments WHERE teacher_user_id = $1 AND module_id = $2`,
              [teacherUserId, mod.id]
            );
            if (existsMod.rows.length === 0) {
              await tx.query(
                `INSERT INTO teacher_training_assignments (
                   id, teacher_user_id, application_id, module_id, module_version, assigned_by, due_at, status
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'ASSIGNED')`,
                [crypto.randomUUID(), teacherUserId, id, mod.id, mod.version, req.authUser!.id, defaultDue]
              );
            }
          }
        }
      });

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: `SELECTION_DECISION_${body.decision}`,
        entityType: 'teacher_application',
        entityId: id,
        reason: body.rationale.trim(),
        newValue: { decision: body.decision, nextStage, teacherUserId },
        ipAddress: getClientIp(req),
      });

      if (teacherUserId) {
        await ctx.notifyUser({
          userId: teacherUserId,
          title: `Application Outcome: ${releasedOutcome}`,
          body:
            body.decision === 'SELECTED'
              ? 'Congratulations! You have been selected. Sign in to your Teacher Onboarding & Training workspace to complete your checklist and Practice Classroom.'
              : body.releasedFeedback?.trim() || `Your application outcome is: ${releasedOutcome}.`,
          deepLink: body.decision === 'SELECTED' ? '/teacher/training' : '/applicant',
        });
      }

      return reply.send({ ok: true, applicationId: id, decision: body.decision, stage: nextStage, teacherUserId });
    }
  );

  // =========================================================================
  // 3. SELECTED TEACHER ONBOARDING, TRAINING & ISOLATED PRACTICE CLASSROOM
  // =========================================================================

  app.get('/api/v1/teacher/onboarding', { preHandler: requireRoles(ctx, ['TEACHER']) }, async (req, reply) => {
    const user = req.authUser!;
    const [checklistRes, trainingRes, practiceRes] = await Promise.all([
      ctx.db.query(
        'SELECT * FROM teacher_onboarding_checklist WHERE teacher_user_id = $1 ORDER BY created_at ASC',
        [user.id]
      ),
      ctx.db.query(
        `SELECT tta.*, tm.code, tm.title, tm.description, tm.module_type, tm.passing_score, tm.is_required
         FROM teacher_training_assignments tta
         JOIN training_modules tm ON tm.id = tta.module_id
         WHERE tta.teacher_user_id = $1
         ORDER BY tta.created_at ASC`,
        [user.id]
      ),
      ctx.db.query(
        'SELECT id, title, audio_video_tested, handover_tested, homework_tested, updated_at FROM practice_classroom_sessions WHERE teacher_user_id = $1 ORDER BY updated_at DESC LIMIT 1',
        [user.id]
      ),
    ]);

    const requiredChecklist = checklistRes.rows.filter((c) => c.is_required);
    const checklistDone = requiredChecklist.filter((c) => c.status === 'COMPLETED').length;
    const requiredTraining = trainingRes.rows.filter((t) => t.is_required);
    const trainingDone = requiredTraining.filter((t) => ['PASSED', 'SIGNED_OFF'].includes(t.status)).length;

    return reply.send({
      lifecycleStatus: user.teacherLifecycleStatus ?? 'ACTIVE',
      teacherLifecycleStatus: user.teacherLifecycleStatus ?? 'ACTIVE',
      checklist: checklistRes.rows,
      trainingAssignments: trainingRes.rows,
      practiceSession: practiceRes.rows[0] ?? null,
      readinessSummary: {
        checklistCompleted: checklistDone,
        checklistTotal: requiredChecklist.length,
        completedChecklist: checklistDone,
        requiredChecklist: requiredChecklist.length,
        trainingCompleted: trainingDone,
        trainingTotal: requiredTraining.length,
        completedModules: trainingDone,
        requiredModules: requiredTraining.length,
        readyForActivation:
          requiredChecklist.length > 0 &&
          checklistDone === requiredChecklist.length &&
          trainingDone === requiredTraining.length,
      },
    });
  });

  app.post(
    '/api/v1/teacher/onboarding/checklist/:itemKey',
    { preHandler: requireRoles(ctx, ['TEACHER']) },
    async (req, reply) => {
      const { itemKey } = req.params as { itemKey: string };
      const body = (req.body as { evidenceText?: string; acceptAgreement?: boolean }) ?? {};
      const res = await ctx.db.query(
        'SELECT * FROM teacher_onboarding_checklist WHERE teacher_user_id = $1 AND item_key = $2',
        [req.authUser!.id, itemKey]
      );
      if (res.rows.length === 0) return reply.code(404).send({ error: 'CHECKLIST_ITEM_NOT_FOUND' });
      const item = res.rows[0];

      const nextStatus = item.item_type === 'AGREEMENT' && body.acceptAgreement ? 'COMPLETED' : 'SUBMITTED';
      await ctx.db.query(
        `UPDATE teacher_onboarding_checklist
         SET status = $1,
             evidence_text = COALESCE($2, evidence_text),
             completed_at = CASE WHEN $1 = 'COMPLETED' THEN NOW() ELSE completed_at END,
             updated_at = NOW()
         WHERE id = $3`,
        [nextStatus, body.evidenceText?.trim() ?? (body.acceptAgreement ? 'Digitally accepted by selected teacher' : null), item.id]
      );
      return reply.send({ ok: true, itemKey, status: nextStatus });
    }
  );

  app.post(
    '/api/v1/teacher/training/:assignmentId/submit',
    { preHandler: requireRoles(ctx, ['TEACHER']) },
    async (req, reply) => {
      const { assignmentId } = req.params as { assignmentId: string };
      const body = (req.body as { progressPct?: number; quizScore?: number; submissionText?: string }) ?? {};
      const res = await ctx.db.query(
        `SELECT tta.*, tm.module_type, tm.passing_score
         FROM teacher_training_assignments tta
         JOIN training_modules tm ON tm.id = tta.module_id
         WHERE tta.id = $1 AND tta.teacher_user_id = $2`,
        [assignmentId, req.authUser!.id]
      );
      if (res.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const row = res.rows[0];

      const maxAllowed = 1 + Number(row.retakes_allowed ?? 2);
      if (Number(row.attempts_used) >= maxAllowed && row.status !== 'NEEDS_RETAKE') {
        return reply.code(409).send({ error: 'MAX_ATTEMPTS_REACHED', message: 'Contact your Training Coordinator to authorize an additional retake.' });
      }

      const nextAttempts = Number(row.attempts_used) + 1;
      const progress = Math.max(0, Math.min(100, Number(body.progressPct ?? 100)));
      let nextStatus = 'SUBMITTED';
      if (row.module_type === 'QUIZ' && typeof body.quizScore === 'number') {
        nextStatus = body.quizScore >= Number(row.passing_score) ? 'PASSED' : 'NEEDS_RETAKE';
      } else if (row.module_type === 'COURSE' && progress === 100) {
        nextStatus = 'PASSED';
      }

      await ctx.db.query(
        `UPDATE teacher_training_assignments
         SET progress_pct = $1,
             quiz_score = COALESCE($2, quiz_score),
             submission_text = COALESCE($3, submission_text),
             attempts_used = $4,
             status = $5,
             submitted_at = NOW(),
             updated_at = NOW()
         WHERE id = $6`,
        [progress, body.quizScore ?? null, body.submissionText?.trim() ?? null, nextAttempts, nextStatus, assignmentId]
      );

      // Sync checklist auto-completion for quiz / training modules
      if (row.module_type === 'QUIZ' && nextStatus === 'PASSED') {
        await ctx.db.query(
          `UPDATE teacher_onboarding_checklist SET status = 'COMPLETED', completed_at = NOW(), updated_at = NOW()
           WHERE teacher_user_id = $1 AND item_key = 'safeguarding_quiz'`,
          [req.authUser!.id]
        );
      }

      return reply.send({ ok: true, assignmentId, status: nextStatus, attemptsUsed: nextAttempts, quizScore: body.quizScore ?? null });
    }
  );

  // Isolated Practice Classroom Sandbox (NEVER touches bookings, credits, assignments, or real learners!)
  app.get('/api/v1/teacher/practice-classroom', { preHandler: requireRoles(ctx, ['TEACHER']) }, async (req, reply) => {
    const user = req.authUser!;
    let res = await ctx.db.query(
      'SELECT * FROM practice_classroom_sessions WHERE teacher_user_id = $1 ORDER BY updated_at DESC LIMIT 1',
      [user.id]
    );
    if (res.rows.length === 0) {
      const id = crypto.randomUUID();
      const defaultBoards = [{ id: crypto.randomUUID(), name: 'Practice Board 1', strokes: [] }];
      await ctx.db.query(
        `INSERT INTO practice_classroom_sessions (id, teacher_user_id, title, boards_json)
         VALUES ($1, $2, 'Practice Sandbox Classroom', $3::jsonb)`,
        [id, user.id, JSON.stringify(defaultBoards)]
      );
      res = await ctx.db.query('SELECT * FROM practice_classroom_sessions WHERE id = $1', [id]);
    }
    return reply.send({ session: res.rows[0], practice: res.rows[0], isolatedSandbox: true, isIsolatedSandbox: true });
  });

  app.put('/api/v1/teacher/practice-classroom', { preHandler: requireRoles(ctx, ['TEACHER']) }, async (req, reply) => {
    const user = req.authUser!;
    const body = (req.body as {
      boards?: unknown[];
      materials?: unknown[];
      practiceHomework?: unknown[];
      boardControlMode?: 'TEACHER_ONLY' | 'STUDENT_ONLY' | 'COLLABORATIVE';
      audioVideoTested?: boolean;
      handoverTested?: boolean;
      homeworkTested?: boolean;
    }) ?? {};

    let res = await ctx.db.query(
      'SELECT id FROM practice_classroom_sessions WHERE teacher_user_id = $1 ORDER BY updated_at DESC LIMIT 1',
      [user.id]
    );
    let sessionId = res.rows[0]?.id;
    if (!sessionId) {
      sessionId = crypto.randomUUID();
      await ctx.db.query(
        `INSERT INTO practice_classroom_sessions (id, teacher_user_id) VALUES ($1, $2)`,
        [sessionId, user.id]
      );
    }

    const updated = await ctx.db.query(
      `UPDATE practice_classroom_sessions
       SET boards_json = COALESCE($1::jsonb, boards_json),
           materials_json = COALESCE($2::jsonb, materials_json),
           practice_homework_json = COALESCE($3::jsonb, practice_homework_json),
           board_control_mode = COALESCE($4, board_control_mode),
           audio_video_tested = COALESCE($5, audio_video_tested),
           handover_tested = COALESCE($6, handover_tested),
           homework_tested = COALESCE($7, homework_tested),
           updated_at = NOW()
       WHERE id = $8
       RETURNING *`,
      [
        body.boards ? JSON.stringify(body.boards) : null,
        body.materials ? JSON.stringify(body.materials) : null,
        body.practiceHomework ? JSON.stringify(body.practiceHomework) : null,
        body.boardControlMode ?? null,
        body.audioVideoTested ?? null,
        body.handoverTested ?? null,
        body.homeworkTested ?? null,
        sessionId,
      ]
    );

    return reply.send({ session: updated.rows[0], practice: updated.rows[0], isolatedSandbox: true, isIsolatedSandbox: true });
  });

  // =========================================================================
  // 4. TRAINING COORDINATOR & ONBOARDING STAFF ACTIVATION CONTROLS
  // =========================================================================

  app.get(
    '/api/v1/staff/training/modules',
    { preHandler: requireRoles(ctx, ['TRAINING_COORDINATOR', 'ONBOARDING_STAFF', 'OPS', 'ADMIN']) },
    async (_req, reply) => {
      const res = await ctx.db.query('SELECT * FROM training_modules ORDER BY code ASC, version DESC');
      return reply.send({ modules: res.rows });
    }
  );

  app.post(
    '/api/v1/staff/training/modules',
    { preHandler: requirePermission(ctx, 'training:manage_modules') },
    async (req, reply) => {
      const body = req.body as {
        code?: string;
        title?: string;
        description?: string;
        moduleType?: 'COURSE' | 'QUIZ' | 'MOCK_LESSON' | 'AGREEMENT';
        passingScore?: number;
        isRequired?: boolean;
      };
      if (!body?.code || !body?.title) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'code and title are required' });
      }
      const code = body.code.trim().toUpperCase();
      const maxVerRes = await ctx.db.query<{ max_ver: number | null }>(
        'SELECT MAX(version) AS max_ver FROM training_modules WHERE code = $1',
        [code]
      );
      const nextVersion = Number(maxVerRes.rows[0]?.max_ver ?? 0) + 1;
      const id = crypto.randomUUID();
      await ctx.db.query(
        `INSERT INTO training_modules (id, code, version, title, description, module_type, passing_score, is_required, is_active, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,$9)`,
        [
          id,
          code,
          nextVersion,
          body.title.trim(),
          body.description?.trim() ?? '',
          body.moduleType ?? 'COURSE',
          body.passingScore ?? 80,
          body.isRequired ?? true,
          req.authUser!.id,
        ]
      );
      return reply.code(201).send({ id, code, version: nextVersion, title: body.title.trim() });
    }
  );

  app.post(
    '/api/v1/staff/training/assign',
    { preHandler: requirePermission(ctx, 'training:manage_modules') },
    async (req, reply) => {
      const body = req.body as { teacherUserId?: string; moduleId?: string; dueAt?: string };
      if (!body?.teacherUserId || !body?.moduleId) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'teacherUserId and moduleId are required' });
      }
      const modRes = await ctx.db.query('SELECT id, version, title FROM training_modules WHERE id = $1', [body.moduleId]);
      if (modRes.rows.length === 0) return reply.code(404).send({ error: 'MODULE_NOT_FOUND' });

      const id = crypto.randomUUID();
      await ctx.db.query(
        `INSERT INTO teacher_training_assignments (id, teacher_user_id, module_id, module_version, assigned_by, due_at, status)
         VALUES ($1,$2,$3,$4,$5,$6,'ASSIGNED')`,
        [
          id,
          body.teacherUserId,
          body.moduleId,
          modRes.rows[0].version,
          req.authUser!.id,
          body.dueAt ?? new Date(Date.now() + 7 * 86400_000).toISOString(),
        ]
      );
      await ctx.notifyUser({
        userId: body.teacherUserId,
        title: `Training Module Assigned: ${modRes.rows[0].title} (v${modRes.rows[0].version})`,
        body: 'A new training module has been assigned to your onboarding checklist.',
        deepLink: '/teacher/training',
      });
      return reply.code(201).send({ id, moduleVersion: modRes.rows[0].version });
    }
  );

  app.get(
    '/api/v1/staff/training/queue',
    { preHandler: requireRoles(ctx, ['TRAINING_COORDINATOR', 'ONBOARDING_STAFF', 'OPS', 'ADMIN']) },
    async (_req, reply) => {
      const [teachersRes, assignmentsRes, checklistRes] = await Promise.all([
        ctx.db.query(
          `SELECT u.id, u.full_name, u.email, u.iana_time_zone, u.teacher_lifecycle_status,
                  ta.id AS application_id, ta.stage
           FROM users u
           LEFT JOIN teacher_applications ta ON ta.applicant_user_id = u.id OR ta.teacher_user_id = u.id
           WHERE u.role = 'TEACHER' AND u.teacher_lifecycle_status IN ('SELECTED_TRAINING', 'APPLICANT')
           ORDER BY u.updated_at DESC`
        ),
        ctx.db.query(
          `SELECT tta.*, tm.code, tm.title, tm.module_type, tm.is_required, u.full_name AS teacher_name, u.email AS teacher_email
           FROM teacher_training_assignments tta
           JOIN training_modules tm ON tm.id = tta.module_id
           JOIN users u ON u.id = tta.teacher_user_id
           ORDER BY tta.updated_at DESC`
        ),
        ctx.db.query(
          `SELECT toc.*, u.full_name AS teacher_name
           FROM teacher_onboarding_checklist toc
           JOIN users u ON u.id = toc.teacher_user_id
           ORDER BY toc.created_at ASC`
        ),
      ]);
      return reply.send({
        candidates: teachersRes.rows,
        trainingAssignments: assignmentsRes.rows,
        checklistItems: checklistRes.rows,
      });
    }
  );

  app.post(
    '/api/v1/staff/training/:assignmentId/review',
    { preHandler: requirePermission(ctx, 'training:review_readiness') },
    async (req, reply) => {
      const { assignmentId } = req.params as { assignmentId: string };
      const body = req.body as { decision?: 'PASSED' | 'SIGNED_OFF' | 'NEEDS_RETAKE'; feedback?: string };
      if (!['PASSED', 'SIGNED_OFF', 'NEEDS_RETAKE'].includes(body?.decision ?? '')) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'decision must be PASSED, SIGNED_OFF, or NEEDS_RETAKE' });
      }
      const res = await ctx.db.query(
        `SELECT tta.*, tm.module_type FROM teacher_training_assignments tta
         JOIN training_modules tm ON tm.id = tta.module_id
         WHERE tta.id = $1`,
        [assignmentId]
      );
      if (res.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const row = res.rows[0];

      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `UPDATE teacher_training_assignments
           SET status = $1,
               feedback = $2,
               reviewer_user_id = $3,
               reviewed_at = NOW(),
               retakes_allowed = CASE WHEN $1 = 'NEEDS_RETAKE' THEN retakes_allowed + 1 ELSE retakes_allowed END,
               updated_at = NOW()
           WHERE id = $4`,
          [body.decision, body.feedback?.trim() ?? null, req.authUser!.id, assignmentId]
        );

        if (row.module_type === 'MOCK_LESSON' && ['PASSED', 'SIGNED_OFF'].includes(body.decision!)) {
          await tx.query(
            `UPDATE teacher_onboarding_checklist
             SET status = 'COMPLETED', verified_by = $1, verified_at = NOW(), completed_at = NOW(), updated_at = NOW()
             WHERE teacher_user_id = $2 AND item_key = 'practical_mock_signoff'`,
            [req.authUser!.id, row.teacher_user_id]
          );
        }

        // If all required training assignments are now PASSED/SIGNED_OFF, mark training checklist item COMPLETED
        const remaining = await tx.query<{ c: number }>(
          `SELECT COUNT(*)::int AS c
           FROM teacher_training_assignments tta
           JOIN training_modules tm ON tm.id = tta.module_id
           WHERE tta.teacher_user_id = $1 AND tm.is_required = TRUE AND tta.status NOT IN ('PASSED', 'SIGNED_OFF')`,
          [row.teacher_user_id]
        );
        if (Number(remaining.rows[0]?.c ?? 0) === 0) {
          await tx.query(
            `UPDATE teacher_onboarding_checklist
             SET status = 'COMPLETED', verified_by = $1, verified_at = NOW(), completed_at = NOW(), updated_at = NOW()
             WHERE teacher_user_id = $2 AND item_key = 'training_modules_complete'`,
            [req.authUser!.id, row.teacher_user_id]
          );
        }
      });

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: `TRAINING_REVIEW_${body.decision}`,
        entityType: 'teacher_training_assignment',
        entityId: assignmentId,
        reason: body.feedback,
        newValue: { decision: body.decision },
        ipAddress: getClientIp(req),
      });

      await ctx.notifyUser({
        userId: row.teacher_user_id,
        title: `Training Review: ${body.decision!.replace(/_/g, ' ')}`,
        body: body.feedback?.trim() || `Your training submission was marked ${body.decision}.`,
        deepLink: '/teacher/training',
      });

      return reply.send({ ok: true, assignmentId, status: body.decision });
    }
  );

  app.post(
    '/api/v1/staff/onboarding/:teacherUserId/verify-item/:itemKey',
    { preHandler: requireRoles(ctx, ['TRAINING_COORDINATOR', 'ONBOARDING_STAFF', 'OPS', 'ADMIN']) },
    async (req, reply) => {
      const { teacherUserId, itemKey } = req.params as { teacherUserId: string; itemKey: string };
      const body = (req.body as { status?: 'COMPLETED' | 'NEEDS_REVISION'; feedback?: string }) ?? {};
      const nextStatus = body.status ?? 'COMPLETED';
      const updated = await ctx.db.query(
        `UPDATE teacher_onboarding_checklist
         SET status = $1, feedback = COALESCE($2, feedback),
             verified_by = $3, verified_at = NOW(),
             completed_at = CASE WHEN $1 = 'COMPLETED' THEN NOW() ELSE completed_at END,
             updated_at = NOW()
         WHERE teacher_user_id = $4 AND item_key = $5
         RETURNING id`,
        [nextStatus, body.feedback ?? null, req.authUser!.id, teacherUserId, itemKey]
      );
      if (updated.rows.length === 0) return reply.code(404).send({ error: 'CHECKLIST_ITEM_NOT_FOUND' });
      return reply.send({ ok: true, teacherUserId, itemKey, status: nextStatus });
    }
  );

  // Authorized Onboarding Staff: Activate Selected Teacher (Server-Enforced Readiness Gates!)
  app.post(
    '/api/v1/staff/onboarding/:teacherUserId/activate',
    { preHandler: requirePermission(ctx, 'onboarding:activate_teacher') },
    async (req, reply) => {
      const { teacherUserId } = req.params as { teacherUserId: string };
      const body = (req.body as { reason?: string; overrideGate?: boolean }) ?? {};
      const userRes = await ctx.db.query(
        `SELECT id, full_name, email, role, teacher_lifecycle_status FROM users WHERE id = $1 AND role = 'TEACHER'`,
        [teacherUserId]
      );
      if (userRes.rows.length === 0) return reply.code(404).send({ error: 'TEACHER_NOT_FOUND' });

      const overrideAuthorized =
        Boolean(body.overrideGate) &&
        hasPermission(req.authUser!.role, 'eoi:override_gate') &&
        Boolean(body.reason && body.reason.trim().length >= 10);

      if (!overrideAuthorized) {
        const [incompleteChecklist, incompleteTraining] = await Promise.all([
          ctx.db.query(
            `SELECT item_key, title, status FROM teacher_onboarding_checklist
             WHERE teacher_user_id = $1 AND is_required = TRUE AND status <> 'COMPLETED'`,
            [teacherUserId]
          ),
          ctx.db.query(
            `SELECT tm.code, tm.title, tta.status
             FROM teacher_training_assignments tta
             JOIN training_modules tm ON tm.id = tta.module_id
             WHERE tta.teacher_user_id = $1 AND tm.is_required = TRUE AND tta.status NOT IN ('PASSED', 'SIGNED_OFF')`,
            [teacherUserId]
          ),
        ]);

        if (incompleteChecklist.rows.length > 0 || incompleteTraining.rows.length > 0) {
          return reply.code(409).send({
            error: 'ONBOARDING_GATES_INCOMPLETE',
            message: 'All required onboarding checklist items and training modules must be completed before teacher activation.',
            incompleteChecklist: incompleteChecklist.rows,
            incompleteTraining: incompleteTraining.rows,
          });
        }
      }

      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `UPDATE users SET teacher_lifecycle_status = 'ACTIVE', is_active = TRUE, updated_at = NOW() WHERE id = $1`,
          [teacherUserId]
        );
        await tx.query(
          `UPDATE teacher_profiles SET is_published = TRUE, is_suspended = FALSE, updated_at = NOW() WHERE user_id = $1`,
          [teacherUserId]
        );
        const appUpdate = await tx.query<{ id: string; stage: string }>(
          `UPDATE teacher_applications
           SET stage = 'ACTIVE', teacher_user_id = $1, stage_entered_at = NOW(), updated_at = NOW()
           WHERE applicant_user_id = $1 OR teacher_user_id = $1
           RETURNING id, stage`,
          [teacherUserId]
        );
        if (appUpdate.rows.length > 0) {
          await tx.query(
            `INSERT INTO application_transitions (id, application_id, from_stage, to_stage, actor_user_id, reason, is_exception_override)
             VALUES ($1, $2, 'SELECTED_TRAINING', 'ACTIVE', $3, $4, $5)`,
            [
              crypto.randomUUID(),
              appUpdate.rows[0].id,
              req.authUser!.id,
              body.reason?.trim() || 'Onboarding gates verified; teacher activated',
              overrideAuthorized,
            ]
          );
        }
      });

      await Promise.all([
        ctx.auditLog({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          action: 'TEACHER_ACTIVATED',
          entityType: 'teacher',
          entityId: teacherUserId,
          reason: body.reason?.trim() || 'Onboarding complete',
          newValue: { teacherLifecycleStatus: 'ACTIVE', isPublished: true, overrideAuthorized },
          ipAddress: getClientIp(req),
        }),
        ctx.notifyUser({
          userId: teacherUserId,
          title: 'Your VALK Teacher Account Is Now Active!',
          body: 'You can now publish your bookable availability and deliver live 1-on-1 lessons.',
          deepLink: '/teacher',
        }),
      ]);

      return reply.send({ ok: true, teacherUserId, teacherLifecycleStatus: 'ACTIVE', isPublished: true });
    }
  );
}
