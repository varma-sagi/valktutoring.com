import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { resolveAwsCredentials, signAwsRequest } from './aws-sigv4.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  icsAttachment?: {
    filename: string;
    content: string;
  };
}

export interface EmailAdapter {
  readonly providerName: string;
  readonly sentLog: EmailMessage[];
  sendEmail(msg: EmailMessage): Promise<{ messageId: string; isMock: boolean }>;
}

export class MockEmailAdapter implements EmailAdapter {
  readonly providerName = 'MOCK_EMAIL_SANDBOX';
  readonly sentLog: EmailMessage[] = [];

  async sendEmail(msg: EmailMessage): Promise<{ messageId: string; isMock: boolean }> {
    this.sentLog.push(msg);
    return {
      messageId: `msg_mock_${crypto.randomUUID().slice(0, 10)}`,
      isMock: true,
    };
  }
}

/**
 * Real AWS SES v2 Email Adapter (zero external dependencies, SigV4 signed).
 * Uses EC2 IAM Instance Role or AWS env vars.
 */
export class SesEmailAdapter implements EmailAdapter {
  readonly providerName = 'AWS_SES_V2';
  readonly sentLog: EmailMessage[] = [];

  constructor(
    private readonly region: string,
    private readonly fromEmail: string,
    private readonly env: NodeJS.ProcessEnv = process.env
  ) {}

  async sendEmail(msg: EmailMessage): Promise<{ messageId: string; isMock: boolean }> {
    this.sentLog.push(msg);
    const credentials = await resolveAwsCredentials(this.env);
    const url = `https://email.${this.region}.amazonaws.com/v2/email/outbound-emails`;
    const bodyObj = {
      FromEmailAddress: this.fromEmail,
      Destination: {
        ToAddresses: [msg.to],
      },
      Content: {
        Simple: {
          Subject: { Data: msg.subject, Charset: 'UTF-8' },
          Body: {
            Text: { Data: msg.text, Charset: 'UTF-8' },
            ...(msg.html ? { Html: { Data: msg.html, Charset: 'UTF-8' } } : {}),
          },
        },
      },
    };
    const bodyStr = JSON.stringify(bodyObj);
    const headers = signAwsRequest({
      method: 'POST',
      url,
      region: this.region,
      service: 'ses',
      headers: { 'content-type': 'application/json' },
      body: bodyStr,
      credentials,
    });

    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: bodyStr,
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`AWS SES sendEmail failed (${resp.status}): ${errText.slice(0, 300)}`);
    }
    const json = (await resp.json().catch(() => ({}))) as { MessageId?: string };
    return {
      messageId: json.MessageId ?? `ses_${crypto.randomUUID().slice(0, 12)}`,
      isMock: false,
    };
  }
}

export interface SmtpEmailConfig {
  host: string;
  port: number;
  secure: boolean; // true for SSL port 465, false for STARTTLS port 587
  user: string;
  pass: string;
  fromEmail: string;
  fromName?: string;
}

function encodeMimeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function wrapBase64(b64: string): string {
  return b64.replace(/.{1,76}/g, '$&\r\n').trimEnd();
}

