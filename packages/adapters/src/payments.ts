import crypto from 'node:crypto';
import { verifyWebhookSignature } from './storage.js';

export interface CheckoutSessionRequest {
  orderId: string;
  packageName: string;
  amountMinor: number;
  taxMinor: number;
  currency: string;
  customerEmail: string;
  successUrl: string;
  cancelUrl: string;
  metadata: Record<string, string>;
}

export interface CheckoutSessionResult {
  provider: string;
  providerCheckoutId: string;
  checkoutUrl: string;
  isMock: boolean;
}

export interface RefundResult {
  providerRefundId: string;
  status: 'SUCCEEDED' | 'PENDING';
  isMock: boolean;
}

export interface PaymentAdapter {
  readonly providerName: string;
  createHostedCheckout(req: CheckoutSessionRequest): Promise<CheckoutSessionResult>;
  verifyWebhook(rawBody: string, signatureHeader: string | undefined): boolean;
  issueRefund(providerPaymentIntentId: string, amountMinor: number, reason: string): Promise<RefundResult>;
}

export class MockSandboxPaymentAdapter implements PaymentAdapter {
  readonly providerName = 'MOCK_SANDBOX';

  constructor(
    private readonly webhookSecret: string,
    private readonly publicWebUrl: string
  ) {}

  async createHostedCheckout(req: CheckoutSessionRequest): Promise<CheckoutSessionResult> {
    const checkoutId = `cs_mock_${crypto.randomUUID().slice(0, 12)}`;
    return {
      provider: this.providerName,
      providerCheckoutId: checkoutId,
      checkoutUrl: `${this.publicWebUrl}/checkout/mock?orderId=${encodeURIComponent(req.orderId)}&checkoutId=${encodeURIComponent(checkoutId)}`,
      isMock: true,
    };
  }

  verifyWebhook(rawBody: string, signatureHeader: string | undefined): boolean {
    return verifyWebhookSignature(rawBody, signatureHeader, this.webhookSecret);
  }

  async issueRefund(
    _providerPaymentIntentId: string,
    _amountMinor: number,
    _reason: string
  ): Promise<RefundResult> {
    return {
      providerRefundId: `re_mock_${crypto.randomUUID().slice(0, 12)}`,
      status: 'SUCCEEDED',
      isMock: true,
    };
  }
}
