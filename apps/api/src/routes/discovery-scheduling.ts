import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  availabilityExceptionSchema,
  availabilityRuleSchema,
  courseRequestSchema,
  formatSessionForTimeZone,
  generateBookableSlots,
  isValidIanaTimeZone,
} from '@tutoring/shared';
import { authenticateRequest, requireAuth, requirePermission, requireRoles } from '../auth.js';
import { getClientIp, type AppContext } from '../context.js';

export function registerDiscoveryAndSchedulingRoutes(app: FastifyInstance, ctx: AppContext) {
  // Public Catalog
  app.get('/api/v1/public/catalog', async (_req, reply) => {
    const res = await ctx.db.query(
      'SELECT id, category, name FROM catalog_items WHERE is_active = TRUE ORDER BY category, name'
    );
    const grouped: Record<string, string[]> = { SUBJECT: [], GRADE: [], CURRICULUM: [], LANGUAGE: [] };
    for (const r of res.rows) {
      if (!grouped[r.category]) grouped[r.category] = [];
      grouped[r.category].push(r.name);
    }
    return reply.send({ catalog: grouped });
  });

  // Public Approved Active Teacher Directory (STRICTLY excludes private applications & compensation!)
  app.get('/api/v1/public/teachers', async (req, reply) => {
    const { subject, grade, curriculum, language, search } = req.query as {
      subject?: string;
      grade?: string;
      curriculum?: string;
      language?: string;
      search?: string;
    };

    const res = await ctx.db.query(
      `SELECT u.id, u.full_name, tp.headline, tp.bio, tp.approved_qualifications,
              tp.subjects_json, tp.grade_levels_json, tp.curricula_json, tp.languages_json,
              tp.teaching_approach, tp.iana_time_zone, tp.default_duration_minutes,
              tp.lead_time_minutes, tp.buffer_minutes
       FROM teacher_profiles tp
       JOIN users u ON u.id = tp.user_id
       WHERE tp.is_published = TRUE AND tp.is_suspended = FALSE AND u.is_active = TRUE
       ORDER BY u.full_name ASC`
    );

    const filtered = res.rows.filter((t) => {
      const subjects: string[] = t.subjects_json ?? [];
      const grades: string[] = t.grade_levels_json ?? [];
      const curricula: string[] = t.curricula_json ?? [];
      const languages: string[] = t.languages_json ?? [];

      if (subject && !subjects.some((s) => s.toLowerCase() === subject.toLowerCase())) return false;
      if (grade && !grades.some((g) => g.toLowerCase() === grade.toLowerCase())) return false;
      if (curriculum && !curricula.some((c) => c.toLowerCase() === curriculum.toLowerCase())) return false;
      if (language && !languages.some((l) => l.toLowerCase() === language.toLowerCase())) return false;
      if (search) {
        const q = search.toLowerCase();
        const hay = `${t.full_name} ${t.headline} ${t.bio} ${t.teaching_approach} ${subjects.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return reply.send({ teachers: filtered });
  });

  // Public Single Teacher Profile
  app.get('/api/v1/public/teachers/:teacherId', async (req, reply) => {
    const { teacherId } = req.params as { teacherId: string };
    const res = await ctx.db.query(
      `SELECT u.id, u.full_name, tp.headline, tp.bio, tp.approved_qualifications,
              tp.subjects_json, tp.grade_levels_json, tp.curricula_json, tp.languages_json,
              tp.teaching_approach, tp.iana_time_zone, tp.default_duration_minutes,
              tp.lead_time_minutes, tp.buffer_minutes
       FROM teacher_profiles tp
       JOIN users u ON u.id = tp.user_id
       WHERE tp.user_id = $1 AND tp.is_published = TRUE AND tp.is_suspended = FALSE AND u.is_active = TRUE`,
      [teacherId]
    );
    if (res.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });

    const rules = await ctx.db.query(
      `SELECT id, day_of_week, start_local_time, end_local_time, iana_time_zone, slot_duration_minutes, buffer_minutes
       FROM teacher_availability_rules
       WHERE teacher_user_id = $1 AND is_active = TRUE
       ORDER BY day_of_week, start_local_time`,
      [teacherId]
    );
    return reply.send({ teacher: res.rows[0], recurringRules: rules.rows });
  });

  // Bookable Slots with IANA Time Zone & DST Expansion
  app.get('/api/v1/public/teachers/:teacherId/slots', async (req, reply) => {
    const { teacherId } = req.params as { teacherId: string };
    const { from, to, viewerTimeZone } = req.query as {
      from?: string;
      to?: string;
      viewerTimeZone?: string;
    };

    const tpRes = await ctx.db.query(
      `SELECT tp.lead_time_minutes, tp.iana_time_zone
       FROM teacher_profiles tp
       JOIN users u ON u.id = tp.user_id
       WHERE tp.user_id = $1 AND tp.is_published = TRUE AND tp.is_suspended = FALSE AND u.is_active = TRUE`,
      [teacherId]
    );
    if (tpRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });

    const rangeStart = from ?? new Date().toISOString();
    const rangeEnd = to ?? new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString();
    const authedUser = await authenticateRequest(ctx, req);
    const zone =
      viewerTimeZone && isValidIanaTimeZone(viewerTimeZone)
        ? viewerTimeZone
        : authedUser?.ianaTimeZone && isValidIanaTimeZone(authedUser.ianaTimeZone)
          ? authedUser.ianaTimeZone
          : 'America/Toronto';
    const { policies } = await ctx.getPolicies();

    const [rulesRes, exRes, bookingsRes] = await Promise.all([
      ctx.db.query(
        `SELECT id, day_of_week, start_local_time, end_local_time, iana_time_zone, slot_duration_minutes, buffer_minutes
         FROM teacher_availability_rules WHERE teacher_user_id = $1 AND is_active = TRUE`,
        [teacherId]
      ),
      ctx.db.query(
        `SELECT id, kind, starts_at_utc, ends_at_utc, reason
         FROM teacher_availability_exceptions
         WHERE teacher_user_id = $1 AND ends_at_utc >= $2 AND starts_at_utc <= $3`,
        [teacherId, rangeStart, rangeEnd]
      ),
      ctx.db.query(
        `SELECT starts_at_utc, ends_at_utc
         FROM bookings
         WHERE teacher_user_id = $1 AND status = 'CONFIRMED' AND ends_at_utc >= $2 AND starts_at_utc <= $3`,
        [teacherId, rangeStart, rangeEnd]
      ),
    ]);

    const slots = generateBookableSlots({
      rules: rulesRes.rows.map((r) => ({
        id: r.id,
        dayOfWeek: r.day_of_week,
        startLocalTime: r.start_local_time,
        endLocalTime: r.end_local_time,
        ianaTimeZone: r.iana_time_zone,
        slotDurationMinutes: r.slot_duration_minutes,
        bufferMinutes: r.buffer_minutes,
      })),
      exceptions: exRes.rows.map((e) => ({
        id: e.id,
        kind: e.kind,
        startsAtUtc: new Date(e.starts_at_utc).toISOString(),
        endsAtUtc: new Date(e.ends_at_utc).toISOString(),
        reason: e.reason,
      })),
      existingBookings: bookingsRes.rows.map((b) => ({
        startsAtUtc: new Date(b.starts_at_utc).toISOString(),
        endsAtUtc: new Date(b.ends_at_utc).toISOString(),
      })),
      rangeStartUtcIso: rangeStart,
      rangeEndUtcIso: rangeEnd,
      leadTimeMinutes: tpRes.rows[0].lead_time_minutes,
      nonexistentPolicy: policies.dstNonexistentPolicy,
      ambiguousPolicy: policies.dstAmbiguousPolicy,
    });

    const formattedSlots = slots.map((s) => ({
      ...s,
      viewerDisplay: formatSessionForTimeZone(s.startsAtUtc, s.endsAtUtc, zone),
      teacherDisplay: formatSessionForTimeZone(s.startsAtUtc, s.endsAtUtc, s.teacherTimeZone),
    }));

    return reply.send({
      teacherId,
      viewerTimeZone: zone,
      teacherTimeZone: tpRes.rows[0].iana_time_zone,
      slots: formattedSlots,
    });
  });

  // Teacher: Edit own approved profile
  app.patch(
    '/api/v1/teacher/profile',
    { preHandler: requirePermission(ctx, 'teacher:edit_own_profile') },
    async (req, reply) => {
      const body = req.body as {
        headline?: string;
        bio?: string;
        teachingApproach?: string;
        ianaTimeZone?: string;
        defaultDurationMinutes?: number;
        leadTimeMinutes?: number;
        bufferMinutes?: number;
      };
      if (body.ianaTimeZone && !isValidIanaTimeZone(body.ianaTimeZone)) {
        return reply.code(400).send({ error: 'INVALID_TIMEZONE' });
      }
      await ctx.db.query(
        `UPDATE teacher_profiles
         SET headline = COALESCE($1, headline),
             bio = COALESCE($2, bio),
             teaching_approach = COALESCE($3, teaching_approach),
             iana_time_zone = COALESCE($4, iana_time_zone),
             default_duration_minutes = COALESCE($5, default_duration_minutes),
             lead_time_minutes = COALESCE($6, lead_time_minutes),
             buffer_minutes = COALESCE($7, buffer_minutes),
             updated_at = NOW()
         WHERE user_id = $8`,
        [
          body.headline ?? null,
          body.bio ?? null,
          body.teachingApproach ?? null,
          body.ianaTimeZone ?? null,
          body.defaultDurationMinutes ?? null,
          body.leadTimeMinutes ?? null,
          body.bufferMinutes ?? null,
          req.authUser!.id,
        ]
      );
      if (body.ianaTimeZone) {
        await ctx.db.query('UPDATE users SET iana_time_zone = $1 WHERE id = $2', [
          body.ianaTimeZone,
          req.authUser!.id,
        ]);
      }
      return reply.send({ ok: true });
    }
  );

  // Teacher: List & Add Recurring Weekly Availability Rules
  app.get(
    '/api/v1/teacher/availability',
    { preHandler: requirePermission(ctx, 'teacher:manage_own_availability') },
    async (req, reply) => {
      const [rules, exceptions] = await Promise.all([
        ctx.db.query(
          'SELECT * FROM teacher_availability_rules WHERE teacher_user_id = $1 AND is_active = TRUE ORDER BY day_of_week, start_local_time',
          [req.authUser!.id]
        ),
        ctx.db.query(
          'SELECT * FROM teacher_availability_exceptions WHERE teacher_user_id = $1 ORDER BY starts_at_utc ASC',
          [req.authUser!.id]
        ),
      ]);
      return reply.send({ rules: rules.rows, exceptions: exceptions.rows });
    }
  );

  app.post(
    '/api/v1/teacher/availability/rules',
    { preHandler: requirePermission(ctx, 'teacher:manage_own_availability') },
    async (req, reply) => {
      if (req.authUser!.teacherLifecycleStatus && req.authUser!.teacherLifecycleStatus !== 'ACTIVE') {
        return reply.code(403).send({
          error: 'TEACHER_NOT_ACTIVE',
          message: 'Only activated teachers can publish bookable availability. Complete onboarding and activation first.',
        });
      }
      const parsed = availabilityRuleSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      }
      const d = parsed.data;
      const id = crypto.randomUUID();
      await ctx.db.query(
        `INSERT INTO teacher_availability_rules (id, teacher_user_id, day_of_week, start_local_time, end_local_time, iana_time_zone, slot_duration_minutes, buffer_minutes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, req.authUser!.id, d.dayOfWeek, d.startLocalTime, d.endLocalTime, d.ianaTimeZone, d.slotDurationMinutes, d.bufferMinutes]
      );
      return reply.code(201).send({ id, ...d });
    }
  );

  app.put(
    '/api/v1/teacher/availability/rules/:ruleId',
    { preHandler: requirePermission(ctx, 'teacher:manage_own_availability') },
    async (req, reply) => {
      if (req.authUser!.teacherLifecycleStatus && req.authUser!.teacherLifecycleStatus !== 'ACTIVE') {
        return reply.code(403).send({ error: 'TEACHER_NOT_ACTIVE' });
      }
      const { ruleId } = req.params as { ruleId: string };
      const parsed = availabilityRuleSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      }
      const d = parsed.data;
      const txResult = await ctx.db.transaction(async (tx) => {
        await tx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.authUser!.id]);
        const updated = await tx.query(
          `UPDATE teacher_availability_rules
           SET day_of_week = $1, start_local_time = $2, end_local_time = $3,
               iana_time_zone = $4, slot_duration_minutes = $5, buffer_minutes = $6
           WHERE id = $7 AND teacher_user_id = $8 AND is_active = TRUE
           RETURNING id`,
          [d.dayOfWeek, d.startLocalTime, d.endLocalTime, d.ianaTimeZone, d.slotDurationMinutes, d.bufferMinutes, ruleId, req.authUser!.id]
        );
        if (updated.rows.length === 0) return { notFound: true as const };
        const existingBookings = await tx.query<{ c: number }>(
          `SELECT COUNT(*)::int AS c FROM bookings WHERE teacher_user_id = $1 AND status = 'CONFIRMED' AND ends_at_utc > NOW()`,
          [req.authUser!.id]
        );
        return { ok: true as const, confirmedBookingsPreserved: true, activeConfirmedBookings: Number(existingBookings.rows[0]?.c ?? 0) };
      });
      if ('notFound' in txResult) return reply.code(404).send({ error: 'RULE_NOT_FOUND' });
      return reply.send(txResult);
    }
  );

  app.delete(
    '/api/v1/teacher/availability/rules/:ruleId',
    { preHandler: requirePermission(ctx, 'teacher:manage_own_availability') },
    async (req, reply) => {
      // Lock teacher row at write time so concurrent student booking creation is serialized and NEVER deleted!
      const txResult = await ctx.db.transaction(async (tx) => {
        await tx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.authUser!.id]);
        await tx.query(
          'UPDATE teacher_availability_rules SET is_active = FALSE WHERE id = $1 AND teacher_user_id = $2',
          [req.params && (req.params as any).ruleId, req.authUser!.id]
        );
        const existing = await tx.query<{ id: string }>(
          `SELECT id FROM bookings WHERE teacher_user_id = $1 AND status = 'CONFIRMED' AND ends_at_utc > NOW()`,
          [req.authUser!.id]
        );
        return { ok: true, confirmedBookingsPreserved: true, preservedBookingIds: existing.rows.map((r) => r.id) };
      });
      return reply.send(txResult);
    }
  );

  // Teacher: Add holiday/time-off BLOCK or ONE_OFF_OPEN slot. Preserves confirmed bookings & routes conflicts to Ops!
  app.post(
    '/api/v1/teacher/availability/exceptions',
    { preHandler: requirePermission(ctx, 'teacher:manage_own_availability') },
    async (req, reply) => {
      if (req.authUser!.teacherLifecycleStatus && req.authUser!.teacherLifecycleStatus !== 'ACTIVE') {
        return reply.code(403).send({ error: 'TEACHER_NOT_ACTIVE', message: 'Only activated teachers can manage bookable slots.' });
      }
      const parsed = availabilityExceptionSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      }
      const d = parsed.data;
      const id = crypto.randomUUID();
      let conflictedBookingIds: string[] = [];

      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO teacher_availability_exceptions (id, teacher_user_id, kind, starts_at_utc, ends_at_utc, reason)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, req.authUser!.id, d.kind, d.startsAtUtc, d.endsAtUtc, d.reason ?? null]
        );

        if (d.kind === 'BLOCK') {
          const conflicts = await tx.query<{ id: string }>(
            `UPDATE bookings
             SET conflict_flag = TRUE, conflict_routed_to_ops = TRUE, updated_at = NOW()
             WHERE teacher_user_id = $1 AND status = 'CONFIRMED'
               AND starts_at_utc < $3 AND ends_at_utc > $2
             RETURNING id`,
            [req.authUser!.id, d.startsAtUtc, d.endsAtUtc]
          );
          conflictedBookingIds = conflicts.rows.map((r) => r.id);
        }
      });

      return reply.code(201).send({
        id,
        ...d,
        confirmedBookingsPreserved: true,
        conflictedBookingIdsRoutedToOps: conflictedBookingIds,
      });
    }
  );

  app.delete(
    '/api/v1/teacher/availability/exceptions/:exceptionId',
    { preHandler: requirePermission(ctx, 'teacher:manage_own_availability') },
    async (req, reply) => {
      const { exceptionId } = req.params as { exceptionId: string };
      await ctx.db.query(
        'DELETE FROM teacher_availability_exceptions WHERE id = $1 AND teacher_user_id = $2',
        [exceptionId, req.authUser!.id]
      );
      return reply.send({ ok: true });
    }
  );

  // Staff (Admin / Ops): List Active Teachers & Manage Availability on a Teacher's Behalf
  app.get(
    '/api/v1/staff/teachers',
    { preHandler: requirePermission(ctx, 'bookings:manage_all') },
    async (_req, reply) => {
      const res = await ctx.db.query(
        `SELECT u.id, u.full_name, u.email, u.iana_time_zone, u.is_active,
                tp.headline, tp.subjects_json, tp.default_duration_minutes, tp.buffer_minutes,
                tp.is_published, tp.is_suspended,
                (SELECT COUNT(*)::int FROM teacher_availability_rules r WHERE r.teacher_user_id = u.id AND r.is_active = TRUE) AS rule_count,
                (SELECT COUNT(*)::int FROM teacher_availability_exceptions e WHERE e.teacher_user_id = u.id AND e.ends_at_utc >= NOW()) AS upcoming_exception_count
         FROM users u
         LEFT JOIN teacher_profiles tp ON tp.user_id = u.id
         WHERE u.role = 'TEACHER'
         ORDER BY u.full_name ASC`
      );
      return reply.send({
        teachers: res.rows.map((r) => ({
          id: r.id,
          fullName: r.full_name,
          email: r.email,
          ianaTimeZone: r.iana_time_zone,
          isActive: r.is_active,
          headline: r.headline ?? '',
          subjects: Array.isArray(r.subjects_json) ? r.subjects_json : [],
          defaultDurationMinutes: r.default_duration_minutes ?? 60,
          bufferMinutes: r.buffer_minutes ?? 15,
          isPublished: Boolean(r.is_published),
          isSuspended: Boolean(r.is_suspended),
          ruleCount: Number(r.rule_count ?? 0),
          upcomingExceptionCount: Number(r.upcoming_exception_count ?? 0),
        })),
      });
    }
  );

  app.get(
    '/api/v1/staff/teachers/:teacherId/availability',
    { preHandler: requirePermission(ctx, 'bookings:manage_all') },
    async (req, reply) => {
      const { teacherId } = req.params as { teacherId: string };
      const teacherRes = await ctx.db.query(
        `SELECT id, full_name, email, iana_time_zone FROM users WHERE id = $1 AND role = 'TEACHER'`,
        [teacherId]
      );
      if (teacherRes.rows.length === 0) {
        return reply.code(404).send({ error: 'TEACHER_NOT_FOUND' });
      }
      const [rules, exceptions] = await Promise.all([
        ctx.db.query(
          'SELECT * FROM teacher_availability_rules WHERE teacher_user_id = $1 AND is_active = TRUE ORDER BY day_of_week, start_local_time',
          [teacherId]
        ),
        ctx.db.query(
          'SELECT * FROM teacher_availability_exceptions WHERE teacher_user_id = $1 ORDER BY starts_at_utc ASC',
          [teacherId]
        ),
      ]);
      return reply.send({
        teacher: teacherRes.rows[0],
        rules: rules.rows,
        exceptions: exceptions.rows,
      });
    }
  );

  app.post(
    '/api/v1/staff/teachers/:teacherId/availability/rules',
    { preHandler: requirePermission(ctx, 'bookings:manage_all') },
    async (req, reply) => {
      const { teacherId } = req.params as { teacherId: string };
      const parsed = availabilityRuleSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      }
      const teacherCheck = await ctx.db.query(
        `SELECT id, full_name FROM users WHERE id = $1 AND role = 'TEACHER'`,
        [teacherId]
      );
      if (teacherCheck.rows.length === 0) {
        return reply.code(404).send({ error: 'TEACHER_NOT_FOUND' });
      }

      const d = parsed.data;
      const id = crypto.randomUUID();
      await ctx.db.query(
        `INSERT INTO teacher_availability_rules (id, teacher_user_id, day_of_week, start_local_time, end_local_time, iana_time_zone, slot_duration_minutes, buffer_minutes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, teacherId, d.dayOfWeek, d.startLocalTime, d.endLocalTime, d.ianaTimeZone, d.slotDurationMinutes, d.bufferMinutes]
      );

      await Promise.all([
        ctx.auditLog({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          action: 'STAFF_TEACHER_AVAILABILITY_RULE_ADDED',
          entityType: 'teacher_availability_rule',
          entityId: id,
          newValue: { teacherId, ...d },
          ipAddress: getClientIp(req),
        }),
        ctx.notifyUser({
          userId: teacherId,
          title: 'Availability Window Added by Operations',
          body: `${req.authUser!.fullName} (${req.authUser!.role}) added a recurring availability window (${d.startLocalTime}–${d.endLocalTime}, ${d.ianaTimeZone}).`,
          deepLink: '/teacher?tab=availability',
        }),
      ]);

      return reply.code(201).send({ id, teacherId, ...d });
    }
  );

  app.delete(
    '/api/v1/staff/teachers/:teacherId/availability/rules/:ruleId',
    { preHandler: requirePermission(ctx, 'bookings:manage_all') },
    async (req, reply) => {
      const { teacherId, ruleId } = req.params as { teacherId: string; ruleId: string };
      await ctx.db.query(
        'UPDATE teacher_availability_rules SET is_active = FALSE WHERE id = $1 AND teacher_user_id = $2',
        [ruleId, teacherId]
      );
      await Promise.all([
        ctx.auditLog({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          action: 'STAFF_TEACHER_AVAILABILITY_RULE_REMOVED',
          entityType: 'teacher_availability_rule',
          entityId: ruleId,
          newValue: { teacherId, isActive: false },
          ipAddress: getClientIp(req),
        }),
        ctx.notifyUser({
          userId: teacherId,
          title: 'Availability Window Removed by Operations',
          body: `${req.authUser!.fullName} (${req.authUser!.role}) removed a recurring availability window. Existing confirmed bookings remain preserved.`,
          deepLink: '/teacher?tab=availability',
        }),
      ]);
      return reply.send({ ok: true, confirmedBookingsPreserved: true });
    }
  );

  app.post(
    '/api/v1/staff/teachers/:teacherId/availability/exceptions',
    { preHandler: requirePermission(ctx, 'bookings:manage_all') },
    async (req, reply) => {
      const { teacherId } = req.params as { teacherId: string };
      const parsed = availabilityExceptionSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      }
      const teacherCheck = await ctx.db.query(
        `SELECT id FROM users WHERE id = $1 AND role = 'TEACHER'`,
        [teacherId]
      );
      if (teacherCheck.rows.length === 0) {
        return reply.code(404).send({ error: 'TEACHER_NOT_FOUND' });
      }
      const d = parsed.data;
      const id = crypto.randomUUID();
      let conflictedBookingIds: string[] = [];

      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO teacher_availability_exceptions (id, teacher_user_id, kind, starts_at_utc, ends_at_utc, reason)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, teacherId, d.kind, d.startsAtUtc, d.endsAtUtc, d.reason ?? null]
        );
        if (d.kind === 'BLOCK') {
          const conflicts = await tx.query<{ id: string }>(
            `UPDATE bookings
             SET conflict_flag = TRUE, conflict_routed_to_ops = TRUE, updated_at = NOW()
             WHERE teacher_user_id = $1 AND status = 'CONFIRMED'
               AND starts_at_utc < $3 AND ends_at_utc > $2
             RETURNING id`,
            [teacherId, d.startsAtUtc, d.endsAtUtc]
          );
          conflictedBookingIds = conflicts.rows.map((r) => r.id);
        }
      });

      await Promise.all([
        ctx.auditLog({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          action: 'STAFF_TEACHER_AVAILABILITY_EXCEPTION_ADDED',
          entityType: 'teacher_availability_exception',
          entityId: id,
          reason: d.reason,
          newValue: { teacherId, ...d, conflictedBookingIds },
          ipAddress: getClientIp(req),
        }),
        ctx.notifyUser({
          userId: teacherId,
          title: `Schedule ${d.kind === 'BLOCK' ? 'Block' : 'Extra Opening'} Added by Operations`,
          body: `${req.authUser!.fullName} (${req.authUser!.role}) added a ${d.kind === 'BLOCK' ? 'time-off block' : 'one-off open slot'} to your calendar.`,
          deepLink: '/teacher?tab=availability',
        }),
      ]);

      return reply.code(201).send({
        id,
        teacherId,
        ...d,
        confirmedBookingsPreserved: true,
        conflictedBookingIdsRoutedToOps: conflictedBookingIds,
      });
    }
  );

  app.delete(
    '/api/v1/staff/teachers/:teacherId/availability/exceptions/:exceptionId',
    { preHandler: requirePermission(ctx, 'bookings:manage_all') },
    async (req, reply) => {
      const { teacherId, exceptionId } = req.params as { teacherId: string; exceptionId: string };
      await ctx.db.query(
        'DELETE FROM teacher_availability_exceptions WHERE id = $1 AND teacher_user_id = $2',
        [exceptionId, teacherId]
      );
      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'STAFF_TEACHER_AVAILABILITY_EXCEPTION_REMOVED',
        entityType: 'teacher_availability_exception',
        entityId: exceptionId,
        newValue: { teacherId },
        ipAddress: getClientIp(req),
      });
      return reply.send({ ok: true });
    }
  );

  // Learner: Profile read/update
  app.get('/api/v1/learners/profile', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const query = req.query as { learnerId?: string };
    const targetLearnerId = query.learnerId ?? req.authUser!.id;
    const allowed = await ctx.canActForLearner(req.authUser!, targetLearnerId, 'READ');
    if (!allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

    const res = await ctx.db.query(
      `SELECT u.id, u.full_name, u.email, u.iana_time_zone, lp.*
       FROM users u
       LEFT JOIN learner_profiles lp ON lp.user_id = u.id
       WHERE u.id = $1`,
      [targetLearnerId]
    );
    return reply.send({ profile: res.rows[0] ?? null });
  });

  // Course Matching Requests (Learner & Guardian)
  app.post('/api/v1/course-requests', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const parsed = courseRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const learnerId = d.learnerId ?? req.authUser!.id;
    const allowed = await ctx.canActForLearner(req.authUser!, learnerId, 'BOOK');
    if (!allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

    const id = crypto.randomUUID();
    await ctx.db.query(
      `INSERT INTO course_requests (
         id, learner_user_id, created_by_user_id, subject, grade_or_level, curriculum,
         goals, preferred_schedule, preferred_language, preferences, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'SUBMITTED')`,
      [
        id,
        learnerId,
        req.authUser!.id,
        d.subject,
        d.gradeOrLevel,
        d.curriculum ?? null,
        d.goals,
        d.preferredSchedule,
        d.preferredLanguage,
        d.preferences ?? null,
      ]
    );

    await ctx.notifyUser({
      userId: learnerId,
      title: 'Course Matching Request Submitted',
      body: `Our academic operations team is matching you with vetted ${d.subject} teachers.`,
      deepLink: `/matching/${id}`,
    });

    return reply.code(201).send({ id, status: 'SUBMITTED' });
  });

  app.get('/api/v1/course-requests', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const user = req.authUser!;
    const query = req.query as { learnerId?: string };
    const learnerId = query.learnerId ?? user.id;
    const allowed = await ctx.canActForLearner(user, learnerId, 'READ');
    if (!allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

    const reqs = await ctx.db.query(
      `SELECT id, learner_user_id, subject, grade_or_level, curriculum, goals, preferred_schedule,
              preferred_language, preferences, status, accepted_teacher_id, created_at, updated_at
       FROM course_requests WHERE learner_user_id = $1 ORDER BY created_at DESC`,
      [learnerId]
    );
    const ids = reqs.rows.map((r) => r.id);
    let recs: any[] = [];
    if (ids.length > 0) {
      const recRes = await ctx.db.query(
        `SELECT cr.*, u.full_name AS teacher_name, tp.headline, tp.approved_qualifications, tp.iana_time_zone
         FROM course_recommendations cr
         JOIN users u ON u.id = cr.teacher_user_id
         JOIN teacher_profiles tp ON tp.user_id = cr.teacher_user_id
         WHERE cr.course_request_id = ANY($1::uuid[])`,
        [ids]
      );
      recs = recRes.rows;
    }
    return reply.send({
      requests: reqs.rows.map((r) => ({
        ...r,
        recommendations: recs.filter((rec) => rec.course_request_id === r.id),
      })),
    });
  });

  app.post('/api/v1/course-requests/:id/withdraw', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = await ctx.db.query('SELECT learner_user_id FROM course_requests WHERE id = $1', [id]);
    if (existing.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    const allowed = await ctx.canActForLearner(req.authUser!, existing.rows[0].learner_user_id, 'BOOK');
    if (!allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

    await ctx.db.query(`UPDATE course_requests SET status = 'WITHDRAWN', updated_at = NOW() WHERE id = $1`, [id]);
    return reply.send({ ok: true, status: 'WITHDRAWN' });
  });

  // Learner accepts a recommended teacher
  app.post(
    '/api/v1/course-requests/:id/recommendations/:recId/accept',
    { preHandler: requireAuth(ctx) },
    async (req, reply) => {
      const { id, recId } = req.params as { id: string; recId: string };
      const cr = await ctx.db.query('SELECT learner_user_id FROM course_requests WHERE id = $1', [id]);
      if (cr.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const allowed = await ctx.canActForLearner(req.authUser!, cr.rows[0].learner_user_id, 'BOOK');
      if (!allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

      const rec = await ctx.db.query(
        'SELECT teacher_user_id FROM course_recommendations WHERE id = $1 AND course_request_id = $2',
        [recId, id]
      );
      if (rec.rows.length === 0) return reply.code(404).send({ error: 'RECOMMENDATION_NOT_FOUND' });

      await ctx.db.transaction(async (tx) => {
        await tx.query(`UPDATE course_recommendations SET status = 'ACCEPTED' WHERE id = $1`, [recId]);
        await tx.query(
          `UPDATE course_recommendations SET status = 'DECLINED' WHERE course_request_id = $1 AND id <> $2`,
          [id, recId]
        );
        await tx.query(
          `UPDATE course_requests SET status = 'ACCEPTED', accepted_teacher_id = $1, updated_at = NOW() WHERE id = $2`,
          [rec.rows[0].teacher_user_id, id]
        );
      });

      await ctx.notifyUser({
        userId: rec.rows[0].teacher_user_id,
        title: 'New Matched Learner Accepted',
        body: 'A learner accepted your recommendation and can now book sessions with you.',
        deepLink: `/teacher/dashboard`,
      });

      return reply.send({ ok: true, status: 'ACCEPTED', acceptedTeacherId: rec.rows[0].teacher_user_id });
    }
  );

  // Operations: Matching Queue, Private Notes & Shortlist Recommendations
  app.get(
    '/api/v1/staff/course-requests',
    { preHandler: requirePermission(ctx, 'matching:manage') },
    async (_req, reply) => {
      const res = await ctx.db.query(
        `SELECT cr.*, u.full_name AS learner_name, u.email AS learner_email, u.iana_time_zone AS learner_tz
         FROM course_requests cr
         JOIN users u ON u.id = cr.learner_user_id
         ORDER BY cr.created_at DESC`
      );
      return reply.send({ requests: res.rows });
    }
  );

  app.post(
    '/api/v1/staff/course-requests/:id/recommendations',
    { preHandler: requirePermission(ctx, 'matching:manage') },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as { teacherUserId: string; rationale: string; opsPrivateNotes?: string };
      if (!body?.teacherUserId || !body?.rationale) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR' });
      }
      const cr = await ctx.db.query('SELECT learner_user_id FROM course_requests WHERE id = $1', [id]);
      if (cr.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });

      const recId = crypto.randomUUID();
      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO course_recommendations (id, course_request_id, teacher_user_id, recommended_by_user_id, rationale, status)
           VALUES ($1, $2, $3, $4, $5, 'PENDING')`,
          [recId, id, body.teacherUserId, req.authUser!.id, body.rationale]
        );
        await tx.query(
          `UPDATE course_requests
           SET status = 'RECOMMENDED', owner_user_id = $1,
               ops_private_notes = COALESCE($2, ops_private_notes), updated_at = NOW()
           WHERE id = $3`,
          [req.authUser!.id, body.opsPrivateNotes ?? null, id]
        );
      });

      await ctx.notifyUser({
        userId: cr.rows[0].learner_user_id,
        title: 'Teacher Recommendation Ready',
        body: 'Operations has recommended a vetted teacher for your course request. Review and confirm.',
        deepLink: `/matching/${id}`,
      });

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'COURSE_TEACHER_RECOMMENDED',
        entityType: 'course_request',
        entityId: id,
        newValue: { recId, teacherUserId: body.teacherUserId },
        ipAddress: getClientIp(req),
      });

      return reply.code(201).send({ id: recId, status: 'PENDING' });
    }
  );
}
