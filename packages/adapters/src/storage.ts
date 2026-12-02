import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  createS3PresignedUrl,
  encodeS3Path,
  resolveAwsCredentials,
  signAwsRequest,
} from './aws-sigv4.js';

export interface StoredObjectMeta {
  storageKey: string;
  sha256: string;
  sizeBytes: number;
  mimeType: string;
}

export interface SignedUrlResult {
  url: string;
  expiresAt: string;
  isMock: boolean;
}

export interface SignedUploadUrlResult {
  url: string;
  storageKey: string;
  method: 'PUT';
  expiresAt: string;
  headers: Record<string, string>;
  directToS3: boolean;
}

export interface PrivateStorageAdapter {
  readonly providerName: string;
  putPrivateObject(params: {
    prefix: string;
    fileName: string;
    mimeType: string;
    content: Buffer;
  }): Promise<StoredObjectMeta>;
  getPrivateObject(storageKey: string): Promise<Buffer | null>;
  deletePrivateObject(storageKey: string): Promise<void>;
  createShortLivedAccessUrl(params: {
    storageKey: string;
    ttlSeconds: number;
    audienceUserId: string;
    responseContentType?: string;
  }): Promise<SignedUrlResult>;
  createShortLivedUploadUrl?(params: {
    prefix: string;
    fileName: string;
    mimeType: string;
    ttlSeconds: number;
  }): Promise<SignedUploadUrlResult>;
  verifySignedToken(token: string, expectedStorageKey: string, expectedUserId: string): boolean;
}

export class LocalPrivateStorageAdapter implements PrivateStorageAdapter {
  readonly providerName = 'LOCAL_PRIVATE_MOCK';

  constructor(
    private readonly baseDir: string,
    private readonly signingSecret: string,
    private readonly publicApiBaseUrl = 'http://localhost:4000'
  ) {
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  private resolveSafePath(storageKey: string): string {
    const normalized = path.normalize(storageKey).replace(/^(\.\.(\/|\\|$))+/, '');
    const full = path.resolve(this.baseDir, normalized);
    if (!full.startsWith(path.resolve(this.baseDir))) {
      throw new Error('Invalid storage key path');
    }
    return full;
  }

  async putPrivateObject(params: {
    prefix: string;
    fileName: string;
    mimeType: string;
    content: Buffer;
  }): Promise<StoredObjectMeta> {
    const safeName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `${params.prefix}/${crypto.randomUUID()}-${safeName}`;
    const fullPath = this.resolveSafePath(storageKey);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, params.content);
    const sha256 = crypto.createHash('sha256').update(params.content).digest('hex');
    return {
      storageKey,
      sha256,
      sizeBytes: params.content.byteLength,
      mimeType: params.mimeType,
    };
  }

  async getPrivateObject(storageKey: string): Promise<Buffer | null> {
    const fullPath = this.resolveSafePath(storageKey);
    if (!fs.existsSync(fullPath)) return null;
    return fs.readFileSync(fullPath);
  }

  async deletePrivateObject(storageKey: string): Promise<void> {
    const fullPath = this.resolveSafePath(storageKey);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  }

  async createShortLivedAccessUrl(params: {
    storageKey: string;
    ttlSeconds: number;
    audienceUserId: string;
    responseContentType?: string;
  }): Promise<SignedUrlResult> {
    const exp = Math.floor(Date.now() / 1000) + params.ttlSeconds;
    const payload = Buffer.from(
      JSON.stringify({ k: params.storageKey, u: params.audienceUserId, exp })
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(payload)
      .digest('base64url');
    const token = `${payload}.${sig}`;
    const mimeSuffix = params.responseContentType
      ? `&mime=${encodeURIComponent(params.responseContentType)}`
      : '';
    return {
      url: `${this.publicApiBaseUrl}/api/v1/files/stream?token=${encodeURIComponent(token)}${mimeSuffix}`,
      expiresAt: new Date(exp * 1000).toISOString(),
      isMock: true,
    };
  }

  verifySignedToken(token: string, expectedStorageKey: string, expectedUserId: string): boolean {
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const [payload, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(payload)
      .digest('base64url');
    if (sig.length !== expectedSig.length) return false;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) return false;
    try {
      const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        k: string;
        u: string;
        exp: number;
      };
      if (decoded.exp < Math.floor(Date.now() / 1000)) return false;
      return decoded.k === expectedStorageKey && decoded.u === expectedUserId;
    } catch {
      return false;
    }
  }
}

/**
 * Private AWS S3 Object Storage Adapter (SigV4 + Server-Side AES256 + Pre-signed GET/PUT URLs).
 * Supports both IAM EC2 Instance Profile (IMDSv2) and environment credentials.
 */
export class S3PrivateStorageAdapter implements PrivateStorageAdapter {
  readonly providerName = 'AWS_S3_PRIVATE';

