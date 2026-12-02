import crypto from 'node:crypto';

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  expiresAtMs?: number;
}

let cachedImdsCreds: AwsCredentials | null = null;

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

export function sha256HexBuf(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

export function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function encodeS3Path(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeRfc3986(segment))
    .join('/');
}

function getSigningKey(secretAccessKey: string, dateStamp: string, region: string, service: string): Buffer {
  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

/**
 * Resolves AWS credentials from environment variables first, falling back to EC2 IMDSv2 IAM Instance Profile.
 */
export async function resolveAwsCredentials(env: NodeJS.ProcessEnv = process.env): Promise<AwsCredentials> {
  if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
    return {
      accessKeyId: env.AWS_ACCESS_KEY_ID.trim(),
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY.trim(),
      sessionToken: env.AWS_SESSION_TOKEN?.trim() || undefined,
    };
  }

  if (cachedImdsCreds && (!cachedImdsCreds.expiresAtMs || cachedImdsCreds.expiresAtMs - Date.now() > 120_000)) {
    return cachedImdsCreds;
  }

  // EC2 Instance Metadata Service v2 (IMDSv2)
  const tokenRes = await fetch('http://169.254.169.254/latest/api/token', {
    method: 'PUT',
    headers: { 'X-aws-ec2-metadata-token-ttl-seconds': '21600' },
    signal: AbortSignal.timeout(2500),
  });
  if (!tokenRes.ok) {
    throw new Error('AWS credentials not found in environment and EC2 IMDSv2 metadata unavailable');
  }
  const imdsToken = (await tokenRes.text()).trim();
  const roleRes = await fetch('http://169.254.169.254/latest/meta-data/iam/security-credentials/', {
    headers: { 'X-aws-ec2-metadata-token': imdsToken },
    signal: AbortSignal.timeout(2500),
  });
  if (!roleRes.ok) {
    throw new Error('No IAM instance role attached to EC2 host');
  }
  const roleName = (await roleRes.text()).trim().split('\n')[0]?.trim();
  if (!roleName) {
    throw new Error('Empty IAM role name from EC2 metadata');
  }
  const credsRes = await fetch(
    `http://169.254.169.254/latest/meta-data/iam/security-credentials/${encodeURIComponent(roleName)}`,
    {
      headers: { 'X-aws-ec2-metadata-token': imdsToken },
      signal: AbortSignal.timeout(2500),
    }
  );
  if (!credsRes.ok) {
    throw new Error(`Failed to retrieve IAM credentials for role ${roleName}`);
  }
  const data = (await credsRes.json()) as {
    AccessKeyId: string;
    SecretAccessKey: string;
    Token?: string;
    Expiration?: string;
  };
  cachedImdsCreds = {
    accessKeyId: data.AccessKeyId,
    secretAccessKey: data.SecretAccessKey,
    sessionToken: data.Token,
    expiresAtMs: data.Expiration ? Date.parse(data.Expiration) : Date.now() + 30 * 60_000,
  };
  return cachedImdsCreds;
}

export interface SignedRequestParams {
  method: 'GET' | 'PUT' | 'POST' | 'DELETE' | 'HEAD';
  url: string;
  region: string;
  service: 's3' | 'ses';
  headers?: Record<string, string>;
  body?: Buffer | string;
  credentials: AwsCredentials;
  now?: Date;
}

export function signAwsRequest(params: SignedRequestParams): Record<string, string> {
  const parsed = new URL(params.url);
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());
  const payloadHash = sha256HexBuf(params.body ?? '');

  const normalizedHeaders: Record<string, string> = {
    host: parsed.host,
    'x-amz-date': amzDate,
  };
  if (params.service === 's3') {
    normalizedHeaders['x-amz-content-sha256'] = payloadHash;
  }
  if (params.credentials.sessionToken) {
    normalizedHeaders['x-amz-security-token'] = params.credentials.sessionToken;
  }
  for (const [k, v] of Object.entries(params.headers ?? {})) {
    normalizedHeaders[k.toLowerCase()] = v.trim();
  }

  const sortedHeaderKeys = Object.keys(normalizedHeaders).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${normalizedHeaders[k]}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const queryPairs: Array<[string, string]> = [];
  parsed.searchParams.forEach((v, k) => queryPairs.push([k, v]));
  queryPairs.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const canonicalQuery = queryPairs.map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`).join('&');

  const canonicalUri = parsed.pathname || '/';
  const canonicalRequest = [
    params.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${params.region}/${params.service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256HexBuf(canonicalRequest)].join('\n');
  const signingKey = getSigningKey(params.credentials.secretAccessKey, dateStamp, params.region, params.service);
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

  const outHeaders: Record<string, string> = {
    ...normalizedHeaders,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.credentials.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  delete outHeaders.host;
  return outHeaders;
}

export function createS3PresignedUrl(params: {
  method: 'GET' | 'PUT';
  bucket: string;
  region: string;
  key: string;
  expiresSeconds: number;
  credentials: AwsCredentials;
  extraQuery?: Record<string, string>;
  contentType?: string;
  now?: Date;
}): { url: string; expiresAt: string } {
  const now = params.now ?? new Date();
  const ttl = Math.max(30, Math.min(params.expiresSeconds, 7 * 24 * 3600));
  const { amzDate, dateStamp } = formatAmzDate(now);
  const host = `${params.bucket}.s3.${params.region}.amazonaws.com`;
  const canonicalUri = `/${encodeS3Path(params.key)}`;
  const credentialScope = `${dateStamp}/${params.region}/s3/aws4_request`;

  const signedHeadersList = ['host'];
  const canonicalHeadersLines = [`host:${host}\n`];
  if (params.method === 'PUT' && params.contentType) {
    signedHeadersList.unshift('content-type');
    canonicalHeadersLines.unshift(`content-type:${params.contentType}\n`);
  }
  const signedHeaders = signedHeadersList.join(';');

  const queryParams: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${params.credentials.accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(ttl),
    'X-Amz-SignedHeaders': signedHeaders,
    ...(params.extraQuery ?? {}),
  };
  if (params.credentials.sessionToken) {
    queryParams['X-Amz-Security-Token'] = params.credentials.sessionToken;
  }

  const canonicalQuery = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k])}`)
    .join('&');

  const canonicalRequest = [
    params.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeadersLines.join(''),
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256HexBuf(canonicalRequest)].join('\n');
  const signingKey = getSigningKey(params.credentials.secretAccessKey, dateStamp, params.region, 's3');
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

  const url = `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  return {
    url,
    expiresAt: new Date(now.getTime() + ttl * 1000).toISOString(),
  };
}
