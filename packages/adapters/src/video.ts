import crypto from 'node:crypto';
import type { TranscriptSegment } from '@tutoring/shared';
import { verifyWebhookSignature } from './storage.js';

export interface VideoTokenRequest {
  roomId: string;
  bookingId: string;
  userId: string;
  displayName: string;
  role: 'TEACHER' | 'LEARNER';
  ttlSeconds: number;
}

export interface VideoTokenResult {
  provider: string;
  roomId: string;
  token: string;
  expiresAt: string;
  wsUrl: string;
  isMock: boolean;
}

export interface VideoAdapter {
  readonly providerName: string;
  mintParticipantToken(req: VideoTokenRequest): Promise<VideoTokenResult>;
  verifyToken(token: string): { roomId: string; bookingId: string; userId: string; role: string } | null;
  verifyRecordingWebhook(rawBody: string, signatureHeader: string | undefined): boolean;
}

export class MockVideoAdapter implements VideoAdapter {
  readonly providerName = 'MOCK_VIDEO_SANDBOX';

  constructor(
    private readonly signingSecret: string,
    private readonly webhookSecret: string,
    private readonly wsBaseUrl = 'ws://localhost:4000/ws/classroom'
  ) {}

  async mintParticipantToken(req: VideoTokenRequest): Promise<VideoTokenResult> {
    const exp = Math.floor(Date.now() / 1000) + req.ttlSeconds;
    const payload = Buffer.from(
      JSON.stringify({
        roomId: req.roomId,
        bookingId: req.bookingId,
        userId: req.userId,
        displayName: req.displayName,
        role: req.role,
        exp,
      })
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(payload)
      .digest('base64url');
    return {
      provider: this.providerName,
      roomId: req.roomId,
      token: `${payload}.${sig}`,
      expiresAt: new Date(exp * 1000).toISOString(),
      wsUrl: `${this.wsBaseUrl}/${req.bookingId}`,
      isMock: true,
    };
  }

  verifyToken(token: string): { roomId: string; bookingId: string; userId: string; role: string } | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = crypto
      .createHmac('sha256', this.signingSecret)
      .update(payload)
      .digest('base64url');
    if (sig.length !== expected.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  verifyRecordingWebhook(rawBody: string, signatureHeader: string | undefined): boolean {
    return verifyWebhookSignature(rawBody, signatureHeader, this.webhookSecret);
  }
}

export interface TranscriptionAdapter {
  readonly providerName: string;
  transcribeRecording(params: {
    bookingId: string;
    subject: string;
    teacherName: string;
    learnerName: string;
    recordingStorageKey: string;
  }): Promise<TranscriptSegment[]>;
}

export class MockTranscriptionAdapter implements TranscriptionAdapter {
  readonly providerName = 'MOCK_TRANSCRIPTION_SANDBOX';

  async transcribeRecording(params: {
    bookingId: string;
    subject: string;
    teacherName: string;
    learnerName: string;
    recordingStorageKey: string;
  }): Promise<TranscriptSegment[]> {
    return [
      {
        id: crypto.randomUUID(),
        startSec: 0,
        endSec: 42,
        speakerLabel: params.teacherName,
        text: `Welcome ${params.learnerName}! Let us start our ${params.subject} lesson and review your goals.`,
      },
      {
        id: crypto.randomUUID(),
        startSec: 43,
        endSec: 115,
        speakerLabel: params.learnerName,
        text: `Thanks ${params.teacherName}, I want to work through the practice problems step by step on the whiteboard.`,
      },
      {
        id: crypto.randomUUID(),
        startSec: 116,
        endSec: 230,
        speakerLabel: params.teacherName,
        text: `Great — watch how we break down the core equation and verify each boundary condition before moving to the next exercise.`,
      },
    ];
  }
}
