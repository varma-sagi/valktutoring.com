import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  calculateSessionOutcomePlan,
  computeBalanceFromLedger,
  createBookingSchema,
  evaluateTeacherCancelEligibility,
  formatSessionForTimeZone,
  generateCalendarIcs,
  isValidIanaTimeZone,
  rescheduleBookingSchema,
  updateBookingExpectationsSchema,
  type LedgerEntryType,
} from '@tutoring/shared';
import { requireAuth, requirePermission } from '../auth.js';
import { getClientIp, type AppContext } from '../context.js';
import type { DbClient } from '@tutoring/db';
import {
  cancelStaleRemindersForBooking,
  scheduleClassRemindersForBooking,
} from './scheduling-reminders.js';

async function getLearnerBalance(db: DbClient, learnerId: string) {
  const res = await db.query<{ entry_type: LedgerEntryType; minutes_delta: number }>(
    `SELECT entry_type, minutes_delta FROM hours_ledger WHERE learner_user_id = $1 ORDER BY created_at ASC`,
    [learnerId]
  );
  return computeBalanceFromLedger(
    learnerId,
    res.rows.map((r) => ({ entryType: r.entry_type, minutesDelta: r.minutes_delta }))
  );
}

export function registerPaymentsAndBookingsRoutes(app: FastifyInstance, ctx: AppContext) {
  // 1. Public & Staff Tutoring Packages
  app.get('/api/v1/packages', async (_req, reply) => {
    const res = await ctx.db.query(
      'SELECT * FROM tutoring_packages WHERE is_active = TRUE ORDER BY minutes_granted ASC'
    );
    return reply.send({ packages: res.rows });
  });

  app.post(
    '/api/v1/staff/packages',
    { preHandler: requirePermission(ctx, 'finance:manage_packages') },
    async (req, reply) => {
      const body = req.body as {
        name: string;
        description?: string;
        minutesGranted: number;
        priceMinor: number;
        currency?: string;
        expiryDays?: number;
      };
      if (!body?.name || !Number.isInteger(body.minutesGranted) || !Number.isInteger(body.priceMinor)) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Integer minutesGranted and priceMinor required' });
      }
      const id = crypto.randomUUID();
      await ctx.db.query(
        `INSERT INTO tutoring_packages (id, name, description, minutes_granted, price_minor, currency, expiry_days)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          body.name,
          body.description ?? '',
          body.minutesGranted,
          body.priceMinor,
          body.currency ?? 'USD',
          body.expiryDays ?? 365,
        ]
      );
      return reply.code(201).send({ id });
    }
  );

  // 2. Hours Balance & Auditable Ledger (Enforces Guardian BILLING category permission!)
  app.get('/api/v1/ledger/balance', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { learnerId } = req.query as { learnerId?: string };
    const targetId = learnerId ?? req.authUser!.id;
    const scope = req.authUser!.role === 'GUARDIAN' ? 'BILLING' : 'READ';
    const allowed = await ctx.canActForLearner(req.authUser!, targetId, scope);
    if (!allowed) return reply.code(403).send({ error: 'FORBIDDEN', message: 'Billing & hours ledger access is restricted for this account.' });

    const balance = await getLearnerBalance(ctx.db, targetId);
    const [entries, orders] = await Promise.all([
      ctx.db.query(
        `SELECT id, entry_type, minutes_delta, booking_id, payment_order_id, expires_at, reason, created_at
         FROM hours_ledger WHERE learner_user_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [targetId]
      ),
      ctx.db.query(
        `SELECT po.id, po.status, po.minutes_granted, po.amount_minor, po.tax_minor, po.currency,
                po.receipt_number, po.paid_at, po.created_at, tp.name AS package_name
         FROM payment_orders po
         LEFT JOIN tutoring_packages tp ON tp.id = po.package_id
         WHERE po.learner_user_id = $1
         ORDER BY po.created_at DESC LIMIT 50`,
        [targetId]
      ),
    ]);
    return reply.send({ balance, entries: entries.rows, orders: orders.rows });
  });

  // 3. Hosted Checkout Initiation
  app.post('/api/v1/payments/checkout', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const body = req.body as { packageId?: string; learnerId?: string };
    if (!body?.packageId) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'packageId is required' });
    }
    const targetLearnerId = body.learnerId ?? req.authUser!.id;
    const allowed = await ctx.canActForLearner(req.authUser!, targetLearnerId, 'PURCHASE');
    if (!allowed) return reply.code(403).send({ error: 'FORBIDDEN', message: 'Not authorized to purchase for this learner' });

    const pkgRes = await ctx.db.query('SELECT * FROM tutoring_packages WHERE id = $1 AND is_active = TRUE', [
      body.packageId,
    ]);
    if (pkgRes.rows.length === 0) return reply.code(404).send({ error: 'PACKAGE_NOT_FOUND' });
    const pkg = pkgRes.rows[0];
    const { policies } = await ctx.getPolicies();

    const taxMinor = Math.round((pkg.price_minor * policies.taxRateBps) / 10_000);
    const orderId = crypto.randomUUID();
    const termsSnapshot = {
      packageName: pkg.name,
      minutesGranted: pkg.minutes_granted,
      priceMinor: pkg.price_minor,
      taxMinor,
      currency: pkg.currency,
      expiryDays: pkg.expiry_days,
      freeCancellationWindowHours: policies.freeCancellationWindowHours,
      lateCancellationChargePct: policies.lateCancellationChargePct,
    };

    const checkout = await ctx.adapters.payments.createHostedCheckout({
      orderId,
      packageName: pkg.name,
      amountMinor: pkg.price_minor,
      taxMinor,
      currency: pkg.currency,
      customerEmail: req.authUser!.email,
      successUrl: `${ctx.adapters.config.publicWebUrl}/student/billing?status=success&orderId=${orderId}`,
      cancelUrl: `${ctx.adapters.config.publicWebUrl}/student/billing?status=cancelled`,
      metadata: { orderId, learnerId: targetLearnerId, packageId: pkg.id },
    });

    await ctx.db.query(
      `INSERT INTO payment_orders (
         id, learner_user_id, purchaser_user_id, package_id, provider, provider_checkout_id,
         minutes_granted, amount_minor, tax_minor, currency, status, terms_snapshot_json
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'PENDING',$11::jsonb)`,
      [
        orderId,
        targetLearnerId,
        req.authUser!.id,
        pkg.id,
        checkout.provider,
        checkout.providerCheckoutId,
        pkg.minutes_granted,
        pkg.price_minor,
        taxMinor,
        pkg.currency,
        JSON.stringify(termsSnapshot),
      ]
    );

    return reply.code(201).send({
      orderId,
      provider: checkout.provider,
      providerCheckoutId: checkout.providerCheckoutId,
      checkoutUrl: checkout.checkoutUrl,
      amountMinor: pkg.price_minor,
      taxMinor,
      currency: pkg.currency,
      isMock: checkout.isMock,
    });
  });

  // Verified Payment Provider Webhook (Idempotent & Out-of-order Safe!)
  app.post('/api/v1/webhooks/payments', async (req, reply) => {
    const rawBody = req.rawBody ?? JSON.stringify(req.body);
    const sig = req.headers['x-payment-signature'] as string | undefined;
    if (!ctx.adapters.payments.verifyWebhook(rawBody, sig)) {
      return reply.code(401).send({ error: 'INVALID_WEBHOOK_SIGNATURE' });
    }

    const event = req.body as {
      eventId: string;
      eventType: 'PAYMENT_SUCCEEDED' | 'PAYMENT_FAILED' | 'PAYMENT_REFUNDED';
      orderId: string;
      providerPaymentIntentId: string;
      amountMinor: number;
      currency: string;
    };
    if (!event?.eventId || !event?.orderId) {
      return reply.code(400).send({ error: 'INVALID_PAYLOAD' });
    }

    const result = await ctx.db.transaction(async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO webhook_events (id, provider, provider_event_id, event_type, signature_verified, payload_json)
         VALUES ($1, $2, $3, $4, TRUE, $5::jsonb)
         ON CONFLICT (provider, provider_event_id) DO NOTHING
         RETURNING id`,
        [crypto.randomUUID(), ctx.adapters.payments.providerName, event.eventId, event.eventType, rawBody]
      );
      if (inserted.rows.length === 0) {
        return { duplicate: true };
      }

      const orderRes = await tx.query('SELECT * FROM payment_orders WHERE id = $1 FOR UPDATE', [
        event.orderId,
      ]);
      if (orderRes.rows.length === 0) {
        return { notFound: true };
      }
      const order = orderRes.rows[0];

      if (event.eventType === 'PAYMENT_SUCCEEDED') {
        // Out-of-order protection: if already PAID or REFUNDED, do not grant hours again!
        if (order.status === 'PAID' || order.status === 'REFUNDED') {
          await tx.query(
            'UPDATE webhook_events SET processed_at = NOW() WHERE provider = $1 AND provider_event_id = $2',
            [ctx.adapters.payments.providerName, event.eventId]
          );
          return { alreadySettled: true };
        }

        const expectedTotal = order.amount_minor + order.tax_minor;
        if (event.amountMinor !== expectedTotal || event.currency !== order.currency) {
          await tx.query(
            `UPDATE payment_orders SET status = 'DISCREPANCY', discrepancy_note = $1 WHERE id = $2`,
            [
              `Webhook amount ${event.amountMinor} ${event.currency} != expected ${expectedTotal} ${order.currency}`,
              order.id,
            ]
          );
          return { discrepancy: true };
        }

        const receiptNumber = `RCP-${new Date().getUTCFullYear()}-${order.id.slice(0, 8).toUpperCase()}`;
        const terms = order.terms_snapshot_json ?? {};
        const expiryDays = Number(terms.expiryDays ?? 365);
        const expiresAt = new Date(Date.now() + expiryDays * 24 * 3600 * 1000).toISOString();

        await tx.query(
          `UPDATE payment_orders
           SET status = 'PAID', provider_payment_intent_id = $1, receipt_number = $2, paid_at = NOW()
           WHERE id = $3`,
          [event.providerPaymentIntentId, receiptNumber, order.id]
        );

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
            `Purchased ${terms.packageName ?? 'Tutoring Package'} (${receiptNumber})`,
            order.purchaser_user_id,
            `purchase-order:${order.id}`,
          ]
        );
      } else if (event.eventType === 'PAYMENT_FAILED' && order.status === 'PENDING') {
        await tx.query(`UPDATE payment_orders SET status = 'FAILED' WHERE id = $1`, [order.id]);
      }

      await tx.query(
        'UPDATE webhook_events SET processed_at = NOW() WHERE provider = $1 AND provider_event_id = $2',
        [ctx.adapters.payments.providerName, event.eventId]
      );
      return { processed: true, learnerId: order.learner_user_id, minutesGranted: order.minutes_granted };
    });

    if (result.notFound) return reply.code(404).send({ error: 'ORDER_NOT_FOUND' });
    if (result.processed && result.learnerId) {
      await ctx.notifyUser({
        userId: result.learnerId,
        title: 'Tutoring Hours Credited',
        body: `${result.minutesGranted} minutes have been added to your tutoring balance.`,
        deepLink: '/student/billing',
      });
    }
    return reply.send({ ok: true, ...result });
  });

  app.get('/api/v1/payments/orders', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { learnerId } = req.query as { learnerId?: string };
    const targetId = learnerId ?? req.authUser!.id;
    const allowed = await ctx.canActForLearner(req.authUser!, targetId, 'READ');
    if (!allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

    const res = await ctx.db.query(
      'SELECT * FROM payment_orders WHERE learner_user_id = $1 ORDER BY created_at DESC',
      [targetId]
    );
    return reply.send({ orders: res.rows });
  });

  // 4. Transactional Booking Creation (Race-condition safe + idempotent + integer-minute reservation)
  app.post('/api/v1/bookings', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const parsed = createBookingSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const learnerId = d.learnerId ?? req.authUser!.id;
    const allowed = await ctx.canActForLearner(req.authUser!, learnerId, 'BOOK');
    if (!allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

    const idemKey = d.idempotencyKey ?? (req.headers['idempotency-key'] as string | undefined);
    if (idemKey) {
      const cached = await ctx.db.query(
        'SELECT response_status, response_body_json FROM idempotency_keys WHERE key = $1 AND scope = $2',
        [idemKey, `booking:${req.authUser!.id}`]
      );
      if (cached.rows.length > 0) {
        return reply.code(cached.rows[0].response_status).send(cached.rows[0].response_body_json);
      }
    }

    const startMs = Date.parse(d.startsAtUtc);
    const endMs = Date.parse(d.endsAtUtc);
    const durationMinutes = Math.round((endMs - startMs) / 60_000);
    if (durationMinutes < 15 || durationMinutes > 240) {
      return reply.code(400).send({ error: 'INVALID_DURATION', message: 'Booking duration must be 15–240 minutes' });
    }

    try {
      const outcome = await ctx.db.transaction(async (tx) => {
        // Lock teacher and learner rows in deterministic UUID order to avoid deadlocks and prevent concurrent races!
        const lockIds = [d.teacherId, learnerId].sort();
        for (const uid of lockIds) {
          await tx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [uid]);
        }

        // Verify teacher is active & published
        const teacherRes = await tx.query(
          `SELECT u.id, u.full_name, u.email, u.iana_time_zone, tp.is_published, tp.is_suspended
           FROM users u JOIN teacher_profiles tp ON tp.user_id = u.id
           WHERE u.id = $1`,
          [d.teacherId]
        );
        if (
          teacherRes.rows.length === 0 ||
          !teacherRes.rows[0].is_published ||
          teacherRes.rows[0].is_suspended
        ) {
          throw { status: 409, code: 'TEACHER_UNAVAILABLE', message: 'Teacher is not currently accepting bookings' };
        }

        // Check available balance strictly inside transaction
        const balance = await getLearnerBalance(tx, learnerId);
        if (balance.availableMinutes < durationMinutes) {
          throw {
            status: 402,
            code: 'INSUFFICIENT_HOURS',
            message: `Need ${durationMinutes} minutes available, but balance has ${balance.availableMinutes} minutes`,
          };
        }

        // Insert booking — DB trigger `trg_prevent_overlapping_bookings` enforces zero overlap for teacher & learner!
        const bookingId = crypto.randomUUID();
        const expectationNotes = d.sessionExpectationNotes?.trim() || null;
        await tx.query(
          `INSERT INTO bookings (
             id, learner_user_id, booked_by_user_id, teacher_user_id, subject,
             starts_at_utc, ends_at_utc, duration_minutes, status, session_expectation_notes
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'CONFIRMED',$9)`,
          [
            bookingId,
            learnerId,
            req.authUser!.id,
            d.teacherId,
            d.subject,
            d.startsAtUtc,
            d.endsAtUtc,
            durationMinutes,
            expectationNotes,
          ]
        );

        // Create private classroom session record
        await tx.query(
          `INSERT INTO classroom_sessions (booking_id, room_provider, room_id)
           VALUES ($1, $2, $3)`,
          [bookingId, ctx.adapters.video.providerName, `room-${bookingId.slice(0, 12)}`]
        );

        // Reserve integer minutes in ledger
        await tx.query(
          `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
           VALUES ($1, $2, 'RESERVATION', $3, $4, $5, $6, $7)`,
          [
            crypto.randomUUID(),
            learnerId,
            -durationMinutes,
            bookingId,
            `Reserved ${durationMinutes} min for ${d.subject} class`,
            req.authUser!.id,
            `reserve-booking:${bookingId}`,
          ]
        );

        const learnerRes = await tx.query('SELECT full_name, email, iana_time_zone FROM users WHERE id = $1', [
          learnerId,
        ]);
        const newBalance = await getLearnerBalance(tx, learnerId);
        const viewerTz = d.viewerTimeZone ?? learnerRes.rows[0]?.iana_time_zone ?? 'America/Toronto';
        const display = formatSessionForTimeZone(d.startsAtUtc, d.endsAtUtc, viewerTz);

        const payload = {
          id: bookingId,
          learnerId,
          teacherId: d.teacherId,
          teacherName: teacherRes.rows[0].full_name,
          subject: d.subject,
          startsAtUtc: d.startsAtUtc,
          endsAtUtc: d.endsAtUtc,
          durationMinutes,
          status: 'CONFIRMED',
          sessionExpectationNotes: expectationNotes,
          viewerDisplay: display,
          deepLink: `${ctx.adapters.config.mobileDeepLinkScheme}classroom/${bookingId}`,
          webLink: `${ctx.adapters.config.publicWebUrl}/classroom/${bookingId}`,
          balance: newBalance,
        };

        if (idemKey) {
          await tx.query(
            `INSERT INTO idempotency_keys (key, scope, response_status, response_body_json)
             VALUES ($1, $2, 201, $3::jsonb) ON CONFLICT (key) DO NOTHING`,
            [idemKey, `booking:${req.authUser!.id}`, JSON.stringify(payload)]
          );
        }

        return {
          payload,
          expectationNotes,
          learnerName: learnerRes.rows[0]?.full_name ?? 'Student',
          learnerEmail: learnerRes.rows[0]?.email,
          learnerTz: learnerRes.rows[0]?.iana_time_zone ?? 'America/Toronto',
          teacherEmail: teacherRes.rows[0].email,
          teacherTz: teacherRes.rows[0].iana_time_zone ?? 'America/Toronto',
        };
      });

      // Send timezone-aware confirmations & ICS invites + enqueue 24h/1h reminders
      const safeSubjectSlug =
        String(d.subject)
          .trim()
          .replace(/[^a-zA-Z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'Tutoring';
      const notesIcsSuffix = outcome.expectationNotes
        ? ` Student Session Expectations: ${outcome.expectationNotes}`
        : '';
      const learnerIcs = generateCalendarIcs({
        bookingId: outcome.payload.id,
        summary: `${d.subject} session on VALK`,
        description: `${d.subject} session on VALK platform with ${outcome.payload.teacherName} (Value-Added Learning for Kids).${notesIcsSuffix}`,
        startsAtUtcIso: d.startsAtUtc,
        endsAtUtcIso: d.endsAtUtc,
        viewerTimeZone: outcome.learnerTz,
        joinDeepLink: outcome.payload.webLink,
      });
      const teacherIcs = generateCalendarIcs({
        bookingId: outcome.payload.id,
        summary: `Teaching ${d.subject} — ${outcome.learnerName} on VALK`,
        description: `1-on-1 ${d.subject} session with ${outcome.learnerName} on VALK.${notesIcsSuffix}`,
        startsAtUtcIso: d.startsAtUtc,
        endsAtUtcIso: d.endsAtUtc,
        viewerTimeZone: outcome.teacherTz,
        joinDeepLink: outcome.payload.webLink,
      });

      const learnerTimeLabel = formatSessionForTimeZone(d.startsAtUtc, d.endsAtUtc, outcome.learnerTz).fullLabel;
      const teacherTimeLabel = formatSessionForTimeZone(d.startsAtUtc, d.endsAtUtc, outcome.teacherTz).fullLabel;

      const learnerBody = outcome.expectationNotes
        ? `Your ${d.subject} session with ${outcome.payload.teacherName} is confirmed for ${learnerTimeLabel}.\n\nYour Session Expectations (shared with your teacher):\n${outcome.expectationNotes}`
        : `Your ${d.subject} session with ${outcome.payload.teacherName} is confirmed for ${learnerTimeLabel}.`;

      const teacherBody = outcome.expectationNotes
        ? `New ${d.subject} session booked by ${outcome.learnerName} for ${teacherTimeLabel}.\n\nStudent Session Expectations / Preparation Notes:\n${outcome.expectationNotes}\n\nPlease review these topics and clarifications ahead of the session so you can come prepared. Join link: ${outcome.payload.webLink}`
        : `New ${d.subject} session booked by ${outcome.learnerName} for ${teacherTimeLabel}. Join link: ${outcome.payload.webLink}`;

      await Promise.all([
        ctx.notifyUser({
          userId: learnerId,
          channel: 'EMAIL',
          title: `Booking Confirmed: ${d.subject} session on VALK`,
          body: learnerBody,
          deepLink: outcome.payload.deepLink,
          emailTo: outcome.learnerEmail,
          icsAttachment: { filename: `${safeSubjectSlug}-session-on-VALK.ics`, content: learnerIcs },
        }),
        ctx.notifyUser({
          userId: d.teacherId,
          channel: 'EMAIL',
          title: `New Booking Confirmed: ${d.subject} with ${outcome.learnerName}`,
          body: teacherBody,
          deepLink: outcome.payload.deepLink,
          emailTo: outcome.teacherEmail,
          icsAttachment: { filename: `${safeSubjectSlug}-teaching-on-VALK.ics`, content: teacherIcs },
        }),
        scheduleClassRemindersForBooking(ctx, outcome.payload.id),
      ]);

      return reply.code(201).send(outcome.payload);
    } catch (err: any) {
      if (err?.status) {
        return reply.code(err.status).send({ error: err.code, message: err.message });
      }
      if (err?.code === '23P01' || String(err?.message).includes('BOOKING_OVERLAP')) {
        return reply.code(409).send({
          error: 'SLOT_ALREADY_BOOKED',
          message: 'This time slot overlaps an existing confirmed booking for either the teacher or learner',
        });
      }
      throw err;
    }
  });

  // 5. Atomic Rescheduling (Keeps original booking intact if replacement slot fails!)
  app.post('/api/v1/bookings/:id/reschedule', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = rescheduleBookingSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const { newStartsAtUtc, newEndsAtUtc, reason } = parsed.data;
    const access = await ctx.canAccessBooking(req.authUser!, id);
    if (!access.allowed || !access.booking) return reply.code(403).send({ error: 'FORBIDDEN' });

    const original = access.booking;
    if (original.status !== 'CONFIRMED') {
      return reply.code(409).send({ error: 'BOOKING_NOT_CONFIRMED', message: 'Only confirmed bookings can be rescheduled' });
    }

    const { policies } = await ctx.getPolicies();
    const hoursUntilStart = (Date.parse(original.starts_at_utc) - Date.now()) / 3600_000;
    if (
      req.authUser!.role !== 'OPS' &&
      req.authUser!.role !== 'ADMIN' &&
      hoursUntilStart < policies.rescheduleWindowHours
    ) {
      return reply.code(409).send({
        error: 'RESCHEDULE_WINDOW_CLOSED',
        message: `Rescheduling requires at least ${policies.rescheduleWindowHours} hours notice`,
      });
    }

    const newDuration = Math.round((Date.parse(newEndsAtUtc) - Date.parse(newStartsAtUtc)) / 60_000);
    if (newDuration !== original.duration_minutes) {
      return reply.code(400).send({
        error: 'DURATION_MISMATCH',
        message: 'Rescheduled slot must match original duration (cancel & rebook for different duration)',
      });
    }

    try {
      const newBookingId = await ctx.db.transaction(async (tx) => {
        const lockIds = [original.teacher_user_id, original.learner_user_id].sort();
        for (const uid of lockIds) {
          await tx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [uid]);
        }

        // First mark original RESCHEDULED inside transaction — if new INSERT fails due to overlap,
        // PostgreSQL ROLLS BACK the entire transaction and the original CONFIRMED booking is 100% preserved!
        await tx.query(
          `UPDATE bookings SET status = 'RESCHEDULED', cancellation_reason = $1, updated_at = NOW() WHERE id = $2`,
          [reason ?? 'Rescheduled', id]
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
            original.learner_user_id,
            req.authUser!.id,
            original.teacher_user_id,
            original.subject,
            newStartsAtUtc,
            newEndsAtUtc,
            newDuration,
            id,
            original.session_expectation_notes ?? null,
          ]
        );

        await tx.query(
          `INSERT INTO classroom_sessions (booking_id, room_provider, room_id) VALUES ($1, $2, $3)`,
          [replacementId, ctx.adapters.video.providerName, `room-${replacementId.slice(0, 12)}`]
        );

        // Transfer reservation reference atomically (release old + reserve new = net 0 change!)
        await tx.query(
          `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
           VALUES ($1, $2, 'RELEASE', $3, $4, 'Released for reschedule', $5, $6)`,
          [crypto.randomUUID(), original.learner_user_id, original.duration_minutes, id, req.authUser!.id, `reschedule-release:${id}`]
        );
        await tx.query(
          `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
           VALUES ($1, $2, 'RESERVATION', $3, $4, 'Reserved for rescheduled session', $5, $6)`,
          [crypto.randomUUID(), original.learner_user_id, -newDuration, replacementId, req.authUser!.id, `reschedule-reserve:${replacementId}`]
        );

        return replacementId;
      });

      await Promise.all([
        cancelStaleRemindersForBooking(ctx, id),
        scheduleClassRemindersForBooking(ctx, newBookingId),
        ctx.auditLog({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          action: 'BOOKING_RESCHEDULED',
          entityType: 'booking',
          entityId: id,
          reason,
          oldValue: { startsAtUtc: original.starts_at_utc, endsAtUtc: original.ends_at_utc },
          newValue: { newBookingId, startsAtUtc: newStartsAtUtc, endsAtUtc: newEndsAtUtc },
          ipAddress: getClientIp(req),
        }),
      ]);

      return reply.send({ ok: true, originalBookingId: id, newBookingId, startsAtUtc: newStartsAtUtc, endsAtUtc: newEndsAtUtc });
    } catch (err: any) {
      if (err?.code === '23P01' || String(err?.message).includes('BOOKING_OVERLAP')) {
        return reply.code(409).send({
          error: 'REPLACEMENT_SLOT_CONFLICT',
          message: 'Replacement slot is unavailable; original booking has been preserved untouched',
          originalBookingPreserved: true,
        });
      }
      throw err;
    }
  });

  // 6. Cancel or Record Session Outcome (Completed, Cancelled, No-Show) -> Balance & Teacher Compensation
  app.post('/api/v1/bookings/:id/outcome', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = req.body as {
      outcome:
        | 'COMPLETED'
        | 'CANCELLED_BY_LEARNER'
        | 'CANCELLED_BY_TEACHER'
        | 'CANCELLED_BY_OPS'
        | 'NO_SHOW_LEARNER'
        | 'NO_SHOW_TEACHER';
      reason?: string;
    };
    const validOutcomes = [
      'COMPLETED',
      'CANCELLED_BY_LEARNER',
      'CANCELLED_BY_TEACHER',
      'CANCELLED_BY_OPS',
      'NO_SHOW_LEARNER',
      'NO_SHOW_TEACHER',
    ];
    if (!validOutcomes.includes(body?.outcome)) {
      return reply.code(400).send({ error: 'INVALID_OUTCOME' });
    }

    const access = await ctx.canAccessBooking(req.authUser!, id);
    if (!access.allowed || !access.booking) return reply.code(403).send({ error: 'FORBIDDEN' });
    const booking = access.booking;

    if (booking.status !== 'CONFIRMED') {
      return reply.code(409).send({ error: 'ALREADY_SETTLED', message: `Booking is already ${booking.status}` });
    }

    // Role checks for specific outcomes
    if (
      (body.outcome === 'COMPLETED' || body.outcome === 'NO_SHOW_LEARNER') &&
      !['TEACHER', 'OPS', 'ADMIN'].includes(req.authUser!.role)
    ) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only teacher or operations can mark completion or learner no-show' });
    }

    const { policies } = await ctx.getPolicies();
    const hoursUntilStart = (Date.parse(booking.starts_at_utc) - Date.now()) / 3600_000;
    if (body.outcome === 'CANCELLED_BY_TEACHER' && req.authUser!.role === 'TEACHER') {
      const cancelElig = evaluateTeacherCancelEligibility({
        startsAtUtcIso: new Date(booking.starts_at_utc).toISOString(),
        cutoffHours: policies.teacherDirectCancelCutoffHours ?? 48,
      });
      if (!cancelElig.canCancelDirectly) {
        return reply.code(409).send({
          error: 'WITHIN_48H_REQUIRES_AGREEMENT',
          message: `Teachers cannot cancel directly within ${cancelElig.cutoffHours} hours of class start. Submit a schedule-change request instead.`,
        });
      }
    }
    const plan = calculateSessionOutcomePlan({
      reservedMinutes: booking.duration_minutes,
      outcome: body.outcome,
      hoursUntilStart,
      policies,
    });

    const result = await ctx.db.transaction(async (tx) => {
      const locked = await tx.query('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [id]);
      if (locked.rows.length === 0 || locked.rows[0].status !== 'CONFIRMED') {
        throw Object.assign(new Error(`Booking is already ${locked.rows[0]?.status ?? 'settled'}`), { statusCode: 409 });
      }

      const cycleRes = await tx.query<{ c: number }>(
        `SELECT COUNT(*)::int AS c FROM hours_ledger WHERE booking_id = $1 AND entry_type IN ('CONSUMPTION','RELEASE')`,
        [id]
      );
      const cycle = Number(cycleRes.rows[0]?.c ?? 0);

      await tx.query(
        `UPDATE bookings SET status = $1, cancellation_reason = $2, updated_at = NOW() WHERE id = $3`,
        [body.outcome, body.reason ?? plan.explanation, id]
      );

      if (plan.consumeMinutes > 0) {
        await tx.query(
          `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
           VALUES ($1, $2, 'CONSUMPTION', $3, $4, $5, $6, $7)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            crypto.randomUUID(),
            booking.learner_user_id,
            -plan.consumeMinutes,
            id,
            plan.explanation,
            req.authUser!.id,
            `consume-booking:${id}:${cycle}`,
          ]
        );
      }

      if (plan.releaseMinutes > 0) {
        await tx.query(
          `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
           VALUES ($1, $2, 'RELEASE', $3, $4, $5, $6, $7)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            crypto.randomUUID(),
            booking.learner_user_id,
            plan.releaseMinutes,
            id,
            plan.explanation,
            req.authUser!.id,
            `release-booking:${id}:${cycle}`,
          ]
        );
      }

      let accrual: any = null;
      if (plan.accrueTeacherCompensation) {
        const tp = await tx.query<{ hourly_compensation_minor: number; currency: string }>(
          'SELECT hourly_compensation_minor, currency FROM teacher_profiles WHERE user_id = $1',
          [booking.teacher_user_id]
        );
        const rateMinor = tp.rows[0]?.hourly_compensation_minor ?? 3500;
        const currency = tp.rows[0]?.currency ?? 'USD';
        const creditedMinutes = Math.round(booking.duration_minutes * plan.compensationRatio);
        const amountMinor = Math.round((rateMinor * creditedMinutes) / 60);

        const accId = crypto.randomUUID();
        await tx.query(
          `INSERT INTO teacher_compensation_accruals (id, teacher_user_id, booking_id, minutes_credited, rate_minor_per_hour, amount_minor, currency, status, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACCRUED', $8)
           ON CONFLICT (booking_id) DO NOTHING`,
          [accId, booking.teacher_user_id, id, creditedMinutes, rateMinor, amountMinor, currency, plan.explanation]
        );
        accrual = { id: accId, creditedMinutes, amountMinor, currency };
      }

      const updatedBalance = await getLearnerBalance(tx, booking.learner_user_id);
      return { updatedBalance, accrual };
    });

    await Promise.all([
      cancelStaleRemindersForBooking(ctx, id),
      ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: `BOOKING_OUTCOME_${body.outcome}`,
        entityType: 'booking',
        entityId: id,
        reason: body.reason ?? plan.explanation,
        oldValue: { status: booking.status },
        newValue: { status: body.outcome, plan },
        ipAddress: getClientIp(req),
      }),
    ]);

    return reply.send({
      ok: true,
      bookingId: id,
      outcome: body.outcome,
      ledgerPlan: plan,
      balance: result.updatedBalance,
      teacherCompensationAccrual: result.accrual,
    });
  });

  // 6B. Revert Accidental Booking Outcome (No-Show / Completed / Cancelled -> CONFIRMED + Reopen Session)
  app.post('/api/v1/bookings/:id/revert', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body as { reason?: string }) ?? {};
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, id);
    if (!access.allowed || !access.booking) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const canRevert =
      user.id === access.booking.teacher_user_id || user.role === 'ADMIN' || user.role === 'OPS';
    if (!canRevert) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Only the assigned teacher, Operations, or Admin can revert a booking outcome.',
      });
    }

    const reason = body.reason?.trim() || 'Outcome reverted by teacher/staff';

    const txRes = await ctx.db.transaction(async (tx) => {
      const bRes = await tx.query('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [id]);
      if (bRes.rows.length === 0) return { notFound: true as const };
      const booking = bRes.rows[0];
      if (booking.status === 'CONFIRMED') {
        // Still ensure classroom_sessions.ended_for_everyone_at is cleared if requested
        await tx.query(
          `UPDATE classroom_sessions
           SET ended_for_everyone_at = NULL, ended_by_user_id = NULL, updated_at = NOW()
           WHERE booking_id = $1`,
          [id]
        );
        const bal = await getLearnerBalance(tx, booking.learner_user_id);
        return { ok: true as const, previousStatus: 'CONFIRMED', balance: bal, booking };
      }

      const ledgerRes = await tx.query<{ entry_type: LedgerEntryType; minutes_delta: number }>(
        'SELECT entry_type, minutes_delta FROM hours_ledger WHERE booking_id = $1',
        [id]
      );
      let consumedNet = 0; // negative when consumed
      let reservedNet = 0; // positive = currently reserved for this booking
      for (const row of ledgerRes.rows) {
        if (row.entry_type === 'RESERVATION') reservedNet -= row.minutes_delta;
        else if (row.entry_type === 'RELEASE') reservedNet -= row.minutes_delta;
        else if (row.entry_type === 'CONSUMPTION') {
          reservedNet += row.minutes_delta;
          consumedNet += row.minutes_delta;
        }
      }

      const revertTag = crypto.randomUUID().slice(0, 8);
      if (consumedNet < 0) {
        // Reverse consumption (moves minutes back from used -> reserved)
        await tx.query(
          `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
           VALUES ($1, $2, 'CONSUMPTION', $3, $4, $5, $6, $7)`,
          [
            crypto.randomUUID(),
            booking.learner_user_id,
            Math.abs(consumedNet),
            id,
            `Reverted ${booking.status}: ${reason}`,
            user.id,
            `revert-consume:${id}:${revertTag}`,
          ]
        );
        reservedNet += Math.abs(consumedNet);
      }

      const missingReserve = booking.duration_minutes - reservedNet;
      if (missingReserve > 0) {
        // Re-reserve released minutes (moves from available -> reserved)
        await tx.query(
          `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, booking_id, reason, actor_user_id, idempotency_key)
           VALUES ($1, $2, 'RESERVATION', $3, $4, $5, $6, $7)`,
          [
            crypto.randomUUID(),
            booking.learner_user_id,
            -missingReserve,
            id,
            `Re-reserved after reverting ${booking.status}: ${reason}`,
            user.id,
            `revert-reserve:${id}:${revertTag}`,
          ]
        );
      }

      await tx.query(
        `DELETE FROM teacher_compensation_accruals WHERE booking_id = $1 AND status = 'ACCRUED'`,
        [id]
      );

      await tx.query(
        `UPDATE bookings SET status = 'CONFIRMED', cancellation_reason = NULL, updated_at = NOW() WHERE id = $1`,
        [id]
      );

      await tx.query(
        `UPDATE classroom_sessions
         SET ended_for_everyone_at = NULL, ended_by_user_id = NULL, updated_at = NOW()
         WHERE booking_id = $1`,
        [id]
      );

      const balance = await getLearnerBalance(tx, booking.learner_user_id);
      return { ok: true as const, previousStatus: booking.status as string, balance, booking };
    });

    if ('notFound' in txRes) return reply.code(404).send({ error: 'NOT_FOUND' });

    await Promise.all([
      ctx.auditLog({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'BOOKING_OUTCOME_REVERTED',
        entityType: 'booking',
        entityId: id,
        reason,
        oldValue: { status: txRes.previousStatus },
        newValue: { status: 'CONFIRMED' },
        ipAddress: getClientIp(req),
      }),
      ctx.notifyUser({
        userId: txRes.booking.learner_user_id,
        title: 'Class Status Reopened',
        body: `Your ${txRes.booking.subject} class was reverted from ${txRes.previousStatus} back to Confirmed so it can be joined.`,
        deepLink: `/classroom/${id}`,
      }),
    ]);

    return reply.send({
      ok: true,
      bookingId: id,
      previousStatus: txRes.previousStatus,
      status: 'CONFIRMED',
      balance: txRes.balance,
    });
  });

  // 7. List Bookings with Viewer Time Zone Override + Authoritative Session Lifecycle State
  app.get('/api/v1/bookings', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const user = req.authUser!;
    const { viewerTimeZone, learnerId } = req.query as { viewerTimeZone?: string; learnerId?: string };
    const zone = viewerTimeZone && isValidIanaTimeZone(viewerTimeZone) ? viewerTimeZone : user.ianaTimeZone;

    let sql = `
      SELECT b.*, lu.full_name AS learner_name, tu.full_name AS teacher_name,
             cs.booking_id AS session_booking_id,
             cs.recording_status, cs.transcript_status,
             cs.ended_for_everyone_at, cs.ended_by_user_id,
             COALESCE(btc.response_status, 'PENDING') AS teacher_confirmation_status,
             btc.response_channel AS teacher_confirmation_channel,
             btc.responded_at AS teacher_confirmed_at
      FROM bookings b
      JOIN users lu ON lu.id = b.learner_user_id
      JOIN users tu ON tu.id = b.teacher_user_id
      LEFT JOIN classroom_sessions cs ON cs.booking_id = b.id
      LEFT JOIN booking_teacher_confirmations btc ON btc.booking_id = b.id
    `;
    const params: unknown[] = [];

    if (user.role === 'STUDENT') {
      params.push(user.id);
      sql += ` WHERE b.learner_user_id = $1`;
    } else if (user.role === 'TEACHER') {
      params.push(user.id);
      sql += ` WHERE b.teacher_user_id = $1`;
    } else if (user.role === 'GUARDIAN') {
      if (learnerId) {
        const ok = await ctx.canActForLearner(user, learnerId, 'READ');
        if (!ok) return reply.code(403).send({ error: 'FORBIDDEN' });
        params.push(learnerId);
        sql += ` WHERE b.learner_user_id = $1`;
      } else {
        params.push(user.id);
        sql += ` WHERE b.learner_user_id IN (SELECT learner_user_id FROM guardian_links WHERE guardian_user_id = $1 AND revoked_at IS NULL)`;
      }
    } else if (['OPS', 'ADMIN', 'FINANCE'].includes(user.role)) {
      if (learnerId) {
        params.push(learnerId);
        sql += ` WHERE b.learner_user_id = $1`;
      }
    } else {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    sql += ' ORDER BY b.starts_at_utc DESC';
    const res = await ctx.db.query(sql, params);

    const bookings = res.rows.map((b) => {
      const endedForEveryoneAt = b.ended_for_everyone_at ? new Date(b.ended_for_everyone_at).toISOString() : null;
      const sessionStarted = Boolean(b.session_booking_id);
      let sessionPhase: 'IN_PROGRESS' | 'UPCOMING' | 'SESSION_ENDED' | 'COMPLETED' | 'NO_SHOW' | 'CANCELLED';
      if (b.status === 'COMPLETED') {
        sessionPhase = 'COMPLETED';
      } else if (String(b.status).includes('NO_SHOW')) {
        sessionPhase = 'NO_SHOW';
      } else if (String(b.status).includes('CANCEL')) {
        sessionPhase = 'CANCELLED';
      } else if (endedForEveryoneAt) {
        sessionPhase = 'SESSION_ENDED';
      } else if (sessionStarted) {
        sessionPhase = 'IN_PROGRESS';
      } else {
        sessionPhase = 'UPCOMING';
      }

      const startsAtIso = new Date(b.starts_at_utc).toISOString();
      const cancelElig = evaluateTeacherCancelEligibility({ startsAtUtcIso: startsAtIso });
      return {
        ...b,
        startsAtUtc: startsAtIso,
        endsAtUtc: new Date(b.ends_at_utc).toISOString(),
        endedForEveryoneAt,
        sessionStarted,
        sessionPhase,
        sessionExpectationNotes: b.session_expectation_notes ?? null,
        canJoinLive: user.role !== 'GUARDIAN' && b.status === 'CONFIRMED' && !endedForEveryoneAt,
        teacherConfirmationStatus: b.teacher_confirmation_status ?? 'PENDING',
        canCancelDirectly: cancelElig.canCancelDirectly,
        cancelCutoffAtUtc: cancelElig.cutoffAtUtcIso,
        viewerDisplay: formatSessionForTimeZone(
          startsAtIso,
          new Date(b.ends_at_utc).toISOString(),
          zone
        ),
      };
    });
    return reply.send({ viewerTimeZone: zone, bookings });
  });

  // Update Session Expectation / Preparation Notes on a Confirmed Booking & Notify Teacher
  app.patch('/api/v1/bookings/:id/expectations', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = updateBookingExpectationsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }

    const access = await ctx.canAccessBooking(req.authUser!, id);
    if (!access.allowed || !access.booking) return reply.code(403).send({ error: 'FORBIDDEN' });
    const booking = access.booking;

    const canEdit =
      req.authUser!.id === booking.learner_user_id ||
      ['OPS', 'ADMIN'].includes(req.authUser!.role) ||
      (req.authUser!.role === 'GUARDIAN' && (await ctx.canActForLearner(req.authUser!, booking.learner_user_id, 'BOOK')));
    if (!canEdit) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the learner or authorized guardian can update session expectations' });
    }
    if (booking.status !== 'CONFIRMED') {
      return reply.code(409).send({ error: 'BOOKING_NOT_CONFIRMED', message: 'Session expectations can only be updated on confirmed bookings' });
    }

    const nextNotes = parsed.data.sessionExpectationNotes.trim() || null;
    await ctx.db.query(
      `UPDATE bookings SET session_expectation_notes = $1, updated_at = NOW() WHERE id = $2`,
      [nextNotes, id]
    );

    const [learnerRes, teacherRes] = await Promise.all([
      ctx.db.query('SELECT full_name FROM users WHERE id = $1', [booking.learner_user_id]),
      ctx.db.query('SELECT email, iana_time_zone FROM users WHERE id = $1', [booking.teacher_user_id]),
    ]);
    const learnerName = learnerRes.rows[0]?.full_name ?? 'Student';
    const teacherEmail = teacherRes.rows[0]?.email;
    const teacherTz = teacherRes.rows[0]?.iana_time_zone ?? 'America/Toronto';
    const teacherTimeLabel = formatSessionForTimeZone(
      new Date(booking.starts_at_utc).toISOString(),
      new Date(booking.ends_at_utc).toISOString(),
      teacherTz
    ).fullLabel;

    await Promise.all([
      ctx.auditLog({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'BOOKING_EXPECTATIONS_UPDATED',
        entityType: 'booking',
        entityId: id,
        oldValue: { sessionExpectationNotes: booking.session_expectation_notes ?? null },
        newValue: { sessionExpectationNotes: nextNotes },
        ipAddress: getClientIp(req),
      }),
      nextNotes
        ? ctx.notifyUser({
            userId: booking.teacher_user_id,
            channel: 'EMAIL',
            title: `Updated Session Expectations: ${booking.subject} with ${learnerName}`,
            body: `${learnerName} updated their preparation notes for your ${booking.subject} class on ${teacherTimeLabel}.\n\nStudent Session Expectations / Preparation Notes:\n${nextNotes}\n\nJoin link: ${ctx.adapters.config.publicWebUrl}/classroom/${id}`,
            deepLink: `/teacher`,
            emailTo: teacherEmail,
          })
        : Promise.resolve(),
    ]);

    return reply.send({ ok: true, bookingId: id, sessionExpectationNotes: nextNotes });
  });

  // Download RFC 5545 Calendar Invite (.ics)
  app.get('/api/v1/bookings/:id/calendar.ics', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const { viewerTimeZone } = req.query as { viewerTimeZone?: string };
    const access = await ctx.canAccessBooking(req.authUser!, id);
    if (!access.allowed || !access.booking) return reply.code(403).send({ error: 'FORBIDDEN' });
    const b = access.booking;
    const zone =
      viewerTimeZone && isValidIanaTimeZone(viewerTimeZone)
        ? viewerTimeZone
        : req.authUser!.ianaTimeZone;

    const safeSubjectSlug =
      String(b.subject)
        .trim()
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'Tutoring';
    const notesSuffix = b.session_expectation_notes
      ? ` Student Session Expectations: ${b.session_expectation_notes}`
      : '';
    const ics = generateCalendarIcs({
      bookingId: b.id,
      summary: `${b.subject} session on VALK`,
      description: `${b.subject} session on VALK platform (Value-Added Learning for Kids).${notesSuffix}`,
      startsAtUtcIso: new Date(b.starts_at_utc).toISOString(),
      endsAtUtcIso: new Date(b.ends_at_utc).toISOString(),
      viewerTimeZone: zone,
      joinDeepLink: `${ctx.adapters.config.publicWebUrl}/classroom/${b.id}`,
    });
    reply.header('Content-Type', 'text/calendar; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="${safeSubjectSlug}-session-on-VALK.ics"`);
    return reply.send(ics);
  });
}
