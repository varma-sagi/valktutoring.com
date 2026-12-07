'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Award,
  Calendar,
  CalendarPlus,
  Clock,
  FileText,
  Globe2,
  Pencil,
  PlayCircle,
  Radio,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Video,
  XCircle,
} from 'lucide-react';
import { formatMinorCurrency, formatTimeZoneLabel } from '@tutoring/shared';
import { M3Button, M3Card, M3Chip, type M3Tone } from './M3Primitives';
import { API_BASE_URL } from '@/lib/api';

const AVATAR_TONES: Array<{ bg: string; fg: string; accent: 'blue' | 'green' | 'yellow' | 'red' }> = [
  { bg: 'bg-m3-primary-container', fg: 'text-m3-on-primary-container', accent: 'blue' },
  { bg: 'bg-m3-secondary-container', fg: 'text-m3-on-secondary-container', accent: 'green' },
  { bg: 'bg-m3-tertiary-container', fg: 'text-m3-on-tertiary-container', accent: 'yellow' },
  { bg: 'bg-m3-error-container', fg: 'text-m3-on-error-container', accent: 'red' },
];

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

export function TeacherProfileCard({
  teacher,
  index = 0,
  viewerTz,
  onInspectSlots,
  bookHref,
}: {
  teacher: any;
  index?: number;
  viewerTz: string;
  onInspectSlots?: () => void;
  bookHref?: string;
}) {
  const palette = AVATAR_TONES[index % AVATAR_TONES.length];
  const subjects: string[] = teacher.subjects_json ?? [];
  const curricula: string[] = teacher.curricula_json ?? [];
  const languages: string[] = teacher.languages_json ?? [];

  return (
    <M3Card variant="elevated" accent={palette.accent} className="flex flex-col hover:shadow-m3-2">
      <div className="p-6 flex flex-col flex-1 gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`h-12 w-12 rounded-2xl shrink-0 flex items-center justify-center font-bold text-base ${palette.bg} ${palette.fg}`}
              aria-hidden="true"
            >
              {initials(teacher.full_name)}
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-m3-on-surface leading-snug">{teacher.full_name}</h2>
              <p className="text-sm font-medium text-m3-primary line-clamp-1">{teacher.headline}</p>
            </div>
          </div>
          <M3Chip tone="green" className="shrink-0">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            Vetted
          </M3Chip>
        </div>

        <p className="text-sm text-m3-on-surface-variant leading-relaxed line-clamp-3">{teacher.bio}</p>

        <div className="flex flex-wrap gap-1.5">
          {subjects.map((s) => (
            <M3Chip key={s} tone="blue">{s}</M3Chip>
          ))}
          {curricula.slice(0, 2).map((c) => (
            <M3Chip key={c} tone="yellow">{c}</M3Chip>
          ))}
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-3 border-t border-m3-outline-variant/60 text-xs text-m3-on-surface-variant">
          <div className="flex items-start gap-2">
            <Award className="w-4 h-4 text-m3-secondary shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <dt className="font-semibold text-m3-on-surface">Qualifications</dt>
              <dd className="line-clamp-2">{teacher.approved_qualifications}</dd>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Globe2 className="w-4 h-4 text-m3-primary shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <dt className="font-semibold text-m3-on-surface">Zone &amp; Languages</dt>
              <dd>
                {formatTimeZoneLabel(teacher.iana_time_zone)} · {languages.join(', ')}
              </dd>
            </div>
          </div>
        </dl>

        <div className="mt-auto pt-3 flex flex-wrap items-center gap-2.5">
          {onInspectSlots ? (
            <M3Button type="button" tone="blue" onClick={onInspectSlots} className="flex-1 whitespace-nowrap">
              <CalendarPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
              Book a Session
            </M3Button>
          ) : null}
          {bookHref && (
            <Link
              href={bookHref}
              className="inline-flex items-center justify-center rounded-full px-4 py-2.5 text-sm font-semibold whitespace-nowrap bg-m3-primary-container-soft text-m3-on-primary-container hover:bg-m3-primary-container transition duration-150 ease-m3"
            >
              Student Portal
            </Link>
          )}
        </div>
      </div>
    </M3Card>
  );
}

