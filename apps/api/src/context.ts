import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { DbClient } from '@tutoring/db';
import type { PlatformAdapters } from '@tutoring/adapters';
import {
  DEFAULT_MARGIN_ASSUMPTIONS,
  DEFAULT_PLATFORM_POLICIES,
  type AuthUser,
  type MarginAssumptions,
  type PlatformPolicies,
} from '@tutoring/shared';

export interface AppContext {
  db: DbClient;
  adapters: PlatformAdapters;
  getPolicies(): Promise<{ policies: PlatformPolicies; marginAssumptions: MarginAssumptions }>;
  auditLog(params: {
    actorUserId?: string | null;
    actorRole?: string | null;
    action: string;
    entityType: string;
    entityId: string;
    reason?: string | null;
    oldValue?: unknown;
    newValue?: unknown;
    ipAddress?: string | null;
  }): Promise<void>;
  notifyUser(params: {
    userId: string;
    channel?: 'EMAIL' | 'PUSH' | 'IN_APP' | 'SMS' | 'VOICE';
    title: string;
    body: string;
    deepLink?: string;
    emailTo?: string;
    icsAttachment?: { filename: string; content: string };
  }): Promise<void>;
  enqueueJob(params: {
    jobType: string;
    payload: Record<string, unknown>;
    runAfter?: Date;
    idempotencyKey?: string;
  }): Promise<string>;
  canActForLearner(
    actor: AuthUser,
    learnerId: string,
    scope: 'READ' | 'PURCHASE' | 'BOOK' | 'RECORDING' | 'MATERIALS' | 'BILLING'
  ): Promise<boolean>;
  canAccessBooking(actor: AuthUser, bookingId: string): Promise<{ allowed: boolean; booking?: any }>;
}

export function createAppContext(db: DbClient, adapters: PlatformAdapters): AppContext {
  return {
    db,
    adapters,

    async getPolicies() {
      const res = await db.query<{ policies_json: PlatformPolicies; margin_assumptions_json: MarginAssumptions }>(
        'SELECT policies_json, margin_assumptions_json FROM platform_policies WHERE id = 1'
      );
      if (res.rows.length === 0) {
        return {
          policies: DEFAULT_PLATFORM_POLICIES,
          marginAssumptions: DEFAULT_MARGIN_ASSUMPTIONS,
        };
      }
      return {
        policies: { ...DEFAULT_PLATFORM_POLICIES, ...res.rows[0].policies_json },
        marginAssumptions: { ...DEFAULT_MARGIN_ASSUMPTIONS, ...res.rows[0].margin_assumptions_json },
      };
    },

    async auditLog(params) {
      await db.query(
        `INSERT INTO audit_logs (id, actor_user_id, actor_role, action, entity_type, entity_id, reason, old_value_json, new_value_json, ip_address)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10)`,
        [
          crypto.randomUUID(),
          params.actorUserId ?? null,
          params.actorRole ?? null,
          params.action,
          params.entityType,
          params.entityId,
          params.reason ?? null,
          params.oldValue !== undefined ? JSON.stringify(params.oldValue) : null,
          params.newValue !== undefined ? JSON.stringify(params.newValue) : null,
          params.ipAddress ?? null,
        ]
      );
    },

    async notifyUser(params) {
      await db.query(
        `INSERT INTO notifications (id, user_id, channel, title, body, deep_link, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'SENT')`,
        [
          crypto.randomUUID(),
          params.userId,
          params.channel ?? 'IN_APP',
          params.title,
          params.body,
          params.deepLink ?? null,
        ]
      );
      if (params.emailTo) {
        try {
          await adapters.email.sendEmail({
            to: params.emailTo,
            subject: params.title,
            text: params.deepLink ? `${params.body}\n\nOpen: ${params.deepLink}` : params.body,
            icsAttachment: params.icsAttachment,
          });
        } catch (err) {
          console.warn('[notifyUser] Email delivery skipped/failed:', (err as Error)?.message ?? err);
        }
      }
    },

    async enqueueJob(params) {
      const id = crypto.randomUUID();
      if (params.idempotencyKey) {
        const res = await db.query<{ id: string }>(
          `INSERT INTO background_jobs (id, job_type, payload_json, run_after, idempotency_key)
           VALUES ($1, $2, $3::jsonb, $4, $5)
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING id`,
          [
            id,
            params.jobType,
            JSON.stringify(params.payload),
            (params.runAfter ?? new Date()).toISOString(),
            params.idempotencyKey,
          ]
        );
        return res.rows[0]?.id ?? id;
      }
      await db.query(
        `INSERT INTO background_jobs (id, job_type, payload_json, run_after)
         VALUES ($1, $2, $3::jsonb, $4)`,
        [
          id,
          params.jobType,
          JSON.stringify(params.payload),
          (params.runAfter ?? new Date()).toISOString(),
        ]
      );
      return id;
    },

    async canActForLearner(actor, learnerId, scope) {
      if (actor.id === learnerId) return true;
      if (actor.role === 'ADMIN' || actor.role === 'OPS' || (scope === 'READ' && actor.role === 'FINANCE')) {
        return true;
      }
      if (actor.role === 'GUARDIAN') {
        const link = await db.query<{
          can_purchase: boolean;
          can_book: boolean;
          can_approve_recording: boolean;
          can_view_materials: boolean;
          can_view_recordings: boolean;
          can_view_billing: boolean;
        }>(
          `SELECT can_purchase, can_book, can_approve_recording,
                  COALESCE(can_view_materials, TRUE) AS can_view_materials,
                  COALESCE(can_view_recordings, TRUE) AS can_view_recordings,
                  COALESCE(can_view_billing, TRUE) AS can_view_billing
           FROM guardian_links
           WHERE guardian_user_id = $1 AND learner_user_id = $2 AND revoked_at IS NULL`,
          [actor.id, learnerId]
        );
        if (link.rows.length === 0) return false;
        const row = link.rows[0];
        if (scope === 'PURCHASE') return row.can_purchase;
        if (scope === 'BOOK') return row.can_book;
        if (scope === 'RECORDING') return row.can_approve_recording && row.can_view_recordings;
        if (scope === 'MATERIALS') return row.can_view_materials;
        if (scope === 'BILLING') return row.can_view_billing;
        return true;
      }
      return false;
    },

    async canAccessBooking(actor, bookingId) {
      const res = await db.query('SELECT * FROM bookings WHERE id = $1', [bookingId]);
      if (res.rows.length === 0) return { allowed: false };
      const booking = res.rows[0];
      if (
        actor.id === booking.learner_user_id ||
        actor.id === booking.teacher_user_id ||
        actor.role === 'OPS' ||
        actor.role === 'ADMIN' ||
        actor.role === 'FINANCE'
      ) {
        return { allowed: true, booking };
      }
      if (actor.role === 'GUARDIAN') {
        const link = await db.query(
          `SELECT 1 FROM guardian_links
           WHERE guardian_user_id = $1 AND learner_user_id = $2 AND revoked_at IS NULL`,
          [actor.id, booking.learner_user_id]
        );
        if (link.rows.length > 0) return { allowed: true, booking };
      }
      return { allowed: false };
    },
  };
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
    sessionId?: string;
    rawBody?: string;
  }
}

export function getClientIp(req: FastifyRequest): string {
  return (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || 'unknown';
}
