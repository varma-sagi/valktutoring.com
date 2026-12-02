import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  generateTotpSecret,
  hashPassword,
  sha256Hex,
  verifyPassword,
  verifyTotpCode,
} from '@tutoring/db';
import {
  hasPermission,
  isStaffRole,
  loginSchema,
  registerLearnerSchema,
  type AuthUser,
  type Permission,
  type UserRole,
} from '@tutoring/shared';
import { getClientIp, type AppContext } from './context.js';

export const SESSION_COOKIE_NAME = 'lumina_session';

export async function authenticateRequest(
  ctx: AppContext,
  req: FastifyRequest
): Promise<AuthUser | null> {
  const authHeader = req.headers.authorization;
  let rawToken: string | undefined;
  if (authHeader?.startsWith('Bearer ')) {
    rawToken = authHeader.slice(7).trim();
  } else if (req.cookies?.[SESSION_COOKIE_NAME]) {
    rawToken = req.cookies[SESSION_COOKIE_NAME];
  }

  if (!rawToken) return null;

  const tokenHash = sha256Hex(rawToken);
  const res = await ctx.db.query<{
    session_id: string;
    mfa_verified: boolean;
    id: string;
    email: string;
    full_name: string;
    role: UserRole;
    iana_time_zone: string;
    mfa_enabled: boolean;
    is_active: boolean;
    email_verified_at: string | null;
    teacher_lifecycle_status: AuthUser['teacherLifecycleStatus'];
    phone_number: string | null;
  }>(
    `SELECT s.id AS session_id, s.mfa_verified, u.id, u.email, u.full_name, u.role,
            u.iana_time_zone, u.mfa_enabled, u.is_active,
            u.email_verified_at, u.teacher_lifecycle_status, u.phone_number
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > NOW()`,
    [tokenHash]
  );

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  if (!row.is_active) return null;

  req.sessionId = row.session_id;
  const user: AuthUser = {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    ianaTimeZone: row.iana_time_zone,
    mfaEnabled: row.mfa_enabled,
    mfaVerified: row.mfa_verified,
    isActive: row.is_active,
    emailVerified: Boolean(row.email_verified_at),
    teacherLifecycleStatus: row.role === 'TEACHER' ? (row.teacher_lifecycle_status ?? 'ACTIVE') : null,
    phoneNumber: row.phone_number ?? null,
  };
  req.authUser = user;
  return user;
}

export function requireAuth(ctx: AppContext) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const user = await authenticateRequest(ctx, req);
    if (!user) {
      return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Sign-in required' });
    }
    if (isStaffRole(user.role) && !user.mfaVerified) {
      return reply.code(403).send({
        error: 'STAFF_MFA_REQUIRED',
        message: 'Staff accounts must complete multi-factor authentication',
      });
    }
  };
}

export function requirePermission(ctx: AppContext, permission: Permission) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const user = await authenticateRequest(ctx, req);
    if (!user) {
      return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Sign-in required' });
    }
    if (isStaffRole(user.role) && !user.mfaVerified) {
      return reply.code(403).send({
        error: 'STAFF_MFA_REQUIRED',
        message: 'Staff accounts must complete multi-factor authentication',
      });
    }
    if (!hasPermission(user.role, permission)) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: `Missing required permission: ${permission}`,
      });
    }
  };
}

export function requireRoles(ctx: AppContext, roles: UserRole[]) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const user = await authenticateRequest(ctx, req);
    if (!user) {
      return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Sign-in required' });
    }
    if (isStaffRole(user.role) && !user.mfaVerified) {
      return reply.code(403).send({
        error: 'STAFF_MFA_REQUIRED',
        message: 'Staff accounts must complete multi-factor authentication',
      });
    }
    if (!roles.includes(user.role)) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'You do not have permission to access this resource',
      });
    }
  };
}

