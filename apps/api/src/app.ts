import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import type { DbClient } from '@tutoring/db';
import { createPlatformAdapters, type PlatformAdapters } from '@tutoring/adapters';
import { createAppContext } from './context.js';
import { registerAuthRoutes } from './auth.js';
import { registerRecruitmentRoutes } from './routes/recruitment.js';
import { registerDiscoveryAndSchedulingRoutes } from './routes/discovery-scheduling.js';
import { registerPaymentsAndBookingsRoutes } from './routes/payments-bookings.js';
import { registerClassroomAndReplayRoutes } from './routes/classroom-replay.js';
import { registerAssignmentRoutes } from './routes/assignments.js';
import { registerOperationsAndAdminRoutes } from './routes/operations-admin.js';
import { registerTeacherOnboardingRoutes } from './routes/teacher-onboarding.js';
import { registerSchedulingAndRemindersRoutes } from './routes/scheduling-reminders.js';

export interface BuildApiOptions {
  db: DbClient;
  adapters?: PlatformAdapters;
  logger?: boolean;
  rateLimitMax?: number;
}

export async function buildApiServer(options: BuildApiOptions): Promise<FastifyInstance> {
  const adapters = options.adapters ?? createPlatformAdapters();
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 120 * 1024 * 1024, // Support up to 120MB raw video uploads & base64 documents
  });

  // Allow raw binary video/media uploads for local-storage recording fallback
  for (const binType of ['video/webm', 'video/mp4', 'video/ogg', 'application/octet-stream']) {
    app.addContentTypeParser(binType, { parseAs: 'buffer' }, (_req, body, done) => {
      done(null, body);
    });
  }

  // Preserve raw body for HMAC webhook signature verification
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    const raw = typeof body === 'string' ? body : body.toString('utf8');
    req.rawBody = raw;
    if (!raw) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(raw));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  await app.register(cors, {
    origin: true,
    credentials: true,
  });

  await app.register(cookie, {
    secret: adapters.config.sessionSecret,
  });

  await app.register(rateLimit, {
    max: options.rateLimitMax ?? 500,
    timeWindow: '1 minute',
  });

  await app.register(websocket);

  // Security headers
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    return payload;
  });

  const ctx = createAppContext(options.db, adapters);

  registerAuthRoutes(app, ctx);
  registerRecruitmentRoutes(app, ctx);
  registerDiscoveryAndSchedulingRoutes(app, ctx);
  registerPaymentsAndBookingsRoutes(app, ctx);
  registerClassroomAndReplayRoutes(app, ctx);
  registerAssignmentRoutes(app, ctx);
  registerOperationsAndAdminRoutes(app, ctx);
  registerTeacherOnboardingRoutes(app, ctx);
  registerSchedulingAndRemindersRoutes(app, ctx);

  app.setErrorHandler((err: any, _req, reply) => {
    const status = err?.statusCode ?? 500;
    // Never leak secrets or stack traces in production
    reply.code(status).send({
      error: status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_ERROR',
      message: adapters.config.nodeEnv === 'production' && status >= 500 ? 'Unexpected error' : (err?.message ?? 'Error'),
    });
  });

  return app;
}