  constructor(
    private readonly bucket: string,
    private readonly region: string,
    private readonly signingSecret: string,
    private readonly env: NodeJS.ProcessEnv = process.env
  ) {}

  private objectUrl(storageKey: string): string {
    return `https://${this.bucket}.s3.${this.region}.amazonaws.com/${encodeS3Path(storageKey)}`;
  }

  async putPrivateObject(params: {
    prefix: string;
    fileName: string;
    mimeType: string;
    content: Buffer;
  }): Promise<StoredObjectMeta> {
    const safeName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `${params.prefix.replace(/^\/+|\/+$/g, '')}/${crypto.randomUUID()}-${safeName}`;
    const credentials = await resolveAwsCredentials(this.env);
    const url = this.objectUrl(storageKey);
    const headers = signAwsRequest({
      method: 'PUT',
      url,
      region: this.region,
      service: 's3',
      headers: {
        'content-type': params.mimeType || 'application/octet-stream',
        'x-amz-server-side-encryption': 'AES256',
      },
      body: params.content,
      credentials,
    });

    const resp = await fetch(url, {
      method: 'PUT',
      headers,
      body: new Uint8Array(params.content),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`S3 PutObject failed (${resp.status}): ${errText.slice(0, 300)}`);
    }

    const sha256 = crypto.createHash('sha256').update(params.content).digest('hex');
    return {
      storageKey,
      sha256,
      sizeBytes: params.content.byteLength,
      mimeType: params.mimeType,
    };
  }

  async getPrivateObject(storageKey: string): Promise<Buffer | null> {
    const credentials = await resolveAwsCredentials(this.env);
    const url = this.objectUrl(storageKey);
    const headers = signAwsRequest({
      method: 'GET',
      url,
      region: this.region,
      service: 's3',
      credentials,
    });
    const resp = await fetch(url, { method: 'GET', headers });
    if (resp.status === 404) return null;
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`S3 GetObject failed (${resp.status}): ${errText.slice(0, 300)}`);
    }
    return Buffer.from(await resp.arrayBuffer());
  }

  async deletePrivateObject(storageKey: string): Promise<void> {
    const credentials = await resolveAwsCredentials(this.env);
    const url = this.objectUrl(storageKey);
    const headers = signAwsRequest({
      method: 'DELETE',
      url,
      region: this.region,
      service: 's3',
      credentials,
    });
    const resp = await fetch(url, { method: 'DELETE', headers });
    if (!resp.ok && resp.status !== 404) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`S3 DeleteObject failed (${resp.status}): ${errText.slice(0, 300)}`);
    }
  }

  async createShortLivedAccessUrl(params: {
    storageKey: string;
    ttlSeconds: number;
    audienceUserId: string;
    responseContentType?: string;
  }): Promise<SignedUrlResult> {
    const credentials = await resolveAwsCredentials(this.env);
    const extraQuery: Record<string, string> = {};
    if (params.responseContentType) {
      extraQuery['response-content-type'] = params.responseContentType;
    }
    const signed = createS3PresignedUrl({
      method: 'GET',
      bucket: this.bucket,
      region: this.region,
      key: params.storageKey,
      expiresSeconds: params.ttlSeconds,
      credentials,
      extraQuery,
    });
    return {
      url: signed.url,
      expiresAt: signed.expiresAt,
      isMock: false,
    };
  }

  async createShortLivedUploadUrl(params: {
    prefix: string;
    fileName: string;
    mimeType: string;
    ttlSeconds: number;
  }): Promise<SignedUploadUrlResult> {
    const safeName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `${params.prefix.replace(/^\/+|\/+$/g, '')}/${crypto.randomUUID()}-${safeName}`;
    const credentials = await resolveAwsCredentials(this.env);
    const contentType = params.mimeType || 'video/webm';
    const signed = createS3PresignedUrl({
      method: 'PUT',
      bucket: this.bucket,
      region: this.region,
      key: storageKey,
      expiresSeconds: params.ttlSeconds,
      credentials,
      contentType,
    });
    return {
      url: signed.url,
      storageKey,
      method: 'PUT',
      expiresAt: signed.expiresAt,
      headers: { 'Content-Type': contentType },
      directToS3: true,
    };
  }

  verifySignedToken(token: string, expectedStorageKey: string, expectedUserId: string): boolean {
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const [payload, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(payload)
      .digest('base64url');
    if (sig.length !== expectedSig.length) return false;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) return false;
    try {
      const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        k: string;
        u: string;
        exp: number;
      };
      if (decoded.exp < Math.floor(Date.now() / 1000)) return false;
      return decoded.k === expectedStorageKey && decoded.u === expectedUserId;
    } catch {
      return false;
    }
  }
}

export function signWebhookPayload(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string
): boolean {
  if (!signatureHeader) return false;
  const expected = signWebhookPayload(rawBody, secret);
  const cleaned = signatureHeader.replace(/^sha256=/, '');
  if (cleaned.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(cleaned), Buffer.from(expected));
}