async function createSession(
  ctx: AppContext,
  userId: string,
  opts: { clientType?: 'WEB' | 'ANDROID' | 'IOS'; deviceId?: string; mfaVerified: boolean }
) {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(rawToken);
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  await ctx.db.query(
    `INSERT INTO sessions (id, user_id, token_hash, client_type, device_id, mfa_verified, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      sessionId,
      userId,
      tokenHash,
      opts.clientType ?? 'WEB',
      opts.deviceId ?? null,
      opts.mfaVerified,
      expiresAt,
    ]
  );
  return { rawToken, sessionId, expiresAt };
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post('/api/v1/auth/register', async (req, reply) => {
    const parsed = registerLearnerSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const data = parsed.data;
    const { policies } = await ctx.getPolicies();

    if (
      data.role === 'STUDENT' &&
      data.age !== undefined &&
      data.age < policies.guardianRequiredUnderAge &&
      (!data.guardianEmail || !data.guardianName)
    ) {
      return reply.code(400).send({
        error: 'GUARDIAN_REQUIRED',
        message: `Learners under age ${policies.guardianRequiredUnderAge} require guardian name and email.`,
      });
    }

    const existing = await ctx.db.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [
      data.email,
    ]);
    if (existing.rows.length > 0) {
      return reply.code(409).send({ error: 'EMAIL_EXISTS', message: 'Account with this email already exists' });
    }

    const userId = crypto.randomUUID();
    const pwHash = hashPassword(data.password);

    await ctx.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO users (id, email, password_hash, full_name, role, iana_time_zone, mfa_enabled, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, FALSE, TRUE)`,
        [userId, data.email.toLowerCase(), pwHash, data.fullName, data.role, data.ianaTimeZone]
      );

      if (data.role === 'STUDENT') {
        await tx.query(
          `INSERT INTO learner_profiles (user_id, age, grade_level, subjects_json, curriculum, skill_level, goals, preferred_schedule, preferred_language, learning_preferences)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10)`,
          [
            userId,
            data.age ?? null,
            data.gradeLevel ?? null,
            JSON.stringify(data.subjects),
            data.curriculum ?? null,
            data.skillLevel ?? null,
            data.goals ?? null,
            data.preferredSchedule ?? null,
            data.preferredLanguage,
            data.learningPreferences ?? null,
          ]
        );
      }

      if (data.role === 'STUDENT' && data.guardianEmail) {
        const gRes = await tx.query<{ id: string }>(
          'SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND role = $2',
          [data.guardianEmail, 'GUARDIAN']
        );
        if (gRes.rows.length > 0) {
          await tx.query(
            `INSERT INTO guardian_links (id, guardian_user_id, learner_user_id, relationship, can_purchase, can_book, can_approve_recording)
             VALUES ($1, $2, $3, 'PARENT', $4, $5, $6)
             ON CONFLICT (guardian_user_id, learner_user_id) DO NOTHING`,
            [
              crypto.randomUUID(),
              gRes.rows[0].id,
              userId,
              policies.guardianCanPurchase,
              policies.guardianCanBook,
              policies.guardianApprovalRequiredForRecording,
            ]
          );
        }
      }
    });

    const clientType = ((req.headers['x-client-type'] as string)?.toUpperCase() as
      | 'WEB'
      | 'ANDROID'
      | 'IOS') || 'WEB';
    const session = await createSession(ctx, userId, {
      clientType: ['WEB', 'ANDROID', 'IOS'].includes(clientType) ? clientType : 'WEB',
      deviceId: req.headers['x-device-id'] as string | undefined,
      mfaVerified: true,
    });

    reply.setCookie(SESSION_COOKIE_NAME, session.rawToken, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: ctx.adapters.config.nodeEnv === 'production',
    });

    await ctx.auditLog({
      actorUserId: userId,
      actorRole: data.role,
      action: 'USER_REGISTERED',
      entityType: 'user',
      entityId: userId,
      ipAddress: getClientIp(req),
    });

    return reply.code(201).send({
      token: session.rawToken,
      expiresAt: session.expiresAt,
      user: {
        id: userId,
        email: data.email.toLowerCase(),
        fullName: data.fullName,
        role: data.role,
        ianaTimeZone: data.ianaTimeZone,
        mfaEnabled: false,
      },
      onboardingGuide: {
        steps: [
          'Browse vetted active teachers or submit a guided Course Matching Request.',
          'Purchase prepaid tutoring hours packages; balances are tracked in exact minutes.',
          'Book 1-on-1 sessions in your local time zone with calendar invites and deep links.',
          'Attend live classrooms with shared whiteboard and Q&A, then review recordings, transcripts, and private notes.',
        ],
      },
    });
  });

  app.post('/api/v1/auth/login', async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const { email, password, totpCode } = parsed.data;
    const res = await ctx.db.query<{
      id: string;
      email: string;
      password_hash: string;
      full_name: string;
      role: UserRole;
      iana_time_zone: string;
      mfa_enabled: boolean;
      mfa_secret: string | null;
      is_active: boolean;
      email_verified_at: string | null;
      teacher_lifecycle_status: AuthUser['teacherLifecycleStatus'];
      phone_number: string | null;
    }>(
      `SELECT id, email, password_hash, full_name, role, iana_time_zone, mfa_enabled, mfa_secret, is_active,
              email_verified_at, teacher_lifecycle_status, phone_number
       FROM users WHERE LOWER(email) = LOWER($1)`,
      [email]
    );

    if (res.rows.length === 0) {
      return reply.code(401).send({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });
    }
    const user = res.rows[0];
    if (!user.is_active) {
      return reply.code(403).send({ error: 'ACCOUNT_SUSPENDED', message: 'This account is inactive or suspended' });
    }
    if (!verifyPassword(password, user.password_hash)) {
      return reply.code(401).send({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });
    }

    const staff = isStaffRole(user.role);
    let mfaVerified = !staff && !user.mfa_enabled;

    if (staff || user.mfa_enabled) {
      if (!user.mfa_secret) {
        // Generate secret on first staff login
        const newSecret = generateTotpSecret();
        await ctx.db.query('UPDATE users SET mfa_secret = $1, mfa_enabled = TRUE WHERE id = $2', [
          newSecret,
          user.id,
        ]);
        return reply.code(403).send({
          error: 'MFA_ENROLLMENT_REQUIRED',
          message: 'Scan or enter this TOTP secret in your authenticator app and retry login with totpCode',
          totpSecret: newSecret,
        });
      }
      if (!totpCode) {
        return reply.code(401).send({
          error: 'MFA_CODE_REQUIRED',
          message: 'A 6-digit TOTP authenticator code is required for staff sign-in',
        });
      }
      if (!verifyTotpCode(user.mfa_secret, totpCode)) {
        return reply.code(401).send({
          error: 'INVALID_MFA_CODE',
          message: 'Invalid or expired 6-digit TOTP code',
        });
      }
      mfaVerified = true;
    }

    const clientTypeHeader = (req.headers['x-client-type'] as string)?.toUpperCase();
    const clientType: 'WEB' | 'ANDROID' | 'IOS' =
      clientTypeHeader === 'ANDROID' || clientTypeHeader === 'IOS' ? clientTypeHeader : 'WEB';

    const session = await createSession(ctx, user.id, {
      clientType,
      deviceId: req.headers['x-device-id'] as string | undefined,
      mfaVerified,
    });

    reply.setCookie(SESSION_COOKIE_NAME, session.rawToken, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: ctx.adapters.config.nodeEnv === 'production',
    });

    await ctx.auditLog({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'USER_LOGIN',
      entityType: 'session',
      entityId: session.sessionId,
      newValue: { clientType, mfaVerified },
      ipAddress: getClientIp(req),
    });

    return reply.send({
      token: session.rawToken,
      expiresAt: session.expiresAt,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        ianaTimeZone: user.iana_time_zone,
        mfaEnabled: user.mfa_enabled,
        mfaVerified,
        emailVerified: Boolean(user.email_verified_at),
        teacherLifecycleStatus: user.role === 'TEACHER' ? (user.teacher_lifecycle_status ?? 'ACTIVE') : null,
        phoneNumber: user.phone_number ?? null,
      },
    });
  });

  app.post('/api/v1/auth/logout', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    if (req.sessionId) {
      await ctx.db.query('UPDATE sessions SET revoked_at = NOW() WHERE id = $1', [req.sessionId]);
    }
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return reply.send({ ok: true });
  });

  app.get('/api/v1/auth/me', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const user = req.authUser!;
    let linkedLearners: any[] = [];
    if (user.role === 'GUARDIAN') {
      const links = await ctx.db.query(
        `SELECT gl.id AS link_id, gl.learner_user_id AS id, u.full_name, u.email, u.iana_time_zone,
                gl.relationship, gl.can_purchase, gl.can_book, gl.can_approve_recording,
                COALESCE(gl.can_view_materials, TRUE) AS can_view_materials,
                COALESCE(gl.can_view_recordings, TRUE) AS can_view_recordings,
                COALESCE(gl.can_view_billing, TRUE) AS can_view_billing,
                COALESCE(gl.receive_reminders, TRUE) AS receive_reminders
         FROM guardian_links gl
         JOIN users u ON u.id = gl.learner_user_id
         WHERE gl.guardian_user_id = $1 AND gl.revoked_at IS NULL`,
        [user.id]
      );
      linkedLearners = links.rows;
    }
    return reply.send({ user, linkedLearners });
  });

  // Single-use short-lived account invitation acceptance (e.g. for vetted teachers)
  app.post('/api/v1/auth/accept-invite', async (req, reply) => {
    const body = req.body as { token?: string; password?: string; fullName?: string; ianaTimeZone?: string };
    if (!body?.token || !body?.password || body.password.length < 8) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Valid invitation token and password (min 8 chars) are required',
      });
    }

    const tokenHash = sha256Hex(body.token);
    const invRes = await ctx.db.query<{
      id: string;
      email: string;
      role: UserRole;
      teacher_application_id: string | null;
      expires_at: string;
      used_at: string | null;
    }>(
      `SELECT id, email, role, teacher_application_id, expires_at, used_at
       FROM account_invitations WHERE token_hash = $1`,
      [tokenHash]
    );

    if (invRes.rows.length === 0) {
      return reply.code(404).send({ error: 'INVALID_INVITE', message: 'Invitation token is invalid' });
    }
    const inv = invRes.rows[0];
    if (inv.used_at) {
      return reply.code(409).send({ error: 'INVITE_ALREADY_USED', message: 'Invitation link has already been used' });
    }
    if (Date.parse(inv.expires_at) <= Date.now()) {
      return reply.code(410).send({ error: 'INVITE_EXPIRED', message: 'Invitation link has expired' });
    }

    let userId: string = crypto.randomUUID();
    const pwHash = hashPassword(body.password);
    const isStaff = isStaffRole(inv.role);
    const mfaSecret = isStaff ? generateTotpSecret() : null;

    await ctx.db.transaction(async (tx) => {
      // Mark single-use invite atomically
      const claim = await tx.query(
        'UPDATE account_invitations SET used_at = NOW() WHERE id = $1 AND used_at IS NULL RETURNING id',
        [inv.id]
      );
      if (claim.rows.length === 0) {
        throw new Error('INVITE_ALREADY_USED');
      }

      let appRow: any = null;
      if (inv.teacher_application_id) {
        const aRes = await tx.query('SELECT * FROM teacher_applications WHERE id = $1', [
          inv.teacher_application_id,
        ]);
        appRow = aRes.rows[0] ?? null;
      }

      const existing = await tx.query<{ id: string }>(
        'SELECT id FROM users WHERE LOWER(email) = LOWER($1)',
        [inv.email]
      );
      if (existing.rows.length > 0) {
        userId = existing.rows[0].id;
        await tx.query(
          'UPDATE users SET password_hash = $1, is_active = TRUE, updated_at = NOW() WHERE id = $2',
          [pwHash, userId]
        );
      } else {
        await tx.query(
          `INSERT INTO users (id, email, password_hash, full_name, role, iana_time_zone, mfa_enabled, mfa_secret, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)`,
          [
            userId,
            inv.email.toLowerCase(),
            pwHash,
            body.fullName ?? appRow?.full_name ?? inv.email,
            inv.role,
            body.ianaTimeZone ?? appRow?.iana_time_zone ?? 'America/Toronto',
            isStaff,
            mfaSecret,
          ]
        );
      }

      if (inv.role === 'TEACHER' && appRow) {
        await tx.query(
          `INSERT INTO teacher_profiles (
             user_id, application_id, headline, bio, approved_qualifications, subjects_json,
             grade_levels_json, curricula_json, languages_json, teaching_approach, iana_time_zone,
             hourly_compensation_minor, currency, is_published, is_suspended
           ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, $10, $11, $12, $13, TRUE, FALSE)
           ON CONFLICT (user_id) DO UPDATE SET is_published = TRUE, is_suspended = FALSE, updated_at = NOW()`,
          [
            userId,
            appRow.id,
            `${(appRow.subjects_json as string[])?.join(' & ') || 'Private'} Tutor`,
            appRow.teaching_approach,
            appRow.qualifications,
            JSON.stringify(appRow.subjects_json ?? []),
            JSON.stringify(appRow.grade_levels_json ?? []),
            JSON.stringify(appRow.curricula_json ?? []),
            JSON.stringify(appRow.languages_json ?? ['English']),
            appRow.teaching_approach,
            appRow.iana_time_zone,
            appRow.expected_rate_minor_per_hour,
            appRow.currency,
          ]
        );

        await tx.query(
          `UPDATE teacher_applications
           SET teacher_user_id = $1, stage = 'ACTIVE', stage_entered_at = NOW(), updated_at = NOW()
           WHERE id = $2`,
          [userId, appRow.id]
        );

        await tx.query(
          `INSERT INTO application_transitions (id, application_id, from_stage, to_stage, actor_user_id, reason)
           VALUES ($1, $2, 'ACCESS_ISSUED', 'ACTIVE', $3, 'Teacher accepted single-use invitation and activated account')`,
          [crypto.randomUUID(), appRow.id, userId]
        );
      }
    });

    const session = await createSession(ctx, userId, {
      clientType: 'WEB',
      mfaVerified: !isStaff,
    });

    await ctx.auditLog({
      actorUserId: userId,
      actorRole: inv.role,
      action: 'INVITATION_ACCEPTED',
      entityType: 'account_invitation',
      entityId: inv.id,
      ipAddress: getClientIp(req),
    });

    return reply.code(200).send({
      token: session.rawToken,
      userId,
      role: inv.role,
      totpSecret: mfaSecret,
    });
  });

  // Guardian links an existing learner
  app.post(
    '/api/v1/learners/link-guardian',
    { preHandler: requireRoles(ctx, ['GUARDIAN', 'ADMIN', 'OPS']) },
    async (req, reply) => {
      const body = req.body as { learnerEmail?: string; relationship?: string };
      if (!body?.learnerEmail) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'learnerEmail required' });
      }
      const learner = await ctx.db.query<{ id: string; full_name: string }>(
        `SELECT id, full_name FROM users WHERE LOWER(email) = LOWER($1) AND role = 'STUDENT'`,
        [body.learnerEmail]
      );
      if (learner.rows.length === 0) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Student account not found' });
      }
      const { policies } = await ctx.getPolicies();
      const guardianId = req.authUser!.id;
      const linkId = crypto.randomUUID();
      await ctx.db.query(
        `INSERT INTO guardian_links (id, guardian_user_id, learner_user_id, relationship, can_purchase, can_book, can_approve_recording)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (guardian_user_id, learner_user_id) DO UPDATE SET revoked_at = NULL`,
        [
          linkId,
          guardianId,
          learner.rows[0].id,
          body.relationship ?? 'PARENT',
          policies.guardianCanPurchase,
          policies.guardianCanBook,
          policies.guardianApprovalRequiredForRecording,
        ]
      );
      await ctx.auditLog({
        actorUserId: guardianId,
        actorRole: req.authUser!.role,
        action: 'GUARDIAN_LINKED',
        entityType: 'guardian_link',
        entityId: linkId,
        newValue: { guardianId, learnerId: learner.rows[0].id },
        ipAddress: getClientIp(req),
      });
      return reply.code(201).send({ id: linkId, learnerId: learner.rows[0].id, learnerName: learner.rows[0].full_name });
    }
  );

  // Teacher Applicant Self-Registration (same account progresses APPLICANT -> SELECTED_TRAINING -> ACTIVE)
  app.post('/api/v1/auth/register-teacher', async (req, reply) => {
    const body = req.body as {
      email?: string;
      password?: string;
      fullName?: string;
      ianaTimeZone?: string;
      phoneNumber?: string;
    };
    if (!body?.email || !body?.password || body.password.length < 8 || !body?.fullName || body.fullName.trim().length < 2) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Valid email, fullName (min 2 chars), and password (min 8 chars) are required',
      });
    }
    const emailLower = body.email.trim().toLowerCase();
    const existing = await ctx.db.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [emailLower]);
    if (existing.rows.length > 0) {
      return reply.code(409).send({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists' });
    }

    const userId = crypto.randomUUID();
    const pwHash = hashPassword(body.password);
    const rawVerifyToken = crypto.randomBytes(24).toString('base64url');
    const verifyHash = sha256Hex(rawVerifyToken);
    const verifyExpiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const tz = body.ianaTimeZone?.trim() || 'America/Toronto';

    await ctx.db.query(
      `INSERT INTO users (
         id, email, password_hash, full_name, role, iana_time_zone, mfa_enabled, is_active,
         email_verified_at, email_verification_token_hash, email_verification_expires_at,
         phone_number, teacher_lifecycle_status
       ) VALUES ($1,$2,$3,$4,'TEACHER',$5,FALSE,TRUE,NULL,$6,$7,$8,'APPLICANT')`,
      [userId, emailLower, pwHash, body.fullName.trim(), tz, verifyHash, verifyExpiresAt, body.phoneNumber?.trim() ?? null]
    );

    const verifyUrl = `${ctx.adapters.config.publicWebUrl}/applicant?verifyToken=${encodeURIComponent(rawVerifyToken)}`;
    let sent = { isMock: true };
    try {
      sent = await ctx.adapters.email.sendEmail({
        to: emailLower,
        subject: 'Verify your VALK Teacher Applicant email',
        text: `Welcome ${body.fullName.trim()}!\n\nClick the link below to verify your email and submit your VALK Expression of Interest:\n${verifyUrl}\n\nOr paste this verification code in your Applicant Portal:\n${rawVerifyToken}\n\nThis code expires in 24 hours.`,
        html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#202124;">
          <div style="background:#1a73e8;color:#fff;padding:18px 24px;border-radius:12px 12px 0 0;">
            <h2 style="margin:0;font-size:18px;">VALK — Verify Your Email</h2>
          </div>
          <div style="border:1px solid #dadce0;border-top:none;border-radius:0 0 12px 12px;padding:24px;background:#fff;">
            <p>Welcome ${body.fullName.trim().replace(/</g, '&lt;')}!</p>
            <p>Please verify your email address before submitting your Expression of Interest on VALK.</p>
            <p style="margin:22px 0;">
              <a href="${verifyUrl}" style="display:inline-block;background:#1a73e8;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px;">Verify My Email</a>
            </p>
            <p style="font-size:13px;color:#5f6368;">Or copy and paste this verification token in your Applicant Portal:</p>
            <p style="font-family:monospace;background:#f1f3f4;padding:10px 14px;border-radius:8px;word-break:break-all;">${rawVerifyToken}</p>
            <p style="font-size:11px;color:#5f6368;">This link expires in 24 hours.</p>
          </div>
        </div>`,
      });
    } catch (err) {
      console.warn('[register-teacher] Email delivery skipped/failed:', (err as Error)?.message ?? err);
    }

    const session = await createSession(ctx, userId, { clientType: 'WEB', mfaVerified: true });
    reply.setCookie(SESSION_COOKIE_NAME, session.rawToken, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: ctx.adapters.config.nodeEnv === 'production',
    });

    await ctx.auditLog({
      actorUserId: userId,
      actorRole: 'TEACHER',
      action: 'TEACHER_APPLICANT_REGISTERED',
      entityType: 'user',
      entityId: userId,
      newValue: { teacherLifecycleStatus: 'APPLICANT' },
      ipAddress: getClientIp(req),
    });

    return reply.code(201).send({
      token: session.rawToken,
      expiresAt: session.expiresAt,
      user: {
        id: userId,
        email: emailLower,
        fullName: body.fullName.trim(),
        role: 'TEACHER',
        ianaTimeZone: tz,
        mfaEnabled: false,
        emailVerified: false,
        teacherLifecycleStatus: 'APPLICANT',
        phoneNumber: body.phoneNumber?.trim() ?? null,
      },
      verificationRequired: true,
      ...(sent.isMock
        ? { verificationToken: rawVerifyToken, devVerificationToken: rawVerifyToken, verificationUrl: verifyUrl }
        : {}),
    });
  });

  app.post('/api/v1/auth/verify-email', async (req, reply) => {
    const body = req.body as { token?: string };
    if (!body?.token) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Verification token is required' });
    }
    const tokenHash = sha256Hex(body.token.trim());
    const res = await ctx.db.query<{ id: string; email: string; email_verification_expires_at: string | null }>(
      `SELECT id, email, email_verification_expires_at FROM users WHERE email_verification_token_hash = $1`,
      [tokenHash]
    );
    if (res.rows.length === 0) {
      return reply.code(404).send({ error: 'INVALID_VERIFICATION_TOKEN', message: 'Verification token is invalid or already used' });
    }
    const row = res.rows[0];
    if (row.email_verification_expires_at && Date.parse(row.email_verification_expires_at) <= Date.now()) {
      return reply.code(410).send({ error: 'VERIFICATION_TOKEN_EXPIRED', message: 'Verification link has expired' });
    }
    await ctx.db.query(
      `UPDATE users
       SET email_verified_at = NOW(), email_verification_token_hash = NULL, email_verification_expires_at = NULL, updated_at = NOW()
       WHERE id = $1`,
      [row.id]
    );
    await ctx.auditLog({
      actorUserId: row.id,
      actorRole: 'TEACHER',
      action: 'EMAIL_VERIFIED',
      entityType: 'user',
      entityId: row.id,
      ipAddress: getClientIp(req),
    });
    return reply.send({ ok: true, emailVerified: true, userId: row.id });
  });

  app.post('/api/v1/auth/resend-verification', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const user = req.authUser!;
    if (user.emailVerified) {
      return reply.send({ ok: true, alreadyVerified: true, sentTo: user.email });
    }

    const rawVerifyToken = crypto.randomBytes(24).toString('base64url');
    const verifyHash = sha256Hex(rawVerifyToken);
    const verifyExpiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

    await ctx.db.query(
      `UPDATE users
       SET email_verification_token_hash = $1,
           email_verification_expires_at = $2,
           updated_at = NOW()
       WHERE id = $3`,
      [verifyHash, verifyExpiresAt, user.id]
    );

    const verifyUrl = `${ctx.adapters.config.publicWebUrl}/applicant?verifyToken=${encodeURIComponent(rawVerifyToken)}`;
    let sent = { isMock: true };
    let deliveryError: string | null = null;
    try {
      sent = await ctx.adapters.email.sendEmail({
        to: user.email,
        subject: 'Verify your VALK Teacher Applicant email',
        text: `Hello ${user.fullName},\n\nClick the link below to verify your email and submit your VALK Expression of Interest:\n${verifyUrl}\n\nOr paste this verification code in your Applicant Portal:\n${rawVerifyToken}\n\nThis code expires in 24 hours.`,
        html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#202124;">
          <div style="background:#1a73e8;color:#fff;padding:18px 24px;border-radius:12px 12px 0 0;">
            <h2 style="margin:0;font-size:18px;">VALK — Verify Your Email</h2>
          </div>
          <div style="border:1px solid #dadce0;border-top:none;border-radius:0 0 12px 12px;padding:24px;background:#fff;">
            <p>Hello ${user.fullName.replace(/</g, '&lt;')},</p>
            <p>Please verify your email address before submitting your Expression of Interest on VALK.</p>
            <p style="margin:22px 0;">
              <a href="${verifyUrl}" style="display:inline-block;background:#1a73e8;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px;">Verify My Email</a>
            </p>
            <p style="font-size:13px;color:#5f6368;">Or copy and paste this verification token in your Applicant Portal:</p>
            <p style="font-family:monospace;background:#f1f3f4;padding:10px 14px;border-radius:8px;word-break:break-all;">${rawVerifyToken}</p>
            <p style="font-size:11px;color:#5f6368;">This link expires in 24 hours.</p>
          </div>
        </div>`,
      });
    } catch (err: any) {
      deliveryError = err?.message ?? 'Email delivery failed';
      console.warn('[resend-verification] Email delivery failed:', deliveryError);
    }

    await ctx.auditLog({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'EMAIL_VERIFICATION_RESENT',
      entityType: 'user',
      entityId: user.id,
      newValue: { emailSent: !sent.isMock && !deliveryError },
      ipAddress: getClientIp(req),
    });

    if (deliveryError) {
      return reply.code(502).send({ error: 'EMAIL_DELIVERY_FAILED', message: deliveryError });
    }

    return reply.send({
      ok: true,
      sentTo: user.email,
      emailSent: !sent.isMock,
      provider: ctx.adapters.email.providerName,
      ...(sent.isMock ? { devVerificationToken: rawVerifyToken } : {}),
    });
  });

  // Learner-Specific Guardian Invitations & Granular Link Management (Requirements 7 & 8)
  app.post(
    '/api/v1/learners/guardian-invitations',
    { preHandler: requireRoles(ctx, ['STUDENT', 'ADMIN', 'OPS']) },
    async (req, reply) => {
      const body = req.body as {
        learnerId?: string;
        guardianEmail?: string;
        relationship?: string;
        canPurchase?: boolean;
        canBook?: boolean;
        canApproveRecording?: boolean;
        canViewMaterials?: boolean;
        canViewRecordings?: boolean;
        canViewBilling?: boolean;
        receiveReminders?: boolean;
      };
      const learnerId = req.authUser!.role === 'STUDENT' ? req.authUser!.id : (body.learnerId ?? '');
      const guardianEmail = body?.guardianEmail?.trim().toLowerCase() ?? '';
      if (!learnerId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guardianEmail)) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Valid guardianEmail is required' });
      }
      const { policies } = await ctx.getPolicies();
      const inviteId = crypto.randomUUID();
      const rawToken = crypto.randomBytes(24).toString('base64url');
      const tokenHash = sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();

      await ctx.db.query(
        `INSERT INTO guardian_invitations (
           id, learner_user_id, guardian_email, relationship, token_hash,
           can_purchase, can_book, can_approve_recording,
           can_view_materials, can_view_recordings, can_view_billing, receive_reminders,
           status, expires_at, created_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'PENDING',$13,$14)`,
        [
          inviteId,
          learnerId,
          guardianEmail,
          body.relationship?.trim() || 'PARENT',
          tokenHash,
          body.canPurchase ?? policies.guardianCanPurchase,
          body.canBook ?? policies.guardianCanBook,
          body.canApproveRecording ?? true,
          body.canViewMaterials ?? true,
          body.canViewRecordings ?? true,
          body.canViewBilling ?? true,
          body.receiveReminders ?? true,
          expiresAt,
          req.authUser!.id,
        ]
      );

      const inviteUrl = `${ctx.adapters.config.publicWebUrl}/student?guardianInvite=${encodeURIComponent(rawToken)}`;
      let sent = { isMock: true };
      try {
        sent = await ctx.adapters.email.sendEmail({
          to: guardianEmail,
          subject: `Guardian Invitation from ${req.authUser!.fullName} on VALK`,
          text: `${req.authUser!.fullName} invited you as a Guardian on VALK. Sign in with your Guardian account and accept this invitation: ${inviteUrl}`,
        });
      } catch (err) {
        console.warn('[guardian-invitations] Email delivery skipped/failed:', (err as Error)?.message ?? err);
      }

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'GUARDIAN_INVITATION_CREATED',
        entityType: 'guardian_invitation',
        entityId: inviteId,
        newValue: { learnerId, guardianEmail },
        ipAddress: getClientIp(req),
      });

      return reply.code(201).send({
        invitationId: inviteId,
        guardianEmail,
        expiresAt,
        inviteToken: rawToken,
        devInviteToken: sent.isMock ? rawToken : undefined,
        inviteUrl,
        emailSent: !sent.isMock,
      });
    }
  );

  app.get(
    '/api/v1/learners/guardians',
    { preHandler: requireRoles(ctx, ['STUDENT', 'ADMIN', 'OPS']) },
    async (req, reply) => {
      const { learnerId: qLearnerId } = req.query as { learnerId?: string };
      const learnerId = req.authUser!.role === 'STUDENT' ? req.authUser!.id : (qLearnerId ?? '');
      if (!learnerId) return reply.code(400).send({ error: 'LEARNER_ID_REQUIRED' });

      const [linksRes, invitesRes] = await Promise.all([
        ctx.db.query(
          `SELECT gl.*, u.full_name AS guardian_name, u.email AS guardian_email
           FROM guardian_links gl
           JOIN users u ON u.id = gl.guardian_user_id
           WHERE gl.learner_user_id = $1 AND gl.revoked_at IS NULL
           ORDER BY gl.verified_at DESC`,
          [learnerId]
        ),
        ctx.db.query(
          `SELECT id, guardian_email, relationship, status, expires_at, created_at,
                  can_purchase, can_book, can_approve_recording,
                  can_view_materials, can_view_recordings, can_view_billing, receive_reminders
           FROM guardian_invitations
           WHERE learner_user_id = $1
           ORDER BY created_at DESC LIMIT 30`,
          [learnerId]
        ),
      ]);
      return reply.send({ guardians: linksRes.rows, invitations: invitesRes.rows });
    }
  );

  app.patch(
    '/api/v1/learners/guardians/:linkId',
    { preHandler: requireRoles(ctx, ['STUDENT', 'ADMIN', 'OPS']) },
    async (req, reply) => {
      const { linkId } = req.params as { linkId: string };
      const body = (req.body as {
        canPurchase?: boolean;
        canBook?: boolean;
        canApproveRecording?: boolean;
        canViewMaterials?: boolean;
        canViewRecordings?: boolean;
        canViewBilling?: boolean;
        receiveReminders?: boolean;
      }) ?? {};
      const existing = await ctx.db.query(
        `SELECT * FROM guardian_links
         WHERE (id = $1 OR (guardian_user_id = $1 AND learner_user_id = $2))
           AND revoked_at IS NULL`,
        [linkId, req.authUser!.id]
      );
      if (existing.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const row = existing.rows[0];
      if (req.authUser!.role === 'STUDENT' && row.learner_user_id !== req.authUser!.id) {
        return reply.code(403).send({ error: 'FORBIDDEN' });
      }
      await ctx.db.query(
        `UPDATE guardian_links
         SET can_purchase = COALESCE($1, can_purchase),
             can_book = COALESCE($2, can_book),
             can_approve_recording = COALESCE($3, can_approve_recording),
             can_view_materials = COALESCE($4, can_view_materials),
             can_view_recordings = COALESCE($5, can_view_recordings),
             can_view_billing = COALESCE($6, can_view_billing),
             receive_reminders = COALESCE($7, receive_reminders)
         WHERE id = $8`,
        [
          body.canPurchase ?? null,
          body.canBook ?? null,
          body.canApproveRecording ?? null,
          body.canViewMaterials ?? null,
          body.canViewRecordings ?? null,
          body.canViewBilling ?? null,
          body.receiveReminders ?? null,
          row.id,
        ]
      );
      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'GUARDIAN_PERMISSIONS_UPDATED',
        entityType: 'guardian_link',
        entityId: linkId,
        newValue: body,
        ipAddress: getClientIp(req),
      });
      return reply.send({ ok: true, linkId });
    }
  );

  app.delete(
    '/api/v1/learners/guardians/:linkId',
    { preHandler: requireRoles(ctx, ['STUDENT', 'ADMIN', 'OPS']) },
    async (req, reply) => {
      const { linkId } = req.params as { linkId: string };
      const existing = await ctx.db.query(
        `SELECT * FROM guardian_links
         WHERE (id = $1 OR (guardian_user_id = $1 AND learner_user_id = $2))
           AND revoked_at IS NULL`,
        [linkId, req.authUser!.id]
      );
      if (existing.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
      const row = existing.rows[0];
      if (req.authUser!.role === 'STUDENT' && row.learner_user_id !== req.authUser!.id) {
        return reply.code(403).send({ error: 'FORBIDDEN' });
      }
      await ctx.db.query('UPDATE guardian_links SET revoked_at = NOW() WHERE id = $1', [row.id]);
      await Promise.all([
        ctx.auditLog({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          action: 'GUARDIAN_LINK_REVOKED',
          entityType: 'guardian_link',
          entityId: linkId,
          oldValue: { guardianUserId: row.guardian_user_id, learnerUserId: row.learner_user_id },
          ipAddress: getClientIp(req),
        }),
        ctx.notifyUser({
          userId: row.guardian_user_id,
          title: 'Guardian Access Revoked',
          body: 'Your guardian link to this student account has been revoked.',
        }),
      ]);
      return reply.send({ ok: true, revoked: true });
    }
  );

  // Guardian accepts a learner-specific invitation using their own authenticated Guardian account
  app.post(
    '/api/v1/guardian/invitations/accept',
    { preHandler: requireRoles(ctx, ['GUARDIAN']) },
    async (req, reply) => {
      const body = req.body as { token?: string };
      if (!body?.token) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Invitation token is required' });
      }
      const tokenHash = sha256Hex(body.token.trim());
      const invRes = await ctx.db.query('SELECT * FROM guardian_invitations WHERE token_hash = $1', [tokenHash]);
      if (invRes.rows.length === 0) {
        return reply.code(404).send({ error: 'INVALID_INVITE', message: 'Guardian invitation not found' });
      }
      const inv = invRes.rows[0];
      if (inv.status !== 'PENDING') {
        return reply.code(409).send({ error: 'INVITE_NOT_PENDING', message: `Invitation is already ${inv.status}` });
      }
      if (Date.parse(inv.expires_at) <= Date.now()) {
        await ctx.db.query(`UPDATE guardian_invitations SET status = 'EXPIRED' WHERE id = $1`, [inv.id]);
        return reply.code(410).send({ error: 'INVITE_EXPIRED', message: 'Guardian invitation has expired' });
      }
      if (inv.guardian_email.toLowerCase() !== req.authUser!.email.toLowerCase()) {
        return reply.code(403).send({
          error: 'INVITE_EMAIL_MISMATCH',
          message: 'This invitation was issued to a different guardian email address.',
        });
      }

      const linkId = crypto.randomUUID();
      await ctx.db.transaction(async (tx) => {
        await tx.query(
          `UPDATE guardian_invitations
           SET status = 'ACCEPTED', accepted_by_user_id = $1, accepted_at = NOW()
           WHERE id = $2`,
          [req.authUser!.id, inv.id]
        );
        await tx.query(
          `INSERT INTO guardian_links (
             id, guardian_user_id, learner_user_id, relationship,
             can_purchase, can_book, can_approve_recording,
             can_view_materials, can_view_recordings, can_view_billing, receive_reminders,
             verified_at, revoked_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NULL)
           ON CONFLICT (guardian_user_id, learner_user_id) DO UPDATE
           SET relationship = EXCLUDED.relationship,
               can_purchase = EXCLUDED.can_purchase,
               can_book = EXCLUDED.can_book,
               can_approve_recording = EXCLUDED.can_approve_recording,
               can_view_materials = EXCLUDED.can_view_materials,
               can_view_recordings = EXCLUDED.can_view_recordings,
               can_view_billing = EXCLUDED.can_view_billing,
               receive_reminders = EXCLUDED.receive_reminders,
               verified_at = NOW(),
               revoked_at = NULL`,
          [
            linkId,
            req.authUser!.id,
            inv.learner_user_id,
            inv.relationship,
            inv.can_purchase,
            inv.can_book,
            inv.can_approve_recording,
            inv.can_view_materials,
            inv.can_view_recordings,
            inv.can_view_billing,
            inv.receive_reminders,
          ]
        );
      });

      const actualLink = await ctx.db.query<{ id: string }>(
        'SELECT id FROM guardian_links WHERE guardian_user_id = $1 AND learner_user_id = $2',
        [req.authUser!.id, inv.learner_user_id]
      );
      const finalLinkId = actualLink.rows[0]?.id ?? linkId;

      await ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: 'GUARDIAN',
        action: 'GUARDIAN_INVITATION_ACCEPTED',
        entityType: 'guardian_link',
        entityId: finalLinkId,
        newValue: { learnerId: inv.learner_user_id, guardianId: req.authUser!.id },
        ipAddress: getClientIp(req),
      });

      return reply.code(200).send({
        ok: true,
        linkId: finalLinkId,
        learnerId: inv.learner_user_id,
      });
    }
  );
}
