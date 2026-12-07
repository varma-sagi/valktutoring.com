import crypto from 'node:crypto';
import type { DbClient } from '@tutoring/db';
import type { PlatformAdapters } from '@tutoring/adapters';
import { formatSessionForTimeZone } from '@tutoring/shared';

export interface ProcessedJobResult {
  processed: boolean;
  jobId?: string;
  jobType?: string;
  status?: 'COMPLETED' | 'FAILED' | 'DEAD_LETTER';
  error?: string;
}

export async function processNextJob(
  db: DbClient,
  adapters: PlatformAdapters
): Promise<ProcessedJobResult> {
  const claimed = await db.transaction(async (tx) => {
    const res = await tx.query<{
      id: string;
      job_type: string;
      payload_json: Record<string, any>;
      attempts: number;
      max_attempts: number;
    }>(
      `SELECT id, job_type, payload_json, attempts, max_attempts
       FROM background_jobs
       WHERE status IN ('PENDING', 'FAILED') AND run_after <= NOW()
       ORDER BY created_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`
    );
    if (res.rows.length === 0) return null;
    const job = res.rows[0];
    await tx.query(
      `UPDATE background_jobs SET status = 'RUNNING', attempts = attempts + 1, locked_at = NOW() WHERE id = $1`,
      [job.id]
    );
    return { ...job, attempts: job.attempts + 1 };
  });

  if (!claimed) return { processed: false };

  try {
    switch (claimed.job_type) {
      case 'DISPATCH_CLASS_REMINDER': {
        const { reminderId, bookingId, confirmToken } = claimed.payload_json;
        const rRes = await db.query(
          `SELECT r.*, b.status AS booking_status, b.subject, b.starts_at_utc, b.ends_at_utc,
                  b.session_expectation_notes,
                  lu.full_name AS learner_name,
                  u.email AS recipient_email, u.full_name AS recipient_name,
                  u.iana_time_zone AS recipient_tz, u.phone_number AS recipient_phone
           FROM class_reminders r
           JOIN bookings b ON b.id = r.booking_id
           JOIN users lu ON lu.id = b.learner_user_id
           JOIN users u ON u.id = r.recipient_user_id
           WHERE r.id = $1`,
          [reminderId]
        );
        if (rRes.rows.length === 0) break;
        const rem = rRes.rows[0];

        // Deduplication & stale cancellation check
        if (rem.delivery_status !== 'SCHEDULED') break;
        if (rem.booking_status !== 'CONFIRMED') {
          await db.query(
            `UPDATE class_reminders SET delivery_status = 'CANCELLED', updated_at = NOW() WHERE id = $1`,
            [reminderId]
          );
          break;
        }
        // Never contact recipient after class has already begun
        if (Date.parse(rem.starts_at_utc) <= Date.now()) {
          await db.query(
            `UPDATE class_reminders SET delivery_status = 'SKIPPED_AFTER_START', updated_at = NOW() WHERE id = $1`,
            [reminderId]
          );
          break;
        }

        const display = formatSessionForTimeZone(
          new Date(rem.starts_at_utc).toISOString(),
          new Date(rem.ends_at_utc).toISOString(),
          rem.recipient_tz || 'UTC'
        );
        const confirmUrl = confirmToken
          ? `${adapters.config.publicWebUrl}/teacher?confirmToken=${encodeURIComponent(confirmToken)}`
          : `${adapters.config.publicWebUrl}/classroom/${bookingId}`;
        const prepNotes: string | null = rem.session_expectation_notes?.trim() || null;
        const smsNotesSnippet = prepNotes
          ? ` Prep notes: ${prepNotes.length > 140 ? `${prepNotes.slice(0, 137)}...` : prepNotes}`
          : '';

        const tryChannel = async (
          channel: string
        ): Promise<{ ok: boolean; providerMessageId?: string; error?: string }> => {
          if (channel === 'SMS') {
            if (!rem.recipient_phone) return { ok: false, error: 'NO_PHONE_NUMBER' };
            const res = await adapters.smsVoice.sendSms({
              toPhone: rem.recipient_phone,
              body:
                rem.recipient_role === 'TEACHER'
                  ? `VALK Reminder: ${rem.subject} with ${rem.learner_name} at ${display.fullLabel}.${smsNotesSnippet} Confirm attendance: ${confirmUrl}`
                  : `VALK Reminder: ${rem.subject} class at ${display.fullLabel}. Join: ${adapters.config.publicWebUrl}/classroom/${bookingId}`,
              reminderId,
            });
            return { ok: res.delivered, providerMessageId: res.providerMessageId, error: res.error };
          }
          if (channel === 'VOICE') {
            if (!rem.recipient_phone) return { ok: false, error: 'NO_PHONE_NUMBER' };
            const res = await adapters.smsVoice.placeVoiceCall({
              toPhone: rem.recipient_phone,
              spokenPrompt: `Hello ${rem.recipient_name}. Your VALK ${rem.subject} class starts at ${display.fullLabel}. Press 1 to confirm attendance, or press 2 if you are unable to attend.`,
              reminderId,
              supportsKeypadConfirmation: adapters.smsVoice.supportsVoiceKeypad,
            });
            return { ok: res.delivered, providerMessageId: res.providerMessageId, error: res.error };
          }
          if (channel === 'EMAIL') {
            const emailText =
              rem.recipient_role === 'TEACHER'
                ? `Reminder: Your ${rem.subject} class with ${rem.learner_name} starts at ${display.fullLabel}.${
                    prepNotes
                      ? `\n\nStudent Session Expectations / Preparation Notes:\n${prepNotes}\n\nPlease review these topics ahead of class so you can come prepared.`
                      : ''
                  }\n\nConfirm attendance: ${confirmUrl}\nJoin classroom: ${adapters.config.publicWebUrl}/classroom/${bookingId}`
                : `Reminder for ${rem.subject} at ${display.fullLabel}.${
                    prepNotes ? `\n\nYour Session Expectations:\n${prepNotes}` : ''
                  }\n\nJoin classroom: ${adapters.config.publicWebUrl}/classroom/${bookingId}`;
            const res = await adapters.email.sendEmail({
              to: rem.recipient_email,
              subject: `Class Reminder: ${rem.subject} (${display.localTimeRange})`,
              text: emailText,
            });
            return { ok: true, providerMessageId: res.messageId };
          }
          // PUSH / IN_APP
          const inAppBody =
            rem.recipient_role === 'TEACHER' && prepNotes
              ? `Starts at ${display.fullLabel} with ${rem.learner_name}. Student prep notes: ${prepNotes}`
              : `Starts at ${display.fullLabel}.`;
          await db.query(
            `INSERT INTO notifications (id, user_id, channel, title, body, deep_link, status)
             VALUES ($1,$2,$3,$4,$5,$6,'SENT')`,
            [
              crypto.randomUUID(),
              rem.recipient_user_id,
              channel === 'PUSH' ? 'PUSH' : 'IN_APP',
              `Upcoming Class: ${rem.subject}`,
              inAppBody,
              rem.recipient_role === 'TEACHER' ? '/teacher' : '/student',
            ]
          );
          return { ok: true, providerMessageId: `inapp_${crypto.randomUUID().slice(0, 8)}` };
        };

        const primaryRes = await tryChannel(rem.primary_channel);
        if (primaryRes.ok) {
          await db.query(
            `UPDATE class_reminders
             SET delivery_status = 'DELIVERED', used_channel = $1, provider_message_id = $2,
                 sent_at = NOW(), delivery_error = NULL, updated_at = NOW()
             WHERE id = $3`,
            [rem.primary_channel, primaryRes.providerMessageId ?? null, reminderId]
          );
        } else if (rem.fallback_channel) {
          const fbRes = await tryChannel(rem.fallback_channel);
          if (fbRes.ok) {
            await db.query(
              `UPDATE class_reminders
               SET delivery_status = 'FALLBACK_SENT', used_channel = $1, provider_message_id = $2,
                   sent_at = NOW(), delivery_error = $3, updated_at = NOW()
               WHERE id = $4`,
              [
                rem.fallback_channel,
                fbRes.providerMessageId ?? null,
                `Primary ${rem.primary_channel} failed (${primaryRes.error ?? 'error'}); delivered via ${rem.fallback_channel}`,
                reminderId,
              ]
            );
          } else {
            await db.query(
              `UPDATE class_reminders
               SET delivery_status = 'FAILED', used_channel = $1, delivery_error = $2, updated_at = NOW()
               WHERE id = $3`,
              [
                rem.fallback_channel,
                `Primary ${rem.primary_channel} (${primaryRes.error}) and fallback ${rem.fallback_channel} (${fbRes.error}) failed`,
                reminderId,
              ]
            );
            if (rem.recipient_role === 'TEACHER') {
              await db.query(`UPDATE bookings SET conflict_routed_to_ops = TRUE, updated_at = NOW() WHERE id = $1`, [bookingId]);
              await db.query(
                `UPDATE booking_teacher_confirmations
                 SET escalated_to_ops_at = COALESCE(escalated_to_ops_at, NOW()),
                     escalation_reason = 'Teacher reminder delivery failed on all configured channels',
                     updated_at = NOW()
                 WHERE booking_id = $1`,
                [bookingId]
              );
            }
          }
        } else {
          await db.query(
            `UPDATE class_reminders SET delivery_status = 'FAILED', delivery_error = $1, updated_at = NOW() WHERE id = $2`,
            [primaryRes.error ?? 'Delivery failed', reminderId]
          );
        }
        break;
      }

      case 'ESCALATE_UNCONFIRMED_CLASS': {
        const { bookingId } = claimed.payload_json;
        const bRes = await db.query(
          `SELECT b.id, b.status, b.subject, b.starts_at_utc,
                  COALESCE(btc.response_status, 'PENDING') AS response_status,
                  tu.full_name AS teacher_name
           FROM bookings b
           JOIN users tu ON tu.id = b.teacher_user_id
           LEFT JOIN booking_teacher_confirmations btc ON btc.booking_id = b.id
           WHERE b.id = $1`,
          [bookingId]
        );
        if (bRes.rows.length === 0) break;
        const row = bRes.rows[0];
        if (row.status !== 'CONFIRMED') break;
        if (row.response_status === 'CONFIRMED') break;

        const reason =
          row.response_status === 'UNABLE_TO_ATTEND'
            ? `Teacher (${row.teacher_name}) reported unable to attend ${row.subject}`
            : `Teacher (${row.teacher_name}) has not confirmed attendance for ${row.subject} before escalation cutoff`;

        await Promise.all([
          db.query(`UPDATE bookings SET conflict_routed_to_ops = TRUE, updated_at = NOW() WHERE id = $1`, [bookingId]),
          db.query(
            `UPDATE booking_teacher_confirmations
             SET escalated_to_ops_at = COALESCE(escalated_to_ops_at, NOW()), escalation_reason = $1, updated_at = NOW()
             WHERE booking_id = $2`,
            [reason, bookingId]
          ),
        ]);

        const opsUsers = await db.query<{ id: string }>(
          `SELECT id FROM users WHERE role IN ('OPS', 'ADMIN') AND is_active = TRUE`
        );
        for (const u of opsUsers.rows) {
          await db.query(
            `INSERT INTO notifications (id, user_id, channel, title, body, deep_link, status)
             VALUES ($1,$2,'IN_APP','Unconfirmed Class Escalation',$3,'/staff','SENT')`,
            [crypto.randomUUID(), u.id, reason]
          );
        }
        break;
      }

      case 'SEND_BOOKING_REMINDER': {
        const { bookingId, minutesBefore } = claimed.payload_json;
        const bRes = await db.query(
          `SELECT b.*, lu.full_name AS learner_name, lu.email AS learner_email, lu.iana_time_zone AS learner_tz,
                  tu.email AS teacher_email, tu.iana_time_zone AS teacher_tz
           FROM bookings b
           JOIN users lu ON lu.id = b.learner_user_id
           JOIN users tu ON tu.id = b.teacher_user_id
           WHERE b.id = $1 AND b.status = 'CONFIRMED'`,
          [bookingId]
        );
        if (bRes.rows.length > 0) {
          const b = bRes.rows[0];
          const learnerDisplay = formatSessionForTimeZone(
            new Date(b.starts_at_utc).toISOString(),
            new Date(b.ends_at_utc).toISOString(),
            b.learner_tz
          );
          const teacherDisplay = formatSessionForTimeZone(
            new Date(b.starts_at_utc).toISOString(),
            new Date(b.ends_at_utc).toISOString(),
            b.teacher_tz
          );
          const prepNotes: string | null = b.session_expectation_notes?.trim() || null;
          await adapters.email.sendEmail({
            to: b.learner_email,
            subject: `Reminder (${minutesBefore}m): ${b.subject} Class`,
            text: `Your class starts at ${learnerDisplay.fullLabel}.${
              prepNotes ? `\n\nYour Session Expectations:\n${prepNotes}` : ''
            }\n\nJoin: ${adapters.config.publicWebUrl}/classroom/${b.id}`,
          });
          await adapters.email.sendEmail({
            to: b.teacher_email,
            subject: `Reminder (${minutesBefore}m): Teaching ${b.subject} with ${b.learner_name}`,
            text: `Your ${b.subject} class with ${b.learner_name} starts at ${teacherDisplay.fullLabel}.${
              prepNotes
                ? `\n\nStudent Session Expectations / Preparation Notes:\n${prepNotes}\n\nPlease review these topics ahead of class so you can come prepared.`
                : ''
            }\n\nJoin: ${adapters.config.publicWebUrl}/classroom/${b.id}`,
          });
        }
        break;
      }

      case 'TRANSCRIBE_RECORDING': {
        const { bookingId } = claimed.payload_json;
        const bRes = await db.query(
          `SELECT b.subject, lu.full_name AS learner_name, tu.full_name AS teacher_name, cs.recording_storage_key
           FROM bookings b
           JOIN users lu ON lu.id = b.learner_user_id
           JOIN users tu ON tu.id = b.teacher_user_id
           JOIN classroom_sessions cs ON cs.booking_id = b.id
           WHERE b.id = $1`,
          [bookingId]
        );
        if (bRes.rows.length === 0 || !bRes.rows[0].recording_storage_key) {
          throw new Error(`Recording not found for booking ${bookingId}`);
        }

        // Preserve real live voice-to-text conversation segments captured during the class!
        const existingSegs = await db.query<{ c: number }>(
          'SELECT COUNT(*)::int AS c FROM transcript_segments WHERE booking_id = $1',
          [bookingId]
        );
        if (Number(existingSegs.rows[0]?.c ?? 0) > 0) {
          await db.query(
            `UPDATE classroom_sessions SET transcript_status = 'READY', transcript_error = NULL, updated_at = NOW() WHERE booking_id = $1`,
            [bookingId]
          );
          break;
        }

        // In live environments with only the mock transcription adapter, do NOT inject fake canned placeholder text.
        const isMockProvider = adapters.transcription.providerName === 'MOCK_TRANSCRIPTION_SANDBOX';
        if (isMockProvider && adapters.config.nodeEnv !== 'test') {
          await db.query(
            `UPDATE classroom_sessions SET transcript_status = 'READY', transcript_error = NULL, updated_at = NOW() WHERE booking_id = $1`,
            [bookingId]
          );
          break;
        }

        const row = bRes.rows[0];
        const segments = await adapters.transcription.transcribeRecording({
          bookingId,
          subject: row.subject,
          teacherName: row.teacher_name,
          learnerName: row.learner_name,
          recordingStorageKey: row.recording_storage_key,
        });

        await db.transaction(async (tx) => {
          await tx.query('DELETE FROM transcript_segments WHERE booking_id = $1', [bookingId]);
          for (let i = 0; i < segments.length; i++) {
            const s = segments[i];
            await tx.query(
              `INSERT INTO transcript_segments (id, booking_id, seq_index, start_sec, end_sec, speaker_label, text)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [crypto.randomUUID(), bookingId, i, s.startSec, s.endSec, s.speakerLabel, s.text]
            );
          }
          await tx.query(
            `UPDATE classroom_sessions SET transcript_status = 'READY', transcript_error = NULL, updated_at = NOW() WHERE booking_id = $1`,
            [bookingId]
          );
        });
        break;
      }

      default:
        throw new Error(`Unknown background job type: ${claimed.job_type}`);
    }

    await db.query(
      `UPDATE background_jobs SET status = 'COMPLETED', completed_at = NOW(), last_error = NULL WHERE id = $1`,
      [claimed.id]
    );
    return { processed: true, jobId: claimed.id, jobType: claimed.job_type, status: 'COMPLETED' };
  } catch (err: any) {
    const errMsg = err?.message ?? String(err);
    const dead = claimed.attempts >= claimed.max_attempts;
    const nextStatus = dead ? 'DEAD_LETTER' : 'FAILED';
    const backoffSec = Math.min(3600, Math.pow(2, claimed.attempts) * 15);
    await db.query(
      `UPDATE background_jobs
       SET status = $1, last_error = $2, run_after = NOW() + ($3 || ' seconds')::interval
       WHERE id = $4`,
      [nextStatus, errMsg, String(backoffSec), claimed.id]
    );

    if (claimed.job_type === 'TRANSCRIBE_RECORDING' && claimed.payload_json?.bookingId) {
      await db.query(
        `UPDATE classroom_sessions SET transcript_status = 'FAILED', transcript_error = $1, updated_at = NOW() WHERE booking_id = $2`,
        [errMsg, claimed.payload_json.bookingId]
      );
    }

    return {
      processed: true,
      jobId: claimed.id,
      jobType: claimed.job_type,
      status: nextStatus,
      error: errMsg,
    };
  }
}

export async function drainPendingJobs(
  db: DbClient,
  adapters: PlatformAdapters,
  maxJobs = 50
): Promise<ProcessedJobResult[]> {
  const results: ProcessedJobResult[] = [];
  for (let i = 0; i < maxJobs; i++) {
    const res = await processNextJob(db, adapters);
    if (!res.processed) break;
    results.push(res);
  }
  return results;
}
