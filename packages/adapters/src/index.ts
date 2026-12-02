import { loadAndValidateConfig, type PlatformRuntimeConfig } from './config.js';
import {
  LocalPrivateStorageAdapter,
  S3PrivateStorageAdapter,
  type PrivateStorageAdapter,
} from './storage.js';
import { MockSandboxPaymentAdapter, type PaymentAdapter } from './payments.js';
import { MockESignAdapter, type ESignAdapter } from './esign.js';
import {
  MockTranscriptionAdapter,
  MockVideoAdapter,
  type TranscriptionAdapter,
  type VideoAdapter,
} from './video.js';
import {
  MockEmailAdapter,
  MockOfflineDrmAdapter,
  SesEmailAdapter,
  SmtpEmailAdapter,
  type EmailAdapter,
  type OfflineDrmAdapter,
} from './email-drm.js';
import { MockSmsVoiceAdapter, type SmsVoiceAdapter } from './communications.js';

export * from './config.js';
export * from './aws-sigv4.js';
export * from './storage.js';
export * from './payments.js';
export * from './esign.js';
export * from './video.js';
export * from './email-drm.js';
export * from './communications.js';

export interface PlatformAdapters {
  config: PlatformRuntimeConfig;
  storage: PrivateStorageAdapter;
  payments: PaymentAdapter;
  esign: ESignAdapter;
  video: VideoAdapter;
  transcription: TranscriptionAdapter;
  email: EmailAdapter;
  smsVoice: SmsVoiceAdapter;
  drm: OfflineDrmAdapter;
}

export function createPlatformAdapters(env: NodeJS.ProcessEnv = process.env): PlatformAdapters {
  const config = loadAndValidateConfig(env);
  const publicApiBase = env.PUBLIC_API_URL ?? 'http://localhost:4000';
  const derivedWsBase = `${publicApiBase.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:').replace(/\/$/, '')}/ws/classroom`;
  const wsBase = env.PUBLIC_WS_URL ?? derivedWsBase;

  const storage: PrivateStorageAdapter =
    config.storageProviderMode === 'S3_PRIVATE' && config.s3PrivateBucket
      ? new S3PrivateStorageAdapter(config.s3PrivateBucket, config.awsRegion, config.sessionSecret, env)
      : new LocalPrivateStorageAdapter(config.storageLocalDir, config.sessionSecret, publicApiBase);

  const email: EmailAdapter =
    config.emailProviderMode === 'SMTP' &&
    config.smtpHost &&
    config.smtpUser &&
    config.smtpPass &&
    config.smtpFromEmail
      ? new SmtpEmailAdapter({
          host: config.smtpHost,
          port: config.smtpPort,
          secure: config.smtpSecure,
          user: config.smtpUser,
          pass: config.smtpPass,
          fromEmail: config.smtpFromEmail,
          fromName: config.smtpFromName,
        })
      : config.emailProviderMode === 'SES' && config.sesFromEmail
        ? new SesEmailAdapter(config.awsRegion, config.sesFromEmail, env)
        : new MockEmailAdapter();

  return {
    config,
    storage,
    payments: new MockSandboxPaymentAdapter(config.paymentWebhookSecret, config.publicWebUrl),
    esign: new MockESignAdapter(config.esignWebhookSecret, config.publicWebUrl),
    video: new MockVideoAdapter(config.videoSigningSecret, config.videoWebhookSecret, wsBase),
    transcription: new MockTranscriptionAdapter(),
    email,
    smsVoice: new MockSmsVoiceAdapter(config.videoWebhookSecret),
    drm: new MockOfflineDrmAdapter(config.drmSigningSecret, publicApiBase),
  };
}