function buildMimePayload(params: {
  fromHeader: string;
  to: string;
  subject: string;
  messageId: string;
  text: string;
  html?: string;
  icsAttachment?: { filename: string; content: string };
}): string {
  const date = new Date().toUTCString();
  const baseHeaders = [
    `Date: ${date}`,
    `From: ${params.fromHeader}`,
    `To: ${params.to}`,
    `Subject: ${encodeMimeHeader(params.subject)}`,
    `Message-ID: ${params.messageId}`,
    `MIME-Version: 1.0`,
  ];

  const textPart = [
    `Content-Type: text/plain; charset="UTF-8"`,
    `Content-Transfer-Encoding: base64`,
    ``,
    wrapBase64(Buffer.from(params.text, 'utf8').toString('base64')),
  ].join('\r\n');

  let bodyBlock = textPart;
  let topContentType = `Content-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64`;
  let bodyContent = wrapBase64(Buffer.from(params.text, 'utf8').toString('base64'));

  if (params.html) {
    const altBoundary = `valk_alt_${crypto.randomBytes(10).toString('hex')}`;
    const htmlPart = [
      `Content-Type: text/html; charset="UTF-8"`,
      `Content-Transfer-Encoding: base64`,
      ``,
      wrapBase64(Buffer.from(params.html, 'utf8').toString('base64')),
    ].join('\r\n');
    topContentType = `Content-Type: multipart/alternative; boundary="${altBoundary}"`;
    bodyContent = [
      `--${altBoundary}`,
      textPart,
      `--${altBoundary}`,
      htmlPart,
      `--${altBoundary}--`,
    ].join('\r\n');
    bodyBlock = `${topContentType}\r\n\r\n${bodyContent}`;
  } else {
    bodyBlock = textPart;
  }

  if (params.icsAttachment) {
    const mixBoundary = `valk_mix_${crypto.randomBytes(10).toString('hex')}`;
    const safeName = params.icsAttachment.filename.replace(/["\r\n]/g, '');
    const icsPart = [
      `Content-Type: text/calendar; charset="UTF-8"; method=REQUEST; name="${safeName}"`,
      `Content-Disposition: attachment; filename="${safeName}"`,
      `Content-Transfer-Encoding: base64`,
      ``,
      wrapBase64(Buffer.from(params.icsAttachment.content, 'utf8').toString('base64')),
    ].join('\r\n');
    return [
      ...baseHeaders,
      `Content-Type: multipart/mixed; boundary="${mixBoundary}"`,
      ``,
      `--${mixBoundary}`,
      bodyBlock,
      `--${mixBoundary}`,
      icsPart,
      `--${mixBoundary}--`,
      ``,
    ].join('\r\n');
  }

  return [...baseHeaders, topContentType, ``, bodyContent, ``].join('\r\n');
}

/**
 * Production SMTP Email Adapter (zero external dependencies).
 * Supports SSL (port 465) and STARTTLS (port 587), AUTH LOGIN, HTML + plain text, and .ics calendar invites.
 * Compatible with Zoho Mail Pro (smtppro.zoho.in), Google Workspace, Microsoft 365, and standard SMTP relays.
 */
export class SmtpEmailAdapter implements EmailAdapter {
  readonly providerName = 'SMTP';
  readonly sentLog: EmailMessage[] = [];

  constructor(private readonly cfg: SmtpEmailConfig) {}

  private async runSmtpSession(
    handler: (sendCmd: (cmd: string, expectedCodes: number[], redactInError?: boolean) => Promise<string>) => Promise<void>
  ): Promise<void> {
    const connectSocket = (): Promise<net.Socket | tls.TLSSocket> =>
      new Promise((resolve, reject) => {
        const onErr = (err: Error) => reject(err);
        if (this.cfg.secure) {
          const s = tls.connect(
            {
              host: this.cfg.host,
              port: this.cfg.port,
              servername: this.cfg.host,
              rejectUnauthorized: true,
            },
            () => {
              s.off('error', onErr);
              resolve(s);
            }
          );
          s.setTimeout(20_000, () => s.destroy(new Error('SMTP connection timed out')));
          s.once('error', onErr);
        } else {
          const s = net.connect({ host: this.cfg.host, port: this.cfg.port }, () => {
            s.off('error', onErr);
            resolve(s);
          });
          s.setTimeout(20_000, () => s.destroy(new Error('SMTP connection timed out')));
          s.once('error', onErr);
        }
      });

    let sock: net.Socket | tls.TLSSocket = await connectSocket();
    let buffer = '';
    const waiters: Array<{ resolve: (line: string) => void; reject: (err: Error) => void }> = [];
    const lines: string[] = [];

    const attachReader = (s: net.Socket | tls.TLSSocket) => {
      s.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        let idx = buffer.indexOf('\r\n');
        while (idx !== -1) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (waiters.length > 0) {
            waiters.shift()!.resolve(line);
          } else {
            lines.push(line);
          }
          idx = buffer.indexOf('\r\n');
        }
      });
      s.on('error', (err) => {
        while (waiters.length > 0) waiters.shift()!.reject(err);
      });
      s.on('close', () => {
        while (waiters.length > 0) waiters.shift()!.reject(new Error('SMTP socket closed unexpectedly'));
      });
    };

    const nextLine = (): Promise<string> => {
      if (lines.length > 0) return Promise.resolve(lines.shift()!);
      return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
    };

    const readResponse = async (): Promise<{ code: number; text: string }> => {
      const collected: string[] = [];
      while (true) {
        const line = await nextLine();
        collected.push(line);
        // SMTP final line has space after 3-digit status code (e.g. "250 OK"), whereas "250-..." continues
        if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
          return { code: Number(line.slice(0, 3)), text: collected.join('\n') };
        }
      }
    };

    const sendCmd = async (cmd: string, expectedCodes: number[], redactInError = false): Promise<string> => {
      sock.write(`${cmd}\r\n`, 'utf8');
      const res = await readResponse();
      if (!expectedCodes.includes(res.code)) {
        const label = redactInError ? '[REDACTED_AUTH_CMD]' : cmd.split(' ')[0];
        throw new Error(`SMTP ${label} failed (${res.code}): ${res.text.slice(0, 240)}`);
      }
      return res.text;
    };

    attachReader(sock);

    try {
      const greeting = await readResponse();
      if (greeting.code !== 220) {
        throw new Error(`SMTP greeting failed (${greeting.code}): ${greeting.text.slice(0, 200)}`);
      }

      const ehloDomain = this.cfg.fromEmail.split('@')[1] || 'valktutoring.com';
      await sendCmd(`EHLO ${ehloDomain}`, [250]);

      if (!this.cfg.secure) {
        await sendCmd('STARTTLS', [220]);
        sock.removeAllListeners('data');
        sock.removeAllListeners('error');
        sock.removeAllListeners('close');
        sock = await new Promise<tls.TLSSocket>((resolve, reject) => {
          const upgraded = tls.connect(
            { socket: sock as net.Socket, servername: this.cfg.host, rejectUnauthorized: true },
            () => resolve(upgraded)
          );
          upgraded.setTimeout(20_000, () => upgraded.destroy(new Error('SMTP STARTTLS timed out')));
          upgraded.once('error', reject);
        });
        attachReader(sock);
        await sendCmd(`EHLO ${ehloDomain}`, [250]);
      }

      // Authenticate via AUTH LOGIN (standard for Zoho Mail Pro)
      await sendCmd('AUTH LOGIN', [334]);
      await sendCmd(Buffer.from(this.cfg.user, 'utf8').toString('base64'), [334], true);
      await sendCmd(Buffer.from(this.cfg.pass, 'utf8').toString('base64'), [235], true);

      await handler(sendCmd);

      try {
        await sendCmd('QUIT', [221]);
      } catch {
        // ignore quit close race
      }
    } finally {
      try {
        sock.end();
      } catch {
        // ignore
      }
    }
  }

  async verifyConnection(): Promise<boolean> {
    await this.runSmtpSession(async () => {
      // Greeting + EHLO + AUTH LOGIN already verified
    });
    return true;
  }

  async sendEmail(msg: EmailMessage): Promise<{ messageId: string; isMock: boolean }> {
    this.sentLog.push(msg);
    const domain = this.cfg.fromEmail.split('@')[1] || 'valktutoring.com';
    const messageId = `<${crypto.randomUUID()}@${domain}>`;
    const fromHeader = this.cfg.fromName
      ? `"${this.cfg.fromName.replace(/"/g, '')}" <${this.cfg.fromEmail}>`
      : `<${this.cfg.fromEmail}>`;

    const rawMime = buildMimePayload({
      fromHeader,
      to: msg.to,
      subject: msg.subject,
      messageId,
      text: msg.text,
      html: msg.html,
      icsAttachment: msg.icsAttachment,
    });
    // RFC 5321 dot-stuffing
    const stuffed = rawMime.replace(/\r\n\./g, '\r\n..');

    await this.runSmtpSession(async (sendCmd) => {
      await sendCmd(`MAIL FROM:<${this.cfg.fromEmail}>`, [250]);
      await sendCmd(`RCPT TO:<${msg.to}>`, [250, 251]);
      await sendCmd('DATA', [354]);
      await sendCmd(`${stuffed}\r\n.`, [250]);
    });

    return {
      messageId,
      isMock: false,
    };
  }
}

