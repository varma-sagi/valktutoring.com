export interface PlatformRuntimeConfig {
  nodeEnv: 'development' | 'test' | 'staging' | 'production';
  allowMockProviders: boolean;
  allowDevAuthBypass: boolean;
  sessionSecret: string;
  paymentWebhookSecret: string;
  esignWebhookSecret: string;
  videoWebhookSecret: string;
  videoSigningSecret: string;
  drmSigningSecret: string;
  storageLocalDir: string;
  awsRegion: string;
  s3PrivateBucket: string | null;
  sesFromEmail: string | null;
  smtpHost: string | null;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string | null;
  smtpPass: string | null;
  smtpFromEmail: string | null;
  smtpFromName: string;
  hoursApprovalManagerEmail: string | null;
  publicWebUrl: string;
  mobileDeepLinkScheme: string;
  paymentProviderMode: 'MOCK' | 'STRIPE_SANDBOX' | 'STRIPE_LIVE';
  esignProviderMode: 'MOCK' | 'DOCUSIGN_SANDBOX' | 'DOCUSIGN_LIVE';
  videoProviderMode: 'MOCK' | 'LIVEKIT';
  storageProviderMode: 'LOCAL_PRIVATE' | 'S3_PRIVATE';
  emailProviderMode: 'MOCK' | 'SES' | 'SMTP';
}

export function loadAndValidateConfig(env: NodeJS.ProcessEnv = process.env): PlatformRuntimeConfig {
  const rawEnv = env.NODE_ENV ?? 'development';
  const nodeEnv: PlatformRuntimeConfig['nodeEnv'] =
    rawEnv === 'production' || rawEnv === 'staging' || rawEnv === 'test'
      ? rawEnv
      : 'development';

  const isProd = nodeEnv === 'production';
  const allowMockProviders = env.ALLOW_MOCK_PROVIDERS === 'true' || (!isProd && env.ALLOW_MOCK_PROVIDERS !== 'false');
  const allowDevAuthBypass = env.ALLOW_DEV_AUTH_BYPASS === 'true';

  if (isProd) {
    if (allowMockProviders) {
      throw new Error('FAIL-CLOSED: ALLOW_MOCK_PROVIDERS cannot be enabled in production');
    }
    if (allowDevAuthBypass) {
      throw new Error('FAIL-CLOSED: ALLOW_DEV_AUTH_BYPASS cannot be enabled in production');
    }
    const requiredSecrets = [
      'DATABASE_URL',
      'SESSION_SECRET',
      'PAYMENT_WEBHOOK_SECRET',
      'ESIGN_WEBHOOK_SECRET',
      'VIDEO_WEBHOOK_SECRET',
      'VIDEO_SIGNING_SECRET',
      'DRM_SIGNING_SECRET',
      'S3_PRIVATE_BUCKET',
    ];
    const missing = requiredSecrets.filter((k) => !env[k] || env[k]!.trim().length < 16);
    if (missing.length > 0) {
      throw new Error(
        `FAIL-CLOSED: Missing or weak required production secrets/config: ${missing.join(', ')}`
      );
    }
  }

  return {
    nodeEnv,
    allowMockProviders,
    allowDevAuthBypass: isProd ? false : allowDevAuthBypass,
    sessionSecret: env.SESSION_SECRET ?? 'dev-only-session-secret-change-in-production',
    paymentWebhookSecret: env.PAYMENT_WEBHOOK_SECRET ?? 'dev-payment-webhook-secret',
    esignWebhookSecret: env.ESIGN_WEBHOOK_SECRET ?? 'dev-esign-webhook-secret',
    videoWebhookSecret: env.VIDEO_WEBHOOK_SECRET ?? 'dev-video-webhook-secret',
    videoSigningSecret: env.VIDEO_SIGNING_SECRET ?? 'dev-video-signing-secret',
    drmSigningSecret: env.DRM_SIGNING_SECRET ?? 'dev-drm-signing-secret',
    storageLocalDir: env.STORAGE_LOCAL_DIR ?? '.local-data/private-storage',
    awsRegion: env.AWS_REGION ?? 'ap-south-1',
    s3PrivateBucket: env.S3_PRIVATE_BUCKET?.trim() || null,
    sesFromEmail: env.SES_FROM_EMAIL?.trim() || null,
    smtpHost: env.SMTP_HOST?.trim() || null,
    smtpPort: Number(env.SMTP_PORT || 465),
    smtpSecure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : Number(env.SMTP_PORT || 465) === 465,
    smtpUser: env.SMTP_USER?.trim() || null,
    smtpPass: env.SMTP_PASS || null,
    smtpFromEmail: env.SMTP_FROM_EMAIL?.trim() || env.SMTP_USER?.trim() || null,
    smtpFromName: env.SMTP_FROM_NAME?.trim() || 'VALK Tutoring',
    hoursApprovalManagerEmail: env.HOURS_APPROVAL_MANAGER_EMAIL?.trim() || null,
    publicWebUrl: env.PUBLIC_WEB_URL ?? 'http://localhost:3000',
    mobileDeepLinkScheme: env.MOBILE_DEEP_LINK_SCHEME ?? 'lumina://',
    paymentProviderMode: (env.PAYMENT_PROVIDER_MODE as PlatformRuntimeConfig['paymentProviderMode']) ?? 'MOCK',
    esignProviderMode: (env.ESIGN_PROVIDER_MODE as PlatformRuntimeConfig['esignProviderMode']) ?? 'MOCK',
    videoProviderMode: (env.VIDEO_PROVIDER_MODE as PlatformRuntimeConfig['videoProviderMode']) ?? 'MOCK',
    storageProviderMode:
      (env.STORAGE_PROVIDER_MODE as PlatformRuntimeConfig['storageProviderMode']) ??
      (env.S3_PRIVATE_BUCKET?.trim() ? 'S3_PRIVATE' : 'LOCAL_PRIVATE'),
    emailProviderMode:
      (env.EMAIL_PROVIDER_MODE as PlatformRuntimeConfig['emailProviderMode']) ??
      (env.SMTP_HOST?.trim() && env.SMTP_USER?.trim() && env.SMTP_PASS
        ? 'SMTP'
        : env.SES_FROM_EMAIL?.trim()
          ? 'SES'
          : 'MOCK'),
  };
}
