import crypto from 'node:crypto';
import { verifyWebhookSignature } from './storage.js';

export interface ContractTemplate {
  templateId: string;
  version: string;
  name: string;
  jurisdiction: string;
}

export interface SendEnvelopeRequest {
  applicationId: string;
  recipientEmail: string;
  recipientName: string;
  templateId: string;
  templateVersion: string;
  compensationRateMinorPerHour: number;
  currency: string;
}

export interface SendEnvelopeResult {
  providerName: string;
  providerEnvelopeId: string;
  signingUrl: string;
  isMock: boolean;
}

export interface ESignAdapter {
  readonly providerName: string;
  listTemplates(): ContractTemplate[];
  sendContractEnvelope(req: SendEnvelopeRequest): Promise<SendEnvelopeResult>;
  verifyCallback(rawBody: string, signatureHeader: string | undefined): boolean;
  downloadExecutedDocument(providerEnvelopeId: string): Promise<Buffer>;
}

export class MockESignAdapter implements ESignAdapter {
  readonly providerName = 'MOCK_ESIGN_SANDBOX';

  constructor(
    private readonly webhookSecret: string,
    private readonly publicWebUrl: string
  ) {}

  listTemplates(): ContractTemplate[] {
    return [
      {
        templateId: 'TPL-INDEPENDENT-TUTOR-CA',
        version: '2026.1',
        name: 'Independent Contractor Tutoring Agreement (North America)',
        jurisdiction: 'Canada / US',
      },
      {
        templateId: 'TPL-INDEPENDENT-TUTOR-INTL',
        version: '2026.1',
        name: 'International Independent Tutor Services Agreement (India / Global)',
        jurisdiction: 'International',
      },
    ];
  }

  async sendContractEnvelope(req: SendEnvelopeRequest): Promise<SendEnvelopeResult> {
    const envelopeId = `env_mock_${crypto.randomUUID().slice(0, 12)}`;
    return {
      providerName: this.providerName,
      providerEnvelopeId: envelopeId,
      signingUrl: `${this.publicWebUrl}/contracts/mock-sign?envelopeId=${encodeURIComponent(envelopeId)}`,
      isMock: true,
    };
  }

  verifyCallback(rawBody: string, signatureHeader: string | undefined): boolean {
    return verifyWebhookSignature(rawBody, signatureHeader, this.webhookSecret);
  }

  async downloadExecutedDocument(providerEnvelopeId: string): Promise<Buffer> {
    const content = [
      '%PDF-1.4 (MOCK EXECUTED CONTRACT DOCUMENT)',
      `Envelope: ${providerEnvelopeId}`,
      `ExecutedAt: ${new Date().toISOString()}`,
      'Status: SIGNED_AND_VERIFIED',
    ].join('\n');
    return Buffer.from(content, 'utf8');
  }
}
