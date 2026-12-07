'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Calendar,
  CalendarPlus,
  CheckCircle2,
  ClipboardList,
  Clock,
  CreditCard,
  Download,
  Hourglass,
  Lock,
  Paperclip,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  Video,
  X,
} from 'lucide-react';
import { API_BASE_URL, apiFetch } from '@/lib/api';
import { useViewerTimeZone } from '@/lib/timezone-context';
import type { AssignmentAttachment, AuthUser } from '@tutoring/shared';
import {
  M3Alert,
  M3Button,
  M3Card,
  M3Chip,
  M3EmptyState,
  M3LoadingCards,
} from '@/components/m3/M3Primitives';
import { TutoringPackageCard, UpcomingLessonCard } from '@/components/m3/DomainCards';
import { ScheduleChangePanel } from '@/components/ScheduleChangePanel';
import { GuardianManagementPanel } from '@/components/GuardianManagementPanel';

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

const STATUS_LABEL: Record<string, { label: string; tone: 'blue' | 'green' | 'yellow' | 'red' }> = {
  ASSIGNED: { label: 'Assigned', tone: 'blue' },
  SUBMITTED: { label: 'Submitted', tone: 'yellow' },
  NEEDS_REVISION: { label: 'Needs Revision', tone: 'red' },
  REVIEWED: { label: 'Reviewed', tone: 'green' },
};

