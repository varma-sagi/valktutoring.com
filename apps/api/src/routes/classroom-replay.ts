import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { sha256Hex } from '@tutoring/db';
import {
  createNoteSchema,
  createWhiteboardSchema,
  drmLicenseRequestSchema,
  formatSessionForTimeZone,
  shareWebsiteMaterialSchema,
  updateWhiteboardSchema,
  uploadClassroomMaterialSchema,
  type AuthUser,
  type WhiteboardEditMode,
  type WhiteboardStroke,
} from '@tutoring/shared';
import { requireAuth } from '../auth.js';
import { getClientIp, type AppContext } from '../context.js';
import { parseClassroomMaterial } from '../utils/office-parser.js';
import { convertOfficeToPdf } from '../utils/office-converter.js';

interface RoomSocket {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: string, listener: (...args: any[]) => void): void;
}

// In-memory WebSocket room fanout (in multi-instance ECS, swap or bridge with Redis Pub/Sub)
const roomClients = new Map<string, Set<RoomSocket>>();

function broadcastRoom(bookingId: string, event: Record<string, unknown>, exclude?: RoomSocket) {
  const clients = roomClients.get(bookingId);
  if (!clients) return;
  const raw = JSON.stringify(event);
  for (const ws of clients) {
    if (ws !== exclude && ws.readyState === 1) {
      ws.send(raw);
    }
  }
}

function deduplicateStrokes(strokes: unknown[]): WhiteboardStroke[] {
  const seen = new Map<string, WhiteboardStroke>();
  const order: string[] = [];
  for (const raw of strokes) {
    if (!raw || typeof raw !== 'object') continue;
    const s = raw as WhiteboardStroke;
    if (typeof s.id !== 'string' || !s.id.trim()) continue;
    if (!seen.has(s.id)) order.push(s.id);
    seen.set(s.id, s);
  }
  return order.map((id) => seen.get(id)!);
}

function isLiveParticipant(user: AuthUser, booking: any): boolean {
  return (
    user.id === booking.teacher_user_id ||
    user.id === booking.learner_user_id ||
    user.role === 'OPS' ||
    user.role === 'ADMIN'
  );
}

function canEditBoard(user: AuthUser, booking: any, editMode: WhiteboardEditMode): boolean {
  if (user.role === 'GUARDIAN') return false;
  if (user.id === booking.teacher_user_id) {
    return editMode === 'TEACHER_ONLY' || editMode === 'COLLABORATIVE';
  }
  if (user.id === booking.learner_user_id) {
    return editMode === 'STUDENT_ONLY' || editMode === 'COLLABORATIVE';
  }
  return false;
}

async function ensureClassroomState(ctx: AppContext, bookingId: string, teacherUserId: string) {
  let csRes = await ctx.db.query('SELECT * FROM classroom_sessions WHERE booking_id = $1', [bookingId]);
  if (csRes.rows.length === 0) {
    const roomId = `room-${bookingId.slice(0, 12)}`;
    await ctx.db.query(
      'INSERT INTO classroom_sessions (booking_id, room_provider, room_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [bookingId, ctx.adapters.video.providerName, roomId]
    );
    csRes = await ctx.db.query('SELECT * FROM classroom_sessions WHERE booking_id = $1', [bookingId]);
  }

  let boardsRes = await ctx.db.query(
    `SELECT * FROM classroom_whiteboards
     WHERE booking_id = $1 AND deleted_at IS NULL
     ORDER BY sort_order ASC, created_at ASC`,
    [bookingId]
  );

  if (boardsRes.rows.length === 0) {
    // Migrate legacy snapshot strokes into Board 1 if present
    const legacySnap = await ctx.db.query(
      'SELECT strokes_json FROM whiteboard_snapshots WHERE booking_id = $1 ORDER BY version DESC LIMIT 1',
      [bookingId]
    );
    const initialStrokes = legacySnap.rows[0]?.strokes_json ?? [];
    const boardId = crypto.randomUUID();
    await ctx.db.query(
      `INSERT INTO classroom_whiteboards (id, booking_id, name, sort_order, edit_mode, strokes_json, created_by_user_id)
       VALUES ($1, $2, 'Board 1', 0, 'TEACHER_ONLY', $3::jsonb, $4)`,
      [boardId, bookingId, JSON.stringify(initialStrokes), teacherUserId]
    );
    await ctx.db.query(
      'UPDATE classroom_sessions SET active_board_id = $1, updated_at = NOW() WHERE booking_id = $2',
      [boardId, bookingId]
    );
    boardsRes = await ctx.db.query(
      `SELECT * FROM classroom_whiteboards
       WHERE booking_id = $1 AND deleted_at IS NULL
       ORDER BY sort_order ASC, created_at ASC`,
      [bookingId]
    );
    csRes = await ctx.db.query('SELECT * FROM classroom_sessions WHERE booking_id = $1', [bookingId]);
  } else if (!csRes.rows[0]?.active_board_id || !boardsRes.rows.some((b: any) => b.id === csRes.rows[0].active_board_id)) {
    const firstId = boardsRes.rows[0].id;
    await ctx.db.query(
      'UPDATE classroom_sessions SET active_board_id = $1, updated_at = NOW() WHERE booking_id = $2',
      [firstId, bookingId]
    );
    csRes = await ctx.db.query('SELECT * FROM classroom_sessions WHERE booking_id = $1', [bookingId]);
  }

  return { session: csRes.rows[0], boards: boardsRes.rows };
}

function serializeBoard(row: any) {
  return {
    id: row.id,
    bookingId: row.booking_id,
    name: row.name,
    sortOrder: Number(row.sort_order ?? 0),
    editMode: row.edit_mode as WhiteboardEditMode,
    controlRequestUserId: row.control_request_user_id ?? null,
    controlRequestStatus: row.control_request_status ?? null,
    strokes: Array.isArray(row.strokes_json) ? row.strokes_json : [],
    canUndoClear: Array.isArray(row.clear_backup_strokes_json) && row.clear_backup_strokes_json.length > 0,
    version: Number(row.version ?? 1),
    updatedAt: row.updated_at,
  };
}

async function loadFullClassroomState(ctx: AppContext, booking: any, viewer: AuthUser) {
  const { session, boards } = await ensureClassroomState(ctx, booking.id, booking.teacher_user_id);

  const [participantsRes, materialsRes, qaRes, chatRes, assignmentsRes] = await Promise.all([
    ctx.db.query<{ id: string; full_name: string; role: string }>(
      'SELECT id, full_name, role FROM users WHERE id IN ($1, $2)',
      [booking.teacher_user_id, booking.learner_user_id]
    ),
    ctx.db.query(
      `SELECT m.*, u.full_name AS uploaded_by_name
       FROM classroom_materials m
       JOIN users u ON u.id = m.uploaded_by_user_id
       WHERE m.booking_id = $1
       ORDER BY m.created_at DESC`,
      [booking.id]
    ),
    ctx.db.query(
      `SELECT qa.*, au.full_name AS asked_by_name, ans.full_name AS answered_by_name
       FROM classroom_qa qa
       JOIN users au ON au.id = qa.asked_by_user_id
       LEFT JOIN users ans ON ans.id = qa.answered_by_user_id
       WHERE qa.booking_id = $1
       ORDER BY qa.created_at ASC`,
      [booking.id]
    ),
    ctx.db.query(
      `SELECT c.*, u.full_name AS sender_name, u.role AS sender_role
       FROM classroom_chat_messages c
       JOIN users u ON u.id = c.sender_user_id
       WHERE c.booking_id = $1
       ORDER BY c.created_at ASC`,
      [booking.id]
    ),
    ctx.db.query(
      `SELECT a.*, b.name AS board_name
       FROM assignments a
       LEFT JOIN classroom_whiteboards b ON b.id = a.whiteboard_id
       WHERE a.booking_id = $1
       ORDER BY a.created_at DESC`,
      [booking.id]
    ),
  ]);

  const userNameById = new Map(participantsRes.rows.map((u) => [u.id, u.full_name]));

  const sessionState = {
    bookingId: booking.id,
    subject: booking.subject,
    startsAtUtc: booking.starts_at_utc,
    endsAtUtc: booking.ends_at_utc,
    activeMaterialMode: session.active_material_mode ?? 'WHITEBOARD',
    activeBoardId: session.active_board_id ?? boards[0]?.id ?? null,
    activePresentationId: session.active_presentation_id ?? null,
    activePresentationPage: Number(session.active_presentation_page ?? 1),
    screenSharePolicy: session.screen_share_policy ?? 'ON_REQUEST',
    screenSharePresenterUserId: session.screen_share_presenter_user_id ?? null,
    screenSharePresenterName: session.screen_share_presenter_user_id
      ? userNameById.get(session.screen_share_presenter_user_id) ?? 'Participant'
      : null,
    screenShareRequestUserId: session.screen_share_request_user_id ?? null,
    screenShareRequestUserName: session.screen_share_request_user_id
      ? userNameById.get(session.screen_share_request_user_id) ?? 'Student'
      : null,
    handRaisedUserId: session.hand_raised_user_id ?? null,
    handRaisedUserName: session.hand_raised_user_id
      ? userNameById.get(session.hand_raised_user_id) ?? 'Participant'
      : null,
    handRaisedAt: session.hand_raised_at ?? null,
    endedForEveryoneAt: session.ended_for_everyone_at ?? null,
    endedByUserId: session.ended_by_user_id ?? null,
    recordingStatus: session.recording_status ?? 'NOT_STARTED',
  };

  return {
    sessionState,
    participants: {
      teacherId: booking.teacher_user_id,
      teacherName: userNameById.get(booking.teacher_user_id) ?? 'Teacher',
      learnerId: booking.learner_user_id,
      learnerName: userNameById.get(booking.learner_user_id) ?? 'Student',
    },
    boards: boards.map(serializeBoard),
    materials: materialsRes.rows.map((m: any) => ({
      id: m.id,
      bookingId: m.booking_id,
      uploadedByUserId: m.uploaded_by_user_id,
      uploadedByName: m.uploaded_by_name,
      title: m.title,
      fileName: m.file_name,
      mimeType: m.mime_type,
      materialKind: m.material_kind ?? 'PDF',
      externalUrl: m.external_url ?? null,
      preview: m.preview_json ?? null,
      sizeBytes: Number(m.size_bytes),
      pageCount: Number(m.page_count ?? 1),
      sharedForRecap: Boolean(m.shared_for_recap),
      createdAt: m.created_at,
    })),
    qa: qaRes.rows,
    chat: chatRes.rows,
    assignments: assignmentsRes.rows.map((a: any) => ({
      id: a.id,
      bookingId: a.booking_id,
      whiteboardId: a.whiteboard_id,
      boardName: a.board_name ?? null,
      title: a.title,
      instructions: a.instructions,
      dueAtUtc: a.due_at_utc,
      dueDisplay: formatSessionForTimeZone(a.due_at_utc, a.due_at_utc, viewer.ianaTimeZone),
      status: a.status,
      allowResubmission: Boolean(a.allow_resubmission),
      isOverdue: ['ASSIGNED', 'NEEDS_REVISION'].includes(a.status) && Date.parse(a.due_at_utc) < Date.now(),
    })),
  };
}