export interface OfflineDrmLicenseIssueRequest {
  bookingId: string;
  userId: string;
  deviceId: string;
  appInstallationId: string;
  platform: 'ANDROID_WIDEVINE' | 'IOS_FAIRPLAY';
  recordingStorageKey: string;
  challengeBase64: string;
  ttlHours: number;
}

export interface OfflineDrmLicenseIssueResult {
  licenseId: string;
  keyId: string;
  platform: 'ANDROID_WIDEVINE' | 'IOS_FAIRPLAY';
  /** Opaque encrypted license payload bound to device+install+user+recording; never a clear media key */
  licensePayloadBase64: string;
  encryptedMediaManifestUrl: string;
  expiresAt: string;
  offlineAllowed: true;
  persistentLicense: true;
  isMock: boolean;
}

export interface OfflineDrmAdapter {
  readonly providerName: string;
  issueOfflineLicense(req: OfflineDrmLicenseIssueRequest): Promise<OfflineDrmLicenseIssueResult>;
  verifyLicenseBinding(params: {
    licensePayloadBase64: string;
    expectedUserId: string;
    expectedDeviceId: string;
    expectedAppInstallationId: string;
    expectedBookingId: string;
    nowMs?: number;
  }): { valid: boolean; reason?: string };
}

/**
 * Offline DRM provider adapter.
 * In production, delegates to Widevine (Android Media3/ExoPlayer) and FairPlay Streaming (iOS AVContentKeySession)
 * via a managed DRM license server (e.g., AWS MediaPackage + SPEKE / BuyDRM / Axinom / Mux DRM).
 * Local mock cryptographically binds the license payload to (userId, deviceId, appInstallationId, bookingId, expiresAt)
 * so acceptance tests can verify offline playback, expiry enforcement, account switching, and cross-device/player rejection.
 */
