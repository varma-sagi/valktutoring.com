'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Bell,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Download,
  MessageSquare,
  Paperclip,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import { API_BASE_URL, apiFetch } from '@/lib/api';
import { useViewerTimeZone } from '@/lib/timezone-context';
import { COMMON_TIME_ZONES, formatTimeZoneLabel, type AssignmentAttachment, type AuthUser } from '@tutoring/shared';
import {
  M3Alert,
  M3Button,
  M3Card,
  M3Chip,
  M3EmptyState,
} from '@/components/m3/M3Primitives';
import { UpcomingLessonCard } from '@/components/m3/DomainCards';
import { TeacherCalendarView } from '@/components/TeacherCalendarView';
import { ScheduleChangePanel } from '@/components/ScheduleChangePanel';

const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export default function TeacherPortalPage() {
  const { viewerTz } = useViewerTimeZone();
  const [teacherUser, setTeacherUser] = useState<AuthUser | null>(null);
  const [availability, setAvailability] = useState<{ rules: any[]; exceptions: any[] }>({ rules: [], exceptions: [] });
  const [bookings, setBookings] = useState<any[]>([]);
  const [calendarData, setCalendarData] = useState<{ summary?: any; events: any[] }>({ events: [] });
  const [changeRequests, setChangeRequests] = useState<any[]>([]);
  const [changeComposerBooking, setChangeComposerBooking] = useState<any | null>(null);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<'classes' | 'calendar' | 'changes' | 'availability' | 'homework'>('classes');
  const [classFilter, setClassFilter] = useState<'ALL' | 'ACTIVE' | 'ENDED' | 'COMPLETED' | 'OTHER'>('ALL');
  const [pendingConfirm, setPendingConfirm] = useState<{
    kind: 'COMPLETED' | 'NO_SHOW_LEARNER' | 'REVERT' | 'REOPEN';
    booking: any;
  } | null>(null);
  const [busyConfirm, setBusyConfirm] = useState(false);
  const [ruleForm, setRuleForm] = useState({
    dayOfWeek: 2,
    startLocalTime: '17:00',
    endLocalTime: '20:00',
    ianaTimeZone: 'Asia/Kolkata',
    slotDurationMinutes: 60,
    bufferMinutes: 15,
  });
  const [exceptionForm, setExceptionForm] = useState({
    kind: 'BLOCK' as 'BLOCK' | 'ONE_OFF_OPEN',
    startsAtLocal: new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 16),
    endsAtLocal: new Date(Date.now() + 2 * 86400_000 + 2 * 3600_000).toISOString().slice(0, 16),
    reason: '',
  });
  const [hwForm, setHwForm] = useState({
    learnerId: '',
    bookingId: '',
    title: '',
    instructions: '',
    dueAtLocal: new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 16),
    allowResubmission: true,
    attachments: [] as AssignmentAttachment[],
  });
  const [feedbackDrafts, setFeedbackDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const uniqueLearners = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const b of bookings) {
      if (b.learner_user_id && !map.has(b.learner_user_id)) {
        map.set(b.learner_user_id, { id: b.learner_user_id, name: b.learner_name || 'Student' });
      }
    }
    return Array.from(map.values());
  }, [bookings]);

  async function load(tzOverride?: string) {
    try {
      const auth = await apiFetch<{ user: AuthUser }>('/api/v1/auth/me');
      setTeacherUser(auth.user);
      const tz = tzOverride || viewerTz || auth.user.ianaTimeZone || 'UTC';
      setRuleForm((prev) => ({ ...prev, ianaTimeZone: auth.user.ianaTimeZone || tz }));

      // Handle secure reminder confirmation link (?confirmToken=...)
      if (typeof window !== 'undefined') {
        const sp = new URLSearchParams(window.location.search);
        const tok = sp.get('confirmToken');
        if (tok) {
          try {
            await apiFetch('/api/v1/reminders/confirm', { method: 'POST', json: { token: tok, status: 'CONFIRMED' } });
            setNotice('Attendance confirmed via reminder link.');
            sp.delete('confirmToken');
            window.history.replaceState({}, '', `${window.location.pathname}${sp.toString() ? `?${sp}` : ''}`);
          } catch {
            // ignore stale token
          }
        }
      }

      const [avail, bRes, hwRes, calRes, crRes] = await Promise.all([
        apiFetch('/api/v1/teacher/availability'),
        apiFetch(`/api/v1/bookings?viewerTimeZone=${encodeURIComponent(tz)}`),
        apiFetch(`/api/v1/assignments?viewerTimeZone=${encodeURIComponent(tz)}`),
        apiFetch(`/api/v1/teacher/calendar?viewerTimeZone=${encodeURIComponent(tz)}`).catch(() => ({ events: [] })),
        apiFetch(`/api/v1/change-requests?viewerTimeZone=${encodeURIComponent(tz)}`).catch(() => ({ changeRequests: [] })),
      ]);
      setAvailability(avail);
      setBookings(bRes.bookings);
      setAssignments(hwRes.assignments ?? []);
      setCalendarData(calRes);
      setChangeRequests(crRes.changeRequests ?? []);
      if (!hwForm.learnerId && bRes.bookings[0]?.learner_user_id) {
        setHwForm((prev) => ({
          ...prev,
          learnerId: bRes.bookings[0].learner_user_id,
          bookingId: bRes.bookings[0].id,
        }));
      }
      if (typeof window !== 'undefined') {
        const sp = new URLSearchParams(window.location.search);
        if (sp.get('tab') === 'homework') setActiveTab('homework');
        else if (sp.get('tab') === 'availability') setActiveTab('availability');
        else if (sp.get('tab') === 'calendar') setActiveTab('calendar');
        else if (sp.get('tab') === 'changes') setActiveTab('changes');
      }
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    load(viewerTz);
  }, [viewerTz]);

  async function confirmAttendance(bookingId: string, status: 'CONFIRMED' | 'UNABLE_TO_ATTEND') {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/v1/bookings/${bookingId}/teacher-confirm`, {
        method: 'POST',
        json: { status },
      });
      setNotice(
        status === 'CONFIRMED'
          ? 'Attendance confirmed! Class Operations has been updated.'
          : 'Marked Unable to Attend — escalated immediately to Class Operations.'
      );
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function addRule(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/v1/teacher/availability/rules', {
        method: 'POST',
        json: ruleForm,
      });
      setNotice('Recurring availability rule added in your IANA time zone.');
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function addException(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiFetch('/api/v1/teacher/availability/exceptions', {
        method: 'POST',
        json: {
          kind: exceptionForm.kind,
          startsAtUtc: new Date(exceptionForm.startsAtLocal).toISOString(),
          endsAtUtc: new Date(exceptionForm.endsAtLocal).toISOString(),
          reason: exceptionForm.reason.trim() || undefined,
        },
      });
      setNotice(
        exceptionForm.kind === 'BLOCK'
          ? `Time-off block added.${res.conflictedBookingIdsRoutedToOps?.length ? ` ${res.conflictedBookingIdsRoutedToOps.length} overlapping booking(s) flagged for Ops.` : ''}`
          : 'One-off extra open slot added to your bookable calendar.'
      );
      setExceptionForm((prev) => ({ ...prev, reason: '' }));
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function executeConfirmedAction() {
    if (!pendingConfirm) return;
    setBusyConfirm(true);
    setError(null);
    setNotice(null);
    const { kind, booking } = pendingConfirm;
    try {
      if (kind === 'COMPLETED' || kind === 'NO_SHOW_LEARNER') {
        const res = await apiFetch(`/api/v1/bookings/${booking.id}/outcome`, {
          method: 'POST',
          json: { outcome: kind },
        });
        setNotice(`Marked ${booking.subject} as ${kind.replace(/_/g, ' ')}. ${res.ledgerPlan.explanation}`);
      } else if (kind === 'REOPEN') {
        await apiFetch(`/api/v1/sessions/${booking.id}/reopen`, { method: 'POST', json: {} });
        setNotice(`Reopened live classroom for ${booking.subject}. Both you and ${booking.learner_name} can rejoin now.`);
      } else if (kind === 'REVERT') {
        const res = await apiFetch(`/api/v1/bookings/${booking.id}/revert`, {
          method: 'POST',
          json: { reason: 'Reverted from Teacher Portal after accidental status change' },
        });
        setNotice(
          `Reverted ${booking.subject} from ${res.previousStatus.replace(/_/g, ' ')} back to Active/Confirmed. Reserved hours restored and classroom reopened.`
        );
      }
      setPendingConfirm(null);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyConfirm(false);
    }
  }

  async function attachTeacherFile(file: File | null) {
    if (!file) return;
    setError(null);
    try {
      const b64 = await fileToBase64(file);
      const uploaded = await apiFetch<AssignmentAttachment>('/api/v1/assignments/attachments/upload', {
        method: 'POST',
        json: {
          fileName: file.name,
          mimeType: file.type || 'application/pdf',
          contentBase64: b64,
        },
      });
      setHwForm((prev) => ({ ...prev, attachments: [...prev.attachments, uploaded] }));
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function createAssignment(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!hwForm.learnerId) {
      setError('Select a booked learner to assign homework.');
      return;
    }
    try {
      await apiFetch('/api/v1/assignments', {
        method: 'POST',
        json: {
          learnerId: hwForm.learnerId,
          bookingId: hwForm.bookingId || undefined,
          title: hwForm.title.trim(),
          instructions: hwForm.instructions.trim(),
          dueAtUtc: new Date(hwForm.dueAtLocal).toISOString(),
          allowResubmission: hwForm.allowResubmission,
          attachments: hwForm.attachments,
        },
      });
      setNotice('Homework assignment posted and notifications sent to student and linked guardian.');
      setHwForm((prev) => ({ ...prev, title: '', instructions: '', attachments: [] }));
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function reviewSubmission(assignmentId: string, outcome: 'REVIEWED' | 'NEEDS_REVISION') {
    setError(null);
    const fb = feedbackDrafts[assignmentId]?.trim();
    if (!fb || fb.length < 2) {
      setError('Please enter written feedback before approving or returning for revision.');
      return;
    }
    try {
      await apiFetch(`/api/v1/assignments/${assignmentId}/review`, {
        method: 'POST',
        json: { outcome, feedback: fb },
      });
      setNotice(
        outcome === 'REVIEWED'
          ? 'Homework marked Reviewed. Student and guardian have been notified.'
          : 'Homework returned for revision with your feedback.'
      );
      setFeedbackDrafts((prev) => ({ ...prev, [assignmentId]: '' }));
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function openPrivateAttachment(assignmentId: string, storageKey: string) {
    const meta = await apiFetch(
      `/api/v1/assignments/${assignmentId}/attachments/url?storageKey=${encodeURIComponent(storageKey)}`
    );
    const fullUrl = meta.url.startsWith('http') ? meta.url : `${API_BASE_URL}${meta.url}`;
    const resp = await fetch(fullUrl, { credentials: 'include' });
    if (!resp.ok) return;
    const blob = await resp.blob();
    window.open(URL.createObjectURL(blob), '_blank', 'noopener,noreferrer');
  }

  const submittedQueueCount = assignments.filter((a) => a.status === 'SUBMITTED').length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 space-y-6">
      <M3Card variant="elevated" accent="green" className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <M3Chip tone="green">Approved Active Educator</M3Chip>
              {teacherUser && (
                <M3Chip tone="blue">Display Zone: {formatTimeZoneLabel(viewerTz || teacherUser.ianaTimeZone)}</M3Chip>
              )}
            </div>
            <h1 className="mt-2 text-2xl sm:text-3xl font-bold text-m3-on-surface">Teacher Workspace</h1>
            <p className="text-sm text-m3-on-surface-variant mt-1">
              Today&apos;s classes, attendance confirmations, Day/Week/Month calendar, 48h schedule changes, availability, and homework review.
            </p>
          </div>
          {calendarData.summary?.nextClass && (
            <div className="p-3.5 rounded-m3-lg bg-m3-primary-container-soft/70 border border-m3-primary-container space-y-1.5 min-w-[240px]">
              <div className="text-[11px] font-bold uppercase text-m3-on-primary-container">Next Up</div>
              <div className="text-sm font-bold text-m3-on-surface">{calendarData.summary.nextClass.title}</div>
              <div className="text-xs text-m3-on-surface-variant">{calendarData.summary.nextClass.viewerDisplay?.fullLabel}</div>
              {calendarData.summary.nextClass.canJoinLive && (
                <Link
                  href={`/classroom/${calendarData.summary.nextClass.bookingId}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-m3-primary text-white px-4 py-1.5 text-xs font-semibold"
                >
                  <Video className="w-3.5 h-3.5" /> Join Next Class
                </Link>
              )}
            </div>
          )}
        </div>

        {/* Today & Pending Action KPI Strip */}
        <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/60">
            <div className="text-[11px] font-semibold text-m3-on-surface-variant">Today&apos;s Classes</div>
            <div className="text-xl font-bold text-m3-primary">{calendarData.summary?.todayClassesCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/60">
            <div className="text-[11px] font-semibold text-m3-on-surface-variant">Pending Confirmations</div>
            <div className="text-xl font-bold text-m3-tertiary">{calendarData.summary?.pendingConfirmationsCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/60">
            <div className="text-[11px] font-semibold text-m3-on-surface-variant">Schedule Change Requests</div>
            <div className="text-xl font-bold text-m3-secondary">{calendarData.summary?.pendingChangeRequestsCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/60">
            <div className="text-[11px] font-semibold text-m3-on-surface-variant">Homework to Review</div>
            <div className="text-xl font-bold text-m3-on-surface">{submittedQueueCount}</div>
          </div>
        </div>
      </M3Card>

      {teacherUser && teacherUser.teacherLifecycleStatus && teacherUser.teacherLifecycleStatus !== 'ACTIVE' && (
        <M3Alert tone="warning">
          Your teacher account is currently in <strong>{teacherUser.teacherLifecycleStatus}</strong> status.{' '}
          <Link href={teacherUser.teacherLifecycleStatus === 'APPLICANT' ? '/applicant' : '/teacher/training'} className="underline font-bold">
            Open your onboarding portal
          </Link>
          .
        </M3Alert>
      )}

      {notice && <M3Alert tone="success">{notice}</M3Alert>}
      {error && <M3Alert tone="error">{error}</M3Alert>}

      <div
        role="tablist"
        aria-label="Teacher portal sections"
        className="flex flex-wrap items-center gap-1.5 bg-white p-1.5 rounded-2xl border border-m3-outline-variant/70 shadow-m3-1 w-fit max-w-full"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'classes'}
          onClick={() => setActiveTab('classes')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition ${
            activeTab === 'classes' ? 'bg-m3-primary text-white shadow-m3-1' : 'text-m3-on-surface-variant hover:bg-m3-surface-container'
          }`}
        >
          <Video className="w-4 h-4" aria-hidden="true" />
          Classes ({bookings.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'calendar'}
          onClick={() => setActiveTab('calendar')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition ${
            activeTab === 'calendar' ? 'bg-m3-primary text-white shadow-m3-1' : 'text-m3-on-surface-variant hover:bg-m3-surface-container'
          }`}
        >
          <Calendar className="w-4 h-4" aria-hidden="true" />
          Calendar
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'changes'}
          onClick={() => setActiveTab('changes')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition ${
            activeTab === 'changes' ? 'bg-m3-primary text-white shadow-m3-1' : 'text-m3-on-surface-variant hover:bg-m3-surface-container'
          }`}
        >
          <MessageSquare className="w-4 h-4" aria-hidden="true" />
          Schedule Changes ({changeRequests.filter((r) => r.status === 'OPEN').length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'availability'}
          onClick={() => setActiveTab('availability')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition ${
            activeTab === 'availability' ? 'bg-m3-primary text-white shadow-m3-1' : 'text-m3-on-surface-variant hover:bg-m3-surface-container'
          }`}
        >
          <CalendarClock className="w-4 h-4" aria-hidden="true" />
          Availability ({availability.rules.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'homework'}
          onClick={() => setActiveTab('homework')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition ${
            activeTab === 'homework' ? 'bg-m3-primary text-white shadow-m3-1' : 'text-m3-on-surface-variant hover:bg-m3-surface-container'
          }`}
        >
          <ClipboardList className="w-4 h-4" aria-hidden="true" />
          Homework ({assignments.length})
          {submittedQueueCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-m3-tertiary text-white text-[10px] font-bold">
              {submittedQueueCount} to review
            </span>
          )}
        </button>
      </div>

      {activeTab === 'calendar' && (
        <TeacherCalendarView events={calendarData.events ?? []} viewerTimeZone={viewerTz || teacherUser?.ianaTimeZone || 'UTC'} />
      )}

      {activeTab === 'changes' && (
        <ScheduleChangePanel
          role="TEACHER"
          requests={changeRequests}
          composerBooking={changeComposerBooking}
          onCloseComposer={() => setChangeComposerBooking(null)}
          onUpdated={() => load()}
        />
      )}

      {activeTab === 'classes' && (() => {
        const activeJoinable = bookings
          .filter((b) => b.status === 'CONFIRMED' && !b.endedForEveryoneAt && !b.ended_for_everyone_at)
          .sort((a, b) => Number(Boolean(b.sessionStarted)) - Number(Boolean(a.sessionStarted)));
        const sessionEnded = bookings.filter(
          (b) => b.status === 'CONFIRMED' && Boolean(b.endedForEveryoneAt || b.ended_for_everyone_at)
        );
        const completedList = bookings.filter((b) => b.status === 'COMPLETED');
        const otherList = bookings.filter((b) => b.status !== 'CONFIRMED' && b.status !== 'COMPLETED');

        const renderSection = (title: string, subtitle: string, items: any[]) => {
          if (items.length === 0) return null;
          return (
            <div className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-m3-outline-variant/60 pb-1.5">
                <h3 className="text-sm font-bold text-m3-on-surface">
                  {title} ({items.length})
                </h3>
                <span className="text-xs text-m3-on-surface-variant">{subtitle}</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {items.map((b) => (
                  <UpcomingLessonCard
                    key={b.id}
                    booking={b}
                    roleView="TEACHER"
                    onMarkOutcome={(outcome) => setPendingConfirm({ kind: outcome, booking: b })}
                    onReopenSession={() => setPendingConfirm({ kind: 'REOPEN', booking: b })}
                    onRevertOutcome={() => setPendingConfirm({ kind: 'REVERT', booking: b })}
                    onConfirmAttendance={(st) => confirmAttendance(b.id, st)}
                    onRequestChange={() => {
                      setChangeComposerBooking(b);
                      setActiveTab('changes');
                    }}
                  />
                ))}
              </div>
            </div>
          );
        };

        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5 text-xs">
                {(
                  [
                    ['ALL', `All (${bookings.length})`],
                    ['ACTIVE', `Active & Joinable (${activeJoinable.length})`],
                    ['ENDED', `Session Ended (${sessionEnded.length})`],
                    ['COMPLETED', `Completed (${completedList.length})`],
                    ['OTHER', `No-Show / Cancelled (${otherList.length})`],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setClassFilter(k)}
                    className={`px-3.5 py-1.5 rounded-full font-semibold border transition ${
                      classFilter === k
                        ? 'bg-m3-primary text-white border-m3-primary shadow-m3-1'
                        : 'bg-white text-m3-on-surface-variant border-m3-outline-variant hover:border-m3-primary'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <M3Button type="button" variant="tonal" tone="blue" size="sm" onClick={() => setActiveTab('availability')}>
                <CalendarClock className="w-4 h-4" aria-hidden="true" />
                My Availability ({availability.rules.length})
              </M3Button>
            </div>

            {bookings.length === 0 ? (
              <M3EmptyState
                title="No assigned classes yet"
                description="Once learners book one of your open slots, your upcoming sessions will appear here."
              />
            ) : (
              <div className="space-y-7">
                {(classFilter === 'ALL' || classFilter === 'ACTIVE') &&
                  renderSection(
                    'Active & Joinable Classes',
                    'In-progress sessions (rejoinable after Exit Session) and scheduled upcoming classes.',
                    activeJoinable
                  )}
                {(classFilter === 'ALL' || classFilter === 'ENDED') &&
                  renderSection(
                    'Session Ended — Needs Outcome or Reopen',
                    'Live room was closed via End Session. Mark Completed, No-Show, or Reopen if ended by mistake.',
                    sessionEnded
                  )}
                {(classFilter === 'ALL' || classFilter === 'COMPLETED') &&
                  renderSection(
                    'Completed Past Classes',
                    'Finished lessons with Lesson Recap, recordings, and whiteboards.',
                    completedList
                  )}
                {(classFilter === 'ALL' || classFilter === 'OTHER') &&
                  renderSection(
                    'No-Show & Cancelled',
                    'Accidentally marked No-Show? Use Revert to Active on any card to reopen it.',
                    otherList
                  )}
                {((classFilter === 'ACTIVE' && activeJoinable.length === 0) ||
                  (classFilter === 'ENDED' && sessionEnded.length === 0) ||
                  (classFilter === 'COMPLETED' && completedList.length === 0) ||
                  (classFilter === 'OTHER' && otherList.length === 0)) && (
                  <M3EmptyState
                    title="No classes in this category"
                    description="Switch to All or another status tab above to view your other sessions."
                  />
                )}
              </div>
            )}

            {/* Confirmation Dialog for Mark Completed / No-Show / Reopen / Revert */}
            {pendingConfirm && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Confirm class status change"
                className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
              >
                <div className="bg-white rounded-m3-xl shadow-m3-3 border border-m3-outline-variant max-w-md w-full p-6 space-y-4">
                  <h3 className="text-base font-bold text-m3-on-surface">
                    {pendingConfirm.kind === 'COMPLETED'
                      ? `Mark "${pendingConfirm.booking.subject}" as Completed?`
                      : pendingConfirm.kind === 'NO_SHOW_LEARNER'
                        ? `Mark "${pendingConfirm.booking.learner_name}" as No-Show?`
                        : pendingConfirm.kind === 'REOPEN'
                          ? `Reopen live classroom for "${pendingConfirm.booking.subject}"?`
                          : `Revert "${pendingConfirm.booking.subject}" back to Active?`}
                  </h3>
                  <p className="text-xs text-m3-on-surface-variant leading-relaxed">
                    {pendingConfirm.kind === 'COMPLETED'
                      ? `This finalizes the session with ${pendingConfirm.booking.learner_name}, consumes the reserved tutoring hours, and accrues your teacher compensation. You can still revert this later if clicked by mistake.`
                      : pendingConfirm.kind === 'NO_SHOW_LEARNER'
                        ? `This closes the class and records a Student No-Show for ${pendingConfirm.booking.learner_name} under the platform no-show policy. If clicked by mistake, you can click "Revert to Active" afterwards.`
                        : pendingConfirm.kind === 'REOPEN'
                          ? `This reopens the ended live room so both you and ${pendingConfirm.booking.learner_name} can immediately click Rejoin Class.`
                          : `This reverts the booking from ${String(pendingConfirm.booking.status).replace(/_/g, ' ')} back to Confirmed, restores the student's reserved hours balance, removes any unpaid accrual, and reopens the classroom so you can join again.`}
                  </p>
                  <div className="flex justify-end gap-2 pt-1">
                    <M3Button
                      type="button"
                      variant="outlined"
                      tone="neutral"
                      size="sm"
                      disabled={busyConfirm}
                      onClick={() => setPendingConfirm(null)}
                    >
                      Cancel
                    </M3Button>
                    <M3Button
                      type="button"
                      tone={
                        pendingConfirm.kind === 'NO_SHOW_LEARNER'
                          ? 'red'
                          : pendingConfirm.kind === 'COMPLETED'
                            ? 'green'
                            : 'blue'
                      }
                      size="sm"
                      disabled={busyConfirm}
                      onClick={executeConfirmedAction}
                    >
                      {busyConfirm
                        ? 'Updating...'
                        : pendingConfirm.kind === 'COMPLETED'
                          ? 'Confirm Completed'
                          : pendingConfirm.kind === 'NO_SHOW_LEARNER'
                            ? 'Confirm No-Show'
                            : pendingConfirm.kind === 'REOPEN'
                              ? 'Reopen Live Class'
                              : 'Confirm Revert to Active'}
                    </M3Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {activeTab === 'availability' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-6">
            <M3Card variant="elevated" accent="blue" className="p-6 space-y-5">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-5 h-5 text-m3-primary" aria-hidden="true" />
                <h2 className="text-lg font-bold text-m3-on-surface">Weekly Recurring Availability</h2>
              </div>

              <ul className="space-y-2.5 text-xs">
                {availability.rules.length === 0 ? (
                  <li className="p-3 rounded-m3-md bg-m3-surface-low text-m3-on-surface-variant">
                    No weekly availability windows yet. Add your teaching hours below so students can book slots.
                  </li>
                ) : (
                  availability.rules.map((r) => (
                    <li
                      key={r.id}
                      className="flex items-center justify-between gap-2 p-3 rounded-m3-md bg-m3-surface-low border border-m3-outline-variant/70"
                    >
                      <div>
                        <div className="font-bold text-m3-on-surface">
                          {DAYS[r.day_of_week]} · {r.start_local_time}–{r.end_local_time}
                        </div>
                        <div className="text-m3-on-surface-variant">
                          {formatTimeZoneLabel(r.iana_time_zone)} · {r.slot_duration_minutes}m + {r.buffer_minutes}m buffer
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label="Remove availability window"
                        onClick={async () => {
                          await apiFetch(`/api/v1/teacher/availability/rules/${r.id}`, { method: 'DELETE' });
                          await load();
                        }}
                        className="p-2 rounded-full text-m3-error hover:bg-m3-error-container-soft transition"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </li>
                  ))
                )}
              </ul>

              <form onSubmit={addRule} className="pt-4 border-t border-m3-outline-variant/60 grid grid-cols-2 gap-3 text-xs">
                <select
                  value={ruleForm.dayOfWeek}
                  onChange={(e) => setRuleForm({ ...ruleForm, dayOfWeek: Number(e.target.value) })}
                  className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                >
                  {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                    <option key={d} value={d}>{DAYS[d]}</option>
                  ))}
                </select>
                <select
                  value={ruleForm.ianaTimeZone}
                  onChange={(e) => setRuleForm({ ...ruleForm, ianaTimeZone: e.target.value })}
                  className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                >
                  {COMMON_TIME_ZONES.map((z) => (
                    <option key={z.iana} value={z.iana}>{formatTimeZoneLabel(z.iana)}</option>
                  ))}
                </select>
                <input
                  type="time"
                  value={ruleForm.startLocalTime}
                  onChange={(e) => setRuleForm({ ...ruleForm, startLocalTime: e.target.value })}
                  className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                />
                <input
                  type="time"
                  value={ruleForm.endLocalTime}
                  onChange={(e) => setRuleForm({ ...ruleForm, endLocalTime: e.target.value })}
                  className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                />
                <div className="col-span-2">
                  <M3Button type="submit" tone="blue" fullWidth>
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    Add Recurring Window
                  </M3Button>
                </div>
              </form>
            </M3Card>
          </section>

          <section className="lg:col-span-6">
            <M3Card variant="elevated" accent="yellow" className="p-6 space-y-5">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-5 h-5 text-m3-tertiary" aria-hidden="true" />
                <h2 className="text-lg font-bold text-m3-on-surface">One-Off Date Blocks &amp; Extra Openings</h2>
              </div>

              <ul className="space-y-2.5 text-xs">
                {availability.exceptions.length === 0 ? (
                  <li className="p-3 rounded-m3-md bg-m3-surface-low text-m3-on-surface-variant">
                    No one-off blocks or extra openings scheduled.
                  </li>
                ) : (
                  availability.exceptions.map((ex) => (
                    <li
                      key={ex.id}
                      className="flex items-center justify-between gap-2 p-3 rounded-m3-md bg-m3-surface-low border border-m3-outline-variant/70"
                    >
                      <div>
                        <div className="flex items-center gap-1.5">
                          <M3Chip tone={ex.kind === 'BLOCK' ? 'red' : 'green'}>
                            {ex.kind === 'BLOCK' ? 'Time Off Block' : 'Extra Opening'}
                          </M3Chip>
                          {ex.reason && <span className="font-semibold text-m3-on-surface">{ex.reason}</span>}
                        </div>
                        <div className="text-m3-on-surface-variant mt-1">
                          {new Date(ex.starts_at_utc).toLocaleString()} → {new Date(ex.ends_at_utc).toLocaleString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label="Remove schedule exception"
                        onClick={async () => {
                          await apiFetch(`/api/v1/teacher/availability/exceptions/${ex.id}`, { method: 'DELETE' });
                          await load();
                        }}
                        className="p-2 rounded-full text-m3-error hover:bg-m3-error-container-soft transition"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </li>
                  ))
                )}
              </ul>

              <form onSubmit={addException} className="pt-4 border-t border-m3-outline-variant/60 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="block">
                    <span className="font-semibold text-m3-on-surface">Type</span>
                    <select
                      value={exceptionForm.kind}
                      onChange={(e) => setExceptionForm({ ...exceptionForm, kind: e.target.value as 'BLOCK' | 'ONE_OFF_OPEN' })}
                      className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                    >
                      <option value="BLOCK">Block Time Off (Holiday / Unavailable)</option>
                      <option value="ONE_OFF_OPEN">Add One-Off Extra Open Slot</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-semibold text-m3-on-surface">Reason / Note (optional)</span>
                    <input
                      type="text"
                      placeholder="e.g. Exam prep extra slot / Travel"
                      value={exceptionForm.reason}
                      onChange={(e) => setExceptionForm({ ...exceptionForm, reason: e.target.value })}
                      className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="block">
                    <span className="font-semibold text-m3-on-surface">Start</span>
                    <input
                      type="datetime-local"
                      required
                      value={exceptionForm.startsAtLocal}
                      onChange={(e) => setExceptionForm({ ...exceptionForm, startsAtLocal: e.target.value })}
                      className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                    />
                  </label>
                  <label className="block">
                    <span className="font-semibold text-m3-on-surface">End</span>
                    <input
                      type="datetime-local"
                      required
                      value={exceptionForm.endsAtLocal}
                      onChange={(e) => setExceptionForm({ ...exceptionForm, endsAtLocal: e.target.value })}
                      className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                    />
                  </label>
                </div>
                <M3Button type="submit" tone={exceptionForm.kind === 'BLOCK' ? 'yellow' : 'green'} fullWidth>
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  {exceptionForm.kind === 'BLOCK' ? 'Add Time-Off Block' : 'Add Extra Open Slot'}
                </M3Button>
              </form>
            </M3Card>
          </section>
        </div>
      )}

      {activeTab === 'homework' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Create Homework Form */}
          <section className="lg:col-span-5">
            <M3Card variant="elevated" accent="blue" className="p-6 space-y-4">
              <h2 className="text-lg font-bold text-m3-on-surface">Create Homework Assignment</h2>
              <form onSubmit={createAssignment} className="space-y-3 text-xs">
                <label className="block">
                  <span className="font-semibold text-m3-on-surface">Student</span>
                  <select
                    required
                    value={hwForm.learnerId}
                    onChange={(e) => setHwForm({ ...hwForm, learnerId: e.target.value })}
                    className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                  >
                    <option value="">Select booked learner...</option>
                    {uniqueLearners.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="font-semibold text-m3-on-surface">Link to Lesson (optional)</span>
                  <select
                    value={hwForm.bookingId}
                    onChange={(e) => setHwForm({ ...hwForm, bookingId: e.target.value })}
                    className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                  >
                    <option value="">Standalone assignment</option>
                    {bookings
                      .filter((b) => !hwForm.learnerId || b.learner_user_id === hwForm.learnerId)
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.subject} — {b.viewerDisplay?.localDate ?? b.starts_at_utc}
                        </option>
                      ))}
                  </select>
                </label>

                <input
                  required
                  value={hwForm.title}
                  onChange={(e) => setHwForm({ ...hwForm, title: e.target.value })}
                  placeholder="Assignment title..."
                  className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                />

                <textarea
                  required
                  rows={4}
                  value={hwForm.instructions}
                  onChange={(e) => setHwForm({ ...hwForm, instructions: e.target.value })}
                  placeholder="Instructions, problems, and grading criteria..."
                  className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                />

                <label className="block">
                  <span className="font-semibold text-m3-on-surface">Due Date &amp; Time</span>
                  <input
                    type="datetime-local"
                    required
                    value={hwForm.dueAtLocal}
                    onChange={(e) => setHwForm({ ...hwForm, dueAtLocal: e.target.value })}
                    className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                  />
                </label>

                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={hwForm.allowResubmission}
                    onChange={(e) => setHwForm({ ...hwForm, allowResubmission: e.target.checked })}
                    className="accent-m3-primary"
                  />
                  <span>Allow student resubmission</span>
                </label>

                {hwForm.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {hwForm.attachments.map((att) => (
                      <M3Chip key={att.storageKey} tone="blue">
                        <Paperclip className="w-3 h-3" /> {att.fileName}
                      </M3Chip>
                    ))}
                  </div>
                )}

                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-m3-outline-variant bg-white hover:bg-m3-surface-container font-semibold cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-m3-primary" aria-hidden="true" />
                  <span>Attach Private Worksheet (PDF / Image)</span>
                  <input
                    type="file"
                    accept=".pdf,.docx,image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => attachTeacherFile(e.target.files?.[0] ?? null)}
                  />
                </label>

                <M3Button type="submit" tone="blue" fullWidth>
                  Assign Homework
                </M3Button>
              </form>
            </M3Card>
          </section>

          {/* Teacher Review Queue */}
          <section className="lg:col-span-7 space-y-4">
            <h2 className="text-lg font-bold text-m3-on-surface">Review Queue &amp; Assigned Work ({assignments.length})</h2>
            {assignments.length === 0 ? (
              <M3EmptyState
                title="No homework assigned yet"
                description="Assign practice problems from here or directly inside the live classroom."
              />
            ) : (
              assignments.map((a) => (
                <M3Card
                  key={a.id}
                  variant="elevated"
                  accent={a.status === 'SUBMITTED' ? 'yellow' : a.status === 'REVIEWED' ? 'green' : 'blue'}
                  className="p-5 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-m3-on-surface">{a.title}</h3>
                      <div className="text-m3-on-surface-variant mt-0.5">
                        Student: <strong>{a.learnerName}</strong> · Due: {a.dueDisplay?.fullLabel ?? a.dueAtUtc}
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      <M3Chip
                        tone={
                          a.status === 'REVIEWED'
                            ? 'green'
                            : a.status === 'SUBMITTED'
                              ? 'yellow'
                              : a.status === 'NEEDS_REVISION'
                                ? 'red'
                                : 'blue'
                        }
                      >
                        {a.status}
                      </M3Chip>
                      {a.isOverdue && <M3Chip tone="red">Overdue</M3Chip>}
                    </div>
                  </div>

                  <p className="text-m3-on-surface-variant">{a.instructions}</p>

                  {(a.submissions ?? []).length === 0 ? (
                    <div className="p-3 rounded-m3-md bg-m3-surface-low text-m3-on-surface-variant italic">
                      Awaiting student submission (any unsubmitted student drafts remain private to the student).
                    </div>
                  ) : (
                    <div className="space-y-2.5 pt-2 border-t border-m3-outline-variant/60">
                      {a.submissions.map((sub: any) => (
                        <div key={sub.id} className="p-3 rounded-m3-md bg-m3-surface-low border border-m3-outline-variant/70 space-y-1.5">
                          <div className="font-bold text-m3-on-surface">
                            Submission v{sub.version} · {new Date(sub.submitted_at).toLocaleString()}
                          </div>
                          {sub.response_text && <p className="text-m3-on-surface">{sub.response_text}</p>}
                          {Array.isArray(sub.attachments_json) && sub.attachments_json.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {sub.attachments_json.map((att: AssignmentAttachment) => (
                                <button
                                  key={att.storageKey}
                                  type="button"
                                  onClick={() => openPrivateAttachment(a.id, att.storageKey)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-m3-outline-variant font-semibold"
                                >
                                  <Download className="w-3 h-3 text-m3-primary" /> {att.fileName}
                                </button>
                              ))}
                            </div>
                          )}
                          {sub.teacher_feedback && (
                            <div className="p-2 rounded bg-white border border-m3-secondary-container">
                              <strong className="text-m3-secondary">Feedback ({sub.outcome}):</strong> {sub.teacher_feedback}
                            </div>
                          )}
                        </div>
                      ))}

                      <div className="space-y-2 pt-1">
                        <textarea
                          rows={2}
                          value={feedbackDrafts[a.id] ?? ''}
                          onChange={(e) => setFeedbackDrafts({ ...feedbackDrafts, [a.id]: e.target.value })}
                          placeholder="Write feedback for the student (shared with student and linked guardian)..."
                          className="w-full rounded-m3-md border border-m3-outline-variant bg-white px-3 py-2"
                        />
                        <div className="flex flex-wrap gap-2">
                          <M3Button type="button" tone="green" size="sm" onClick={() => reviewSubmission(a.id, 'REVIEWED')}>
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Approve (Reviewed)
                          </M3Button>
                          <M3Button type="button" variant="tonal" tone="red" size="sm" onClick={() => reviewSubmission(a.id, 'NEEDS_REVISION')}>
                            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                            Return for Revision
                          </M3Button>
                        </div>
                      </div>
                    </div>
                  )}
                </M3Card>
              ))
            )}
          </section>
        </div>
      )}
    </div>
  );
}
