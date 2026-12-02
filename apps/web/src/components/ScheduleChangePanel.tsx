'use client';

import React, { useState } from 'react';
import { CalendarClock, CheckCircle2, MessageSquare, Send, XCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { M3Alert, M3Button, M3Card, M3Chip } from '@/components/m3/M3Primitives';

export function ScheduleChangePanel({
  role,
  requests,
  onUpdated,
  composerBooking,
  onCloseComposer,
}: {
  role: 'TEACHER' | 'STUDENT' | 'GUARDIAN';
  requests: any[];
  onUpdated: () => Promise<void> | void;
  composerBooking?: any | null;
  onCloseComposer?: () => void;
}) {
  const [reason, setReason] = useState('');
  const [requestKind, setRequestKind] = useState<'RESCHEDULE' | 'CANCEL'>('RESCHEDULE');
  const [proposedStartLocal, setProposedStartLocal] = useState(
    new Date(Date.now() + 72 * 3600_000).toISOString().slice(0, 16)
  );
  const [replyDrafts, setReplyDrafts] = useState<Record<string, { msg: string; counterStart: string }>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submitDirectCancel() {
    if (!composerBooking) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/v1/bookings/${composerBooking.id}/teacher-cancel`, {
        method: 'POST',
        json: { reason: reason.trim() },
      });
      setNotice(`Class cancelled directly (≥48h policy). ${res.releasedMinutes} min released to learner for rebooking.`);
      setReason('');
      onCloseComposer?.();
      await onUpdated();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitChangeRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!composerBooking) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const durationMs = (composerBooking.duration_minutes || 60) * 60_000;
      const startIso = new Date(proposedStartLocal).toISOString();
      const endIso = new Date(Date.parse(startIso) + durationMs).toISOString();
      await apiFetch(`/api/v1/bookings/${composerBooking.id}/change-requests`, {
        method: 'POST',
        json: {
          requestKind,
          proposedStartsAtUtc: requestKind === 'RESCHEDULE' ? startIso : undefined,
          proposedEndsAtUtc: requestKind === 'RESCHEDULE' ? endIso : undefined,
          reason: reason.trim(),
        },
      });
      setNotice('Schedule-change proposal sent. Original class stays active until both parties agree on the same proposal.');
      setReason('');
      onCloseComposer?.();
      await onUpdated();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function respond(reqRow: any, action: 'ACCEPT' | 'DECLINE' | 'COUNTER_PROPOSE' | 'MESSAGE') {
    const draft = replyDrafts[reqRow.id] ?? { msg: '', counterStart: '' };
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      let proposedStartsAtUtc: string | undefined;
      let proposedEndsAtUtc: string | undefined;
      if (action === 'COUNTER_PROPOSE') {
        if (!draft.counterStart) {
          setError('Choose a new proposed start time for your counter-proposal.');
          setBusy(false);
          return;
        }
        const durMs = (reqRow.duration_minutes || 60) * 60_000;
        proposedStartsAtUtc = new Date(draft.counterStart).toISOString();
        proposedEndsAtUtc = new Date(Date.parse(proposedStartsAtUtc) + durMs).toISOString();
      }
      const res = await apiFetch(`/api/v1/change-requests/${reqRow.id}/respond`, {
        method: 'POST',
        json: {
          action,
          proposalVersion: reqRow.proposal_version,
          message: draft.msg || undefined,
          proposedStartsAtUtc,
          proposedEndsAtUtc,
        },
      });
      setNotice(
        res.status === 'AGREED_AND_APPLIED'
          ? 'Both parties agreed on this proposal — change applied atomically!'
          : action === 'COUNTER_PROPOSE'
            ? `Counter-proposal v${res.proposalVersion} sent. Both parties must agree to the updated version.`
            : action === 'DECLINE'
              ? 'Proposal declined. Original booking remains active.'
              : 'Response recorded.'
      );
      setReplyDrafts((p) => ({ ...p, [reqRow.id]: { msg: '', counterStart: '' } }));
      await onUpdated();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {notice && <M3Alert tone="success">{notice}</M3Alert>}
      {error && <M3Alert tone="error">{error}</M3Alert>}

      {composerBooking && (
        <M3Card variant="elevated" accent="yellow" className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-m3-on-surface">
                {composerBooking.canCancelDirectly && role === 'TEACHER'
                  ? `Cancel (≥48h) or Reschedule: ${composerBooking.subject}`
                  : `Schedule Change Proposal (<48h Mutual Agreement): ${composerBooking.subject}`}
              </h3>
              <p className="text-xs text-m3-on-surface-variant">
                Scheduled: {composerBooking.viewerDisplay?.fullLabel ?? composerBooking.starts_at_utc}
                {composerBooking.cancelCutoffAtUtc
                  ? ` · 48h cutoff: ${new Date(composerBooking.cancelCutoffAtUtc).toLocaleString()}`
                  : ''}
              </p>
            </div>
            {onCloseComposer && (
              <M3Button type="button" size="sm" variant="text" tone="neutral" onClick={onCloseComposer}>
                Close
              </M3Button>
            )}
          </div>

          <label className="block text-sm">
            <span className="font-semibold">Reason (min 5 characters)</span>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why you need to cancel or move this class..."
              className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm"
            />
          </label>

          {role === 'TEACHER' && composerBooking.canCancelDirectly && (
            <div className="p-3.5 rounded-m3-lg bg-m3-error-container-soft/60 border border-m3-error/30 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-m3-on-surface">
                <strong>Direct Cancellation Eligible (≥ 48 hours notice):</strong> Cancels immediately, releases reserved credits to the student, and notifies student &amp; eligible guardians to rebook.
              </div>
              <M3Button type="button" size="sm" tone="red" disabled={busy || reason.trim().length < 5} onClick={submitDirectCancel}>
                <XCircle className="w-4 h-4" />
                Cancel Directly (≥48h)
              </M3Button>
            </div>
          )}

          <form onSubmit={submitChangeRequest} className="space-y-3 pt-2 border-t border-m3-outline-variant/60">
            <div className="flex flex-wrap gap-3 items-end">
              <label className="text-xs font-semibold block">
                Proposal Type
                <select
                  value={requestKind}
                  onChange={(e) => setRequestKind(e.target.value as 'RESCHEDULE' | 'CANCEL')}
                  className="mt-1 block rounded-m3-md border border-m3-outline-variant bg-white px-3 py-2 text-sm"
                >
                  <option value="RESCHEDULE">Propose New Time</option>
                  <option value="CANCEL">Request Mutual Cancellation</option>
                </select>
              </label>
              {requestKind === 'RESCHEDULE' && (
                <label className="text-xs font-semibold block flex-1 min-w-[210px]">
                  Proposed New Start (your local time)
                  <input
                    type="datetime-local"
                    value={proposedStartLocal}
                    onChange={(e) => setProposedStartLocal(e.target.value)}
                    className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-white px-3 py-2 text-sm"
                  />
                </label>
              )}
              <M3Button type="submit" tone="blue" disabled={busy || reason.trim().length < 5}>
                <Send className="w-4 h-4" />
                Send Proposal
              </M3Button>
            </div>
          </form>
        </M3Card>
      )}

      {requests.length === 0 ? (
        <M3Card variant="filled" className="p-6 text-center text-sm text-m3-on-surface-variant">
          No schedule-change conversations yet.
        </M3Card>
      ) : (
        <div className="space-y-4">
          {requests.map((r) => {
            const draft = replyDrafts[r.id] ?? { msg: '', counterStart: '' };
            const teacherAgreed = r.teacher_agreed_version === r.proposal_version;
            const studentAgreed = r.student_agreed_version === r.proposal_version;
            const myAgreed = role === 'TEACHER' ? teacherAgreed : studentAgreed;

            return (
              <M3Card key={r.id} variant="elevated" accent={r.status === 'OPEN' ? 'yellow' : r.status === 'AGREED_AND_APPLIED' ? 'green' : 'red'} className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap gap-1.5 items-center">
                      <CalendarClock className="w-4 h-4 text-m3-primary" />
                      <h3 className="font-bold text-m3-on-surface">{r.subject} · {r.request_kind} (v{r.proposal_version})</h3>
                      <M3Chip tone={r.status === 'AGREED_AND_APPLIED' ? 'green' : r.status === 'OPEN' ? 'yellow' : 'red'}>
                        {r.status}
                      </M3Chip>
                    </div>
                    <p className="text-xs text-m3-on-surface-variant mt-1">
                      Original Class: <strong>{r.originalDisplay?.fullLabel}</strong>
                      {r.proposedDisplay ? (
                        <> → Proposed: <strong className="text-m3-primary">{r.proposedDisplay.fullLabel}</strong></>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    <M3Chip tone={teacherAgreed ? 'green' : 'neutral'}>
                      Teacher {teacherAgreed ? `Agreed v${r.proposal_version}` : 'Pending'}
                    </M3Chip>
                    <M3Chip tone={studentAgreed ? 'green' : 'neutral'}>
                      Student {studentAgreed ? `Agreed v${r.proposal_version}` : 'Pending'}
                    </M3Chip>
                  </div>
                </div>

                {/* Conversation Thread */}
                <div className="space-y-1.5 bg-m3-surface-low rounded-m3-lg p-3 border border-m3-outline-variant/60">
                  {(r.messages ?? []).map((m: any) => (
                    <div key={m.id} className="text-xs flex flex-wrap gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5 text-m3-primary shrink-0 mt-0.5" />
                      <span className="font-bold">{m.sender_name} ({m.sender_role}):</span>
                      <span>{m.message_text}</span>
                      <span className="text-m3-outline ml-auto">v{m.proposal_version}</span>
                    </div>
                  ))}
                </div>

                {r.status === 'OPEN' && (
                  <div className="space-y-2 pt-2 border-t border-m3-outline-variant/60">
                    <div className="flex flex-wrap gap-2">
                      <input
                        placeholder="Add message or note..."
                        value={draft.msg}
                        onChange={(e) => setReplyDrafts((p) => ({ ...p, [r.id]: { ...draft, msg: e.target.value } }))}
                        className="flex-1 min-w-[180px] rounded-m3-md border border-m3-outline-variant bg-white px-3 py-1.5 text-xs"
                      />
                      <input
                        type="datetime-local"
                        value={draft.counterStart}
                        onChange={(e) => setReplyDrafts((p) => ({ ...p, [r.id]: { ...draft, counterStart: e.target.value } }))}
                        className="rounded-m3-md border border-m3-outline-variant bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {!myAgreed && (
                        <M3Button type="button" size="sm" tone="green" disabled={busy} onClick={() => respond(r, 'ACCEPT')}>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Accept v{r.proposal_version}
                        </M3Button>
                      )}
                      <M3Button type="button" size="sm" tone="blue" variant="tonal" disabled={busy} onClick={() => respond(r, 'COUNTER_PROPOSE')}>
                        Counter-Propose Time
                      </M3Button>
                      <M3Button type="button" size="sm" tone="red" variant="text" disabled={busy} onClick={() => respond(r, 'DECLINE')}>
                        Decline (Keep Original)
                      </M3Button>
                    </div>
                  </div>
                )}
              </M3Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
