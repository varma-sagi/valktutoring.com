'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle2, Clock, MailCheck, ShieldCheck, XCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { M3Alert, M3Button, M3Card, M3Chip, M3LoadingCards } from '@/components/m3/M3Primitives';

function formatHours(mins: number): string {
  const hrs = mins / 60;
  return Number.isInteger(hrs) ? `${hrs}h` : `${hrs.toFixed(1)}h`;
}

function HoursApprovalInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const initialAction = searchParams.get('action') === 'reject' ? 'REJECT' : 'APPROVE';

  const [request, setRequest] = useState<any>(null);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setError('Missing approval token. Please open the full link from your approval email.');
      setLoading(false);
      return;
    }
    apiFetch(`/api/v1/approvals/hours/preview?token=${encodeURIComponent(token)}`)
      .then((res) => setRequest(res.request))
      .catch((err: any) => setError(err.message ?? 'Unable to load approval request'))
      .finally(() => setLoading(false));
  }, [token]);

  async function handleDecision(decision: 'APPROVE' | 'REJECT') {
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch('/api/v1/approvals/hours/decide', {
        method: 'POST',
        json: { token, decision, note: note.trim() || undefined },
      });
      setRequest((prev: any) => (prev ? { ...prev, status: res.status, decisionNote: note.trim() || null } : prev));
      setResultMessage(
        decision === 'APPROVE'
          ? `Approved! Student balance updated to ${formatHours(res.after.availableMinutes)} (${res.after.availableMinutes} min). Both the student and requester have been notified.`
          : 'Request rejected. No hours were added, and the requester has been notified.'
      );
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12">
        <M3LoadingCards count={1} />
      </div>
    );
  }

  return (
    <div className="max-w-xl mx-auto px-4 py-10 space-y-5">
      <M3Card variant="elevated" accent="google" className="p-6 sm:p-8 space-y-5">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <M3Chip tone="blue">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Manager Email Approval
            </M3Chip>
            {request && (
              <M3Chip
                tone={
                  request.status === 'APPROVED'
                    ? 'green'
                    : request.status === 'PENDING_APPROVAL'
                      ? 'yellow'
                      : 'red'
                }
              >
                {request.status.replace(/_/g, ' ')}
              </M3Chip>
            )}
          </div>
          <h1 className="text-2xl font-bold text-m3-on-surface">
            Tutoring Hours Adjustment Approval
          </h1>
          <p className="text-xs sm:text-sm text-m3-on-surface-variant">
            Every manual student hour addition or deduction on VALK requires Manager confirmation before updating the student&apos;s balance.
          </p>
        </div>

        {resultMessage && <M3Alert tone="success">{resultMessage}</M3Alert>}
        {error && <M3Alert tone="error">{error}</M3Alert>}

        {request && (
          <div className="space-y-4">
            <div className="rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant p-4 space-y-2.5 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-m3-on-surface-variant">Student</span>
                <span className="font-bold text-m3-on-surface text-right">
                  {request.learnerName} ({request.learnerEmail})
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-m3-on-surface-variant">Requested Change</span>
                <span className="font-bold text-m3-primary text-right">
                  {request.minutesDelta > 0 ? '+' : ''}
                  {formatHours(request.minutesDelta)} ({request.minutesDelta > 0 ? '+' : ''}
                  {request.minutesDelta} min)
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-m3-on-surface-variant">Current → Projected Balance</span>
                <span className="font-semibold text-m3-on-surface text-right">
                  {formatHours(request.currentAvailableMinutes)} → {formatHours(request.projectedAvailableMinutes)}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-m3-on-surface-variant">Requested By</span>
                <span className="font-medium text-m3-on-surface text-right">
                  {request.requestedByName} ({request.requestedByRole})
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-m3-on-surface-variant">Approver Email</span>
                <span className="font-mono text-xs text-m3-on-surface text-right">{request.managerEmail}</span>
              </div>
              <div className="pt-2 border-t border-m3-outline-variant/60">
                <div className="text-xs font-bold text-m3-on-surface-variant mb-1">Reason Provided</div>
                <p className="text-sm text-m3-on-surface">{request.reason}</p>
              </div>
            </div>

            {request.status === 'PENDING_APPROVAL' ? (
              <div className="space-y-4">
                <label className="block text-xs">
                  <span className="font-bold text-m3-on-surface">Optional Manager Note (logged to Audit Trail)</span>
                  <input
                    type="text"
                    placeholder="e.g. Confirmed payment receipt / Approved for trial extension"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-white px-3.5 py-2.5 text-sm"
                  />
                </label>

                <div className="flex flex-wrap gap-3">
                  <M3Button
                    type="button"
                    tone="green"
                    size="lg"
                    disabled={submitting}
                    onClick={() => handleDecision('APPROVE')}
                    className="flex-1"
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    {submitting && initialAction === 'APPROVE' ? 'Approving...' : 'Approve & Credit Hours'}
                  </M3Button>
                  <M3Button
                    type="button"
                    variant={initialAction === 'REJECT' ? 'filled' : 'outlined'}
                    tone="red"
                    size="lg"
                    disabled={submitting}
                    onClick={() => handleDecision('REJECT')}
                    className="flex-1"
                  >
                    <XCircle className="w-4 h-4" aria-hidden="true" />
                    Reject Request
                  </M3Button>
                </div>

                <p className="text-[11px] text-m3-on-surface-variant flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  Single-use secure token · expires {new Date(request.expiresAt).toLocaleString()}
                </p>
              </div>
            ) : (
              <div className="p-3.5 rounded-m3-md bg-m3-surface-container text-xs text-m3-on-surface flex items-center gap-2">
                <MailCheck className="w-4 h-4 text-m3-primary shrink-0" aria-hidden="true" />
                <span>
                  This request is already <strong>{request.status.replace(/_/g, ' ')}</strong>
                  {request.decidedAt ? ` on ${new Date(request.decidedAt).toLocaleString()}` : ''}.
                </span>
              </div>
            )}
          </div>
        )}

        <div className="pt-2 border-t border-m3-outline-variant/60 text-xs flex justify-between">
          <Link href="/staff" className="font-semibold text-m3-primary hover:underline">
            Go to Staff Portal
          </Link>
          <Link href="/login" className="text-m3-on-surface-variant hover:underline">
            VALK Sign In
          </Link>
        </div>
      </M3Card>
    </div>
  );
}

export default function HoursApprovalPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-xl mx-auto px-4 py-12">
          <M3LoadingCards count={1} />
        </div>
      }
    >
      <HoursApprovalInner />
    </Suspense>
  );
}
