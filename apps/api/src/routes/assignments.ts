import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  assignmentDraftOrSubmitSchema,
  createAssignmentSchema,
  formatSessionForTimeZone,
  reviewAssignmentSchema,
  type AuthUser,
} from '@tutoring/shared';
import { requireAuth } from '../auth.js';
import { getClientIp, type AppContext } from '../context.js';

const ALLOWED_ATTACHMENT_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

async function canViewAssignment(ctx: AppContext, user: AuthUser, assignment: any): Promise<boolean> {
  if (user.id === assignment.teacher_user_id || user.id === assignment.learner_user_id) return true;
  if (user.role === 'OPS' || user.role === 'ADMIN') return true;
  if (user.role === 'GUARDIAN') {
    return ctx.canActForLearner(user, assignment.learner_user_id, 'READ');
  }
  return false;
}

async function notifyLinkedGuardians(
  ctx: AppContext,
  learnerUserId: string,
  title: string,
  body: string,
  deepLink: string
) {
  const guardians = await ctx.db.query<{ guardian_user_id: string; email: string }>(
    `SELECT gl.guardian_user_id, u.email
     FROM guardian_links gl JOIN users u ON u.id = gl.guardian_user_id
     WHERE gl.learner_user_id = $1 AND gl.revoked_at IS NULL`,
    [learnerUserId]
  );
  for (const g of guardians.rows) {
    await ctx.notifyUser({
      userId: g.guardian_user_id,
      title,
      body,
      deepLink,
      emailTo: g.email,
    });
  }
}

