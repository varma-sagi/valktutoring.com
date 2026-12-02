import crypto from 'node:crypto';
import { verifyWebhookSignature } from './storage.js';

export interface SmsDispatchRequest {
  toPhone: string;
  body: string;
  reminderId: string;
}

export interface VoiceCallRequest {
  toPhone: string;
  spokenPrompt: string;
  reminderId: string;
  supportsKeypadConfirmation: boolean;
}

export interface DispatchResult {
  providerMessageId: string;
  delivered: boolean;
  supportsKeypadConfirmation?: boolean;
  error?: string;
  isMock: boolean;
}

export interface SmsVoiceAdapter {
  readonly providerName: string;
  readonly supportsVoiceKeypad: boolean;
  readonly smsLog: Array<SmsDispatchRequest & { providerMessageId: string; delivered: boolean }>;
  readonly voiceLog: Array<VoiceCallRequest & { providerMessageId: string; delivered: boolean }>;
  sendSms(req: SmsDispatchRequest): Promise<DispatchResult>;
  placeVoiceCall(req: VoiceCallRequest): Promise<DispatchResult>;
  verifyDtmfWebhook(rawBody: string, signatureHeader: string | undefined): boolean;
  /** Test/sandbox helper to force primary channel failure so fallback channel behavior can be verified */
  simulateFailureForNext?(channel: 'SMS' | 'VOICE', count?: number): void;
}

/**
 * Sandbox SMS & Automated Voice Call adapter.
 * Keeps real SMS/Voice calls behind explicit provider credentials (Twilio / AWS Pinpoint / SNS).
 * Supports deterministic delivery tracking, fallback testing, and signed DTMF keypad confirmation webhooks.
 */
export class MockSmsVoiceAdapter implements SmsVoiceAdapter {
  readonly providerName = 'MOCK_SMS_VOICE_SANDBOX';
  readonly supportsVoiceKeypad = true;
  readonly smsLog: Array<SmsDispatchRequest & { providerMessageId: string; delivered: boolean }> = [];
  readonly voiceLog: Array<VoiceCallRequest & { providerMessageId: string; delivered: boolean }> = [];
  private failSmsRemaining = 0;
  private failVoiceRemaining = 0;

  constructor(private readonly webhookSecret: string) {}

  simulateFailureForNext(channel: 'SMS' | 'VOICE', count = 1): void {
    if (channel === 'SMS') this.failSmsRemaining = count;
    else this.failVoiceRemaining = count;
  }

  async sendSms(req: SmsDispatchRequest): Promise<DispatchResult> {
    const providerMessageId = `sms_mock_${crypto.randomUUID().slice(0, 12)}`;
    if (this.failSmsRemaining > 0) {
      this.failSmsRemaining--;
      this.smsLog.push({ ...req, providerMessageId, delivered: false });
      return {
        providerMessageId,
        delivered: false,
        error: 'SIMULATED_SMS_CARRIER_FAILURE',
        isMock: true,
      };
    }
    this.smsLog.push({ ...req, providerMessageId, delivered: true });
    return {
      providerMessageId,
      delivered: true,
      isMock: true,
    };
  }

  async placeVoiceCall(req: VoiceCallRequest): Promise<DispatchResult> {
    const providerMessageId = `call_mock_${crypto.randomUUID().slice(0, 12)}`;
    if (this.failVoiceRemaining > 0) {
      this.failVoiceRemaining--;
      this.voiceLog.push({ ...req, providerMessageId, delivered: false });
      return {
        providerMessageId,
        delivered: false,
        supportsKeypadConfirmation: true,
        error: 'SIMULATED_VOICE_NO_ANSWER',
        isMock: true,
      };
    }
    this.voiceLog.push({ ...req, providerMessageId, delivered: true });
    return {
      providerMessageId,
      delivered: true,
      supportsKeypadConfirmation: true,
      isMock: true,
    };
  }

  verifyDtmfWebhook(rawBody: string, signatureHeader: string | undefined): boolean {
    return verifyWebhookSignature(rawBody, signatureHeader, this.webhookSecret);
  }
}