export function TutoringPackageCard({
  pkg,
  index = 0,
  onBuy,
  disabled,
}: {
  pkg: any;
  index?: number;
  onBuy: () => void;
  disabled?: boolean;
}) {
  const accents: Array<{ accent: 'blue' | 'green' | 'yellow'; badge?: string; btnTone: 'blue' | 'green' }> = [
    { accent: 'blue', btnTone: 'blue' },
    { accent: 'green', badge: 'Most Popular', btnTone: 'green' },
    { accent: 'yellow', badge: 'Best Value', btnTone: 'blue' },
  ];
  const style = accents[index % accents.length];
  const hours = pkg.minutes_granted / 60;
  const perHourMinor = Math.round(pkg.price_minor / Math.max(1, hours));

  return (
    <M3Card variant="elevated" accent={style.accent} className="flex flex-col hover:shadow-m3-2">
      <div className="p-6 flex flex-col flex-1 gap-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold text-m3-on-surface">{pkg.name}</h3>
            <p className="text-xs text-m3-on-surface-variant mt-1">{pkg.description}</p>
          </div>
          {style.badge && (
            <M3Chip tone={style.accent === 'green' ? 'green' : 'yellow'} className="shrink-0">
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              {style.badge}
            </M3Chip>
          )}
        </div>

        <div className="p-4 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/60">
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-bold text-m3-on-surface">
              {formatMinorCurrency(pkg.price_minor, pkg.currency)}
            </span>
            <span className="text-xs font-semibold text-m3-primary">
              ({formatMinorCurrency(perHourMinor, pkg.currency)}/hr)
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-2 text-xs text-m3-on-surface-variant">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-m3-primary" aria-hidden="true" />
              {hours} hours ({pkg.minutes_granted} min)
            </span>
            <span>· Valid {pkg.expiry_days} days</span>
          </div>
        </div>

        <div className="mt-auto">
          <M3Button type="button" tone={style.btnTone} fullWidth disabled={disabled} onClick={onBuy}>
            Buy {hours} Hours Package
          </M3Button>
        </div>
      </div>
    </M3Card>
  );
}