export function registerAssignmentRoutes(app: FastifyInstance, ctx: AppContext) {
  // 1. Upload Private Assignment or Homework Submission Attachment (Teacher or Student)
  app.post('/api/v1/assignments/attachments/upload', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const user = req.authUser!;
    if (!['TEACHER', 'STUDENT', 'OPS', 'ADMIN'].includes(user.role)) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Guardians have read-only homework access.' });
    }

    const body = (req.body as {
      fileName?: string;
      mimeType?: string;
      contentBase64?: string;
    }) ?? {};

    if (!body.fileName || !body.mimeType || !ALLOWED_ATTACHMENT_MIMES.has(body.mimeType) || !body.contentBase64) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Supported attachment types: PDF, PNG, JPEG, WEBP, and DOCX.',
      });
    }

    const content = Buffer.from(body.contentBase64, 'base64');
    if (content.byteLength === 0 || content.byteLength > 15 * 1024 * 1024) {
      return reply.code(400).send({ error: 'INVALID_FILE_SIZE', message: 'Attachment must be between 1 byte and 15 MB.' });
    }

    const stored = await ctx.adapters.storage.putPrivateObject({
      prefix: `assignments/${user.id}`,
      fileName: body.fileName.slice(0, 180),
      mimeType: body.mimeType,
      content,
    });

    return reply.code(201).send({
      fileName: body.fileName.slice(0, 180),
      mimeType: body.mimeType,
      sizeBytes: content.byteLength,
      storageKey: stored.storageKey,
    });
  });

  // 2. Teacher Creates Assignment (During or After Lesson)
  app.post('/api/v1/assignments', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const user = req.authUser!;
    if (user.role !== 'TEACHER') {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only teachers can create homework assignments.' });
    }

    const parsed = createAssignmentSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const d = parsed.data;

    // Verify teacher has a booking relationship with this learner (or owns the specified booking)
    if (d.bookingId) {
      const bRes = await ctx.db.query(
        'SELECT id, teacher_user_id, learner_user_id FROM bookings WHERE id = $1',
        [d.bookingId]
      );
      if (bRes.rows.length === 0) return reply.code(404).send({ error: 'BOOKING_NOT_FOUND' });
      if (bRes.rows[0].teacher_user_id !== user.id || bRes.rows[0].learner_user_id !== d.learnerId) {
        return reply.code(403).send({ error: 'FORBIDDEN', message: 'Booking does not match teacher and learner.' });
      }
    } else {
      const rel = await ctx.db.query(
        'SELECT 1 FROM bookings WHERE teacher_user_id = $1 AND learner_user_id = $2 LIMIT 1',
        [user.id, d.learnerId]
      );
      if (rel.rows.length === 0) {
        return reply.code(403).send({ error: 'FORBIDDEN', message: 'You can only assign homework to your booked learners.' });
      }
    }

    const id = crypto.randomUUID();
    const res = await ctx.db.query(
      `INSERT INTO assignments (
         id, booking_id, whiteboard_id, teacher_user_id, learner_user_id,
         title, instructions, attachments_json, due_at_utc, allow_resubmission, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,'ASSIGNED')
       RETURNING *`,
      [
        id,
        d.bookingId ?? null,
        d.whiteboardId ?? null,
        user.id,
        d.learnerId,
        d.title.trim(),
        d.instructions.trim(),
        JSON.stringify(d.attachments),
        d.dueAtUtc,
        d.allowResubmission,
      ]
    );

    const learnerRes = await ctx.db.query<{ email: string; full_name: string; iana_time_zone: string }>(
      'SELECT email, full_name, iana_time_zone FROM users WHERE id = $1',
      [d.learnerId]
    );
    const learner = learnerRes.rows[0];
    const dueForLearner = formatSessionForTimeZone(d.dueAtUtc, d.dueAtUtc, learner?.iana_time_zone || 'UTC');

    if (learner) {
      await ctx.notifyUser({
        userId: d.learnerId,
        title: `New Homework: ${d.title.trim()}`,
        body: `${user.fullName} assigned "${d.title.trim()}". Due ${dueForLearner.fullLabel}.`,
        deepLink: '/student?tab=homework',
        emailTo: learner.email,
      });
    }

    await notifyLinkedGuardians(
      ctx,
      d.learnerId,
      `Homework Assigned for ${learner?.full_name ?? 'your learner'}: ${d.title.trim()}`,
      `${user.fullName} posted a new assignment due ${dueForLearner.localDate} (${dueForLearner.zoneAbbr}). Track submission status and teacher feedback in VALK.`,
      '/student?tab=homework'
    );

    await ctx.auditLog({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'ASSIGNMENT_CREATED',
      entityType: 'assignment',
      entityId: id,
      newValue: { bookingId: d.bookingId ?? null, learnerId: d.learnerId, title: d.title.trim() },
      ipAddress: getClientIp(req),
    });

    return reply.code(201).send({ assignment: res.rows[0] });
  });

  // 3. List Assignments (Role-Scoped; Student Drafts Strictly Hidden from Teacher & Guardian!)
  app.get('/api/v1/assignments', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const user = req.authUser!;
    const { bookingId, learnerId, viewerTimeZone } = req.query as {
      bookingId?: string;
      learnerId?: string;
      viewerTimeZone?: string;
    };

    const params: unknown[] = [];
    const where: string[] = [];

    if (user.role === 'TEACHER') {
      params.push(user.id);
      where.push(`a.teacher_user_id = $${params.length}`);
    } else if (user.role === 'STUDENT') {
      params.push(user.id);
      where.push(`a.learner_user_id = $${params.length}`);
    } else if (user.role === 'GUARDIAN') {
      params.push(user.id);
      where.push(
        `a.learner_user_id IN (SELECT learner_user_id FROM guardian_links WHERE guardian_user_id = $${params.length} AND revoked_at IS NULL)`
      );
    } else if (!['OPS', 'ADMIN'].includes(user.role)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    if (bookingId) {
      params.push(bookingId);
      where.push(`a.booking_id = $${params.length}`);
    }
    if (learnerId) {
      params.push(learnerId);
      where.push(`a.learner_user_id = $${params.length}`);
    }

    const sql = `
      SELECT a.*,
             tu.full_name AS teacher_name,
             lu.full_name AS learner_name,
             bk.subject AS booking_subject,
             bk.starts_at_utc AS booking_starts_at_utc,
             wb.name AS board_name
      FROM assignments a
      JOIN users tu ON tu.id = a.teacher_user_id
      JOIN users lu ON lu.id = a.learner_user_id
      LEFT JOIN bookings bk ON bk.id = a.booking_id
      LEFT JOIN classroom_whiteboards wb ON wb.id = a.whiteboard_id
      ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY a.due_at_utc ASC, a.created_at DESC
    `;

    const res = await ctx.db.query(sql, params);
    const assignmentIds = res.rows.map((r: any) => r.id);

    const submissionsMap = new Map<string, any[]>();
    const draftsMap = new Map<string, any>();

    if (assignmentIds.length > 0) {
      const subRes = await ctx.db.query(
        `SELECT * FROM assignment_submissions
         WHERE assignment_id = ANY($1::uuid[])
         ORDER BY version DESC, updated_at DESC`,
        [assignmentIds]
      );
      for (const s of subRes.rows) {
        if (s.is_draft) {
          // STRICT PRIVACY: Only the owning student ever receives their private draft!
          if (user.id === s.learner_user_id) {
            draftsMap.set(s.assignment_id, s);
          }
        } else {
          const list = submissionsMap.get(s.assignment_id) ?? [];
          list.push(s);
          submissionsMap.set(s.assignment_id, list);
        }
      }
    }

    const tz = viewerTimeZone || user.ianaTimeZone || 'UTC';
    const items = res.rows.map((a: any) => {
      const submissions = submissionsMap.get(a.id) ?? [];
      const latestSubmission = submissions[0] ?? null;
      const draft = user.id === a.learner_user_id ? (draftsMap.get(a.id) ?? null) : null;
      const isOverdue = ['ASSIGNED', 'NEEDS_REVISION'].includes(a.status) && Date.parse(a.due_at_utc) < Date.now();
      return {
        id: a.id,
        bookingId: a.booking_id,
        whiteboardId: a.whiteboard_id,
        boardName: a.board_name ?? null,
        bookingSubject: a.booking_subject ?? null,
        teacherUserId: a.teacher_user_id,
        teacherName: a.teacher_name,
        learnerUserId: a.learner_user_id,
        learnerName: a.learner_name,
        title: a.title,
        instructions: a.instructions,
        attachments: Array.isArray(a.attachments_json) ? a.attachments_json : [],
        dueAtUtc: a.due_at_utc,
        dueDisplay: formatSessionForTimeZone(a.due_at_utc, a.due_at_utc, tz),
        allowResubmission: Boolean(a.allow_resubmission),
        status: a.status,
        isOverdue,
        createdAt: a.created_at,
        updatedAt: a.updated_at,
        latestSubmission,
        submissions,
        ...(user.id === a.learner_user_id ? { draft } : {}),
      };
    });

    return reply.send({ assignments: items });
  });

  // 4. Get Assignment Detail (Strict Record Isolation + Draft Privacy)
  app.get('/api/v1/assignments/:assignmentId', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { assignmentId } = req.params as { assignmentId: string };
    const { viewerTimeZone } = req.query as { viewerTimeZone?: string };
    const user = req.authUser!;

    const res = await ctx.db.query(
      `SELECT a.*, tu.full_name AS teacher_name, lu.full_name AS learner_name, bk.subject AS booking_subject, wb.name AS board_name
       FROM assignments a
       JOIN users tu ON tu.id = a.teacher_user_id
       JOIN users lu ON lu.id = a.learner_user_id
       LEFT JOIN bookings bk ON bk.id = a.booking_id
       LEFT JOIN classroom_whiteboards wb ON wb.id = a.whiteboard_id
       WHERE a.id = $1`,
      [assignmentId]
    );
    if (res.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    const a = res.rows[0];

    if (!(await canViewAssignment(ctx, user, a))) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Not authorized to view this assignment.' });
    }

    const subRes = await ctx.db.query(
      'SELECT * FROM assignment_submissions WHERE assignment_id = $1 ORDER BY version DESC, updated_at DESC',
      [assignmentId]
    );
    const submissions = subRes.rows.filter((s: any) => !s.is_draft);
    const draft = user.id === a.learner_user_id ? (subRes.rows.find((s: any) => s.is_draft) ?? null) : null;
    const tz = viewerTimeZone || user.ianaTimeZone || 'UTC';

    return reply.send({
      assignment: {
        id: a.id,
        bookingId: a.booking_id,
        whiteboardId: a.whiteboard_id,
        boardName: a.board_name ?? null,
        bookingSubject: a.booking_subject ?? null,
        teacherUserId: a.teacher_user_id,
        teacherName: a.teacher_name,
        learnerUserId: a.learner_user_id,
        learnerName: a.learner_name,
        title: a.title,
        instructions: a.instructions,
        attachments: Array.isArray(a.attachments_json) ? a.attachments_json : [],
        dueAtUtc: a.due_at_utc,
        dueDisplay: formatSessionForTimeZone(a.due_at_utc, a.due_at_utc, tz),
        allowResubmission: Boolean(a.allow_resubmission),
        status: a.status,
        isOverdue: ['ASSIGNED', 'NEEDS_REVISION'].includes(a.status) && Date.parse(a.due_at_utc) < Date.now(),
        submissions,
        ...(user.id === a.learner_user_id ? { draft } : {}),
      },
    });
  });

  // 5. Signed Access URL for Assignment / Submission Attachment (Blocks Draft Attachments for Non-Students)
  app.get('/api/v1/assignments/:assignmentId/attachments/url', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { assignmentId } = req.params as { assignmentId: string };
    const { storageKey } = req.query as { storageKey?: string };
    if (!storageKey) return reply.code(400).send({ error: 'MISSING_STORAGE_KEY' });

    const user = req.authUser!;
    const aRes = await ctx.db.query('SELECT * FROM assignments WHERE id = $1', [assignmentId]);
    if (aRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    const a = aRes.rows[0];
    if (!(await canViewAssignment(ctx, user, a))) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const allowedAttachments: Array<{ storageKey: string; mimeType: string; fileName: string }> = [
      ...(Array.isArray(a.attachments_json) ? a.attachments_json : []),
    ];

    const subRes = await ctx.db.query(
      'SELECT is_draft, learner_user_id, attachments_json FROM assignment_submissions WHERE assignment_id = $1',
      [assignmentId]
    );
    for (const s of subRes.rows) {
      if (s.is_draft && s.learner_user_id !== user.id) continue;
      if (Array.isArray(s.attachments_json)) {
        allowedAttachments.push(...s.attachments_json);
      }
    }

    const match = allowedAttachments.find((att) => att.storageKey === storageKey);
    if (!match) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Attachment not accessible.' });
    }

    const signed = await ctx.adapters.storage.createShortLivedAccessUrl({
      storageKey: match.storageKey,
      ttlSeconds: 300,
      audienceUserId: user.id,
      responseContentType: match.mimeType,
    });
    return reply.send({
      url: signed.url,
      fileName: match.fileName,
      mimeType: match.mimeType,
      expiresAt: signed.expiresAt,
    });
  });

  // 6. Student Saves Private Draft (Strictly Invisible to Teacher & Guardian)
  app.put('/api/v1/assignments/:assignmentId/draft', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { assignmentId } = req.params as { assignmentId: string };
    const user = req.authUser!;

    const aRes = await ctx.db.query('SELECT * FROM assignments WHERE id = $1', [assignmentId]);
    if (aRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    const a = aRes.rows[0];
    if (a.learner_user_id !== user.id) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the assigned student can save a private homework draft.' });
    }

    const parsed = assignmentDraftOrSubmitSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const d = parsed.data;

    const existing = await ctx.db.query(
      'SELECT id FROM assignment_submissions WHERE assignment_id = $1 AND learner_user_id = $2 AND is_draft = TRUE LIMIT 1',
      [assignmentId, user.id]
    );

    let draftRow: any;
    if (existing.rows.length > 0) {
      const upd = await ctx.db.query(
        `UPDATE assignment_submissions
         SET response_text = $1, attachments_json = $2::jsonb, updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [d.responseText ?? '', JSON.stringify(d.attachments), existing.rows[0].id]
      );
      draftRow = upd.rows[0];
    } else {
      const ins = await ctx.db.query(
        `INSERT INTO assignment_submissions (id, assignment_id, learner_user_id, version, is_draft, response_text, attachments_json)
         VALUES ($1, $2, $3, 0, TRUE, $4, $5::jsonb)
         RETURNING *`,
        [crypto.randomUUID(), assignmentId, user.id, d.responseText ?? '', JSON.stringify(d.attachments)]
      );
      draftRow = ins.rows[0];
    }

    return reply.send({ ok: true, draft: draftRow, savedAt: draftRow.updated_at });
  });

  // 7. Student Submits Homework (Supports Typed Response, Files, Handwritten Photos, Resubmission)
  app.post('/api/v1/assignments/:assignmentId/submit', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { assignmentId } = req.params as { assignmentId: string };
    const user = req.authUser!;

    const aRes = await ctx.db.query('SELECT * FROM assignments WHERE id = $1', [assignmentId]);
    if (aRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    const a = aRes.rows[0];
    if (a.learner_user_id !== user.id) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the assigned student can submit this homework.' });
    }

    const parsed = assignmentDraftOrSubmitSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const d = parsed.data;
    if (!d.responseText?.trim() && d.attachments.length === 0) {
      return reply.code(400).send({
        error: 'EMPTY_SUBMISSION',
        message: 'Provide a typed answer or attach a file/photo of handwritten work before submitting.',
      });
    }

    if ((a.status === 'SUBMITTED' || a.status === 'REVIEWED') && !a.allow_resubmission) {
      return reply.code(409).send({
        error: 'RESUBMISSION_NOT_ALLOWED',
        message: 'Resubmission is disabled for this assignment.',
      });
    }

    const submission = await ctx.db.transaction(async (tx) => {
      const maxRes = await tx.query<{ max_ver: number | null }>(
        'SELECT MAX(version) AS max_ver FROM assignment_submissions WHERE assignment_id = $1 AND is_draft = FALSE',
        [assignmentId]
      );
      const nextVersion = Number(maxRes.rows[0]?.max_ver ?? 0) + 1;

      const subRes = await tx.query(
        `INSERT INTO assignment_submissions (
           id, assignment_id, learner_user_id, version, is_draft, response_text, attachments_json, submitted_at
         ) VALUES ($1,$2,$3,$4,FALSE,$5,$6::jsonb,NOW())
         RETURNING *`,
        [crypto.randomUUID(), assignmentId, user.id, nextVersion, d.responseText?.trim() ?? '', JSON.stringify(d.attachments)]
      );

      // Clear student's private draft after final submission
      await tx.query(
        'DELETE FROM assignment_submissions WHERE assignment_id = $1 AND learner_user_id = $2 AND is_draft = TRUE',
        [assignmentId, user.id]
      );

      await tx.query(
        `UPDATE assignments SET status = 'SUBMITTED', updated_at = NOW() WHERE id = $1`,
        [assignmentId]
      );
      return subRes.rows[0];
    });

    const teacherRes = await ctx.db.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [a.teacher_user_id]);
    await ctx.notifyUser({
      userId: a.teacher_user_id,
      title: `Homework Submitted: ${a.title}`,
      body: `${user.fullName} submitted "${a.title}" (v${submission.version}). Review and leave feedback in your Teacher Portal.`,
      deepLink: '/teacher?tab=homework',
      emailTo: teacherRes.rows[0]?.email,
    });

    return reply.code(201).send({
      ok: true,
      status: 'SUBMITTED',
      submission,
      submittedAt: submission.submitted_at,
    });
  });

  // 8. Teacher Reviews Submission (Leave Feedback + Mark Reviewed or Return for Revision)
  app.post('/api/v1/assignments/:assignmentId/review', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { assignmentId } = req.params as { assignmentId: string };
    const user = req.authUser!;

    const aRes = await ctx.db.query('SELECT * FROM assignments WHERE id = $1', [assignmentId]);
    if (aRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    const a = aRes.rows[0];
    if (a.teacher_user_id !== user.id) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the assigning teacher can review this homework.' });
    }

    const parsed = reviewAssignmentSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const d = parsed.data;

    const latestSubRes = await ctx.db.query(
      `SELECT id FROM assignment_submissions
       WHERE assignment_id = $1 AND is_draft = FALSE
       ORDER BY version DESC LIMIT 1`,
      [assignmentId]
    );
    if (latestSubRes.rows.length === 0) {
      return reply.code(409).send({ error: 'NO_SUBMISSION_YET', message: 'Wait for the student to submit before reviewing.' });
    }

    const reviewed = await ctx.db.transaction(async (tx) => {
      const subUpd = await tx.query(
        `UPDATE assignment_submissions
         SET teacher_feedback = $1,
             reviewed_by_user_id = $2,
             reviewed_at = NOW(),
             outcome = $3,
             updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [d.feedback.trim(), user.id, d.outcome, latestSubRes.rows[0].id]
      );
      await tx.query('UPDATE assignments SET status = $1, updated_at = NOW() WHERE id = $2', [d.outcome, assignmentId]);
      return subUpd.rows[0];
    });

    const learnerRes = await ctx.db.query<{ email: string; full_name: string }>(
      'SELECT email, full_name FROM users WHERE id = $1',
      [a.learner_user_id]
    );
    const statusLabel = d.outcome === 'NEEDS_REVISION' ? 'Returned for Revision' : 'Reviewed';

    await ctx.notifyUser({
      userId: a.learner_user_id,
      title: `Homework ${statusLabel}: ${a.title}`,
      body: `${user.fullName} marked "${a.title}" as ${statusLabel}: "${d.feedback.trim()}"`,
      deepLink: '/student?tab=homework',
      emailTo: learnerRes.rows[0]?.email,
    });

    await notifyLinkedGuardians(
      ctx,
      a.learner_user_id,
      `${learnerRes.rows[0]?.full_name ?? 'Learner'}'s Homework ${statusLabel}: ${a.title}`,
      `Teacher feedback from ${user.fullName}: "${d.feedback.trim()}"`,
      '/student?tab=homework'
    );

    return reply.send({ ok: true, status: d.outcome, submission: reviewed });
  });
}