export function registerClassroomAndReplayRoutes(app: FastifyInstance, ctx: AppContext) {
  // 1. Server-side Short-Lived Live Classroom Token Minting
  app.post('/api/v1/sessions/:bookingId/join-token', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Not authorized to join this classroom' });
    }
    const booking = access.booking;

    // Default live classroom access is restricted to the booked teacher and student
    if (user.role === 'GUARDIAN') {
      return reply.code(403).send({
        error: 'GUARDIAN_LIVE_CLASSROOM_RESTRICTED',
        message:
          'Live classroom participation is restricted to the booked teacher and student by default. Use the Guardian View to follow sessions, homework, and feedback.',
      });
    }

    if (!isLiveParticipant(user, booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Not authorized to join this classroom' });
    }

    if (booking.status !== 'CONFIRMED') {
      return reply.code(409).send({
        error: 'SESSION_NOT_ACTIVE',
        message: `Classroom is only joinable for CONFIRMED bookings (current status: ${booking.status})`,
      });
    }

    const { policies } = await ctx.getPolicies();
    const now = Date.now();
    const startsAt = Date.parse(booking.starts_at_utc);
    const endsAt = Date.parse(booking.ends_at_utc);
    const earliestJoin = startsAt - policies.classroomJoinWindowBeforeMinutes * 60_000;
    const latestJoin = endsAt + policies.classroomJoinWindowAfterMinutes * 60_000;

    // Allow bypass only if explicitly requested in non-production test harness for future demo bookings
    const allowOutsideWindow =
      ctx.adapters.config.nodeEnv !== 'production' && (req.body as any)?.ignoreJoinWindowForTest === true;

    if (!allowOutsideWindow && (now < earliestJoin || now > latestJoin)) {
      return reply.code(403).send({
        error: 'OUTSIDE_JOIN_WINDOW',
        message: `Classroom opens ${policies.classroomJoinWindowBeforeMinutes} minutes before start and closes ${policies.classroomJoinWindowAfterMinutes} minutes after end`,
        windowOpensAt: new Date(earliestJoin).toISOString(),
        windowClosesAt: new Date(latestJoin).toISOString(),
      });
    }

    const { session } = await ensureClassroomState(ctx, bookingId, booking.teacher_user_id);

    if (session.ended_for_everyone_at) {
      return reply.code(409).send({
        error: 'LESSON_ENDED',
        message: 'The teacher has ended this live lesson for everyone. Open the Lesson Recap to review whiteboards, materials, and homework.',
      });
    }

    const roomId = session.room_id || `room-${bookingId.slice(0, 12)}`;
    const participantRole: 'TEACHER' | 'LEARNER' =
      user.id === booking.teacher_user_id ? 'TEACHER' : 'LEARNER';

    const tokenResult = await ctx.adapters.video.mintParticipantToken({
      roomId,
      bookingId,
      userId: user.id,
      displayName: user.fullName,
      role: participantRole,
      ttlSeconds: 900,
    });

    const participantsRes = await ctx.db.query<{ id: string; full_name: string }>(
      'SELECT id, full_name FROM users WHERE id IN ($1, $2)',
      [booking.teacher_user_id, booking.learner_user_id]
    );
    const nameMap = new Map(participantsRes.rows.map((u) => [u.id, u.full_name]));

    let learnerContext: any = null;
    if (participantRole === 'TEACHER') {
      const lcRes = await ctx.db.query(
        `SELECT u.full_name, u.iana_time_zone, lp.grade_level, lp.curriculum, lp.skill_level, lp.goals, lp.learning_preferences
         FROM users u LEFT JOIN learner_profiles lp ON lp.user_id = u.id
         WHERE u.id = $1`,
        [booking.learner_user_id]
      );
      learnerContext = lcRes.rows[0] ?? null;
    }

    return reply.send({
      ...tokenResult,
      bookingId,
      subject: booking.subject,
      participantRole,
      teacherId: booking.teacher_user_id,
      teacherName: nameMap.get(booking.teacher_user_id) ?? 'Teacher',
      learnerId: booking.learner_user_id,
      learnerName: nameMap.get(booking.learner_user_id) ?? 'Student',
      sessionExpectationNotes: booking.session_expectation_notes ?? null,
      recordingStatus: session.recording_status ?? 'NOT_STARTED',
      recordingConsentMode: policies.recordingConsentMode,
      learnerContext,
    });
  });

  // 1b. Authoritative Classroom State Fetch (Survives Tab Switches & Reconnects)
  app.get('/api/v1/sessions/:bookingId/state', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    if (user.role === 'GUARDIAN') {
      return reply.code(403).send({
        error: 'GUARDIAN_LIVE_CLASSROOM_RESTRICTED',
        message: 'Guardians cannot join live classroom state directly. Use the Lesson Recap and Homework view.',
      });
    }
    const state = await loadFullClassroomState(ctx, access.booking, user);
    return reply.send(state);
  });

  // 2. Real-time Classroom WebSocket (Multi-board, Backend-Enforced Control, Presentations, Screen Share, Chat, Q&A, WebRTC)
  app.get('/ws/classroom/:bookingId', { websocket: true }, async (socket, req) => {
    const { bookingId } = req.params as { bookingId: string };
    const { token } = req.query as { token?: string };
    const verified = token ? ctx.adapters.video.verifyToken(token) : null;
    if (!verified || verified.bookingId !== bookingId) {
      socket.close(4401, 'Unauthorized classroom token');
      return;
    }

    const bookingRes = await ctx.db.query('SELECT * FROM bookings WHERE id = $1', [bookingId]);
    if (bookingRes.rows.length === 0) {
      socket.close(4404, 'Booking not found');
      return;
    }
    const booking = bookingRes.rows[0];

    if (!roomClients.has(bookingId)) roomClients.set(bookingId, new Set());
    roomClients.get(bookingId)!.add(socket);

    const { session, boards } = await ensureClassroomState(ctx, bookingId, booking.teacher_user_id);
    const [qaRes, chatRes, materialsRes] = await Promise.all([
      ctx.db.query(
        `SELECT qa.*, au.full_name AS asked_by_name, ans.full_name AS answered_by_name
         FROM classroom_qa qa
         JOIN users au ON au.id = qa.asked_by_user_id
         LEFT JOIN users ans ON ans.id = qa.answered_by_user_id
         WHERE qa.booking_id = $1 ORDER BY qa.created_at ASC`,
        [bookingId]
      ),
      ctx.db.query(
        `SELECT c.*, u.full_name AS sender_name, u.role AS sender_role
         FROM classroom_chat_messages c JOIN users u ON u.id = c.sender_user_id
         WHERE c.booking_id = $1 ORDER BY c.created_at ASC`,
        [bookingId]
      ),
      ctx.db.query(
        `SELECT m.*, u.full_name AS uploaded_by_name
         FROM classroom_materials m JOIN users u ON u.id = m.uploaded_by_user_id
         WHERE m.booking_id = $1 ORDER BY m.created_at DESC`,
        [bookingId]
      ),
    ]);

    const activeBoard = boards.find((b: any) => b.id === session.active_board_id) ?? boards[0];

    socket.send(
      JSON.stringify({
        type: 'SYNC_STATE',
        sessionState: {
          activeMaterialMode: session.active_material_mode ?? 'WHITEBOARD',
          activeBoardId: session.active_board_id ?? activeBoard?.id ?? null,
          activePresentationId: session.active_presentation_id ?? null,
          activePresentationPage: Number(session.active_presentation_page ?? 1),
          screenSharePolicy: session.screen_share_policy ?? 'ON_REQUEST',
          screenSharePresenterUserId: session.screen_share_presenter_user_id ?? null,
          screenShareRequestUserId: session.screen_share_request_user_id ?? null,
          handRaisedUserId: session.hand_raised_user_id ?? null,
          endedForEveryoneAt: session.ended_for_everyone_at ?? null,
          recordingStatus: session.recording_status ?? 'NOT_STARTED',
        },
        boards: boards.map(serializeBoard),
        materials: materialsRes.rows.map((m: any) => ({
          id: m.id,
          bookingId: m.booking_id,
          uploadedByUserId: m.uploaded_by_user_id,
          uploadedByName: m.uploaded_by_name,
          title: m.title,
          fileName: m.file_name,
          mimeType: m.mime_type,
          materialKind: m.material_kind ?? 'PDF',
          externalUrl: m.external_url ?? null,
          preview: m.preview_json ?? null,
          sizeBytes: Number(m.size_bytes),
          pageCount: Number(m.page_count ?? 1),
          sharedForRecap: Boolean(m.shared_for_recap),
          createdAt: m.created_at,
        })),
        whiteboard: activeBoard?.strokes_json ?? [],
        qa: qaRes.rows,
        chat: chatRes.rows,
        recordingStatus: session.recording_status ?? 'NOT_STARTED',
      })
    );

    socket.on('message', async (raw: Buffer | string) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'PING') {
          socket.send(JSON.stringify({ type: 'PONG', ts: Date.now() }));
          return;
        }

        // Backend-enforced whiteboard permission check on live WebSocket mutations
        if (['WB_STROKE', 'WB_UNDO', 'WB_REDO', 'WB_CLEAR'].includes(msg.type)) {
          const targetBoardId = msg.boardId;
          if (targetBoardId) {
            const bRes = await ctx.db.query<{ edit_mode: WhiteboardEditMode }>(
              'SELECT edit_mode FROM classroom_whiteboards WHERE id = $1 AND booking_id = $2 AND deleted_at IS NULL',
              [targetBoardId, bookingId]
            );
            const editMode = bRes.rows[0]?.edit_mode;
            const isTeacher = verified.userId === booking.teacher_user_id;
            const isLearner = verified.userId === booking.learner_user_id;
            const allowed =
              (isTeacher && (editMode === 'TEACHER_ONLY' || editMode === 'COLLABORATIVE')) ||
              (isLearner && (editMode === 'STUDENT_ONLY' || editMode === 'COLLABORATIVE'));
            if (!allowed) {
              socket.send(
                JSON.stringify({
                  type: 'WB_REJECTED',
                  boardId: targetBoardId,
                  reason: 'WHITEBOARD_CONTROL_REVOKED',
                })
              );
              return;
            }
          }
          broadcastRoom(bookingId, { ...msg, senderUserId: verified.userId, senderRole: verified.role }, socket);
          return;
        }

        if (
          [
            'QA_UPDATE',
            'RTC_READY',
            'RTC_OFFER',
            'RTC_ANSWER',
            'RTC_ICE',
            'RTC_LEAVE',
            'MEDIA_STATE',
            'PRESENCE_STATE',
          ].includes(msg.type)
        ) {
          broadcastRoom(bookingId, { ...msg, senderUserId: verified.userId, senderRole: verified.role }, socket);
        }
      } catch {
        // Ignore malformed frame
      }
    });

    socket.on('close', () => {
      roomClients.get(bookingId)?.delete(socket);
      broadcastRoom(bookingId, { type: 'RTC_LEAVE', senderUserId: verified.userId }, socket);
      if (roomClients.get(bookingId)?.size === 0) roomClients.delete(bookingId);
    });
  });

  // 2b. Multi-Board Classroom Endpoints
  app.post('/api/v1/sessions/:bookingId/boards', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const booking = access.booking;
    const { session, boards } = await ensureClassroomState(ctx, bookingId, booking.teacher_user_id);

    // Students may create a board only when they currently hold edit/collaborative permission on the active board
    if (user.id === booking.learner_user_id) {
      const activeBoard = boards.find((b: any) => b.id === session.active_board_id) ?? boards[0];
      if (!activeBoard || !canEditBoard(user, booking, activeBoard.edit_mode)) {
        return reply.code(403).send({
          error: 'WHITEBOARD_CONTROL_REVOKED',
          message: 'Ask your teacher for whiteboard control before creating a new board.',
        });
      }
    }

    const parsed = createWhiteboardSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }

    const maxOrder = boards.reduce((acc: number, b: any) => Math.max(acc, Number(b.sort_order ?? 0)), -1);
    const id = crypto.randomUUID();
    const initialMode: WhiteboardEditMode =
      user.id === booking.learner_user_id ? 'COLLABORATIVE' : 'TEACHER_ONLY';

    const insertRes = await ctx.db.query(
      `INSERT INTO classroom_whiteboards (id, booking_id, name, sort_order, edit_mode, strokes_json, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, '[]'::jsonb, $6)
       RETURNING *`,
      [id, bookingId, parsed.data.name.trim(), maxOrder + 1, initialMode, user.id]
    );
    await ctx.db.query(
      `UPDATE classroom_sessions
       SET active_board_id = $1, active_material_mode = 'WHITEBOARD', updated_at = NOW()
       WHERE booking_id = $2`,
      [id, bookingId]
    );

    const board = serializeBoard(insertRes.rows[0]);
    broadcastRoom(bookingId, { type: 'BOARD_STATE', activeBoardId: id, activeMaterialMode: 'WHITEBOARD', board });
    return reply.code(201).send({ board, activeBoardId: id });
  });

  app.patch('/api/v1/sessions/:bookingId/boards/:boardId', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, boardId } = req.params as { bookingId: string; boardId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const booking = access.booking;

    const parsed = updateWhiteboardSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const d = parsed.data;

    const bRes = await ctx.db.query(
      'SELECT * FROM classroom_whiteboards WHERE id = $1 AND booking_id = $2 AND deleted_at IS NULL',
      [boardId, bookingId]
    );
    if (bRes.rows.length === 0) return reply.code(404).send({ error: 'BOARD_NOT_FOUND' });
    const existing = bRes.rows[0];

    // Only teacher can change whiteboard edit permissions (handover/revocation)
    if (d.editMode !== undefined && user.id !== booking.teacher_user_id) {
      return reply.code(403).send({
        error: 'TEACHER_ONLY_ACTION',
        message: 'Only the teacher can change whiteboard editing permissions.',
      });
    }

    if (d.name !== undefined && user.id === booking.learner_user_id && !canEditBoard(user, booking, existing.edit_mode)) {
      return reply.code(403).send({
        error: 'WHITEBOARD_CONTROL_REVOKED',
        message: 'You do not have permission to rename this board.',
      });
    }

    const updatedRes = await ctx.db.query(
      `UPDATE classroom_whiteboards
       SET name = COALESCE($1, name),
           edit_mode = COALESCE($2, edit_mode),
           control_request_user_id = CASE WHEN $2 IS NOT NULL THEN NULL ELSE control_request_user_id END,
           control_request_status = CASE WHEN $2 IS NOT NULL THEN NULL ELSE control_request_status END,
           updated_at = NOW()
       WHERE id = $3 AND booking_id = $4
       RETURNING *`,
      [d.name?.trim() ?? null, d.editMode ?? null, boardId, bookingId]
    );

    if (d.activate) {
      await ctx.db.query(
        `UPDATE classroom_sessions
         SET active_board_id = $1, active_material_mode = 'WHITEBOARD', updated_at = NOW()
         WHERE booking_id = $2`,
        [boardId, bookingId]
      );
    }

    const board = serializeBoard(updatedRes.rows[0]);
    broadcastRoom(bookingId, {
      type: 'BOARD_STATE',
      board,
      activeBoardId: d.activate ? boardId : undefined,
      activeMaterialMode: d.activate ? 'WHITEBOARD' : undefined,
    });
    return reply.send({ board });
  });

  app.post('/api/v1/sessions/:bookingId/boards/:boardId/control-request', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, boardId } = req.params as { bookingId: string; boardId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || user.id !== access.booking.learner_user_id) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the booked student can request whiteboard control.' });
    }

    const res = await ctx.db.query(
      `UPDATE classroom_whiteboards
       SET control_request_user_id = $1, control_request_status = 'PENDING', updated_at = NOW()
       WHERE id = $2 AND booking_id = $3 AND deleted_at IS NULL
       RETURNING *`,
      [user.id, boardId, bookingId]
    );
    if (res.rows.length === 0) return reply.code(404).send({ error: 'BOARD_NOT_FOUND' });

    const board = serializeBoard(res.rows[0]);
    broadcastRoom(bookingId, {
      type: 'CONTROL_REQUESTED',
      boardId,
      requesterUserId: user.id,
      requesterName: user.fullName,
      board,
    });
    return reply.send({ ok: true, board });
  });

  app.post('/api/v1/sessions/:bookingId/boards/:boardId/control-decision', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, boardId } = req.params as { bookingId: string; boardId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || user.id !== access.booking.teacher_user_id) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the teacher can approve or decline control requests.' });
    }

    const body = req.body as { decision?: 'APPROVE' | 'DECLINE'; mode?: 'STUDENT_ONLY' | 'COLLABORATIVE' };
    if (body?.decision !== 'APPROVE' && body?.decision !== 'DECLINE') {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'decision must be APPROVE or DECLINE' });
    }

    const nextMode =
      body.decision === 'APPROVE' ? (body.mode === 'COLLABORATIVE' ? 'COLLABORATIVE' : 'STUDENT_ONLY') : null;

    const res = await ctx.db.query(
      `UPDATE classroom_whiteboards
       SET edit_mode = COALESCE($1, edit_mode),
           control_request_status = $2,
           control_request_user_id = CASE WHEN $2 = 'APPROVED' THEN NULL ELSE control_request_user_id END,
           updated_at = NOW()
       WHERE id = $3 AND booking_id = $4 AND deleted_at IS NULL
       RETURNING *`,
      [nextMode, body.decision === 'APPROVE' ? 'APPROVED' : 'DECLINED', boardId, bookingId]
    );
    if (res.rows.length === 0) return reply.code(404).send({ error: 'BOARD_NOT_FOUND' });

    const board = serializeBoard(res.rows[0]);
    broadcastRoom(bookingId, { type: 'BOARD_STATE', board });
    return reply.send({ ok: true, board });
  });

  app.put('/api/v1/sessions/:bookingId/boards/:boardId/strokes', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, boardId } = req.params as { bookingId: string; boardId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const booking = access.booking;

    const bRes = await ctx.db.query(
      'SELECT * FROM classroom_whiteboards WHERE id = $1 AND booking_id = $2 AND deleted_at IS NULL',
      [boardId, bookingId]
    );
    if (bRes.rows.length === 0) return reply.code(404).send({ error: 'BOARD_NOT_FOUND' });
    const existing = bRes.rows[0];

    // Strict backend permission enforcement (rejects stale student/teacher clients after revocation)
    if (!canEditBoard(user, booking, existing.edit_mode)) {
      return reply.code(403).send({
        error: 'WHITEBOARD_CONTROL_REVOKED',
        message:
          existing.edit_mode === 'TEACHER_ONLY'
            ? 'Teacher currently holds whiteboard control.'
            : 'Student currently holds exclusive whiteboard control. Take back control to edit.',
      });
    }

    const body = req.body as { strokes?: unknown[]; appendStroke?: WhiteboardStroke };
    let nextStrokes: WhiteboardStroke[];
    if (Array.isArray(body?.strokes)) {
      nextStrokes = deduplicateStrokes(body.strokes);
    } else if (body?.appendStroke && typeof body.appendStroke.id === 'string') {
      const current = Array.isArray(existing.strokes_json) ? existing.strokes_json : [];
      nextStrokes = deduplicateStrokes([...current, body.appendStroke]);
    } else {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'strokes array or appendStroke required' });
    }

    const updatedRes = await ctx.db.query(
      `UPDATE classroom_whiteboards
       SET strokes_json = $1::jsonb,
           version = version + 1,
           updated_at = NOW()
       WHERE id = $2 AND booking_id = $3
       RETURNING *`,
      [JSON.stringify(nextStrokes), boardId, bookingId]
    );

    const board = serializeBoard(updatedRes.rows[0]);
    broadcastRoom(bookingId, {
      type: 'BOARD_STROKES_SYNC',
      boardId,
      strokes: board.strokes,
      version: board.version,
      updatedByUserId: user.id,
    });
    return reply.send({ board, savedAt: board.updatedAt });
  });

  app.post('/api/v1/sessions/:bookingId/boards/:boardId/clear', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, boardId } = req.params as { bookingId: string; boardId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const booking = access.booking;

    const bRes = await ctx.db.query(
      'SELECT * FROM classroom_whiteboards WHERE id = $1 AND booking_id = $2 AND deleted_at IS NULL',
      [boardId, bookingId]
    );
    if (bRes.rows.length === 0) return reply.code(404).send({ error: 'BOARD_NOT_FOUND' });
    const existing = bRes.rows[0];

    if (!canEditBoard(user, booking, existing.edit_mode)) {
      return reply.code(403).send({
        error: 'WHITEBOARD_CONTROL_REVOKED',
        message: 'You are not authorized to clear this board right now.',
      });
    }

    const updatedRes = await ctx.db.query(
      `UPDATE classroom_whiteboards
       SET clear_backup_strokes_json = strokes_json,
           strokes_json = '[]'::jsonb,
           version = version + 1,
           updated_at = NOW()
       WHERE id = $1 AND booking_id = $2
       RETURNING *`,
      [boardId, bookingId]
    );

    const board = serializeBoard(updatedRes.rows[0]);
    broadcastRoom(bookingId, { type: 'BOARD_CLEARED', boardId, board, clearedByUserId: user.id });
    return reply.send({ board });
  });

  app.post('/api/v1/sessions/:bookingId/boards/:boardId/undo-clear', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, boardId } = req.params as { bookingId: string; boardId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const booking = access.booking;

    const bRes = await ctx.db.query(
      'SELECT * FROM classroom_whiteboards WHERE id = $1 AND booking_id = $2 AND deleted_at IS NULL',
      [boardId, bookingId]
    );
    if (bRes.rows.length === 0) return reply.code(404).send({ error: 'BOARD_NOT_FOUND' });
    const existing = bRes.rows[0];

    if (!canEditBoard(user, booking, existing.edit_mode)) {
      return reply.code(403).send({ error: 'WHITEBOARD_CONTROL_REVOKED' });
    }
    if (!Array.isArray(existing.clear_backup_strokes_json) || existing.clear_backup_strokes_json.length === 0) {
      return reply.code(409).send({ error: 'NOTHING_TO_RESTORE', message: 'No cleared board strokes available to undo.' });
    }

    const updatedRes = await ctx.db.query(
      `UPDATE classroom_whiteboards
       SET strokes_json = clear_backup_strokes_json,
           clear_backup_strokes_json = NULL,
           version = version + 1,
           updated_at = NOW()
       WHERE id = $1 AND booking_id = $2
       RETURNING *`,
      [boardId, bookingId]
    );

    const board = serializeBoard(updatedRes.rows[0]);
    broadcastRoom(bookingId, {
      type: 'BOARD_STROKES_SYNC',
      boardId,
      strokes: board.strokes,
      version: board.version,
      canUndoClear: false,
      updatedByUserId: user.id,
    });
    return reply.send({ board });
  });

  app.delete('/api/v1/sessions/:bookingId/boards/:boardId', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, boardId } = req.params as { bookingId: string; boardId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const booking = access.booking;

    const bRes = await ctx.db.query(
      'SELECT * FROM classroom_whiteboards WHERE id = $1 AND booking_id = $2 AND deleted_at IS NULL',
      [boardId, bookingId]
    );
    if (bRes.rows.length === 0) return reply.code(404).send({ error: 'BOARD_NOT_FOUND' });

    if (user.id !== booking.teacher_user_id && bRes.rows[0].created_by_user_id !== user.id) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the teacher or board creator can delete a board.' });
    }

    await ctx.db.query(
      'UPDATE classroom_whiteboards SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1 AND booking_id = $2',
      [boardId, bookingId]
    );

    const { session, boards } = await ensureClassroomState(ctx, bookingId, booking.teacher_user_id);
    const serialized = boards.map(serializeBoard);
    broadcastRoom(bookingId, {
      type: 'BOARD_DELETED',
      deletedBoardId: boardId,
      activeBoardId: session.active_board_id,
      boards: serialized,
    });
    return reply.send({ ok: true, activeBoardId: session.active_board_id, boards: serialized });
  });

  app.post('/api/v1/sessions/:bookingId/boards/:boardId/snapshot', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, boardId } = req.params as { bookingId: string; boardId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const bRes = await ctx.db.query(
      'SELECT * FROM classroom_whiteboards WHERE id = $1 AND booking_id = $2 AND deleted_at IS NULL',
      [boardId, bookingId]
    );
    if (bRes.rows.length === 0) return reply.code(404).send({ error: 'BOARD_NOT_FOUND' });
    const board = bRes.rows[0];

    const body = (req.body as { strokes?: unknown[]; snapshotName?: string }) ?? {};
    const strokesToSave = Array.isArray(body.strokes) ? deduplicateStrokes(body.strokes) : board.strokes_json;

    const maxRes = await ctx.db.query<{ max_ver: number | null }>(
      'SELECT MAX(version) AS max_ver FROM whiteboard_snapshots WHERE booking_id = $1',
      [bookingId]
    );
    const nextVersion = Number(maxRes.rows[0]?.max_ver ?? 0) + 1;
    const snapshotName =
      typeof body.snapshotName === 'string' && body.snapshotName.trim().length > 0
        ? body.snapshotName.trim().slice(0, 120)
        : `${board.name} — Snapshot v${nextVersion}`;
    const id = crypto.randomUUID();
    await ctx.db.query(
      `INSERT INTO whiteboard_snapshots (id, booking_id, board_id, board_name, snapshot_name, version, strokes_json, saved_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
      [id, bookingId, board.id, board.name, snapshotName, nextVersion, JSON.stringify(strokesToSave), user.id]
    );
    broadcastRoom(bookingId, {
      type: 'WB_SNAPSHOT_SAVED',
      id,
      boardId: board.id,
      boardName: board.name,
      snapshotName,
      version: nextVersion,
    });
    return reply.code(201).send({ id, boardId: board.id, boardName: board.name, snapshotName, version: nextVersion });
  });

  // 2c. Screen Share Policy, Single-Presenter Lock, & Explicit Handover
  app.post('/api/v1/sessions/:bookingId/screen-share', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const booking = access.booking;
    const isTeacher = user.id === booking.teacher_user_id;
    const { session } = await ensureClassroomState(ctx, bookingId, booking.teacher_user_id);

    const body = (req.body as {
      action?: 'SET_POLICY' | 'START' | 'STOP' | 'REQUEST' | 'APPROVE' | 'DECLINE' | 'HANDOVER';
      policy?: 'ALLOW_BY_DEFAULT' | 'ON_REQUEST';
      targetUserId?: string;
    }) ?? {};

    let nextPolicy = session.screen_share_policy ?? 'ON_REQUEST';
    let nextPresenter = session.screen_share_presenter_user_id ?? null;
    let nextRequest = session.screen_share_request_user_id ?? null;
    let nextMode = session.active_material_mode ?? 'WHITEBOARD';

    switch (body.action) {
      case 'SET_POLICY': {
        if (!isTeacher) return reply.code(403).send({ error: 'TEACHER_ONLY_ACTION' });
        if (body.policy !== 'ALLOW_BY_DEFAULT' && body.policy !== 'ON_REQUEST') {
          return reply.code(400).send({ error: 'VALIDATION_ERROR' });
        }
        nextPolicy = body.policy;
        break;
      }
      case 'REQUEST': {
        if (user.id !== booking.learner_user_id) {
          return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the student submits a share request.' });
        }
        nextRequest = user.id;
        break;
      }
      case 'APPROVE': {
        if (!isTeacher) return reply.code(403).send({ error: 'TEACHER_ONLY_ACTION' });
        nextPresenter = nextRequest ?? booking.learner_user_id;
        nextRequest = null;
        nextMode = 'SCREEN_SHARE';
        break;
      }
      case 'DECLINE': {
        if (!isTeacher) return reply.code(403).send({ error: 'TEACHER_ONLY_ACTION' });
        nextRequest = null;
        break;
      }
      case 'START': {
        // Enforce single active screen share at a time — second share cannot silently replace the first
        if (nextPresenter && nextPresenter !== user.id) {
          return reply.code(409).send({
            error: 'SCREEN_SHARE_ACTIVE',
            message: 'Another participant is currently sharing their screen. Wait for them to stop or perform an explicit presenter handover.',
            currentPresenterUserId: nextPresenter,
          });
        }
        if (!isTeacher && nextPolicy === 'ON_REQUEST' && nextPresenter !== user.id) {
          return reply.code(403).send({
            error: 'SCREEN_SHARE_APPROVAL_REQUIRED',
            message: 'Teacher approval is required before sharing your screen. Click Request to Share.',
          });
        }
        nextPresenter = user.id;
        nextRequest = null;
        nextMode = 'SCREEN_SHARE';
        break;
      }
      case 'STOP': {
        if (!isTeacher && nextPresenter !== user.id) {
          return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the active presenter or teacher can stop sharing.' });
        }
        nextPresenter = null;
        if (nextMode === 'SCREEN_SHARE') nextMode = 'WHITEBOARD';
        break;
      }
      case 'HANDOVER': {
        if (!isTeacher && nextPresenter !== user.id) {
          return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the active presenter or teacher can hand over screen sharing.' });
        }
        const target =
          body.targetUserId ??
          (nextPresenter === booking.teacher_user_id ? booking.learner_user_id : booking.teacher_user_id);
        if (target !== booking.teacher_user_id && target !== booking.learner_user_id) {
          return reply.code(400).send({ error: 'INVALID_TARGET_USER' });
        }
        nextPresenter = target;
        nextRequest = null;
        nextMode = 'SCREEN_SHARE';
        break;
      }
      default:
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Invalid screen share action' });
    }

    await ctx.db.query(
      `UPDATE classroom_sessions
       SET screen_share_policy = $1,
           screen_share_presenter_user_id = $2,
           screen_share_request_user_id = $3,
           active_material_mode = $4,
           updated_at = NOW()
       WHERE booking_id = $5`,
      [nextPolicy, nextPresenter, nextRequest, nextMode, bookingId]
    );

    const payload = {
      screenSharePolicy: nextPolicy,
      screenSharePresenterUserId: nextPresenter,
      screenShareRequestUserId: nextRequest,
      activeMaterialMode: nextMode,
    };
    broadcastRoom(bookingId, { type: 'SCREEN_SHARE_STATE', ...payload });
    return reply.send({ ok: true, ...payload });
  });

  // 2d. Private Presentation Materials (PDF, Images, PPT/PPTX, Word DOC/DOCX, Excel XLS/XLSX/CSV & Websites)
  app.post('/api/v1/sessions/:bookingId/materials', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const parsed = uploadClassroomMaterialSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Supported files: PDF, PNG, JPEG, WEBP, PPT/PPTX, DOC/DOCX, XLS/XLSX, and CSV.',
        details: parsed.error.flatten(),
      });
    }
    const d = parsed.data;
    const content = Buffer.from(d.contentBase64, 'base64');
    if (content.byteLength === 0 || content.byteLength > 15 * 1024 * 1024) {
      return reply.code(400).send({ error: 'INVALID_FILE_SIZE', message: 'Presentation file must be between 1 byte and 15 MB.' });
    }

    await ensureClassroomState(ctx, bookingId, access.booking.teacher_user_id);

    // Deduplicate identical re-uploads of the same file in the same lesson
    const existingMat = await ctx.db.query(
      `SELECT m.*, u.full_name AS uploaded_by_name
       FROM classroom_materials m JOIN users u ON u.id = m.uploaded_by_user_id
       WHERE m.booking_id = $1 AND m.file_name = $2 AND m.size_bytes = $3
       LIMIT 1`,
      [bookingId, d.fileName, content.byteLength]
    );
    if (existingMat.rows.length > 0) {
      const m = existingMat.rows[0];
      await ctx.db.query(
        `UPDATE classroom_sessions
         SET active_presentation_id = $1, active_presentation_page = 1, active_material_mode = 'PRESENTATION', updated_at = NOW()
         WHERE booking_id = $2`,
        [m.id, bookingId]
      );
      const material = {
        id: m.id,
        bookingId: m.booking_id,
        uploadedByUserId: m.uploaded_by_user_id,
        uploadedByName: m.uploaded_by_name,
        title: m.title,
        fileName: m.file_name,
        mimeType: m.mime_type,
        materialKind: m.material_kind ?? 'PDF',
        externalUrl: m.external_url ?? null,
        preview: m.preview_json ?? null,
        sizeBytes: Number(m.size_bytes),
        pageCount: Number(m.page_count ?? 1),
        sharedForRecap: Boolean(m.shared_for_recap),
        createdAt: m.created_at,
      };
      broadcastRoom(bookingId, {
        type: 'MATERIALS_UPDATED',
        material,
        activePresentationId: m.id,
        activePresentationPage: 1,
        activeMaterialMode: 'PRESENTATION',
      });
      return reply.code(200).send({ material, activePresentationId: m.id, activePresentationPage: 1, reused: true });
    }

    const parsedDoc = parseClassroomMaterial(d.mimeType, d.fileName, content, d.pageCount);
    const stored = await ctx.adapters.storage.putPrivateObject({
      prefix: `classroom-materials/${bookingId}`,
      fileName: d.fileName,
      mimeType: d.mimeType,
      content,
    });

    // High-fidelity LibreOffice Office-to-PDF rendering when available (preserves exact slides, graphics, tables & layout)
    let renderedPdfStorageKey: string | null = null;
    let effectivePageCount = parsedDoc.pageCount;
    if (
      (parsedDoc.materialKind === 'PPT' || parsedDoc.materialKind === 'WORD' || parsedDoc.materialKind === 'EXCEL') &&
      d.mimeType !== 'text/csv'
    ) {
      const rendered = await convertOfficeToPdf(content, d.fileName);
      if (rendered) {
        const pdfStored = await ctx.adapters.storage.putPrivateObject({
          prefix: `classroom-materials/${bookingId}/rendered`,
          fileName: `${d.fileName}.pdf`,
          mimeType: 'application/pdf',
          content: rendered.pdfBuffer,
        });
        renderedPdfStorageKey = pdfStored.storageKey;
        effectivePageCount = rendered.pageCount;
      }
    }

    const id = crypto.randomUUID();
    await ctx.db.query(
      `INSERT INTO classroom_materials (
         id, booking_id, uploaded_by_user_id, title, file_name, mime_type, material_kind,
         preview_json, size_bytes, storage_key, rendered_pdf_storage_key, page_count, shared_for_recap
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13)`,
      [
        id,
        bookingId,
        user.id,
        d.title.trim(),
        d.fileName,
        d.mimeType,
        parsedDoc.materialKind,
        parsedDoc.preview ? JSON.stringify(parsedDoc.preview) : null,
        content.byteLength,
        stored.storageKey,
        renderedPdfStorageKey,
        effectivePageCount,
        d.sharedForRecap,
      ]
    );

    await ctx.db.query(
      `UPDATE classroom_sessions
       SET active_presentation_id = $1, active_presentation_page = 1, active_material_mode = 'PRESENTATION', updated_at = NOW()
       WHERE booking_id = $2`,
      [id, bookingId]
    );

    const material = {
      id,
      bookingId,
      uploadedByUserId: user.id,
      uploadedByName: user.fullName,
      title: d.title.trim(),
      fileName: d.fileName,
      mimeType: d.mimeType,
      materialKind: parsedDoc.materialKind,
      externalUrl: null,
      preview: parsedDoc.preview,
      hasRenderedPdf: Boolean(renderedPdfStorageKey),
      sizeBytes: content.byteLength,
      pageCount: effectivePageCount,
      sharedForRecap: d.sharedForRecap,
      createdAt: new Date().toISOString(),
    };

    broadcastRoom(bookingId, {
      type: 'MATERIALS_UPDATED',
      material,
      activePresentationId: id,
      activePresentationPage: 1,
      activeMaterialMode: 'PRESENTATION',
    });

    return reply.code(201).send({ material, activePresentationId: id, activePresentationPage: 1 });
  });

  // Share Live Website URL Inside the Classroom (Embedded Web Presenter)
  app.post('/api/v1/sessions/:bookingId/materials/website', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const parsed = shareWebsiteMaterialSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Provide a valid title and http:// or https:// website URL.',
        details: parsed.error.flatten(),
      });
    }
    const d = parsed.data;
    await ensureClassroomState(ctx, bookingId, access.booking.teacher_user_id);

    // Deduplicate identical website URLs in the same lesson
    const existingSite = await ctx.db.query(
      `SELECT m.*, u.full_name AS uploaded_by_name
       FROM classroom_materials m JOIN users u ON u.id = m.uploaded_by_user_id
       WHERE m.booking_id = $1 AND m.external_url = $2
       LIMIT 1`,
      [bookingId, d.url]
    );
    if (existingSite.rows.length > 0) {
      const m = existingSite.rows[0];
      await ctx.db.query(
        `UPDATE classroom_sessions
         SET active_presentation_id = $1, active_presentation_page = 1, active_material_mode = 'PRESENTATION', updated_at = NOW()
         WHERE booking_id = $2`,
        [m.id, bookingId]
      );
      const material = {
        id: m.id,
        bookingId: m.booking_id,
        uploadedByUserId: m.uploaded_by_user_id,
        uploadedByName: m.uploaded_by_name,
        title: m.title,
        fileName: m.file_name,
        mimeType: m.mime_type,
        materialKind: 'WEBSITE',
        externalUrl: m.external_url,
        preview: m.preview_json ?? { kind: 'WEBSITE', externalUrl: m.external_url },
        sizeBytes: 0,
        pageCount: 1,
        sharedForRecap: Boolean(m.shared_for_recap),
        createdAt: m.created_at,
      };
      broadcastRoom(bookingId, {
        type: 'MATERIALS_UPDATED',
        material,
        activePresentationId: m.id,
        activePresentationPage: 1,
        activeMaterialMode: 'PRESENTATION',
      });
      return reply.code(200).send({ material, activePresentationId: m.id, activePresentationPage: 1, reused: true });
    }

    const id = crypto.randomUUID();
    const preview = { kind: 'WEBSITE' as const, externalUrl: d.url };
    await ctx.db.query(
      `INSERT INTO classroom_materials (
         id, booking_id, uploaded_by_user_id, title, file_name, mime_type, material_kind,
         external_url, preview_json, size_bytes, storage_key, page_count, shared_for_recap
       ) VALUES ($1,$2,$3,$4,$5,'text/x-uri','WEBSITE',$6,$7::jsonb,0,$8,1,$9)`,
      [id, bookingId, user.id, d.title.trim(), d.url, d.url, JSON.stringify(preview), `website:${id}`, d.sharedForRecap]
    );

    await ctx.db.query(
      `UPDATE classroom_sessions
       SET active_presentation_id = $1, active_presentation_page = 1, active_material_mode = 'PRESENTATION', updated_at = NOW()
       WHERE booking_id = $2`,
      [id, bookingId]
    );

    const material = {
      id,
      bookingId,
      uploadedByUserId: user.id,
      uploadedByName: user.fullName,
      title: d.title.trim(),
      fileName: d.url,
      mimeType: 'text/x-uri',
      materialKind: 'WEBSITE',
      externalUrl: d.url,
      preview,
      sizeBytes: 0,
      pageCount: 1,
      sharedForRecap: d.sharedForRecap,
      createdAt: new Date().toISOString(),
    };

    broadcastRoom(bookingId, {
      type: 'MATERIALS_UPDATED',
      material,
      activePresentationId: id,
      activePresentationPage: 1,
      activeMaterialMode: 'PRESENTATION',
    });

    return reply.code(201).send({ material, activePresentationId: id, activePresentationPage: 1 });
  });

  app.delete('/api/v1/sessions/:bookingId/materials/:materialId', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, materialId } = req.params as { bookingId: string; materialId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const existing = await ctx.db.query(
      'SELECT id, uploaded_by_user_id, storage_key, material_kind FROM classroom_materials WHERE id = $1 AND booking_id = $2',
      [materialId, bookingId]
    );
    if (existing.rows.length === 0) return reply.code(404).send({ error: 'MATERIAL_NOT_FOUND' });
    if (user.id !== access.booking.teacher_user_id && existing.rows[0].uploaded_by_user_id !== user.id) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    await ctx.db.query('DELETE FROM classroom_materials WHERE id = $1 AND booking_id = $2', [materialId, bookingId]);
    if (existing.rows[0].material_kind !== 'WEBSITE' && existing.rows[0].storage_key) {
      await ctx.adapters.storage.deletePrivateObject(existing.rows[0].storage_key).catch(() => {});
    }
    await ctx.db.query(
      `UPDATE classroom_sessions
       SET active_presentation_id = CASE WHEN active_presentation_id = $1 THEN NULL ELSE active_presentation_id END,
           updated_at = NOW()
       WHERE booking_id = $2`,
      [materialId, bookingId]
    );
    broadcastRoom(bookingId, { type: 'MATERIAL_DELETED', materialId });
    return reply.send({ ok: true, materialId });
  });

  app.get('/api/v1/sessions/:bookingId/materials/:materialId/url', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, materialId } = req.params as { bookingId: string; materialId: string };
    const { preferPdf } = req.query as { preferPdf?: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const res = await ctx.db.query(
      'SELECT * FROM classroom_materials WHERE id = $1 AND booking_id = $2',
      [materialId, bookingId]
    );
    if (res.rows.length === 0) return reply.code(404).send({ error: 'MATERIAL_NOT_FOUND' });
    const material = res.rows[0];

    if (user.role === 'GUARDIAN' && !material.shared_for_recap) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'This material was not shared for lesson recap review.' });
    }

    if (material.material_kind === 'WEBSITE' || material.mime_type === 'text/x-uri') {
      return reply.send({
        url: material.external_url,
        isWebsite: true,
        mimeType: 'text/x-uri',
        fileName: material.file_name,
        pageCount: 1,
      });
    }

    // Serve exact visual PDF render for PPT/Word (converting on-demand for previously uploaded files too!)
    if (
      preferPdf === 'true' &&
      (material.material_kind === 'PPT' || material.material_kind === 'WORD')
    ) {
      let pdfKey: string | null = material.rendered_pdf_storage_key ?? null;
      let pageCount = Number(material.page_count ?? 1);

      if (!pdfKey && material.storage_key) {
        const origBytes = await ctx.adapters.storage.getPrivateObject(material.storage_key);
        if (origBytes) {
          const rendered = await convertOfficeToPdf(origBytes, material.file_name);
          if (rendered) {
            const pdfStored = await ctx.adapters.storage.putPrivateObject({
              prefix: `classroom-materials/${bookingId}/rendered`,
              fileName: `${material.file_name}.pdf`,
              mimeType: 'application/pdf',
              content: rendered.pdfBuffer,
            });
            pdfKey = pdfStored.storageKey;
            pageCount = rendered.pageCount;
            await ctx.db.query(
              'UPDATE classroom_materials SET rendered_pdf_storage_key = $1, page_count = $2 WHERE id = $3',
              [pdfKey, pageCount, material.id]
            );
          }
        }
      }

      if (pdfKey) {
        const signedPdf = await ctx.adapters.storage.createShortLivedAccessUrl({
          storageKey: pdfKey,
          ttlSeconds: 300,
          audienceUserId: user.id,
          responseContentType: 'application/pdf',
        });
        return reply.send({
          url: signedPdf.url,
          expiresAt: signedPdf.expiresAt,
          mimeType: 'application/pdf',
          renderedPdf: true,
          fileName: material.file_name,
          pageCount,
        });
      }
    }

    const signed = await ctx.adapters.storage.createShortLivedAccessUrl({
      storageKey: material.storage_key,
      ttlSeconds: 300,
      audienceUserId: user.id,
      responseContentType: material.mime_type,
    });
    return reply.send({
      url: signed.url,
      expiresAt: signed.expiresAt,
      mimeType: material.mime_type,
      renderedPdf: false,
      fileName: material.file_name,
      pageCount: Number(material.page_count ?? 1),
    });
  });

  app.post('/api/v1/sessions/:bookingId/presentation-state', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const body = (req.body as {
      activeMaterialMode?: 'WHITEBOARD' | 'PRESENTATION' | 'SCREEN_SHARE';
      activePresentationId?: string | null;
      activePresentationPage?: number;
    }) ?? {};

    await ensureClassroomState(ctx, bookingId, access.booking.teacher_user_id);

    const nextPage =
      typeof body.activePresentationPage === 'number' && Number.isFinite(body.activePresentationPage)
        ? Math.max(1, Math.min(500, Math.round(body.activePresentationPage)))
        : null;

    const updated = await ctx.db.query(
      `UPDATE classroom_sessions
       SET active_material_mode = COALESCE($1, active_material_mode),
           active_presentation_id = CASE WHEN $2::text = '__KEEP__' THEN active_presentation_id ELSE NULLIF($2::text, '')::uuid END,
           active_presentation_page = COALESCE($3, active_presentation_page),
           updated_at = NOW()
       WHERE booking_id = $4
       RETURNING active_material_mode, active_presentation_id, active_presentation_page`,
      [
        body.activeMaterialMode ?? null,
        body.activePresentationId === undefined ? '__KEEP__' : (body.activePresentationId ?? ''),
        nextPage,
        bookingId,
      ]
    );

    const row = updated.rows[0];
    const state = {
      activeMaterialMode: row.active_material_mode,
      activePresentationId: row.active_presentation_id,
      activePresentationPage: Number(row.active_presentation_page ?? 1),
      presenterUserId: user.id,
      presenterName: user.fullName,
    };
    broadcastRoom(bookingId, { type: 'PRESENTATION_STATE', ...state });
    return reply.send({ ok: true, ...state });
  });

  // 2e. Raise Hand, Live Chat, & End Lesson for Everyone
  app.post('/api/v1/sessions/:bookingId/raise-hand', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const body = (req.body as { raised?: boolean }) ?? {};
    const raised = Boolean(body.raised);
    await ensureClassroomState(ctx, bookingId, access.booking.teacher_user_id);

    await ctx.db.query(
      `UPDATE classroom_sessions
       SET hand_raised_user_id = $1,
           hand_raised_at = CASE WHEN $1 IS NOT NULL THEN NOW() ELSE NULL END,
           updated_at = NOW()
       WHERE booking_id = $2`,
      [raised ? user.id : null, bookingId]
    );
    broadcastRoom(bookingId, {
      type: 'HAND_STATE',
      handRaisedUserId: raised ? user.id : null,
      handRaisedUserName: raised ? user.fullName : null,
    });
    return reply.send({ ok: true, handRaisedUserId: raised ? user.id : null });
  });

  app.get('/api/v1/sessions/:bookingId/chat', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const access = await ctx.canAccessBooking(req.authUser!, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(req.authUser!, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const res = await ctx.db.query(
      `SELECT c.*, u.full_name AS sender_name, u.role AS sender_role
       FROM classroom_chat_messages c JOIN users u ON u.id = c.sender_user_id
       WHERE c.booking_id = $1 ORDER BY c.created_at ASC`,
      [bookingId]
    );
    return reply.send({ messages: res.rows });
  });

  app.post('/api/v1/sessions/:bookingId/chat', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const body = (req.body as { messageText?: string }) ?? {};
    const text = body.messageText?.trim();
    if (!text || text.length > 2000) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Chat message must be 1 to 2000 characters.' });
    }
    const id = crypto.randomUUID();
    const res = await ctx.db.query(
      `INSERT INTO classroom_chat_messages (id, booking_id, sender_user_id, message_text)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [id, bookingId, user.id, text]
    );
    const message = {
      ...res.rows[0],
      sender_name: user.fullName,
      sender_role: user.role,
    };
    broadcastRoom(bookingId, { type: 'CHAT_MESSAGE', message });
    return reply.code(201).send({ message });
  });

  // 2B. Real-Time Voice-to-Text Transcript Capture (Persisted per Session & Synced with Video Timestamps)
  app.post('/api/v1/sessions/:bookingId/transcript', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    await ensureClassroomState(ctx, bookingId, access.booking.teacher_user_id);

    const body = req.body as {
      text?: string;
      startSec?: number;
      endSec?: number;
      speakerLabel?: string;
    };
    const text = body?.text?.trim() ?? '';
    if (text.length < 1 || text.length > 4000) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Transcript text (1-4000 chars) is required' });
    }

    const startSec = Number.isFinite(body.startSec) && (body.startSec ?? 0) >= 0 ? Math.round(body.startSec!) : 0;
    const endSec =
      Number.isFinite(body.endSec) && (body.endSec ?? 0) >= startSec
        ? Math.round(body.endSec!)
        : startSec + Math.max(2, Math.min(30, Math.ceil(text.split(/\s+/).length / 2.5)));

    const roleTag = user.id === access.booking.teacher_user_id ? 'Teacher' : 'Student';
    const speakerLabel = body.speakerLabel?.trim() || `${user.fullName} (${roleTag})`;

    const seqRes = await ctx.db.query<{ next_seq: number }>(
      'SELECT COALESCE(MAX(seq_index), -1) + 1 AS next_seq FROM transcript_segments WHERE booking_id = $1',
      [bookingId]
    );
    const seqIndex = Number(seqRes.rows[0]?.next_seq ?? 0);
    const id = crypto.randomUUID();

    await ctx.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO transcript_segments (id, booking_id, seq_index, start_sec, end_sec, speaker_label, text)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, bookingId, seqIndex, startSec, endSec, speakerLabel, text]
      );
      await tx.query(
        `UPDATE classroom_sessions
         SET transcript_status = 'READY', transcript_error = NULL, updated_at = NOW()
         WHERE booking_id = $1`,
        [bookingId]
      );
    });

    const segment = {
      id,
      seq_index: seqIndex,
      start_sec: startSec,
      end_sec: endSec,
      speaker_label: speakerLabel,
      text,
    };
    broadcastRoom(bookingId, { type: 'TRANSCRIPT_SEGMENT', segment });
    return reply.code(201).send({ segment });
  });

  app.post('/api/v1/sessions/:bookingId/end-for-everyone', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || user.id !== access.booking.teacher_user_id) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the assigned teacher can end the lesson for everyone.' });
    }
    await ensureClassroomState(ctx, bookingId, access.booking.teacher_user_id);

    const updated = await ctx.db.query(
      `UPDATE classroom_sessions
       SET ended_for_everyone_at = NOW(),
           ended_by_user_id = $1,
           screen_share_presenter_user_id = NULL,
           screen_share_request_user_id = NULL,
           hand_raised_user_id = NULL,
           updated_at = NOW()
       WHERE booking_id = $2
       RETURNING ended_for_everyone_at`,
      [user.id, bookingId]
    );

    const endedAt = updated.rows[0]?.ended_for_everyone_at ?? new Date().toISOString();
    broadcastRoom(bookingId, {
      type: 'LESSON_ENDED_FOR_EVERYONE',
      endedByUserId: user.id,
      endedByName: user.fullName,
      endedAt,
    });

    await ctx.auditLog({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'CLASSROOM_ENDED_FOR_EVERYONE',
      entityType: 'classroom_session',
      entityId: bookingId,
      newValue: { endedAt },
      ipAddress: getClientIp(req),
    });

    return reply.send({ ok: true, endedForEveryoneAt: endedAt });
  });

  // Reopen a live session if the Teacher ended it by mistake (while booking is still CONFIRMED)
  app.post('/api/v1/sessions/:bookingId/reopen', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    const allowed =
      access.allowed &&
      access.booking &&
      (user.id === access.booking.teacher_user_id || user.role === 'ADMIN' || user.role === 'OPS');
    if (!allowed) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Only the assigned teacher, Operations, or Admin can reopen a session.',
      });
    }
    if (access.booking.status !== 'CONFIRMED') {
      return reply.code(409).send({
        error: 'BOOKING_NOT_CONFIRMED',
        message: `Revert the booking from ${access.booking.status} to Confirmed first before reopening the classroom.`,
      });
    }

    await ensureClassroomState(ctx, bookingId, access.booking.teacher_user_id);
    await ctx.db.query(
      `UPDATE classroom_sessions
       SET ended_for_everyone_at = NULL,
           ended_by_user_id = NULL,
           updated_at = NOW()
       WHERE booking_id = $1`,
      [bookingId]
    );

    await ctx.auditLog({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'CLASSROOM_SESSION_REOPENED',
      entityType: 'classroom_session',
      entityId: bookingId,
      ipAddress: getClientIp(req),
    });

    return reply.send({ ok: true, bookingId, canJoinLive: true });
  });

  // 3. Configurable Recording Consent Workflow (Grant / Decline / Revoke)
  app.post('/api/v1/sessions/:bookingId/consent', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const body = req.body as { granted: boolean; reason?: string };
    if (typeof body?.granted !== 'boolean') {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'granted boolean is required' });
    }

    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking) return reply.code(403).send({ error: 'FORBIDDEN' });
    const booking = access.booking;

    await ensureClassroomState(ctx, bookingId, booking.teacher_user_id);
    const { policies } = await ctx.getPolicies();

    const result = await ctx.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO consent_history (id, booking_id, user_id, role, consent_type, granted, reason)
         VALUES ($1, $2, $3, $4, 'SESSION_RECORDING', $5, $6)`,
        [crypto.randomUUID(), bookingId, user.id, user.role, body.granted, body.reason ?? null]
      );

      if (user.id === booking.teacher_user_id) {
        await tx.query(
          'UPDATE classroom_sessions SET recording_consent_teacher = $1, updated_at = NOW() WHERE booking_id = $2',
          [body.granted, bookingId]
        );
      } else if (user.id === booking.learner_user_id) {
        await tx.query(
          'UPDATE classroom_sessions SET recording_consent_learner = $1, updated_at = NOW() WHERE booking_id = $2',
          [body.granted, bookingId]
        );
      } else if (user.role === 'GUARDIAN') {
        await tx.query(
          'UPDATE classroom_sessions SET recording_consent_guardian = $1, updated_at = NOW() WHERE booking_id = $2',
          [body.granted, bookingId]
        );
      }

      const csRes = await tx.query('SELECT * FROM classroom_sessions WHERE booking_id = $1', [bookingId]);
      const cs = csRes.rows[0];
      const lpRes = await tx.query<{ age: number | null }>(
        'SELECT age FROM learner_profiles WHERE user_id = $1',
        [booking.learner_user_id]
      );
      const isMinor =
        lpRes.rows[0]?.age !== null &&
        lpRes.rows[0]?.age !== undefined &&
        lpRes.rows[0].age < policies.guardianRequiredUnderAge;

      let nextRecordingStatus = cs.recording_status;
      if (!body.granted) {
        nextRecordingStatus = cs.recording_status === 'RECORDING' ? 'PARTIAL' : 'DECLINED';
        await tx.query(
          `UPDATE classroom_sessions SET recording_status = $1, recording_revoked_at = NOW(), updated_at = NOW() WHERE booking_id = $2`,
          [nextRecordingStatus, bookingId]
        );
      } else {
        const teacherOk = cs.recording_consent_teacher === true;
        const learnerOk = cs.recording_consent_learner === true;
        const guardianOk = !isMinor || !policies.guardianApprovalRequiredForRecording || cs.recording_consent_guardian === true;
        if (teacherOk && learnerOk && guardianOk) {
          nextRecordingStatus = 'RECORDING';
          await tx.query(
            `UPDATE classroom_sessions SET recording_status = 'RECORDING', updated_at = NOW() WHERE booking_id = $1`,
            [bookingId]
          );
        }
      }
      return { recordingStatus: nextRecordingStatus, requiresGuardianConsent: isMinor && policies.guardianApprovalRequiredForRecording };
    });

    broadcastRoom(bookingId, {
      type: 'RECORDING_STATUS',
      recordingStatus: result.recordingStatus,
    });

    await ctx.auditLog({
      actorUserId: user.id,
      actorRole: user.role,
      action: body.granted ? 'RECORDING_CONSENT_GRANTED' : 'RECORDING_CONSENT_DECLINED_OR_REVOKED',
      entityType: 'classroom_session',
      entityId: bookingId,
      reason: body.reason,
      newValue: result,
      ipAddress: getClientIp(req),
    });

    return reply.send({ ok: true, ...result });
  });

  // 4. Whiteboard Snapshots (Backward-compatible Save & Fetch)
  app.get('/api/v1/sessions/:bookingId/whiteboard', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const access = await ctx.canAccessBooking(req.authUser!, bookingId);
    if (!access.allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

    const res = await ctx.db.query(
      'SELECT * FROM whiteboard_snapshots WHERE booking_id = $1 ORDER BY version DESC',
      [bookingId]
    );
    return reply.send({ snapshots: res.rows });
  });

  app.post('/api/v1/sessions/:bookingId/whiteboard', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const access = await ctx.canAccessBooking(req.authUser!, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(req.authUser!, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const body = req.body as { strokes: unknown[]; boardId?: string; boardName?: string };
    if (!Array.isArray(body?.strokes)) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'strokes array required' });
    }
    const maxRes = await ctx.db.query<{ max_ver: number | null }>(
      'SELECT MAX(version) AS max_ver FROM whiteboard_snapshots WHERE booking_id = $1',
      [bookingId]
    );
    const nextVersion = Number(maxRes.rows[0]?.max_ver ?? 0) + 1;
    const id = crypto.randomUUID();
    await ctx.db.query(
      `INSERT INTO whiteboard_snapshots (id, booking_id, board_id, board_name, version, strokes_json, saved_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
      [id, bookingId, body.boardId ?? null, body.boardName ?? null, nextVersion, JSON.stringify(deduplicateStrokes(body.strokes)), req.authUser!.id]
    );
    broadcastRoom(bookingId, { type: 'WB_SNAPSHOT_SAVED', version: nextVersion });
    return reply.code(201).send({ id, version: nextVersion });
  });

  // 5. Classroom Q&A Panel
  app.get('/api/v1/sessions/:bookingId/qa', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const access = await ctx.canAccessBooking(req.authUser!, bookingId);
    if (!access.allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

    const res = await ctx.db.query(
      `SELECT qa.*, au.full_name AS asked_by_name, ans.full_name AS answered_by_name
       FROM classroom_qa qa
       JOIN users au ON au.id = qa.asked_by_user_id
       LEFT JOIN users ans ON ans.id = qa.answered_by_user_id
       WHERE qa.booking_id = $1 ORDER BY qa.created_at ASC`,
      [bookingId]
    );
    return reply.send({ items: res.rows });
  });

  app.post('/api/v1/sessions/:bookingId/qa', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const access = await ctx.canAccessBooking(req.authUser!, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(req.authUser!, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const body = req.body as { questionText?: string; timestampSec?: number };
    if (!body?.questionText || body.questionText.trim().length < 2) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR' });
    }
    const id = crypto.randomUUID();
    await ctx.db.query(
      `INSERT INTO classroom_qa (id, booking_id, asked_by_user_id, question_text, timestamp_sec)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, bookingId, req.authUser!.id, body.questionText.trim(), body.timestampSec ?? null]
    );
    broadcastRoom(bookingId, { type: 'QA_CREATED', id, questionText: body.questionText.trim() });
    return reply.code(201).send({ id });
  });

  app.patch('/api/v1/sessions/:bookingId/qa/:qaId', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, qaId } = req.params as { bookingId: string; qaId: string };
    const access = await ctx.canAccessBooking(req.authUser!, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(req.authUser!, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const body = req.body as { answerText?: string; isResolved?: boolean };
    await ctx.db.query(
      `UPDATE classroom_qa
       SET answer_text = COALESCE($1, answer_text),
           answered_by_user_id = CASE WHEN $1 IS NOT NULL THEN $2 ELSE answered_by_user_id END,
           is_resolved = COALESCE($3, is_resolved),
           updated_at = NOW()
       WHERE id = $4 AND booking_id = $5`,
      [body.answerText ?? null, req.authUser!.id, body.isResolved ?? null, qaId, bookingId]
    );
    broadcastRoom(bookingId, { type: 'QA_ANSWERED', id: qaId, ...body });
    return reply.send({ ok: true });
  });

  // 6. Verified Recording Provider Webhook (Idempotent -> Stores Media & Enqueues Async Transcription Job)
  app.post('/api/v1/webhooks/recording', async (req, reply) => {
    const rawBody = req.rawBody ?? JSON.stringify(req.body);
    const sig = req.headers['x-video-signature'] as string | undefined;
    if (!ctx.adapters.video.verifyRecordingWebhook(rawBody, sig)) {
      return reply.code(401).send({ error: 'INVALID_WEBHOOK_SIGNATURE' });
    }

    const event = req.body as {
      eventId: string;
      bookingId: string;
      status: 'READY' | 'PARTIAL' | 'FAILED';
      recordingStorageKey?: string;
      durationSec?: number;
      errorMessage?: string;
    };
    if (!event?.eventId || !event?.bookingId) {
      return reply.code(400).send({ error: 'INVALID_PAYLOAD' });
    }

    const dup = await ctx.db.query(
      `INSERT INTO webhook_events (id, provider, provider_event_id, event_type, signature_verified, payload_json)
       VALUES ($1, $2, $3, $4, TRUE, $5::jsonb)
       ON CONFLICT (provider, provider_event_id) DO NOTHING
       RETURNING id`,
      [crypto.randomUUID(), ctx.adapters.video.providerName, event.eventId, `RECORDING_${event.status}`, rawBody]
    );
    if (dup.rows.length === 0) {
      return reply.send({ ok: true, idempotentDuplicate: true });
    }

    let storageKey = event.recordingStorageKey ?? null;
    if ((event.status === 'READY' || event.status === 'PARTIAL') && !storageKey) {
      const stored = await ctx.adapters.storage.putPrivateObject({
        prefix: `recordings/${event.bookingId}`,
        fileName: 'session-recording.mp4',
        mimeType: 'video/mp4',
        content: Buffer.from(`MOCK_ENCRYPTED_MP4_STREAM:${event.bookingId}:${Date.now()}`, 'utf8'),
      });
      storageKey = stored.storageKey;
    }

    await ctx.db.query(
      `UPDATE classroom_sessions
       SET recording_status = $1,
           recording_storage_key = COALESCE($2, recording_storage_key),
           recording_duration_sec = COALESCE($3, recording_duration_sec),
           recording_error = $4,
           transcript_status = CASE WHEN $1 IN ('READY','PARTIAL') THEN 'PROCESSING' ELSE transcript_status END,
           updated_at = NOW()
       WHERE booking_id = $5`,
      [event.status, storageKey, event.durationSec ?? null, event.errorMessage ?? null, event.bookingId]
    );

    if (event.status === 'READY' || event.status === 'PARTIAL') {
      await ctx.enqueueJob({
        jobType: 'TRANSCRIBE_RECORDING',
        payload: { bookingId: event.bookingId, recordingStorageKey: storageKey },
        idempotencyKey: `transcribe:${event.bookingId}:${event.eventId}`,
      });
    }

    await ctx.db.query(
      'UPDATE webhook_events SET processed_at = NOW() WHERE provider = $1 AND provider_event_id = $2',
      [ctx.adapters.video.providerName, event.eventId]
    );

    return reply.send({ ok: true, recordingStatus: event.status });
  });

  // 6B. Default Live Classroom Recording -> Private Object Store (AWS S3 / Local) + Playback Link
  app.post('/api/v1/sessions/:bookingId/recording/start', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking || !isLiveParticipant(user, access.booking)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    const { session } = await ensureClassroomState(ctx, bookingId, access.booking.teacher_user_id);
    if (session.recording_status === 'DECLINED' || session.recording_revoked_at) {
      return reply.code(409).send({
        error: 'RECORDING_DECLINED',
        message: 'Recording was declined or revoked for this session.',
      });
    }
    await ctx.db.query(
      `UPDATE classroom_sessions
       SET recording_status = 'RECORDING',
           recording_consent_teacher = COALESCE(recording_consent_teacher, TRUE),
           updated_at = NOW()
       WHERE booking_id = $1`,
      [bookingId]
    );
    broadcastRoom(bookingId, { type: 'RECORDING_STATUS', recordingStatus: 'RECORDING' });
    return reply.send({ ok: true, recordingStatus: 'RECORDING' });
  });

  app.post('/api/v1/sessions/:bookingId/recording/upload-url', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    const canUpload =
      access.allowed &&
      access.booking &&
      (user.id === access.booking.teacher_user_id || user.role === 'ADMIN' || user.role === 'OPS');
    if (!canUpload) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the assigned teacher or Admin/Ops can upload class recordings.' });
    }
    await ensureClassroomState(ctx, bookingId, access.booking!.teacher_user_id);

    const body = (req.body as { fileName?: string; mimeType?: string }) ?? {};
    const mimeType =
      body.mimeType && ['video/webm', 'video/mp4', 'video/ogg'].includes(body.mimeType.split(';')[0].trim().toLowerCase())
        ? body.mimeType.split(';')[0].trim().toLowerCase()
        : 'video/webm';
    const ext = mimeType === 'video/mp4' ? 'mp4' : mimeType === 'video/ogg' ? 'ogv' : 'webm';
    const fileName = body.fileName?.trim() || `class-recording-${bookingId.slice(0, 8)}.${ext}`;

    if (ctx.adapters.storage.createShortLivedUploadUrl) {
      const signed = await ctx.adapters.storage.createShortLivedUploadUrl({
        prefix: `recordings/${bookingId}`,
        fileName,
        mimeType,
        ttlSeconds: 900,
      });
      return reply.send({
        directToS3: signed.directToS3,
        uploadUrl: signed.url,
        storageKey: signed.storageKey,
        headers: signed.headers,
        mimeType,
        expiresAt: signed.expiresAt,
      });
    }

    return reply.send({
      directToS3: false,
      uploadUrl: `/api/v1/sessions/${bookingId}/recording/upload?mimeType=${encodeURIComponent(mimeType)}&fileName=${encodeURIComponent(fileName)}`,
      storageKey: null,
      headers: { 'Content-Type': mimeType },
      mimeType,
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
    });
  });

  app.post('/api/v1/sessions/:bookingId/recording/upload', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const query = (req.query as { mimeType?: string; fileName?: string; durationSec?: string }) ?? {};
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    const canUpload =
      access.allowed &&
      access.booking &&
      (user.id === access.booking.teacher_user_id || user.role === 'ADMIN' || user.role === 'OPS');
    if (!canUpload) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    await ensureClassroomState(ctx, bookingId, access.booking!.teacher_user_id);

    let buffer: Buffer;
    let mimeType = (query.mimeType ?? (req.headers['content-type'] as string) ?? 'video/webm').split(';')[0].trim().toLowerCase();
    let fileName = query.fileName?.trim() || `class-recording-${bookingId.slice(0, 8)}.webm`;
    let durationSec = Number(query.durationSec ?? 0);

    if (Buffer.isBuffer(req.body)) {
      buffer = req.body;
    } else if (req.body && typeof req.body === 'object' && typeof (req.body as any).contentBase64 === 'string') {
      const b = req.body as { contentBase64: string; mimeType?: string; fileName?: string; durationSec?: number };
      buffer = Buffer.from(b.contentBase64, 'base64');
      if (b.mimeType) mimeType = b.mimeType.split(';')[0].trim().toLowerCase();
      if (b.fileName) fileName = b.fileName;
      if (Number.isFinite(b.durationSec)) durationSec = Number(b.durationSec);
    } else {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Expected binary video payload or contentBase64' });
    }

    if (buffer.byteLength === 0) {
      return reply.code(400).send({ error: 'EMPTY_RECORDING', message: 'Recording payload is empty.' });
    }
    if (!['video/webm', 'video/mp4', 'video/ogg'].includes(mimeType)) {
      mimeType = 'video/webm';
    }

    const stored = await ctx.adapters.storage.putPrivateObject({
      prefix: `recordings/${bookingId}`,
      fileName,
      mimeType,
      content: buffer,
    });

    const cleanDuration = Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec) : null;
    await ctx.db.query(
      `UPDATE classroom_sessions
       SET recording_status = 'READY',
           recording_storage_key = $1,
           recording_mime_type = $2,
           recording_size_bytes = $3,
           recording_duration_sec = COALESCE($4, recording_duration_sec),
           recording_error = NULL,
           recording_revoked_at = NULL,
           transcript_status = CASE WHEN transcript_status = 'READY' THEN 'READY' ELSE 'PROCESSING' END,
           updated_at = NOW()
       WHERE booking_id = $5`,
      [stored.storageKey, mimeType, stored.sizeBytes, cleanDuration, bookingId]
    );

    await Promise.all([
      ctx.enqueueJob({
        jobType: 'TRANSCRIBE_RECORDING',
        payload: { bookingId, recordingStorageKey: stored.storageKey },
        idempotencyKey: `transcribe:${bookingId}:${stored.sha256.slice(0, 16)}`,
      }),
      ctx.auditLog({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'SESSION_RECORDING_SAVED',
        entityType: 'classroom_session',
        entityId: bookingId,
        newValue: {
          storageProvider: ctx.adapters.storage.providerName,
          storageKey: stored.storageKey,
          sizeBytes: stored.sizeBytes,
          mimeType,
          durationSec: cleanDuration,
        },
        ipAddress: getClientIp(req),
      }),
    ]);

    broadcastRoom(bookingId, { type: 'RECORDING_STATUS', recordingStatus: 'READY' });
    const signed = await ctx.adapters.storage.createShortLivedAccessUrl({
      storageKey: stored.storageKey,
      ttlSeconds: 900,
      audienceUserId: user.id,
      responseContentType: mimeType,
    });

    return reply.code(201).send({
      ok: true,
      recordingStatus: 'READY',
      storageProvider: ctx.adapters.storage.providerName,
      storageKey: stored.storageKey,
      mimeType,
      sizeBytes: stored.sizeBytes,
      durationSec: cleanDuration,
      streamingUrl: signed.url,
      streamingExpiresAt: signed.expiresAt,
    });
  });

  app.post('/api/v1/sessions/:bookingId/recording/complete', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    const canUpload =
      access.allowed &&
      access.booking &&
      (user.id === access.booking.teacher_user_id || user.role === 'ADMIN' || user.role === 'OPS');
    if (!canUpload) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    await ensureClassroomState(ctx, bookingId, access.booking!.teacher_user_id);

    const body = req.body as {
      storageKey?: string;
      mimeType?: string;
      sizeBytes?: number;
      durationSec?: number;
    };
    const expectedPrefix = `recordings/${bookingId}/`;
    if (!body?.storageKey || !body.storageKey.startsWith(expectedPrefix)) {
      return reply.code(400).send({ error: 'INVALID_STORAGE_KEY', message: 'Recording storage key does not belong to this session.' });
    }

    const mimeType =
      body.mimeType && ['video/webm', 'video/mp4', 'video/ogg'].includes(body.mimeType.split(';')[0].trim().toLowerCase())
        ? body.mimeType.split(';')[0].trim().toLowerCase()
        : 'video/webm';
    const sizeBytes = Number.isFinite(body.sizeBytes) && (body.sizeBytes ?? 0) > 0 ? Math.round(body.sizeBytes!) : null;
    const durationSec = Number.isFinite(body.durationSec) && (body.durationSec ?? 0) > 0 ? Math.round(body.durationSec!) : null;

    await ctx.db.query(
      `UPDATE classroom_sessions
       SET recording_status = 'READY',
           recording_storage_key = $1,
           recording_mime_type = $2,
           recording_size_bytes = COALESCE($3, recording_size_bytes),
           recording_duration_sec = COALESCE($4, recording_duration_sec),
           recording_error = NULL,
           recording_revoked_at = NULL,
           transcript_status = CASE WHEN transcript_status = 'READY' THEN 'READY' ELSE 'PROCESSING' END,
           updated_at = NOW()
       WHERE booking_id = $5`,
      [body.storageKey, mimeType, sizeBytes, durationSec, bookingId]
    );

    await Promise.all([
      ctx.enqueueJob({
        jobType: 'TRANSCRIBE_RECORDING',
        payload: { bookingId, recordingStorageKey: body.storageKey },
        idempotencyKey: `transcribe:${bookingId}:${sha256Hex(body.storageKey).slice(0, 16)}`,
      }),
      ctx.auditLog({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'SESSION_RECORDING_SAVED',
        entityType: 'classroom_session',
        entityId: bookingId,
        newValue: {
          storageProvider: ctx.adapters.storage.providerName,
          storageKey: body.storageKey,
          sizeBytes,
          mimeType,
          durationSec,
        },
        ipAddress: getClientIp(req),
      }),
    ]);

    broadcastRoom(bookingId, { type: 'RECORDING_STATUS', recordingStatus: 'READY' });
    const signed = await ctx.adapters.storage.createShortLivedAccessUrl({
      storageKey: body.storageKey,
      ttlSeconds: 900,
      audienceUserId: user.id,
      responseContentType: mimeType,
    });

    return reply.send({
      ok: true,
      recordingStatus: 'READY',
      storageProvider: ctx.adapters.storage.providerName,
      storageKey: body.storageKey,
      mimeType,
      sizeBytes,
      durationSec,
      streamingUrl: signed.url,
      streamingExpiresAt: signed.expiresAt,
    });
  });

  app.get('/api/v1/sessions/:bookingId/recording/stream-url', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking) return reply.code(403).send({ error: 'FORBIDDEN' });

    const guardianCanViewRecording =
      user.role !== 'GUARDIAN' || (await ctx.canActForLearner(user, access.booking.learner_user_id, 'RECORDING'));
    if (!guardianCanViewRecording) return reply.code(403).send({ error: 'RECORDING_RESTRICTED' });

    const csRes = await ctx.db.query('SELECT * FROM classroom_sessions WHERE booking_id = $1', [bookingId]);
    const cs = csRes.rows[0];
    if (!cs || !cs.recording_storage_key || cs.recording_revoked_at || !['READY', 'PARTIAL'].includes(cs.recording_status)) {
      return reply.code(404).send({ error: 'RECORDING_NOT_AVAILABLE' });
    }
    const mimeType = cs.recording_mime_type || (String(cs.recording_storage_key).endsWith('.webm') ? 'video/webm' : 'video/mp4');
    const signed = await ctx.adapters.storage.createShortLivedAccessUrl({
      storageKey: cs.recording_storage_key,
      ttlSeconds: 900,
      audienceUserId: user.id,
      responseContentType: mimeType,
    });
    return reply.send({
      streamingUrl: signed.url,
      streamingExpiresAt: signed.expiresAt,
      mimeType,
      durationSec: cs.recording_duration_sec,
      storageProvider: ctx.adapters.storage.providerName,
    });
  });

  // 7. Lesson Recap Workspace (Saved Whiteboards, Shared Materials, Homework, Recording, Searchable Transcript, Q&A)
  app.get('/api/v1/sessions/:bookingId/replay', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const { q, viewerTimeZone } = req.query as { q?: string; viewerTimeZone?: string };
    const user = req.authUser!;
    const access = await ctx.canAccessBooking(user, bookingId);
    if (!access.allowed || !access.booking) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'You do not have access to this lesson recap' });
    }
    const booking = access.booking;

    const csRes = await ctx.db.query('SELECT * FROM classroom_sessions WHERE booking_id = $1', [bookingId]);
    const cs = csRes.rows[0];
    if (!cs) return reply.code(404).send({ error: 'SESSION_NOT_FOUND' });

    const guardianCanViewRecording =
      user.role !== 'GUARDIAN' || (await ctx.canActForLearner(user, booking.learner_user_id, 'RECORDING'));
    const guardianCanViewMaterials =
      user.role !== 'GUARDIAN' || (await ctx.canActForLearner(user, booking.learner_user_id, 'MATERIALS'));

    let streamingUrl: string | null = null;
    let streamingExpiresAt: string | null = null;
    const recordingMimeType =
      cs.recording_mime_type ??
      (cs.recording_storage_key && String(cs.recording_storage_key).toLowerCase().endsWith('.webm')
        ? 'video/webm'
        : 'video/mp4');
    if (
      guardianCanViewRecording &&
      (cs.recording_status === 'READY' || cs.recording_status === 'PARTIAL') &&
      cs.recording_storage_key &&
      !cs.recording_revoked_at
    ) {
      const signed = await ctx.adapters.storage.createShortLivedAccessUrl({
        storageKey: cs.recording_storage_key,
        ttlSeconds: 900,
        audienceUserId: user.id,
        responseContentType: recordingMimeType,
      });
      streamingUrl = signed.url;
      streamingExpiresAt = signed.expiresAt;
    }

    const [transcriptRes, qaRes, chatRes, wbRes, consentRes, boardsRes, materialsRes, assignmentsRes] = await Promise.all([
      guardianCanViewRecording
        ? ctx.db.query(
            'SELECT id, seq_index, start_sec, end_sec, speaker_label, text FROM transcript_segments WHERE booking_id = $1 ORDER BY seq_index ASC',
            [bookingId]
          )
        : Promise.resolve({ rows: [] as any[] }),
      ctx.db.query('SELECT * FROM classroom_qa WHERE booking_id = $1 ORDER BY created_at ASC', [bookingId]),
      ctx.db.query(
        `SELECT c.id, c.booking_id, c.sender_user_id, c.message_text, c.created_at,
                u.full_name AS sender_name, u.role AS sender_role
         FROM classroom_chat_messages c
         JOIN users u ON u.id = c.sender_user_id
         WHERE c.booking_id = $1
         ORDER BY c.created_at ASC`,
        [bookingId]
      ),
      ctx.db.query('SELECT * FROM whiteboard_snapshots WHERE booking_id = $1 ORDER BY version DESC LIMIT 100', [bookingId]),
      ctx.db.query('SELECT * FROM consent_history WHERE booking_id = $1 ORDER BY created_at ASC', [bookingId]),
      ctx.db.query(
        'SELECT * FROM classroom_whiteboards WHERE booking_id = $1 AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC',
        [bookingId]
      ),
      guardianCanViewMaterials
        ? ctx.db.query(
            `SELECT m.*, u.full_name AS uploaded_by_name
             FROM classroom_materials m JOIN users u ON u.id = m.uploaded_by_user_id
             WHERE m.booking_id = $1 AND m.shared_for_recap = TRUE
             ORDER BY m.created_at DESC`,
            [bookingId]
          )
        : Promise.resolve({ rows: [] as any[] }),
      ctx.db.query(
        `SELECT a.*, b.name AS board_name
         FROM assignments a
         LEFT JOIN classroom_whiteboards b ON b.id = a.whiteboard_id
         WHERE a.booking_id = $1
         ORDER BY a.created_at DESC`,
        [bookingId]
      ),
    ]);

    let transcript = transcriptRes.rows;
    if (q && q.trim()) {
      const needle = q.trim().toLowerCase();
      transcript = transcript.filter(
        (s) => s.text.toLowerCase().includes(needle) || s.speaker_label.toLowerCase().includes(needle)
      );
    }

    const tz = viewerTimeZone || user.ianaTimeZone || 'UTC';
    const sharedMaterials = await Promise.all(
      materialsRes.rows.map(async (m: any) => {
        const isWebsite = m.material_kind === 'WEBSITE' || m.mime_type === 'text/x-uri';
        const signed = isWebsite
          ? null
          : await ctx.adapters.storage.createShortLivedAccessUrl({
              storageKey: m.storage_key,
              ttlSeconds: 300,
              audienceUserId: user.id,
              responseContentType: m.mime_type,
            });
        return {
          id: m.id,
          title: m.title,
          fileName: m.file_name,
          mimeType: m.mime_type,
          materialKind: m.material_kind ?? 'PDF',
          externalUrl: m.external_url ?? null,
          preview: m.preview_json ?? null,
          sizeBytes: Number(m.size_bytes),
          pageCount: Number(m.page_count ?? 1),
          uploadedByName: m.uploaded_by_name,
          createdAt: m.created_at,
          accessUrl: signed ? signed.url : m.external_url,
        };
      })
    );

    // Load non-draft latest submission/feedback for recap assignments (NEVER private student drafts!)
    const assignmentIds = assignmentsRes.rows.map((a: any) => a.id);
    const submissionsByAssignment = new Map<string, any>();
    if (assignmentIds.length > 0) {
      const subRes = await ctx.db.query(
        `SELECT * FROM assignment_submissions
         WHERE assignment_id = ANY($1::uuid[]) AND is_draft = FALSE
         ORDER BY version DESC`,
        [assignmentIds]
      );
      for (const s of subRes.rows) {
        if (!submissionsByAssignment.has(s.assignment_id)) {
          submissionsByAssignment.set(s.assignment_id, s);
        }
      }
    }

    return reply.send({
      booking,
      recording: {
        status: guardianCanViewRecording ? cs.recording_status : 'RESTRICTED',
        durationSec: cs.recording_duration_sec,
        mimeType: recordingMimeType,
        sizeBytes: cs.recording_size_bytes ? Number(cs.recording_size_bytes) : null,
        storageProvider: ctx.adapters.storage.providerName,
        hasStoredMedia: Boolean(cs.recording_storage_key && !cs.recording_revoked_at),
        error: cs.recording_error,
        revokedAt: cs.recording_revoked_at,
        streamingUrl,
        streamingExpiresAt,
        captureCoverageNote:
          'Session recordings are captured automatically when enabled and persisted privately in object storage (S3). Interactive whiteboards, snapshots, and shared presentations are preserved alongside this recording.',
        offlineDownloadEligible:
          booking.status === 'COMPLETED' &&
          cs.recording_status === 'READY' &&
          !cs.recording_revoked_at &&
          user.id === booking.learner_user_id,
      },
      transcriptStatus: guardianCanViewRecording ? cs.transcript_status : 'RESTRICTED',
      transcriptError: cs.transcript_error,
      transcript,
      chatMessages: chatRes.rows,
      qa: qaRes.rows,
      whiteboardSnapshots: wbRes.rows,
      savedBoards: boardsRes.rows.map(serializeBoard),
      sharedMaterials,
      assignments: assignmentsRes.rows.map((a: any) => {
        const latestSub = submissionsByAssignment.get(a.id) ?? null;
        return {
          id: a.id,
          title: a.title,
          instructions: a.instructions,
          boardId: a.whiteboard_id,
          boardName: a.board_name ?? null,
          dueAtUtc: a.due_at_utc,
          dueDisplay: formatSessionForTimeZone(a.due_at_utc, a.due_at_utc, tz),
          status: a.status,
          isOverdue: ['ASSIGNED', 'NEEDS_REVISION'].includes(a.status) && Date.parse(a.due_at_utc) < Date.now(),
          submittedAt: latestSub?.submitted_at ?? null,
          teacherFeedback: latestSub?.teacher_feedback ?? null,
          reviewedAt: latestSub?.reviewed_at ?? null,
        };
      }),
      consentHistory: consentRes.rows,
    });
  });

  // Private Streaming Endpoint (verifies short-lived signed token + active session user + HTTP Range seeking!)
  app.get('/api/v1/files/stream', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { token, mime } = req.query as { token?: string; mime?: string };
    if (!token) return reply.code(400).send({ error: 'MISSING_TOKEN' });

    const allowedMimes = new Set([
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/webp',
      'video/mp4',
      'video/webm',
      'video/ogg',
      'audio/mp4',
      'audio/webm',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/csv',
      'application/octet-stream',
    ]);

    try {
      const payload = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8')) as {
        k: string;
        u: string;
      };
      if (!ctx.adapters.storage.verifySignedToken(token, payload.k, req.authUser!.id)) {
        return reply.code(403).send({ error: 'INVALID_OR_EXPIRED_STREAM_TOKEN' });
      }
      const bytes =
        (await ctx.adapters.storage.getPrivateObject(payload.k)) ??
        Buffer.from(`DEMO_PRIVATE_MEDIA_STREAM:${payload.k}`, 'utf8');
      const contentType = mime && allowedMimes.has(mime) ? mime : 'application/octet-stream';
      const totalLength = bytes.byteLength;
      reply.header('Content-Type', contentType);
      reply.header('Cache-Control', 'private, no-store');
      reply.header('Accept-Ranges', 'bytes');

      const rangeHeader = req.headers.range;
      if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
        const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
        const start = startStr ? Math.min(Number(startStr), Math.max(0, totalLength - 1)) : 0;
        const end = endStr ? Math.min(Number(endStr), Math.max(0, totalLength - 1)) : Math.max(0, totalLength - 1);
        const chunk = bytes.subarray(start, end + 1);
        reply.code(206);
        reply.header('Content-Range', `bytes ${start}-${end}/${totalLength}`);
        reply.header('Content-Length', String(chunk.byteLength));
        return reply.send(chunk);
      }

      reply.header('Content-Length', String(totalLength));
      return reply.send(bytes);
    } catch {
      return reply.code(403).send({ error: 'INVALID_STREAM_TOKEN' });
    }
  });

  // 8. Personal Notes (Typed, Handwritten, Voice — STRICTLY Private to Owner!)
  app.get('/api/v1/sessions/:bookingId/notes', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const access = await ctx.canAccessBooking(req.authUser!, bookingId);
    if (!access.allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

    const res = await ctx.db.query(
      `SELECT * FROM personal_notes
       WHERE booking_id = $1 AND owner_user_id = $2
       ORDER BY COALESCE(timestamp_sec, 999999) ASC, updated_at DESC`,
      [bookingId, req.authUser!.id]
    );
    return reply.send({ notes: res.rows });
  });

  app.post('/api/v1/sessions/:bookingId/notes', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const access = await ctx.canAccessBooking(req.authUser!, bookingId);
    if (!access.allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

    const parsed = createNoteSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const id = crypto.randomUUID();
    await ctx.db.query(
      `INSERT INTO personal_notes (
         id, booking_id, owner_user_id, note_type, title, content_text,
         ink_strokes_json, audio_storage_key, audio_duration_sec, timestamp_sec, client_updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11)`,
      [
        id,
        bookingId,
        req.authUser!.id,
        d.noteType,
        d.title,
        d.contentText ?? null,
        d.inkStrokesJson ? JSON.stringify(d.inkStrokesJson) : null,
        d.audioStorageKey ?? null,
        d.audioDurationSec ?? null,
        d.timestampSec ?? null,
        d.clientUpdatedAt ?? new Date().toISOString(),
      ]
    );
    return reply.code(201).send({ id, savedAt: new Date().toISOString() });
  });

  app.put('/api/v1/sessions/:bookingId/notes/:noteId', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, noteId } = req.params as { bookingId: string; noteId: string };
    const existing = await ctx.db.query('SELECT owner_user_id FROM personal_notes WHERE id = $1 AND booking_id = $2', [
      noteId,
      bookingId,
    ]);
    if (existing.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (existing.rows[0].owner_user_id !== req.authUser!.id) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Personal notes are strictly private to their owner' });
    }

    const body = req.body as {
      title?: string;
      contentText?: string;
      inkStrokesJson?: unknown;
      timestampSec?: number | null;
      clientUpdatedAt?: string;
    };
    await ctx.db.query(
      `UPDATE personal_notes
       SET title = COALESCE($1, title),
           content_text = COALESCE($2, content_text),
           ink_strokes_json = COALESCE($3::jsonb, ink_strokes_json),
           timestamp_sec = COALESCE($4, timestamp_sec),
           client_updated_at = COALESCE($5, NOW()),
           updated_at = NOW()
       WHERE id = $6 AND owner_user_id = $7`,
      [
        body.title ?? null,
        body.contentText ?? null,
        body.inkStrokesJson !== undefined ? JSON.stringify(body.inkStrokesJson) : null,
        body.timestampSec ?? null,
        body.clientUpdatedAt ?? null,
        noteId,
        req.authUser!.id,
      ]
    );
    return reply.send({ ok: true, savedAt: new Date().toISOString() });
  });

  app.delete('/api/v1/sessions/:bookingId/notes/:noteId', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId, noteId } = req.params as { bookingId: string; noteId: string };
    const existing = await ctx.db.query(
      'SELECT owner_user_id, audio_storage_key FROM personal_notes WHERE id = $1 AND booking_id = $2',
      [noteId, bookingId]
    );
    if (existing.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (existing.rows[0].owner_user_id !== req.authUser!.id) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    await ctx.db.query('DELETE FROM personal_notes WHERE id = $1 AND owner_user_id = $2', [
      noteId,
      req.authUser!.id,
    ]);
    if (existing.rows[0].audio_storage_key) {
      await ctx.adapters.storage.deletePrivateObject(existing.rows[0].audio_storage_key);
    }
    return reply.send({ ok: true });
  });

  app.post('/api/v1/sessions/:bookingId/notes/voice-upload', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const access = await ctx.canAccessBooking(req.authUser!, bookingId);
    if (!access.allowed) return reply.code(403).send({ error: 'FORBIDDEN' });

    const body = req.body as {
      title: string;
      mimeType: string;
      audioBase64: string;
      durationSec?: number;
      timestampSec?: number;
    };
    const allowedAudio = new Set(['audio/mp4', 'audio/m4a', 'audio/webm', 'audio/mpeg', 'audio/wav', 'audio/aac']);
    if (!body?.title || !allowedAudio.has(body.mimeType) || !body.audioBase64) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Valid title, audio mimeType, and audioBase64 required' });
    }
    const content = Buffer.from(body.audioBase64, 'base64');
    if (content.byteLength === 0 || content.byteLength > 25 * 1024 * 1024) {
      return reply.code(400).send({ error: 'INVALID_AUDIO_SIZE' });
    }

    const stored = await ctx.adapters.storage.putPrivateObject({
      prefix: `voice-notes/${req.authUser!.id}/${bookingId}`,
      fileName: `${body.title.slice(0, 32)}.m4a`,
      mimeType: body.mimeType,
      content,
    });
    const noteId = crypto.randomUUID();
    await ctx.db.query(
      `INSERT INTO personal_notes (id, booking_id, owner_user_id, note_type, title, audio_storage_key, audio_duration_sec, timestamp_sec)
       VALUES ($1, $2, $3, 'VOICE', $4, $5, $6, $7)`,
      [noteId, bookingId, req.authUser!.id, body.title, stored.storageKey, body.durationSec ?? 0, body.timestampSec ?? null]
    );
    const playbackUrl = await ctx.adapters.storage.createShortLivedAccessUrl({
      storageKey: stored.storageKey,
      ttlSeconds: 300,
      audienceUserId: req.authUser!.id,
    });
    return reply.code(201).send({ id: noteId, audioStorageKey: stored.storageKey, playbackUrl: playbackUrl.url });
  });

  app.get('/api/v1/notes/:noteId', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { noteId } = req.params as { noteId: string };
    const res = await ctx.db.query('SELECT * FROM personal_notes WHERE id = $1', [noteId]);
    if (res.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (res.rows[0].owner_user_id !== req.authUser!.id) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Personal notes are private to their owner' });
    }
    return reply.send({ note: res.rows[0] });
  });

  // 9. Protected Offline Recording Downloads & DRM Licensing (Android Widevine / iOS FairPlay)
  app.post('/api/v1/sessions/:bookingId/drm/license', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const parsed = drmLicenseRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const user = req.authUser!;

    const bRes = await ctx.db.query('SELECT * FROM bookings WHERE id = $1', [bookingId]);
    if (bRes.rows.length === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    const booking = bRes.rows[0];
    if (booking.learner_user_id !== user.id) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Only the authorized learner may download this session recording for offline playback',
      });
    }
    if (booking.status !== 'COMPLETED') {
      return reply.code(409).send({
        error: 'NOT_ELIGIBLE',
        message: 'Offline downloads are only available for COMPLETED sessions',
      });
    }

    const csRes = await ctx.db.query('SELECT * FROM classroom_sessions WHERE booking_id = $1', [bookingId]);
    const cs = csRes.rows[0];
    if (!cs || cs.recording_status !== 'READY' || !cs.recording_storage_key || cs.recording_revoked_at) {
      return reply.code(409).send({
        error: 'RECORDING_NOT_AVAILABLE',
        message: 'Recording is unavailable, still processing, or revoked',
      });
    }

    const { policies } = await ctx.getPolicies();
    const license = await ctx.adapters.drm.issueOfflineLicense({
      bookingId,
      userId: user.id,
      deviceId: d.deviceId,
      appInstallationId: d.appInstallationId,
      platform: d.platform,
      recordingStorageKey: cs.recording_storage_key,
      challengeBase64: d.challengeBase64,
      ttlHours: policies.offlineDrmLicenseWindowHours,
    });

    await ctx.db.query(
      `INSERT INTO offline_drm_licenses (
         id, booking_id, user_id, device_id, app_installation_id, platform,
         license_token_hash, key_id, expires_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        license.licenseId,
        bookingId,
        user.id,
        d.deviceId,
        d.appInstallationId,
        d.platform,
        sha256Hex(license.licensePayloadBase64),
        license.keyId,
        license.expiresAt,
      ]
    );

    await ctx.auditLog({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'OFFLINE_DRM_LICENSE_ISSUED',
      entityType: 'offline_drm_license',
      entityId: license.licenseId,
      newValue: { bookingId, deviceId: d.deviceId, platform: d.platform, expiresAt: license.expiresAt },
      ipAddress: getClientIp(req),
    });

    return reply.code(201).send(license);
  });

  app.post('/api/v1/sessions/:bookingId/drm/entitlement-check', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const body = req.body as { licenseId?: string; deviceId?: string; appInstallationId?: string };
    if (!body?.licenseId || !body?.deviceId || !body?.appInstallationId) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR' });
    }

    const res = await ctx.db.query(
      `SELECT l.*, cs.recording_status, cs.recording_revoked_at, u.is_active AS user_active
       FROM offline_drm_licenses l
       JOIN classroom_sessions cs ON cs.booking_id = l.booking_id
       JOIN users u ON u.id = l.user_id
       WHERE l.id = $1 AND l.booking_id = $2`,
      [body.licenseId, bookingId]
    );
    if (res.rows.length === 0) {
      return reply.send({ entitled: false, action: 'PURGE_LOCAL_DOWNLOAD', reason: 'LICENSE_NOT_FOUND' });
    }
    const row = res.rows[0];
    if (
      row.user_id !== req.authUser!.id ||
      row.device_id !== body.deviceId ||
      row.app_installation_id !== body.appInstallationId
    ) {
      return reply.send({ entitled: false, action: 'PURGE_LOCAL_DOWNLOAD', reason: 'BINDING_MISMATCH' });
    }
    if (!row.user_active || row.revoked_at || row.recording_revoked_at || row.recording_status !== 'READY') {
      return reply.send({
        entitled: false,
        action: 'PURGE_LOCAL_DOWNLOAD',
        reason: row.revocation_reason ?? 'ACCESS_REVOKED_OR_RECORDING_REMOVED',
      });
    }
    if (Date.parse(row.expires_at) <= Date.now()) {
      return reply.send({ entitled: false, action: 'RENEW_OR_BLOCK', reason: 'LICENSE_EXPIRED' });
    }

    await ctx.db.query('UPDATE offline_drm_licenses SET last_checked_at = NOW() WHERE id = $1', [row.id]);
    return reply.send({ entitled: true, expiresAt: row.expires_at });
  });

  app.get('/api/v1/sessions/:bookingId/drm/encrypted-package', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const { licenseId } = req.query as { licenseId?: string };
    if (!licenseId) return reply.code(400).send({ error: 'MISSING_LICENSE_ID' });

    const lRes = await ctx.db.query(
      `SELECT * FROM offline_drm_licenses
       WHERE id = $1 AND booking_id = $2 AND user_id = $3 AND revoked_at IS NULL AND expires_at > NOW()`,
      [licenseId, bookingId, req.authUser!.id]
    );
    if (lRes.rows.length === 0) return reply.code(403).send({ error: 'LICENSE_INVALID_OR_REVOKED' });

    const cipherKey = crypto
      .createHash('sha256')
      .update(`${ctx.adapters.config.drmSigningSecret}:${lRes.rows[0].key_id}`)
      .digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', cipherKey, iv);
    const plainDemo = Buffer.from(`PROTECTED_CLASSROOM_STREAM:${bookingId}`, 'utf8');
    const encrypted = Buffer.concat([cipher.update(plainDemo), cipher.final()]);
    const authTag = cipher.getAuthTag();

    reply.header('Content-Type', 'application/octet-stream');
    reply.header('X-DRM-Encryption', 'CENC-AES-CTR-MOCK-GCM');
    reply.header('X-DRM-Key-Id', lRes.rows[0].key_id);
    return reply.send(Buffer.concat([Buffer.from('LUMINA_DRM_V1:'), iv, authTag, encrypted]));
  });

  app.post('/api/v1/sessions/:bookingId/drm/revoke', { preHandler: requireAuth(ctx) }, async (req, reply) => {
    const { bookingId } = req.params as { bookingId: string };
    const body = (req.body as { reason?: string; revokeRecording?: boolean }) ?? {};
    const user = req.authUser!;
    if (!['OPS', 'ADMIN', 'LEGAL'].includes(user.role)) {
      await ctx.db.query(
        `UPDATE offline_drm_licenses SET revoked_at = NOW(), revocation_reason = $1
         WHERE booking_id = $2 AND user_id = $3 AND revoked_at IS NULL`,
        [body.reason ?? 'User revoked device download', bookingId, user.id]
      );
      return reply.send({ ok: true });
    }

    await ctx.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE offline_drm_licenses SET revoked_at = NOW(), revocation_reason = $1
         WHERE booking_id = $2 AND revoked_at IS NULL`,
        [body.reason ?? 'Staff revoked recording access', bookingId]
      );
      if (body.revokeRecording) {
        await tx.query(
          `UPDATE classroom_sessions SET recording_revoked_at = NOW(), updated_at = NOW() WHERE booking_id = $1`,
          [bookingId]
        );
      }
    });

    await ctx.auditLog({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'OFFLINE_DRM_ACCESS_REVOKED',
      entityType: 'classroom_session',
      entityId: bookingId,
      reason: body.reason,
      ipAddress: getClientIp(req),
    });

    return reply.send({ ok: true });
  });
}