export function UpcomingLessonCard({
  booking,
  roleView = 'LEARNER',
  viewerTz,
  onCancel,
  onMarkOutcome,
  onReopenSession,
  onRevertOutcome,
  onConfirmAttendance,
  onRequestChange,
  onUpdateExpectations,
}: {
  booking: any;
  roleView?: 'LEARNER' | 'TEACHER' | 'GUARDIAN';
  viewerTz?: string;
  onCancel?: () => void;
  onMarkOutcome?: (outcome: 'COMPLETED' | 'NO_SHOW_LEARNER') => void;
  onReopenSession?: () => void;
  onRevertOutcome?: () => void;
  onConfirmAttendance?: (status: 'CONFIRMED' | 'UNABLE_TO_ATTEND') => void;
  onRequestChange?: () => void;
  onUpdateExpectations?: (notes: string) => Promise<void> | void;
}) {
  const existingExpectations: string =
    (booking.sessionExpectationNotes ?? booking.session_expectation_notes ?? '').trim();
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesDraft, setNotesDraft] = useState(existingExpectations);
  const [savingNotes, setSavingNotes] = useState(false);

  const isConfirmed = booking.status === 'CONFIRMED';
  const isCompleted = booking.status === 'COMPLETED';
  const isSessionEnded = isConfirmed && Boolean(booking.endedForEveryoneAt || booking.ended_for_everyone_at);
  const isInProgress = isConfirmed && !isSessionEnded && Boolean(booking.sessionStarted || booking.session_booking_id);
  const canJoinLive = isConfirmed && !isSessionEnded;
  const isNoShowOrCancelled =
    String(booking.status).includes('CANCEL') || String(booking.status).includes('NO_SHOW');

  const phaseLabel = isInProgress
    ? 'In Progress · Rejoinable'
    : isSessionEnded
      ? 'Session Ended'
      : isConfirmed
        ? 'Scheduled · Joinable'
        : isCompleted
          ? 'Completed'
          : booking.status === 'NO_SHOW_LEARNER'
            ? 'Student No-Show'
            : booking.status === 'NO_SHOW_TEACHER'
              ? 'Teacher No-Show'
              : String(booking.status).replace(/_/g, ' ');

  const statusTone: M3Tone = isInProgress
    ? 'green'
    : isSessionEnded
      ? 'yellow'
      : isConfirmed
        ? 'blue'
        : isCompleted
          ? 'green'
          : isNoShowOrCancelled
            ? 'red'
            : 'yellow';

  const cardAccent: 'blue' | 'green' | 'yellow' | 'red' = isInProgress
    ? 'green'
    : isSessionEnded
      ? 'yellow'
      : isConfirmed
        ? 'blue'
        : isCompleted
          ? 'green'
          : isNoShowOrCancelled
            ? 'red'
            : 'yellow';

  const endedTimeLabel =
    booking.endedForEveryoneAt || booking.ended_for_everyone_at
      ? new Date(booking.endedForEveryoneAt ?? booking.ended_for_everyone_at).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })
      : null;

  return (
    <M3Card variant="elevated" accent={cardAccent} className="hover:shadow-m3-2">
      <div className="p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-m3-on-surface">{booking.subject}</h3>
            <p className="text-sm text-m3-on-surface-variant mt-0.5">
              {roleView === 'TEACHER' ? `Learner: ${booking.learner_name}` : `Teacher: ${booking.teacher_name}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <M3Chip tone={statusTone}>
              {isInProgress && <Radio className="w-3 h-3 animate-pulse" aria-hidden="true" />}
              {phaseLabel}
            </M3Chip>
            {booking.recording_status === 'READY' && (
              <M3Chip tone="green">Recording Ready</M3Chip>
            )}
            {roleView === 'TEACHER' && isConfirmed && booking.teacherConfirmationStatus && (
              <M3Chip
                tone={
                  booking.teacherConfirmationStatus === 'CONFIRMED'
                    ? 'green'
                    : booking.teacherConfirmationStatus === 'UNABLE_TO_ATTEND'
                      ? 'red'
                      : 'yellow'
                }
              >
                {booking.teacherConfirmationStatus === 'CONFIRMED'
                  ? 'Attendance Confirmed'
                  : booking.teacherConfirmationStatus === 'UNABLE_TO_ATTEND'
                    ? 'Unable to Attend'
                    : 'Confirmation Pending'}
              </M3Chip>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-2 rounded-m3-md bg-m3-surface-low border border-m3-outline-variant/60 px-3 py-2 text-xs text-m3-on-surface">
            <Calendar className="w-4 h-4 text-m3-primary shrink-0" aria-hidden="true" />
            <span className="font-medium">{booking.viewerDisplay?.fullLabel ?? booking.starts_at_utc}</span>
          </div>
          {isInProgress && (
            <p className="text-[11px] font-medium text-m3-secondary px-1">
              Live room is still open (you exited temporarily) — click Rejoin Class anytime.
            </p>
          )}
          {isSessionEnded && (
            <p className="text-[11px] font-medium text-m3-on-tertiary-container px-1">
              Live classroom ended{endedTimeLabel ? ` at ${endedTimeLabel}` : ''}. Mark outcome below, view Lesson Recap, or Reopen if ended by mistake.
            </p>
          )}
        </div>

        {(existingExpectations || (onUpdateExpectations && isConfirmed && !isSessionEnded)) && (
          <div className="rounded-m3-md bg-m3-primary-container-soft/70 border border-m3-primary-container/80 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-m3-on-primary-container">
                <FileText className="w-3.5 h-3.5 text-m3-primary shrink-0" aria-hidden="true" />
                <span>
                  {roleView === 'TEACHER' ? 'Student Session Expectations (Prep Notes)' : 'Session Expectations'}
                </span>
              </div>
              {onUpdateExpectations && isConfirmed && !isSessionEnded && !editingNotes && (
                <button
                  type="button"
                  onClick={() => {
                    setNotesDraft(existingExpectations);
                    setEditingNotes(true);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-m3-primary hover:underline"
                >
                  <Pencil className="w-3 h-3" aria-hidden="true" />
                  {existingExpectations ? 'Edit' : 'Add Prep Notes'}
                </button>
              )}
            </div>

            {editingNotes ? (
              <div className="space-y-2">
                <textarea
                  rows={3}
                  maxLength={1500}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  placeholder="Specify topics you want to learn or clarifications needed from previous sessions..."
                  className="w-full rounded-m3-md border border-m3-outline-variant bg-white px-3 py-2 text-xs text-m3-on-surface focus:outline-none focus:ring-2 focus:ring-m3-primary/30"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-m3-on-surface-variant">{notesDraft.length}/1500</span>
                  <div className="flex items-center gap-1.5">
                    <M3Button
                      type="button"
                      variant="outlined"
                      tone="neutral"
                      size="sm"
                      disabled={savingNotes}
                      onClick={() => setEditingNotes(false)}
                    >
                      Cancel
                    </M3Button>
                    <M3Button
                      type="button"
                      tone="blue"
                      size="sm"
                      disabled={savingNotes}
                      onClick={async () => {
                        if (!onUpdateExpectations) return;
                        setSavingNotes(true);
                        try {
                          await onUpdateExpectations(notesDraft.trim());
                          setEditingNotes(false);
                        } finally {
                          setSavingNotes(false);
                        }
                      }}
                    >
                      {savingNotes ? 'Saving...' : 'Save & Notify Teacher'}
                    </M3Button>
                  </div>
                </div>
              </div>
            ) : existingExpectations ? (
              <p className="text-xs text-m3-on-surface leading-relaxed whitespace-pre-wrap">{existingExpectations}</p>
            ) : (
              <p className="text-[11px] text-m3-on-surface-variant">
                Add specific topics or clarifications so your teacher can come prepared.
              </p>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {canJoinLive && roleView !== 'GUARDIAN' && (
            <Link
              href={`/classroom/${booking.id}`}
              className={`inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-white shadow-m3-1 transition duration-150 ease-m3 ${
                isInProgress
                  ? 'bg-m3-secondary hover:bg-m3-secondary-hover'
                  : 'bg-m3-primary hover:bg-m3-primary-hover'
              }`}
            >
              <Video className="w-3.5 h-3.5" aria-hidden="true" />
              {isInProgress ? 'Rejoin Class' : 'Join Class'}
            </Link>
          )}

          {isSessionEnded && roleView === 'TEACHER' && onReopenSession && (
            <M3Button type="button" variant="tonal" tone="blue" size="sm" onClick={onReopenSession}>
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Reopen Class
            </M3Button>
          )}

          <Link
            href={`/replay/${booking.id}`}
            className={`inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition duration-150 ease-m3 ${
              isCompleted || isSessionEnded || booking.recording_status === 'READY'
                ? 'bg-m3-secondary text-white hover:bg-m3-secondary-hover shadow-m3-1'
                : 'bg-m3-secondary-container-soft text-m3-on-secondary-container hover:bg-m3-secondary-container'
            }`}
          >
            <PlayCircle className="w-3.5 h-3.5" aria-hidden="true" />
            {roleView === 'GUARDIAN' ? 'View Class Details' : 'Lesson Recap & Notes'}
          </Link>

          {isConfirmed && roleView === 'TEACHER' && onConfirmAttendance && booking.teacherConfirmationStatus !== 'CONFIRMED' && (
            <M3Button type="button" variant="tonal" tone="green" size="sm" onClick={() => onConfirmAttendance('CONFIRMED')}>
              Confirm Attending
            </M3Button>
          )}

          {isConfirmed && roleView === 'TEACHER' && onConfirmAttendance && booking.teacherConfirmationStatus !== 'UNABLE_TO_ATTEND' && (
            <M3Button type="button" variant="text" tone="red" size="sm" onClick={() => onConfirmAttendance('UNABLE_TO_ATTEND')}>
              Unable to Attend
            </M3Button>
          )}

          {isConfirmed && roleView === 'TEACHER' && onRequestChange && (
            <M3Button type="button" variant="outlined" tone="blue" size="sm" onClick={onRequestChange}>
              {booking.canCancelDirectly ? 'Cancel (≥48h) / Reschedule' : 'Request Change (<48h)'}
            </M3Button>
          )}

          {canJoinLive && roleView === 'LEARNER' && viewerTz && (
            <a
              href={`${API_BASE_URL}/api/v1/bookings/${booking.id}/calendar.ics?viewerTimeZone=${encodeURIComponent(viewerTz)}`}
              className="inline-flex items-center justify-center gap-1 rounded-full px-3.5 py-2 text-xs font-semibold border border-m3-outline-variant bg-white text-m3-on-surface hover:bg-m3-surface-container transition"
            >
              .ICS Invite
            </a>
          )}

          {canJoinLive && onCancel && (
            <M3Button type="button" variant="text" tone="red" size="sm" onClick={onCancel}>
              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
              Cancel
            </M3Button>
          )}

          {isConfirmed && onMarkOutcome && (
            <>
              <M3Button type="button" variant="tonal" tone="green" size="sm" onClick={() => onMarkOutcome('COMPLETED')}>
                Mark Completed
              </M3Button>
              <M3Button type="button" variant="tonal" tone="yellow" size="sm" onClick={() => onMarkOutcome('NO_SHOW_LEARNER')}>
                No-Show
              </M3Button>
            </>
          )}

          {!isConfirmed && roleView === 'TEACHER' && onRevertOutcome && (
            <M3Button type="button" variant="outlined" tone="blue" size="sm" onClick={onRevertOutcome}>
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Revert to Active
            </M3Button>
          )}
        </div>
      </div>
    </M3Card>
  );
}