export default function StudentGuardianPortalPage() {
  const { viewerTz } = useViewerTimeZone();
  const [me, setMe] = useState<{ user: AuthUser; linkedLearners: any[] } | null>(null);
  const [selectedLearnerId, setSelectedLearnerId] = useState<string>('');
  const [balance, setBalance] = useState<any>(null);
  const [ledger, setLedger] = useState<any[]>([]);
  const [packages, setPackages] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [changeRequests, setChangeRequests] = useState<any[]>([]);
  const [guardiansData, setGuardiansData] = useState<{ guardians: any[]; invitations: any[] }>({ guardians: [], invitations: [] });
  const [billingRestricted, setBillingRestricted] = useState(false);
  const [draftTexts, setDraftTexts] = useState<Record<string, string>>({});
  const [draftAttachments, setDraftAttachments] = useState<Record<string, AssignmentAttachment[]>>({});
  const [activeTab, setActiveTab] = useState<'classes' | 'homework' | 'changes' | 'guardians' | 'book' | 'packages' | 'matching'>('classes');
  const [bookTeacherId, setBookTeacherId] = useState('');
  const [bookSubject, setBookSubject] = useState('Physics');
  const [bookExpectationNotes, setBookExpectationNotes] = useState('');
  const [pendingSlot, setPendingSlot] = useState<any | null>(null);
  const [pendingQuerySlot, setPendingQuerySlot] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [slots, setSlots] = useState<any[]>([]);
  const [matchForm, setMatchForm] = useState({ subject: 'Mathematics', gradeOrLevel: 'Grade 11-12', goals: '', preferredSchedule: 'Weekdays 6pm' });
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  async function loadAll(learnerIdOverride?: string, tzOverride?: string) {
    try {
      const auth = await apiFetch<{ user: AuthUser; linkedLearners: any[] }>('/api/v1/auth/me');
      setMe(auth);
      const effectiveLearner =
        learnerIdOverride ||
        selectedLearnerId ||
        (auth.user.role === 'GUARDIAN' && auth.linkedLearners[0]?.id ? auth.linkedLearners[0].id : auth.user.id);
      setSelectedLearnerId(effectiveLearner);
      const effectiveTz = tzOverride || viewerTz || auth.user.ianaTimeZone || 'America/Toronto';

      let restrictedBilling = false;
      const [balRes, pkgRes, tRes, bRes, reqRes, hwRes, crRes, gRes] = await Promise.all([
        apiFetch(`/api/v1/ledger/balance?learnerId=${effectiveLearner}`).catch((err: any) => {
          if (err?.status === 403 || String(err?.code).includes('FORBIDDEN')) {
            restrictedBilling = true;
            return { balance: null, entries: [] };
          }
          throw err;
        }),
        apiFetch('/api/v1/packages'),
        apiFetch('/api/v1/public/teachers'),
        apiFetch(`/api/v1/bookings?learnerId=${effectiveLearner}&viewerTimeZone=${encodeURIComponent(effectiveTz)}`),
        apiFetch(`/api/v1/course-requests?learnerId=${effectiveLearner}`),
        apiFetch(`/api/v1/assignments?learnerId=${effectiveLearner}&viewerTimeZone=${encodeURIComponent(effectiveTz)}`),
        apiFetch(`/api/v1/change-requests?viewerTimeZone=${encodeURIComponent(effectiveTz)}`).catch(() => ({ changeRequests: [] })),
        auth.user.role === 'STUDENT'
          ? apiFetch('/api/v1/learners/guardians').catch(() => ({ guardians: [], invitations: [] }))
          : Promise.resolve({ guardians: [], invitations: [] }),
      ]);
      setBillingRestricted(restrictedBilling);
      setBalance(balRes.balance);
      setLedger(balRes.entries ?? []);
      setPackages(pkgRes.packages);
      setTeachers(tRes.teachers);
      setBookings(bRes.bookings);
      setRequests(reqRes.requests);
      setAssignments(hwRes.assignments ?? []);
      setChangeRequests(crRes.changeRequests ?? []);
      setGuardiansData(gRes);

      // Seed local student draft editors from saved private drafts
      if (auth.user.role === 'STUDENT') {
        const nextTexts: Record<string, string> = {};
        const nextAtts: Record<string, AssignmentAttachment[]> = {};
        for (const a of hwRes.assignments ?? []) {
          if (a.draft) {
            nextTexts[a.id] = a.draft.response_text ?? '';
            nextAtts[a.id] = Array.isArray(a.draft.attachments_json) ? a.draft.attachments_json : [];
          }
        }
        setDraftTexts((prev) => ({ ...nextTexts, ...prev }));
        setDraftAttachments((prev) => ({ ...nextAtts, ...prev }));
      }

      if (typeof window !== 'undefined') {
        const sp = new URLSearchParams(window.location.search);
        const queryTeacher = sp.get('teacherId');
        const querySlot = sp.get('slot');
        const queryTab = sp.get('tab');
        if (queryTeacher) {
          setBookTeacherId(queryTeacher);
          const matchedTeacher = tRes.teachers.find((t: any) => t.id === queryTeacher);
          if (matchedTeacher?.subjects_json?.[0]) {
            setBookSubject(matchedTeacher.subjects_json[0]);
          }
          if (querySlot) {
            setPendingQuerySlot(querySlot);
          }
          setActiveTab('book');
        } else if (queryTab === 'homework') {
          setActiveTab('homework');
        } else if (!bookTeacherId && tRes.teachers[0]) {
          setBookTeacherId(tRes.teachers[0].id);
        }
      } else if (!bookTeacherId && tRes.teachers[0]) {
        setBookTeacherId(tRes.teachers[0].id);
      }
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    loadAll(selectedLearnerId || undefined, viewerTz);
  }, [viewerTz]);

  useEffect(() => {
    if (!bookTeacherId || !viewerTz) return;
    apiFetch(`/api/v1/public/teachers/${bookTeacherId}/slots?viewerTimeZone=${encodeURIComponent(viewerTz)}`)
      .then((res) => {
        setSlots(res.slots);
        if (pendingQuerySlot) {
          const match = (res.slots ?? []).find((s: any) => s.startsAtUtc === pendingQuerySlot);
          if (match) {
            setPendingSlot(match);
            setBookExpectationNotes('');
            setModalError(null);
          }
          setPendingQuerySlot(null);
        }
      })
      .catch(() => setSlots([]));
  }, [bookTeacherId, viewerTz, pendingQuerySlot]);

  useEffect(() => {
    if (!pendingSlot) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyAction) {
        setPendingSlot(null);
        setModalError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingSlot, busyAction]);

  function openBookingModal(slot: any) {
    setPendingSlot(slot);
    setBookExpectationNotes('');
    setModalError(null);
  }

  async function handleConfirmBookSlot(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingSlot) return;
    setBusyAction(true);
    setModalError(null);
    setError(null);
    setNotice(null);
    try {
      const trimmedNotes = bookExpectationNotes.trim();
      const res = await apiFetch('/api/v1/bookings', {
        method: 'POST',
        json: {
          learnerId: selectedLearnerId,
          teacherId: bookTeacherId,
          subject: bookSubject.trim() || 'Tutoring',
          startsAtUtc: pendingSlot.startsAtUtc,
          endsAtUtc: pendingSlot.endsAtUtc,
          viewerTimeZone: viewerTz,
          ...(trimmedNotes ? { sessionExpectationNotes: trimmedNotes } : {}),
          idempotencyKey: `web-${selectedLearnerId}-${pendingSlot.startsAtUtc}`,
        },
      });
      setPendingSlot(null);
      setBookExpectationNotes('');
      setNotice(
        trimmedNotes
          ? `Booked ${res.subject} for ${res.viewerDisplay.fullLabel}. Your session expectation notes were emailed to your teacher and attached to class reminders.`
          : `Booked ${res.subject} for ${res.viewerDisplay.fullLabel}. Calendar invite generated.`
      );
      setActiveTab('classes');
      await loadAll(selectedLearnerId, viewerTz);
    } catch (err: any) {
      setModalError(err.message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleUpdateExpectations(bookingId: string, notes: string) {
    setError(null);
    try {
      await apiFetch(`/api/v1/bookings/${bookingId}/expectations`, {
        method: 'PATCH',
        json: { sessionExpectationNotes: notes },
      });
      setNotice(
        notes
          ? 'Session expectation notes saved and emailed to your teacher so they can prepare.'
          : 'Session expectation notes cleared.'
      );
      await loadAll(selectedLearnerId, viewerTz);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function handleCancelBooking(bookingId: string) {
    if (typeof window !== 'undefined' && !window.confirm('Cancel this scheduled tutoring session? Applicable cancellation policy will apply.')) {
      return;
    }
    setError(null);
    try {
      const res = await apiFetch(`/api/v1/bookings/${bookingId}/outcome`, {
        method: 'POST',
        json: { outcome: 'CANCELLED_BY_LEARNER', reason: 'Cancelled via Student Portal' },
      });
      setNotice(res.ledgerPlan.explanation);
      await loadAll(selectedLearnerId, viewerTz);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function handleCheckout(pkg: any) {
    setBusyAction(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch('/api/v1/payments/checkout', {
        method: 'POST',
        json: { packageId: pkg.id, learnerId: selectedLearnerId },
      });
      setNotice(
        `Package order created (${res.providerCheckoutId}). Hours will be credited as soon as payment is confirmed by Admin/Finance or the payment gateway.`
      );
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleCourseRequest(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction(true);
    setError(null);
    try {
      await apiFetch('/api/v1/course-requests', {
        method: 'POST',
        json: { ...matchForm, learnerId: selectedLearnerId },
      });
      setNotice('Course matching request submitted to Academic Operations.');
      setMatchForm({ subject: 'Mathematics', gradeOrLevel: 'Grade 11-12', goals: '', preferredSchedule: 'Weekdays 6pm' });
      await loadAll(selectedLearnerId, viewerTz);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleUploadHomeworkFile(assignmentId: string, file: File | null) {
    if (!file) return;
    setError(null);
    setBusyAction(true);
    try {
      const b64 = await fileToBase64(file);
      const uploaded = await apiFetch<AssignmentAttachment>('/api/v1/assignments/attachments/upload', {
        method: 'POST',
        json: {
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
          contentBase64: b64,
        },
      });
      setDraftAttachments((prev) => ({
        ...prev,
        [assignmentId]: [...(prev[assignmentId] ?? []), uploaded],
      }));
      setNotice(`Attached "${uploaded.fileName}" privately. Save Draft or Submit Homework when ready.`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSaveHomeworkDraft(assignmentId: string) {
    setBusyAction(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/assignments/${assignmentId}/draft`, {
        method: 'PUT',
        json: {
          responseText: draftTexts[assignmentId] ?? '',
          attachments: draftAttachments[assignmentId] ?? [],
        },
      });
      setNotice('Private draft saved. Only you can see drafts until you submit.');
      await loadAll(selectedLearnerId, viewerTz);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSubmitHomework(assignmentId: string) {
    setBusyAction(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/v1/assignments/${assignmentId}/submit`, {
        method: 'POST',
        json: {
          responseText: draftTexts[assignmentId] ?? '',
          attachments: draftAttachments[assignmentId] ?? [],
        },
      });
      setNotice(`Homework submitted (v${res.submission.version}) at ${new Date(res.submittedAt).toLocaleString()}. Your teacher has been notified.`);
      setDraftTexts((prev) => ({ ...prev, [assignmentId]: '' }));
      setDraftAttachments((prev) => ({ ...prev, [assignmentId]: [] }));
      await loadAll(selectedLearnerId, viewerTz);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyAction(false);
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

  if (!me) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-10 space-y-4">
        {error ? (
          <M3Alert tone="error">
            {error} — <Link href="/login" className="underline font-bold">Sign in</Link>
          </M3Alert>
        ) : (
          <M3LoadingCards count={3} />
        )}
      </div>
    );
  }

  const isGuardian = me.user.role === 'GUARDIAN';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 space-y-6">
      {/* Expressive Learner / Guardian Hero Banner */}
      <M3Card variant="elevated" accent="google">
        <div className="p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="space-y-1.5">
            <M3Chip tone={isGuardian ? 'green' : 'blue'}>
              {isGuardian ? <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> : <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
              {isGuardian ? 'Guardian View' : 'Learner Dashboard'}
            </M3Chip>
            <h1 className="text-2xl sm:text-3xl font-bold text-m3-on-surface">
              Welcome back, {me.user.fullName}
            </h1>
            <p className="text-sm text-m3-on-surface-variant">
              {isGuardian
                ? 'Follow your linked learner’s sessions, lesson recaps, homework statuses, and teacher feedback in your local time zone.'
                : 'Join live digital classrooms, complete homework, watch searchable lesson recaps, and manage your tutoring hours.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {isGuardian && me.linkedLearners.length > 0 && (
              <label className="inline-flex items-center gap-2 rounded-full bg-m3-surface-low border border-m3-outline-variant px-3.5 py-1.5 text-xs font-semibold">
                <Users className="w-3.5 h-3.5 text-m3-secondary" aria-hidden="true" />
                <select
                  aria-label="Select linked learner"
                  value={selectedLearnerId}
                  onChange={(e) => {
                    setSelectedLearnerId(e.target.value);
                    loadAll(e.target.value, viewerTz);
                  }}
                  className="bg-transparent font-semibold text-m3-on-surface"
                >
                  {me.linkedLearners.map((l) => (
                    <option key={l.id} value={l.id}>{l.full_name}</option>
                  ))}
                </select>
              </label>
            )}

            <M3Button type="button" tone="blue" onClick={() => setActiveTab('book')}>
              <CalendarPlus className="w-4 h-4" aria-hidden="true" />
              Book a Session
            </M3Button>
          </div>
        </div>
      </M3Card>

      {/* Balance Cards */}
      {balance && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <M3Card variant="elevated" accent="blue" className="p-5">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-xs font-bold uppercase tracking-wide text-m3-on-surface-variant">
                  Available Hours
                </div>
                <div className="mt-1.5 text-3xl font-bold text-m3-primary">{balance.availableHoursDisplay}</div>
                <div className="text-xs text-m3-on-surface-variant mt-1">{balance.availableMinutes} exact minutes ready</div>
              </div>
              <span className="h-11 w-11 rounded-2xl bg-m3-primary-container-soft text-m3-primary flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
              </span>
            </div>
          </M3Card>

          <M3Card variant="elevated" accent="blue" className="p-5">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-xs font-bold uppercase tracking-wide text-m3-on-surface-variant">
                  Reserved for Classes
                </div>
                <div className="mt-1.5 text-3xl font-bold text-m3-on-surface">{balance.reservedHoursDisplay}</div>
                <div className="text-xs text-m3-on-surface-variant mt-1">{balance.reservedMinutes} minutes held</div>
              </div>
              <span className="h-11 w-11 rounded-2xl bg-m3-surface-container text-m3-primary flex items-center justify-center">
                <Hourglass className="w-6 h-6" aria-hidden="true" />
              </span>
            </div>
          </M3Card>

          <M3Card variant="elevated" accent="blue" className="p-5">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-xs font-bold uppercase tracking-wide text-m3-on-surface-variant">
                  Completed Learning
                </div>
                <div className="mt-1.5 text-3xl font-bold text-m3-on-surface">{balance.usedHoursDisplay}</div>
                <div className="text-xs text-m3-on-surface-variant mt-1">{balance.usedMinutes} minutes completed</div>
              </div>
              <span className="h-11 w-11 rounded-2xl bg-m3-surface-container text-m3-primary flex items-center justify-center">
                <Clock className="w-6 h-6" aria-hidden="true" />
              </span>
            </div>
          </M3Card>
        </div>
      )}

      {notice && <M3Alert tone="success">{notice}</M3Alert>}
      {error && <M3Alert tone="error">{error}</M3Alert>}

      {/* M3 Segmented Pill Tabs */}
      <div
        role="tablist"
        aria-label="Learner portal sections"
        className="flex flex-wrap items-center gap-1.5 bg-white p-1.5 rounded-2xl border border-m3-outline-variant/70 shadow-m3-1 w-fit max-w-full"
      >
        {(
          [
            ['classes', `Classes & Recaps (${bookings.length})`, Video],
            ['homework', `Homework (${assignments.length})`, ClipboardList],
            ['changes', `Schedule Changes (${changeRequests.filter((r) => r.status === 'OPEN').length})`, Calendar],
            ['guardians', isGuardian ? 'Link Learner' : `Guardians (${guardiansData.guardians.length})`, Users],
            ['book', 'Book a Session', CalendarPlus],
            ['packages', 'Tutoring Packages & Ledger', CreditCard],
            ['matching', `Course Matching (${requests.length})`, Sparkles],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={activeTab === key}
            onClick={() => setActiveTab(key)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-[13px] font-semibold whitespace-nowrap transition duration-150 ease-m3 ${
              activeTab === key
                ? 'bg-m3-primary text-white shadow-m3-1'
                : 'text-m3-on-surface-variant hover:bg-m3-surface-container hover:text-m3-on-surface'
            }`}
          >
            <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Tab 1: Classes & Lesson Recaps */}
      {activeTab === 'classes' && (
        <div className="space-y-4">
          {isGuardian && (
            <M3Alert tone="info">
              Live classroom participation is restricted to the booked teacher and student by default. Use <strong>Lesson Recap</strong> to review saved whiteboards, shared materials, and homework progress.
            </M3Alert>
          )}
          {bookings.length === 0 ? (
            <M3EmptyState
              title="No classes booked yet"
              description="Choose an approved teacher and reserve your first 1-on-1 live session in your local time zone."
              action={
                <M3Button type="button" tone="blue" onClick={() => setActiveTab('book')}>
                  <CalendarPlus className="w-4 h-4" aria-hidden="true" />
                  Book a Session
                </M3Button>
              }
            />
          ) : (() => {
            const activeJoinable = bookings
              .filter((b) => b.status === 'CONFIRMED' && !b.endedForEveryoneAt && !b.ended_for_everyone_at)
              .sort((a, b) => Number(Boolean(b.sessionStarted)) - Number(Boolean(a.sessionStarted)));
            const endedOrCompleted = bookings.filter(
              (b) => b.status === 'COMPLETED' || (b.status === 'CONFIRMED' && Boolean(b.endedForEveryoneAt || b.ended_for_everyone_at))
            );
            const cancelledOrNoShow = bookings.filter((b) => b.status !== 'CONFIRMED' && b.status !== 'COMPLETED');

            const renderGroup = (title: string, subtitle: string, items: any[]) => {
              if (items.length === 0) return null;
              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-m3-outline-variant/60 pb-1.5">
                    <h3 className="text-sm font-bold text-m3-on-surface">
                      {title} ({items.length})
                    </h3>
                    <span className="text-xs text-m3-on-surface-variant">{subtitle}</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                    {items.map((b) => (
                      <UpcomingLessonCard
                        key={b.id}
                        booking={b}
                        roleView={isGuardian ? 'GUARDIAN' : 'LEARNER'}
                        viewerTz={viewerTz}
                        onCancel={
                          b.status === 'CONFIRMED' && !b.endedForEveryoneAt && !b.ended_for_everyone_at
                            ? () => handleCancelBooking(b.id)
                            : undefined
                        }
                        onUpdateExpectations={
                          b.status === 'CONFIRMED' && !b.endedForEveryoneAt && !b.ended_for_everyone_at
                            ? (notes) => handleUpdateExpectations(b.id, notes)
                            : undefined
                        }
                      />
                    ))}
                  </div>
                </div>
              );
            };

            return (
              <div className="space-y-7">
                {renderGroup(
                  'Active & Upcoming Classes',
                  'In-progress sessions you can rejoin immediately and upcoming scheduled lessons.',
                  activeJoinable
                )}
                {renderGroup(
                  'Past & Ended Classes (Recordings & Recap)',
                  'Watch session recordings, review saved whiteboards, and study notes.',
                  endedOrCompleted
                )}
                {renderGroup(
                  'Cancelled & No-Show',
                  'Historical cancelled or missed bookings.',
                  cancelledOrNoShow
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Tab 2: Homework & Assignments (Student Draft/Submit vs Guardian Read-Only View) */}
      {activeTab === 'homework' && (
        <div className="space-y-4">
          {isGuardian && (
            <M3Alert tone="info">
              <strong>Guardian Read-Only Homework View:</strong> Track assignment status, due dates in your time zone, submission confirmations, and teacher feedback. Unsubmitted student drafts remain private to the student.
            </M3Alert>
          )}

          {assignments.length === 0 ? (
            <M3EmptyState
              title="No homework assignments yet"
              description="When a teacher assigns homework during or after a lesson, it will appear here with due dates in your local time zone."
            />
          ) : (
            <div className="space-y-4">
              {assignments.map((a) => {
                const st = STATUS_LABEL[a.status] ?? { label: a.status, tone: 'blue' as const };
                const canSubmit = !isGuardian && (a.status === 'ASSIGNED' || a.status === 'NEEDS_REVISION' || a.allowResubmission);
                const myAttachments = draftAttachments[a.id] ?? [];
                return (
                  <M3Card key={a.id} variant="elevated" accent={st.tone} className="p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold text-m3-on-surface">{a.title}</h3>
                        <p className="text-xs text-m3-on-surface-variant mt-0.5">
                          Teacher: <strong>{a.teacherName}</strong>
                          {a.bookingSubject ? ` · Lesson: ${a.bookingSubject}` : ''}
                          {a.boardName ? ` · Board: ${a.boardName}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <M3Chip tone={st.tone}>{st.label}</M3Chip>
                        {a.isOverdue && <M3Chip tone="red">Overdue</M3Chip>}
                      </div>
                    </div>

                    <p className="text-sm text-m3-on-surface whitespace-pre-line">{a.instructions}</p>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-m3-on-surface-variant">
                      <span className="inline-flex items-center gap-1 font-semibold text-m3-primary">
                        <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                        Due: {a.dueDisplay?.fullLabel ?? a.dueAtUtc}
                      </span>
                      {a.bookingId && (
                        <Link href={`/replay/${a.bookingId}`} className="underline text-m3-secondary font-semibold">
                          View Linked Lesson Recap
                        </Link>
                      )}
                    </div>

                    {/* Teacher attachments */}
                    {(a.attachments ?? []).length > 0 && (
                      <div className="flex flex-wrap gap-2 text-xs">
                        {a.attachments.map((att: AssignmentAttachment) => (
                          <button
                            key={att.storageKey}
                            type="button"
                            onClick={() => openPrivateAttachment(a.id, att.storageKey)}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-m3-surface-low border border-m3-outline-variant hover:bg-white font-semibold"
                          >
                            <Download className="w-3.5 h-3.5 text-m3-primary" />
                            {att.fileName}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Submission History & Teacher Feedback */}
                    {(a.submissions ?? []).length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-m3-outline-variant/60 text-xs">
                        <div className="font-bold text-m3-on-surface">Submissions &amp; Feedback</div>
                        {a.submissions.map((sub: any) => (
                          <div key={sub.id} className="p-3.5 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/70 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-m3-on-surface">
                                Submission v{sub.version} · Submitted {new Date(sub.submitted_at).toLocaleString()}
                              </span>
                              {sub.outcome && (
                                <M3Chip tone={sub.outcome === 'REVIEWED' ? 'green' : 'red'}>
                                  {sub.outcome === 'REVIEWED' ? 'Reviewed' : 'Returned for Revision'}
                                </M3Chip>
                              )}
                            </div>
                            {sub.response_text && <p className="text-m3-on-surface-variant">{sub.response_text}</p>}
                            {Array.isArray(sub.attachments_json) && sub.attachments_json.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {sub.attachments_json.map((att: AssignmentAttachment) => (
                                  <button
                                    key={att.storageKey}
                                    type="button"
                                    onClick={() => openPrivateAttachment(a.id, att.storageKey)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-m3-outline-variant font-semibold"
                                  >
                                    <Paperclip className="w-3 h-3 text-m3-primary" /> {att.fileName}
                                  </button>
                                ))}
                              </div>
                            )}
                            {sub.teacher_feedback && (
                              <div className="p-2.5 rounded-m3-md bg-white border border-m3-secondary-container text-m3-on-surface">
                                <strong className="text-m3-secondary">Teacher Feedback:</strong> {sub.teacher_feedback}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Student-Only Private Draft & Submission Form */}
                    {canSubmit && (
                      <div className="p-4 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/80 space-y-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-m3-on-surface">
                            {a.status === 'NEEDS_REVISION' ? 'Revise & Resubmit Work' : 'Your Response'}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-m3-on-surface-variant">
                            <Lock className="w-3 h-3" aria-hidden="true" />
                            Drafts are strictly private until submitted
                          </span>
                        </div>
                        <textarea
                          rows={3}
                          value={draftTexts[a.id] ?? ''}
                          onChange={(e) => setDraftTexts({ ...draftTexts, [a.id]: e.target.value })}
                          placeholder="Type your homework answer or explanation here..."
                          className="w-full rounded-m3-md border border-m3-outline-variant bg-white px-3.5 py-2 text-xs"
                        />

                        {myAttachments.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {myAttachments.map((att) => (
                              <M3Chip key={att.storageKey} tone="blue">
                                <Paperclip className="w-3 h-3" /> {att.fileName}
                              </M3Chip>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-m3-outline-variant bg-white hover:bg-m3-surface-container font-semibold cursor-pointer">
                            <Upload className="w-3.5 h-3.5 text-m3-primary" aria-hidden="true" />
                            <span>Attach File / Photo of Handwritten Work</span>
                            <input
                              type="file"
                              accept=".pdf,.docx,image/png,image/jpeg,image/webp"
                              className="hidden"
                              onChange={(e) => handleUploadHomeworkFile(a.id, e.target.files?.[0] ?? null)}
                            />
                          </label>

                          <div className="ml-auto flex items-center gap-2">
                            <M3Button
                              type="button"
                              variant="outlined"
                              tone="neutral"
                              size="sm"
                              disabled={busyAction}
                              onClick={() => handleSaveHomeworkDraft(a.id)}
                            >
                              <Save className="w-3.5 h-3.5" aria-hidden="true" />
                              Save Private Draft
                            </M3Button>
                            <M3Button
                              type="button"
                              tone="green"
                              size="sm"
                              disabled={busyAction}
                              onClick={() => handleSubmitHomework(a.id)}
                            >
                              <Send className="w-3.5 h-3.5" aria-hidden="true" />
                              {a.submissions?.length > 0 ? 'Resubmit Homework' : 'Submit Homework'}
                            </M3Button>
                          </div>
                        </div>
                      </div>
                    )}
                  </M3Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Book a 1-on-1 Session */}
      {activeTab === 'book' && (
        <M3Card variant="elevated" accent="blue" className="p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block text-sm">
              <span className="font-semibold text-m3-on-surface">Select Approved Teacher</span>
              <select
                value={bookTeacherId}
                onChange={(e) => setBookTeacherId(e.target.value)}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
              >
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.full_name} ({(t.subjects_json ?? []).join(', ')})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-m3-on-surface">Subject</span>
              <input
                value={bookSubject}
                onChange={(e) => setBookSubject(e.target.value)}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm focus:bg-white"
              />
            </label>
          </div>

          {slots.length === 0 ? (
            <M3Alert tone="info">No open slots in the next 14 days for the selected teacher.</M3Alert>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {slots.slice(0, 12).map((s) => (
                <div
                  key={s.startsAtUtc}
                  className="rounded-m3-lg border border-m3-outline-variant/80 bg-m3-surface-low p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-m3-on-surface">
                    <Calendar className="w-3.5 h-3.5 text-m3-primary shrink-0" aria-hidden="true" />
                    <span>{s.viewerDisplay.fullLabel}</span>
                  </div>
                  <M3Button type="button" tone="blue" size="sm" fullWidth disabled={busyAction} onClick={() => openBookingModal(s)}>
                    Book a Session ({s.durationMinutes} min)
                  </M3Button>
                </div>
              ))}
            </div>
          )}
        </M3Card>
      )}

      {/* Tab 4: Tutoring Packages Cards + Compact Ledger Table */}
      {activeTab === 'packages' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {packages.map((p, idx) => (
              <TutoringPackageCard
                key={p.id}
                pkg={p}
                index={idx}
                disabled={busyAction}
                onBuy={() => handleCheckout(p)}
              />
            ))}
          </div>

          <M3Card variant="elevated" className="p-6">
            <h2 className="text-base font-bold text-m3-on-surface mb-4">Auditable Hours Ledger</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-m3-surface-container text-m3-on-surface-variant uppercase">
                  <tr>
                    <th className="px-3 py-2.5 rounded-l-lg">Date</th>
                    <th className="px-3 py-2.5">Type</th>
                    <th className="px-3 py-2.5">Minutes</th>
                    <th className="px-3 py-2.5 rounded-r-lg">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-m3-outline-variant/60">
                  {ledger.map((e) => (
                    <tr key={e.id} className="hover:bg-m3-surface-low">
                      <td className="px-3 py-2.5 text-m3-on-surface-variant">{new Date(e.created_at).toLocaleString()}</td>
                      <td className="px-3 py-2.5 font-semibold text-m3-on-surface">{e.entry_type}</td>
                      <td className={`px-3 py-2.5 font-mono font-bold ${e.minutes_delta >= 0 ? 'text-m3-secondary' : 'text-m3-tertiary'}`}>
                        {e.minutes_delta > 0 ? `+${e.minutes_delta}` : e.minutes_delta} min
                      </td>
                      <td className="px-3 py-2.5 text-m3-on-surface">{e.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </M3Card>
        </div>
      )}

      {/* Tab 5: Course Matching */}
      {activeTab === 'matching' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <M3Card variant="elevated" accent="blue" className="p-6">
            <form onSubmit={handleCourseRequest} className="space-y-4">
              <h2 className="text-lg font-bold text-m3-on-surface">Request a Curated Teacher Match</h2>
              <input
                required
                placeholder="Subject (e.g., Physics)"
                value={matchForm.subject}
                onChange={(e) => setMatchForm({ ...matchForm, subject: e.target.value })}
                className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
              />
              <input
                required
                placeholder="Grade or Level"
                value={matchForm.gradeOrLevel}
                onChange={(e) => setMatchForm({ ...matchForm, gradeOrLevel: e.target.value })}
                className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
              />
              <textarea
                required
                rows={3}
                placeholder="Learning goals, curriculum, and preferences..."
                value={matchForm.goals}
                onChange={(e) => setMatchForm({ ...matchForm, goals: e.target.value })}
                className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
              />
              <M3Button type="submit" tone="blue" disabled={busyAction}>
                Submit Course Request
              </M3Button>
            </form>
          </M3Card>

          <div className="space-y-4">
            {requests.length === 0 ? (
              <M3EmptyState
                title="No matching requests yet"
                description="Tell our academic team your learning goals and schedule to receive vetted recommendations."
              />
            ) : (
              requests.map((r) => (
                <M3Card key={r.id} variant="elevated" accent="yellow" className="p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-m3-on-surface">{r.subject} ({r.grade_or_level})</span>
                    <M3Chip tone="blue">{r.status}</M3Chip>
                  </div>
                  <p className="text-xs text-m3-on-surface-variant">{r.goals}</p>
                  {(r.recommendations ?? []).map((rec: any) => (
                    <div key={rec.id} className="p-3.5 rounded-m3-lg bg-m3-secondary-container-soft border border-m3-secondary-container space-y-2 text-xs">
                      <div className="font-bold text-m3-on-secondary-container">Recommended: {rec.teacher_name}</div>
                      <p className="text-m3-on-secondary-container/90">{rec.rationale}</p>
                      {rec.status === 'PENDING' && (
                        <M3Button
                          type="button"
                          tone="green"
                          size="sm"
                          onClick={async () => {
                            await apiFetch(`/api/v1/course-requests/${r.id}/recommendations/${rec.id}/accept`, { method: 'POST' });
                            await loadAll(selectedLearnerId, viewerTz);
                          }}
                        >
                          Accept Recommendation
                        </M3Button>
                      )}
                    </div>
                  ))}
                </M3Card>
              ))
            )}
          </div>
        </div>
      )}
      {activeTab === 'changes' && (
        <ScheduleChangePanel
          role={isGuardian ? 'GUARDIAN' : 'STUDENT'}
          requests={changeRequests}
          onUpdated={() => loadAll(selectedLearnerId, viewerTz)}
        />
      )}

      {activeTab === 'guardians' && (
        <GuardianManagementPanel
          role={isGuardian ? 'GUARDIAN' : 'STUDENT'}
          guardians={guardiansData.guardians}
          invitations={guardiansData.invitations}
          onUpdated={() => loadAll(selectedLearnerId, viewerTz)}
        />
      )}

      {billingRestricted && activeTab === 'packages' && (
        <M3Alert tone="warning">
          Billing &amp; credit ledger access is restricted for your guardian link. Ask the learner to enable Billing permission in their Guardians settings.
        </M3Alert>
      )}

      {/* Booking Confirmation & Session Expectations Modal */}
      {pendingSlot && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="book-session-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px] p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busyAction) {
              setPendingSlot(null);
              setModalError(null);
            }
          }}
        >
          <M3Card variant="elevated" accent="blue" className="w-full max-w-lg p-6 space-y-5 shadow-m3-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <M3Chip tone="blue" className="mb-2">Confirm Slot &amp; Prep Notes</M3Chip>
                <h2 id="book-session-modal-title" className="text-lg font-bold text-m3-on-surface">
                  Book 1-on-1 Session
                </h2>
                <p className="text-xs text-m3-on-surface-variant mt-0.5">
                  With{' '}
                  <strong className="text-m3-on-surface">
                    {teachers.find((t) => t.id === bookTeacherId)?.full_name ?? 'Selected Teacher'}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                aria-label="Close booking modal"
                disabled={busyAction}
                onClick={() => {
                  setPendingSlot(null);
                  setModalError(null);
                }}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-m3-on-surface-variant hover:bg-m3-surface-container transition"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="rounded-m3-lg bg-m3-primary-container-soft/75 border border-m3-primary-container px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm text-m3-on-primary-container">
              <Calendar className="w-4 h-4 text-m3-primary shrink-0" aria-hidden="true" />
              <div className="font-semibold">
                {pendingSlot.viewerDisplay?.fullLabel}{' '}
                <span className="font-normal text-m3-on-surface-variant">
                  ({pendingSlot.durationMinutes} min)
                </span>
              </div>
            </div>

            {modalError && <M3Alert tone="error">{modalError}</M3Alert>}

            <form onSubmit={handleConfirmBookSlot} className="space-y-4">
              <label className="block text-sm">
                <span className="font-semibold text-m3-on-surface">Subject</span>
                <input
                  required
                  value={bookSubject}
                  onChange={(e) => setBookSubject(e.target.value)}
                  className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm text-m3-on-surface focus:bg-white"
                />
              </label>

              <label className="block text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-m3-on-surface">
                    Session Expectation &amp; Topic Notes{' '}
                    <span className="font-normal text-m3-on-surface-variant">(Optional)</span>
                  </span>
                  <span className="text-xs text-m3-on-surface-variant">{bookExpectationNotes.length} / 1500</span>
                </div>
                <textarea
                  rows={4}
                  maxLength={1500}
                  autoFocus
                  value={bookExpectationNotes}
                  onChange={(e) => setBookExpectationNotes(e.target.value)}
                  placeholder="e.g. Want to focus on Projectile Motion numericals (Ch. 4) and clarify 2 questions from last week's friction worksheet..."
                  className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm text-m3-on-surface focus:bg-white"
                />
                <span className="mt-1 block text-xs text-m3-on-surface-variant">
                  Sent immediately to your teacher in the booking email and included in upcoming class reminders so they can come prepared.
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-m3-outline-variant/60">
                <M3Button
                  type="button"
                  variant="outlined"
                  tone="neutral"
                  disabled={busyAction}
                  onClick={() => {
                    setPendingSlot(null);
                    setModalError(null);
                  }}
                >
                  Cancel
                </M3Button>
                <M3Button type="submit" tone="blue" disabled={busyAction}>
                  <CalendarPlus className="w-4 h-4" aria-hidden="true" />
                  {busyAction ? 'Booking...' : `Confirm & Book (${pendingSlot.durationMinutes} min)`}
                </M3Button>
              </div>
            </form>
          </M3Card>
        </div>
      )}
    </div>
  );
}
