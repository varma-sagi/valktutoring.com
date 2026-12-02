'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
  GraduationCap,
  MailCheck,
  Send,
  Upload,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { COMMON_TIME_ZONES, formatTimeZoneLabel } from '@tutoring/shared';
import { M3Alert, M3Button, M3Card, M3Chip } from '@/components/m3/M3Primitives';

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

const PIPELINE_STEPS = [
  'DRAFT',
  'SUBMITTED',
  'SCREENING',
  'ASSESSMENT',
  'INTERVIEW_ROUND_1',
  'INTERVIEW_ROUND_2',
  'DEMO_LESSON',
  'FINAL_REVIEW',
  'SELECTED_TRAINING',
  'ACTIVE',
];

export default function TeacherApplicantPortalPage() {
  const [data, setData] = useState<any>(null);
  const [verifyToken, setVerifyToken] = useState('');
  const [eoiForm, setEoiForm] = useState({
    fullName: '',
    phone: '',
    country: 'Canada',
    city: 'Toronto',
    ianaTimeZone: 'America/Toronto',
    subjects: 'Mathematics, Physics',
    gradeLevels: 'Grade 9-10, Grade 11-12',
    curricula: 'IB Diploma, CBSE, US Common Core',
    languages: 'English',
    qualifications: 'M.Sc. in Mathematics, Certified Secondary Educator',
    yearsExperience: 5,
    teachingApproach: 'Interactive problem solving with live whiteboard walkthroughs and formative assessments.',
    expectedRateMinorPerHour: 4000,
    currency: 'USD',
    preferredSchedule: 'Weekday evenings and Saturday mornings',
  });
  const [assessmentDrafts, setAssessmentDrafts] = useState<Record<string, { text: string; url: string }>>({});
  const [interviewNotes, setInterviewNotes] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      // Auto-verify if user arrived via email verification link (?verifyToken=...)
      if (typeof window !== 'undefined') {
        const sp = new URLSearchParams(window.location.search);
        const urlTok = sp.get('verifyToken');
        if (urlTok) {
          try {
            await apiFetch('/api/v1/auth/verify-email', { method: 'POST', json: { token: urlTok.trim() } });
            window.sessionStorage.removeItem('valk_dev_email_verify_token');
            setNotice('Email verified successfully! You can now submit your Expression of Interest.');
            sp.delete('verifyToken');
            window.history.replaceState({}, '', `${window.location.pathname}${sp.toString() ? `?${sp}` : ''}`);
          } catch (vErr: any) {
            setError(vErr.message);
          }
        }
      }

      const res = await apiFetch('/api/v1/applicant/me');
      setData(res);
      if (typeof window !== 'undefined') {
        const savedDevTok = window.sessionStorage.getItem('valk_dev_email_verify_token');
        if (savedDevTok && !verifyToken) setVerifyToken(savedDevTok);
      }
      if (res.application) {
        const a = res.application;
        setEoiForm({
          fullName: a.full_name || res.user?.fullName || '',
          phone: a.phone || res.user?.phoneNumber || '',
          country: a.country || 'Canada',
          city: a.city || 'Toronto',
          ianaTimeZone: a.iana_time_zone || res.user?.ianaTimeZone || 'America/Toronto',
          subjects: Array.isArray(a.subjects_json) ? a.subjects_json.join(', ') : '',
          gradeLevels: Array.isArray(a.grade_levels_json) ? a.grade_levels_json.join(', ') : '',
          curricula: Array.isArray(a.curricula_json) ? a.curricula_json.join(', ') : '',
          languages: Array.isArray(a.languages_json) ? a.languages_json.join(', ') : 'English',
          qualifications: a.qualifications || '',
          yearsExperience: Number(a.years_experience ?? 3),
          teachingApproach: a.teaching_approach || '',
          expectedRateMinorPerHour: Number(a.expected_rate_minor_per_hour ?? 4000),
          currency: a.currency || 'USD',
          preferredSchedule: a.preferred_schedule || '',
        });
      } else if (res.user) {
        setEoiForm((prev) => ({
          ...prev,
          fullName: prev.fullName || res.user.fullName,
          phone: prev.phone || res.user.phoneNumber || '',
          ianaTimeZone: res.user.ianaTimeZone || prev.ianaTimeZone,
        }));
      }
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleVerifyEmail(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/v1/auth/verify-email', { method: 'POST', json: { token: verifyToken.trim() } });
      if (typeof window !== 'undefined') window.sessionStorage.removeItem('valk_dev_email_verify_token');
      setNotice('Email verified successfully. You can now submit your Expression of Interest.');
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleResendVerification() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch('/api/v1/auth/resend-verification', { method: 'POST', json: {} });
      if (res.alreadyVerified) {
        setNotice('Your email is already verified.');
        await load();
      } else {
        if (res.devVerificationToken) {
          setVerifyToken(res.devVerificationToken);
        }
        setNotice(
          `Verification email sent to ${res.sentTo}. Click the link in your inbox or paste the token below.`
        );
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveOrSubmitEoi(submitNow: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch('/api/v1/applicant/eoi', {
        method: 'POST',
        json: {
          ...eoiForm,
          subjects: eoiForm.subjects.split(',').map((s) => s.trim()).filter(Boolean),
          gradeLevels: eoiForm.gradeLevels.split(',').map((s) => s.trim()).filter(Boolean),
          curricula: eoiForm.curricula.split(',').map((s) => s.trim()).filter(Boolean),
          languages: eoiForm.languages.split(',').map((s) => s.trim()).filter(Boolean),
          yearsExperience: Number(eoiForm.yearsExperience),
          expectedRateMinorPerHour: Number(eoiForm.expectedRateMinorPerHour),
          submitNow,
        },
      });
      setNotice(
        submitNow
          ? `EOI submitted! Confirmation Reference: ${res.referenceCode}`
          : `EOI draft saved (${res.referenceCode}).`
      );
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDocUpload(file: File | null) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const contentBase64 = await fileToBase64(file);
      await apiFetch('/api/v1/applicant/eoi/documents', {
        method: 'POST',
        json: { fileName: file.name, mimeType: file.type || 'application/pdf', contentBase64 },
      });
      setNotice(`Uploaded supporting document: ${file.name}`);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitAssessment(assessmentId: string) {
    const draft = assessmentDrafts[assessmentId];
    if (!draft?.text && !draft?.url) {
      setError('Enter your written response or submission URL before submitting.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/applicant/assessments/${assessmentId}/submit`, {
        method: 'POST',
        json: { submissionText: draft.text, submissionUrl: draft.url || undefined },
      });
      setNotice('Assessment response submitted for grading.');
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function respondInterview(interviewId: string, action: 'CONFIRM' | 'REQUEST_CHANGE') {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/applicant/interviews/${interviewId}/respond`, {
        method: 'POST',
        json: { action, note: interviewNotes[interviewId] || undefined },
      });
      setNotice(action === 'CONFIRM' ? 'Interview slot confirmed.' : 'Schedule change request sent to recruitment coordinator.');
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const appRow = data?.application;
  const user = data?.user;
  const canEditEoi = !appRow || appRow.stage === 'DRAFT' || Boolean(appRow.clarification_requested_note);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <M3Card variant="elevated" accent="google" className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap gap-2">
              <M3Chip tone="blue">Teacher Applicant Portal</M3Chip>
              {appRow?.reference_code && <M3Chip tone="green">Ref: {appRow.reference_code}</M3Chip>}
              {appRow?.stage && <M3Chip tone="yellow">Stage: {String(appRow.stage).replace(/_/g, ' ')}</M3Chip>}
            </div>
            <h1 className="mt-2.5 text-2xl sm:text-3xl font-bold text-m3-on-surface">
              {user ? `Welcome, ${user.fullName}` : 'Teacher Application'}
            </h1>
            <p className="mt-1 text-sm text-m3-on-surface-variant">
              Complete email verification, submit your Expression of Interest, track assessments &amp; interviews, and unlock training once selected.
            </p>
          </div>
          {user?.teacherLifecycleStatus === 'SELECTED_TRAINING' && (
            <Link
              href="/teacher/training"
              className="inline-flex items-center gap-2 rounded-full bg-m3-secondary text-white px-5 py-2.5 text-sm font-semibold shadow-m3-1"
            >
              <GraduationCap className="w-4 h-4" />
              Open Onboarding &amp; Training
            </Link>
          )}
          {user?.teacherLifecycleStatus === 'ACTIVE' && (
            <Link
              href="/teacher"
              className="inline-flex items-center gap-2 rounded-full bg-m3-primary text-white px-5 py-2.5 text-sm font-semibold shadow-m3-1"
            >
              Open Active Teacher Portal
            </Link>
          )}
        </div>

        {/* Stage progress strip */}
        {appRow?.stage && (
          <div className="mt-5 flex flex-wrap gap-1.5">
            {PIPELINE_STEPS.map((st, idx) => {
              const curIdx = PIPELINE_STEPS.indexOf(appRow.stage);
              const done = curIdx >= idx;
              return (
                <span
                  key={st}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                    st === appRow.stage
                      ? 'bg-m3-primary text-white'
                      : done
                        ? 'bg-m3-secondary-container text-m3-on-secondary-container'
                        : 'bg-m3-surface-container text-m3-on-surface-variant'
                  }`}
                >
                  {st.replace(/_/g, ' ')}
                </span>
              );
            })}
          </div>
        )}
      </M3Card>

      {notice && <M3Alert tone="success">{notice}</M3Alert>}
      {error && <M3Alert tone="error">{error}</M3Alert>}

      {/* Email Verification Gate */}
      {user && !user.emailVerified && (
        <M3Card variant="outlined" accent="yellow" className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-m3-on-surface">
              <MailCheck className="w-5 h-5 text-m3-tertiary" />
              Verify your email ({user.email}) before submitting your Expression of Interest
            </div>
            <M3Button type="button" variant="tonal" tone="blue" size="sm" disabled={busy} onClick={handleResendVerification}>
              <Send className="w-3.5 h-3.5" />
              Resend Verification Email
            </M3Button>
          </div>
          <p className="text-xs text-m3-on-surface-variant">
            Check your inbox (and spam folder) for the verification link, or paste the verification token below.
          </p>
          <form onSubmit={handleVerifyEmail} className="flex flex-wrap gap-2">
            <input
              value={verifyToken}
              onChange={(e) => setVerifyToken(e.target.value)}
              placeholder="Paste email verification token"
              required
              className="flex-1 min-w-[220px] rounded-m3-md border border-m3-outline-variant bg-white px-3.5 py-2 text-sm"
            />
            <M3Button type="submit" tone="blue" disabled={busy}>
              Verify Email
            </M3Button>
          </form>
        </M3Card>
      )}

      {/* Next Actions, Deadlines, Clarifications, Released Outcome */}
      {appRow && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <M3Card variant="elevated" accent="blue" className="p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-m3-on-surface">
              <Clock className="w-4 h-4 text-m3-primary" />
              Next Actions &amp; Deadlines
            </div>
            <p className="text-sm text-m3-on-surface">
              {appRow.next_action_text || 'Your application is in review. Watch this portal for assessment and interview updates.'}
            </p>
            {appRow.due_at && (
              <p className="text-xs font-semibold text-m3-primary">
                Current Stage Deadline: {new Date(appRow.due_at).toLocaleString()}
              </p>
            )}
            {appRow.clarification_requested_note && (
              <M3Alert tone="warning">
                <strong>Requested Additional Information:</strong> {appRow.clarification_requested_note}
              </M3Alert>
            )}
          </M3Card>

          <M3Card variant="elevated" accent="green" className="p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-m3-on-surface">
              <CheckCircle2 className="w-4 h-4 text-m3-secondary" />
              Released Decision &amp; Feedback
            </div>
            {appRow.released_outcome ? (
              <>
                <M3Chip tone={appRow.released_outcome === 'SELECTED' ? 'green' : 'yellow'}>
                  Outcome: {appRow.released_outcome}
                </M3Chip>
                <p className="text-sm text-m3-on-surface-variant">{appRow.released_feedback || 'No additional notes released.'}</p>
              </>
            ) : (
              <p className="text-sm text-m3-on-surface-variant">
                No final selection decision has been released yet. Internal review scorecards remain private to staff.
              </p>
            )}
          </M3Card>
        </div>
      )}

      {/* Assigned Assessments */}
      {(data?.assessments ?? []).length > 0 && (
        <M3Card variant="elevated" accent="yellow" className="p-6 space-y-4">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-m3-tertiary" />
            <h2 className="text-lg font-bold text-m3-on-surface">Assessments &amp; Teaching Demo</h2>
          </div>
          <div className="space-y-4">
            {data.assessments.map((asmt: any) => {
              const allowedAttempts = Number(asmt.max_attempts ?? 1) + Number(asmt.retakes_approved ?? 0);
              const canSubmit =
                ['ASSIGNED', 'RETAKE_APPROVED'].includes(asmt.status) &&
                Number(asmt.attempts_used ?? 0) < allowedAttempts;
              const draft = assessmentDrafts[asmt.id] ?? { text: '', url: '' };
              return (
                <div key={asmt.id} className="p-4 rounded-m3-lg border border-m3-outline-variant bg-m3-surface-low space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-m3-on-surface">{asmt.title}</h3>
                      <p className="text-xs text-m3-on-surface-variant">
                        Type: {asmt.assessment_type} · Attempts: {asmt.attempts_used}/{allowedAttempts}
                        {asmt.due_at ? ` · Due: ${new Date(asmt.due_at).toLocaleString()}` : ''}
                      </p>
                    </div>
                    <M3Chip tone={asmt.status === 'PASSED' ? 'green' : asmt.status === 'FAILED' ? 'red' : 'blue'}>
                      {asmt.status} {asmt.score != null ? `(${asmt.score}%)` : ''}
                    </M3Chip>
                  </div>
                  {asmt.instructions && <p className="text-sm text-m3-on-surface">{asmt.instructions}</p>}
                  {asmt.released_feedback && (
                    <M3Alert tone="info">
                      <strong>Released Feedback:</strong> {asmt.released_feedback}
                    </M3Alert>
                  )}
                  {canSubmit && (
                    <div className="space-y-2 pt-2">
                      <textarea
                        rows={3}
                        placeholder="Write your assessment submission or lesson plan..."
                        value={draft.text}
                        onChange={(e) =>
                          setAssessmentDrafts((p) => ({ ...p, [asmt.id]: { ...draft, text: e.target.value } }))
                        }
                        className="w-full rounded-m3-md border border-m3-outline-variant bg-white px-3 py-2 text-sm"
                      />
                      <div className="flex flex-wrap gap-2">
                        <input
                          placeholder="Optional video/slides URL"
                          value={draft.url}
                          onChange={(e) =>
                            setAssessmentDrafts((p) => ({ ...p, [asmt.id]: { ...draft, url: e.target.value } }))
                          }
                          className="flex-1 min-w-[200px] rounded-m3-md border border-m3-outline-variant bg-white px-3 py-2 text-sm"
                        />
                        <M3Button type="button" tone="blue" disabled={busy} onClick={() => submitAssessment(asmt.id)}>
                          <Send className="w-4 h-4" />
                          Submit Attempt
                        </M3Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </M3Card>
      )}

      {/* Scheduled Interviews */}
      {(data?.interviews ?? []).length > 0 && (
        <M3Card variant="elevated" accent="blue" className="p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Calendar className="w-5 h-5 text-m3-primary" />
            <h2 className="text-lg font-bold text-m3-on-surface">Interview Appointments</h2>
          </div>
          <div className="space-y-3">
            {data.interviews.map((iv: any) => (
              <div key={iv.id} className="p-4 rounded-m3-lg border border-m3-outline-variant bg-m3-surface-low flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-m3-on-surface">
                      Round {iv.round_number} ({iv.round_type || 'INTERVIEW'})
                    </h3>
                    <p className="text-xs text-m3-on-surface-variant">
                      {new Date(iv.scheduled_starts_at_utc).toLocaleString()} – {new Date(iv.scheduled_ends_at_utc).toLocaleTimeString()}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <M3Chip tone="blue">{iv.status}</M3Chip>
                    <M3Chip tone={iv.applicant_confirmation_status === 'CONFIRMED' ? 'green' : 'yellow'}>
                      Slot: {iv.applicant_confirmation_status || 'PENDING'}
                    </M3Chip>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {iv.meeting_link && (
                    <a
                      href={iv.meeting_link}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full bg-m3-primary text-white px-4 py-1.5 text-xs font-semibold"
                    >
                      Join Interview Room
                    </a>
                  )}
                  <M3Button type="button" size="sm" tone="green" disabled={busy} onClick={() => respondInterview(iv.id, 'CONFIRM')}>
                    Confirm Slot
                  </M3Button>
                  <input
                    placeholder="Reason / preferred alternate time..."
                    value={interviewNotes[iv.id] || ''}
                    onChange={(e) => setInterviewNotes((p) => ({ ...p, [iv.id]: e.target.value }))}
                    className="flex-1 min-w-[180px] rounded-full border border-m3-outline-variant bg-white px-3 py-1.5 text-xs"
                  />
                  <M3Button type="button" size="sm" variant="outlined" tone="blue" disabled={busy} onClick={() => respondInterview(iv.id, 'REQUEST_CHANGE')}>
                    Request Change
                  </M3Button>
                </div>
              </div>
            ))}
          </div>
        </M3Card>
      )}

      {/* EOI Form & Supporting Documents */}
      <M3Card variant="elevated" accent="green" className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-m3-secondary" />
            <h2 className="text-lg font-bold text-m3-on-surface">Expression of Interest (EOI)</h2>
          </div>
          {!canEditEoi && <M3Chip tone="neutral">Submitted (Read-Only Unless Clarification Requested)</M3Chip>}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="text-sm block">
            <span className="font-semibold">Full Name</span>
            <input disabled={!canEditEoi} value={eoiForm.fullName} onChange={(e) => setEoiForm({ ...eoiForm, fullName: e.target.value })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm" />
          </label>
          <label className="text-sm block">
            <span className="font-semibold">Preferred Time Zone</span>
            <select disabled={!canEditEoi} value={eoiForm.ianaTimeZone} onChange={(e) => setEoiForm({ ...eoiForm, ianaTimeZone: e.target.value })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm">
              {COMMON_TIME_ZONES.map((z) => (
                <option key={z.iana} value={z.iana}>{formatTimeZoneLabel(z.iana)}</option>
              ))}
            </select>
          </label>
          <label className="text-sm block">
            <span className="font-semibold">Subjects (comma-separated)</span>
            <input disabled={!canEditEoi} value={eoiForm.subjects} onChange={(e) => setEoiForm({ ...eoiForm, subjects: e.target.value })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm" />
          </label>
          <label className="text-sm block">
            <span className="font-semibold">Curricula</span>
            <input disabled={!canEditEoi} value={eoiForm.curricula} onChange={(e) => setEoiForm({ ...eoiForm, curricula: e.target.value })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm" />
          </label>
          <label className="text-sm block">
            <span className="font-semibold">Grades / Levels</span>
            <input disabled={!canEditEoi} value={eoiForm.gradeLevels} onChange={(e) => setEoiForm({ ...eoiForm, gradeLevels: e.target.value })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm" />
          </label>
          <label className="text-sm block">
            <span className="font-semibold">Languages</span>
            <input disabled={!canEditEoi} value={eoiForm.languages} onChange={(e) => setEoiForm({ ...eoiForm, languages: e.target.value })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm" />
          </label>
          <label className="text-sm block">
            <span className="font-semibold">Years Experience</span>
            <input type="number" min={0} disabled={!canEditEoi} value={eoiForm.yearsExperience} onChange={(e) => setEoiForm({ ...eoiForm, yearsExperience: Number(e.target.value) })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm" />
          </label>
          <label className="text-sm block">
            <span className="font-semibold">Preferred Schedule</span>
            <input disabled={!canEditEoi} value={eoiForm.preferredSchedule} onChange={(e) => setEoiForm({ ...eoiForm, preferredSchedule: e.target.value })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm" />
          </label>
        </div>

        <label className="text-sm block">
          <span className="font-semibold">Qualifications &amp; Certifications</span>
          <textarea rows={2} disabled={!canEditEoi} value={eoiForm.qualifications} onChange={(e) => setEoiForm({ ...eoiForm, qualifications: e.target.value })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm" />
        </label>

        <label className="text-sm block">
          <span className="font-semibold">Teaching Approach</span>
          <textarea rows={3} disabled={!canEditEoi} value={eoiForm.teachingApproach} onChange={(e) => setEoiForm({ ...eoiForm, teachingApproach: e.target.value })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm" />
        </label>

        {canEditEoi && (
          <div className="flex flex-wrap gap-3">
            <M3Button type="button" variant="outlined" tone="blue" disabled={busy} onClick={() => saveOrSubmitEoi(false)}>
              Save Draft
            </M3Button>
            <M3Button type="button" tone="green" disabled={busy} onClick={() => saveOrSubmitEoi(true)}>
              Submit Expression of Interest
            </M3Button>
          </div>
        )}

        {/* Supporting Documents */}
        <div className="pt-4 border-t border-m3-outline-variant/60 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-m3-on-surface">Supporting Documents (CV, Degrees, Certifications)</span>
            <label className="inline-flex items-center gap-1.5 rounded-full border border-m3-outline-variant bg-white px-3.5 py-1.5 text-xs font-semibold cursor-pointer hover:border-m3-primary">
              <Upload className="w-3.5 h-3.5" />
              Upload PDF / Image / DOCX
              <input type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg,.docx" onChange={(e) => handleDocUpload(e.target.files?.[0] ?? null)} />
            </label>
          </div>
          {(data?.documents ?? []).length === 0 ? (
            <p className="text-xs text-m3-on-surface-variant">No documents uploaded yet. Save draft first, then upload supporting credentials.</p>
          ) : (
            <ul className="space-y-1">
              {data.documents.map((doc: any) => (
                <li key={doc.id} className="text-xs flex items-center justify-between p-2 rounded-m3-md bg-m3-surface-low">
                  <span className="font-medium">{doc.file_name}</span>
                  <span className="text-m3-on-surface-variant">{Math.round((doc.size_bytes || 0) / 1024)} KB</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </M3Card>
    </div>
  );
}