export class MockOfflineDrmAdapter implements OfflineDrmAdapter {
  readonly providerName = 'MOCK_OFFLINE_DRM_SANDBOX';

  constructor(
    private readonly drmSigningSecret: string,
    private readonly publicApiBaseUrl = 'http://localhost:4000'
  ) {}

  async issueOfflineLicense(req: OfflineDrmLicenseIssueRequest): Promise<OfflineDrmLicenseIssueResult> {
    const licenseId = crypto.randomUUID();
    const keyId = crypto
      .createHash('sha256')
      .update(`${req.bookingId}:${req.recordingStorageKey}`)
      .digest('hex')
      .slice(0, 32);
    const expiresAt = new Date(Date.now() + req.ttlHours * 3600 * 1000).toISOString();

    const claims = {
      licenseId,
      keyId,
      platform: req.platform,
      bookingId: req.bookingId,
      userId: req.userId,
      deviceId: req.deviceId,
      appInstallationId: req.appInstallationId,
      expiresAt,
      persistent: true,
    };

    const bodyB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.drmSigningSecret)
      .update(bodyB64)
      .digest('base64url');

    const licensePayloadBase64 = Buffer.from(`${bodyB64}.${sig}`, 'utf8').toString('base64');

    return {
      licenseId,
      keyId,
      platform: req.platform,
      licensePayloadBase64,
      encryptedMediaManifestUrl: `${this.publicApiBaseUrl}/api/v1/sessions/${req.bookingId}/drm/encrypted-package?licenseId=${licenseId}`,
      expiresAt,
      offlineAllowed: true,
      persistentLicense: true,
      isMock: true,
    };
  }

  verifyLicenseBinding(params: {
    licensePayloadBase64: string;
    expectedUserId: string;
    expectedDeviceId: string;
    expectedAppInstallationId: string;
    expectedBookingId: string;
    nowMs?: number;
  }): { valid: boolean; reason?: string } {
    try {
      const decodedToken = Buffer.from(params.licensePayloadBase64, 'base64').toString('utf8');
      const [bodyB64, sig] = decodedToken.split('.');
      if (!bodyB64 || !sig) return { valid: false, reason: 'MALFORMED_LICENSE' };
      const expectedSig = crypto
        .createHmac('sha256', this.drmSigningSecret)
        .update(bodyB64)
        .digest('base64url');
      if (sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
        return { valid: false, reason: 'INVALID_SIGNATURE' };
      }
      const claims = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8'));
      if (claims.userId !== params.expectedUserId) {
        return { valid: false, reason: 'ACCOUNT_MISMATCH' };
      }
      if (claims.deviceId !== params.expectedDeviceId) {
        return { valid: false, reason: 'DEVICE_MISMATCH' };
      }
      if (claims.appInstallationId !== params.expectedAppInstallationId) {
        return { valid: false, reason: 'INSTALLATION_MISMATCH' };
      }
      if (claims.bookingId !== params.expectedBookingId) {
        return { valid: false, reason: 'RECORDING_MISMATCH' };
      }
      const now = params.nowMs ?? Date.now();
      if (Date.parse(claims.expiresAt) <= now) {
        return { valid: false, reason: 'LICENSE_EXPIRED' };
      }
      return { valid: true };
    } catch {
      return { valid: false, reason: 'DECODE_ERROR' };
    }
  }
}
