'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  DollarSign,
  Download,
  FileCheck2,
  GraduationCap,
  Mail,
  Plus,
  PlusCircle,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import {
  StaffAdminSettingsPanel,
  StaffClassOpsMonitorPanel,
  StaffTrainingOnboardingPanel,
} from '@/components/StaffExtendedTabs';
import { API_BASE_URL, apiFetch } from '@/lib/api';
import {
  COMMON_TIME_ZONES,
  formatMinorCurrency,
  formatTimeZoneLabel,
  hasPermission,
  type AuthUser,
} from '@tutoring/shared';
import {
  M3Alert,
  M3Button,
  M3Card,
  M3Chip,
  M3LoadingCards,
} from '@/components/m3/M3Primitives';

const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

interface StaffLearnerRow {
  id: string;
  fullName: string;
  email: string;
  ianaTimeZone: string;
  status: string;
  availableMinutes: number;
  reservedMinutes: number;
  usedMinutes: number;
}

interface StaffTeacherRow {
  id: string;
  fullName: string;
  email: string;
  ianaTimeZone: string;
  headline: string;
  subjects: string[];
  ruleCount: number;
  upcomingExceptionCount: number;
}

const QUEUE_META: Record<string, { label: string; accent: 'blue' | 'green' | 'yellow' | 'red' }> = {
  screening: { label: 'Screening', accent: 'blue' },
  interviews: { label: 'Interviews', accent: 'blue' },
  pendingAssessments: { label: 'Assessments', accent: 'blue' },
  trainingInProgress: { label: 'In Training', accent: 'green' },
  contracts: { label: 'Contracts', accent: 'green' },
  courseMatching: { label: 'Matching', accent: 'green' },
  bookingExceptions: { label: 'Booking Conflicts', accent: 'yellow' },
  openChangeRequests: { label: 'Change Requests', accent: 'yellow' },
  unconfirmedUpcoming: { label: 'Unconfirmed', accent: 'yellow' },
  pendingPayments: { label: 'Pending Orders', accent: 'yellow' },
  pendingHoursApprovals: { label: 'Hours Approvals', accent: 'yellow' },
  paymentDiscrepancies: { label: 'Pay Discrepancies', accent: 'red' },
  failedMediaJobs: { label: 'Failed Media', accent: 'red' },
};

function formatHoursFromMinutes(mins: number): string {
  const hrs = mins / 60;
  return Number.isInteger(hrs) ? `${hrs}h` : `${hrs.toFixed(1)}h`;
}

export default function StaffPortalPage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [queues, setQueues] = useState<Record<string, number>>({});
  const [tab, setTab] = useState<'recruitment' | 'training' | 'opsMonitor' | 'matching' | 'availability' | 'exceptions' | 'finance' | 'adminSettings' | 'audit'>('recruitment');
  const [applications, setApplications] = useState<any[]>([]);
  const [selectedApp, setSelectedApp] = useState<any | null>(null);
  const [courseRequests, setCourseRequests] = useState<any[]>([]);
  const [bookingExceptions, setBookingExceptions] = useState<any[]>([]);
  const [failedMedia, setFailedMedia] = useState<any[]>([]);
  const [compAccruals, setCompAccruals] = useState<any[]>([]);
  const [learners, setLearners] = useState<StaffLearnerRow[]>([]);
  const [learnerSearch, setLearnerSearch] = useState('');
  const [paymentOrders, setPaymentOrders] = useState<any[]>([]);
  const [orderFilter, setOrderFilter] = useState<'ALL' | 'PENDING' | 'PAID' | 'REFUNDED'>('ALL');
  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  const [confirmForm, setConfirmForm] = useState({
    paymentReference: '',
    reason: 'Payment verified manually by Admin/Finance',
  });
  const [hoursRequests, setHoursRequests] = useState<any[]>([]);
  const [managerEmail, setManagerEmail] = useState('manager@valktutoring.com');
  const [emailProvider, setEmailProvider] = useState('MOCK_EMAIL_SANDBOX');
  const [lastApprovalLink, setLastApprovalLink] = useState<string | null>(null);
  const [busyFinance, setBusyFinance] = useState(false);

  // Admin / Ops: Manage Teacher Availability
  const [staffTeachers, setStaffTeachers] = useState<StaffTeacherRow[]>([]);
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [teacherAvail, setTeacherAvail] = useState<{ rules: any[]; exceptions: any[] }>({ rules: [], exceptions: [] });
  const [teacherRuleForm, setTeacherRuleForm] = useState({
    dayOfWeek: 2,
    startLocalTime: '17:00',
    endLocalTime: '20:00',
    ianaTimeZone: 'Asia/Kolkata',
    slotDurationMinutes: 60,
    bufferMinutes: 15,
  });
  const [teacherExForm, setTeacherExForm] = useState({
    kind: 'BLOCK' as 'BLOCK' | 'ONE_OFF_OPEN',
    startsAtLocal: new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 16),
    endsAtLocal: new Date(Date.now() + 2 * 86400_000 + 2 * 3600_000).toISOString().slice(0, 16),
    reason: '',
  });
  const [busyAvail, setBusyAvail] = useState(false);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [scoreForm, setScoreForm] = useState({
    roundNumber: 1,
    subjectExpertise: 5,
    teachingAbility: 5,
    communication: 4,
    demonstrationLesson: 5,
    learnerFit: 5,
    referencesCheck: 4,
    recommendation: 'STRONG_YES',
    privateNotes: 'Strong structured explanation and whiteboard pacing.',
  });
  const [marginForm, setMarginForm] = useState({
    applicablePackageRateMinorPerHour: 6500,
    decision: 'APPROVED',
    reason: 'Projected gross margin meets >35% target threshold.',
  });
  const [adjustForm, setAdjustForm] = useState({ learnerId: '', minutesDelta: 60, reason: '' });

  async function loadAll(initialLoad = false) {
    setError(null);
    try {
      const me = await apiFetch<{ user: AuthUser }>('/api/v1/auth/me');
      setUser(me.user);
      if (initialLoad) {
        if (me.user.role === 'FINANCE') setTab('finance');
        else if (me.user.role === 'TRAINING_COORDINATOR' || me.user.role === 'ONBOARDING_STAFF') setTab('training');
        else if (me.user.role === 'OPS') setTab('opsMonitor');
      }
      const qRes = await apiFetch<{ queues: Record<string, number> }>('/api/v1/staff/queues/summary');
      setQueues(qRes.queues);

      if (hasPermission(me.user.role, 'eoi:read_all')) {
        const aRes = await apiFetch('/api/v1/staff/applications');
        setApplications(aRes.applications);
      } else if (me.user.role === 'INTERVIEWER') {
        const iRes = await apiFetch('/api/v1/staff/interviews/mine');
        setApplications(iRes.assignments);
      }
      if (hasPermission(me.user.role, 'matching:manage')) {
        const cRes = await apiFetch('/api/v1/staff/course-requests');
        setCourseRequests(cRes.requests);
      }
      if (hasPermission(me.user.role, 'bookings:manage_all')) {
        const [eRes, tRes] = await Promise.all([
          apiFetch('/api/v1/staff/bookings/exceptions'),
          apiFetch<{ teachers: StaffTeacherRow[] }>('/api/v1/staff/teachers'),
        ]);
        setBookingExceptions(eRes.exceptions);
        setStaffTeachers(tRes.teachers);
        const targetTid = selectedTeacherId || tRes.teachers[0]?.id || '';
        if (targetTid) {
          if (!selectedTeacherId) {
            setSelectedTeacherId(targetTid);
            const tObj = tRes.teachers.find((t) => t.id === targetTid);
            if (tObj?.ianaTimeZone) {
              setTeacherRuleForm((prev) => ({ ...prev, ianaTimeZone: tObj.ianaTimeZone }));
            }
          }
          const avRes = await apiFetch(`/api/v1/staff/teachers/${targetTid}/availability`);
          setTeacherAvail({ rules: avRes.rules ?? [], exceptions: avRes.exceptions ?? [] });
        }
      }
      if (hasPermission(me.user.role, 'media:retry_jobs')) {
        const mRes = await apiFetch('/api/v1/staff/media/failed');
        setFailedMedia(mRes.failedSessions);
      }
      if (hasPermission(me.user.role, 'finance:adjust_hours')) {
        const [lRes, hrRes] = await Promise.all([
          apiFetch<{ learners: StaffLearnerRow[] }>('/api/v1/staff/learners'),
          apiFetch<{ managerEmail: string; emailProvider: string; requests: any[] }>('/api/v1/staff/hours-requests'),
        ]);
        setLearners(lRes.learners);
        setHoursRequests(hrRes.requests ?? []);
        setManagerEmail(hrRes.managerEmail);
        setEmailProvider(hrRes.emailProvider);
        setAdjustForm((prev) =>
          prev.learnerId || lRes.learners.length === 0 ? prev : { ...prev, learnerId: lRes.learners[0].id }
        );
      }
      if (hasPermission(me.user.role, 'finance:reconcile_payments')) {
        const pRes = await apiFetch<{ orders: any[] }>('/api/v1/staff/payments');
        setPaymentOrders(pRes.orders);
      }
      if (hasPermission(me.user.role, 'finance:manage_compensation')) {
        const compRes = await apiFetch('/api/v1/staff/compensation');
        setCompAccruals(compRes.accruals);
      }
      if (hasPermission(me.user.role, 'admin:view_audit_logs')) {
        const logRes = await apiFetch('/api/v1/admin/audit-logs');
        setAuditLogs(logRes.logs);
      }
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    loadAll(true);
  }, []);

  async function inspectApp(id: string) {
    try {
      const detail = await apiFetch(`/api/v1/staff/applications/${id}`);
      setSelectedApp(detail);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function transitionApp(id: string, targetStage: string) {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/v1/staff/applications/${id}/transition`, {
        method: 'POST',
        json: { targetStage, reason: `Advanced via Staff Portal to ${targetStage}` },
      });
      setNotice(`Application transitioned to ${targetStage}.`);
      await loadAll();
      await inspectApp(id);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function submitScorecard(id: string) {
    setError(null);
    try {
      await apiFetch(`/api/v1/staff/applications/${id}/scorecards`, {
        method: 'POST',
        json: scoreForm,
      });
      setNotice(`Scorecard submitted for Round ${scoreForm.roundNumber}.`);
      await inspectApp(id);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function submitMarginReview(id: string) {
    setError(null);
    try {
      const res = await apiFetch(`/api/v1/staff/applications/${id}/margin-review`, {
        method: 'POST',
        json: marginForm,
      });
      setNotice(
        `Margin decision recorded (${res.decision}). Projected Gross Margin: ${res.projection.projectedGrossMarginPct}%.`
      );
      await inspectApp(id);
    } catch (err: any) {
      setError(err.message);
    }
  }

  if (!user) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12">
        {error ? (
          <M3Alert tone="error">
            {error} — <Link href="/login" className="underline font-bold">Staff Sign-In (MFA Required)</Link>
          </M3Alert>
        ) : (
          <M3LoadingCards count={3} />
        )}
      </div>
    );
  }

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-7 space-y-6">
      {/* Staff Governance Header */}
      <M3Card variant="elevated" accent="google" className="p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <M3Chip tone="blue">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Role: {user.role}
            </M3Chip>
            <M3Chip tone="green">MFA Verified</M3Chip>
          </div>
          <h1 className="mt-2 text-2xl sm:text-3xl font-bold text-m3-on-surface">
            Staff Operations &amp; Governance Portal
          </h1>
          <p className="text-xs sm:text-sm text-m3-on-surface-variant mt-0.5">
            Compact operational queues with strict server-side RBAC and immutable audit logging.
          </p>
        </div>
        <M3Button type="button" variant="tonal" tone="blue" size="sm" onClick={() => loadAll()}>
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Refresh Queues
        </M3Button>
      </M3Card>

      {/* Queue KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {Object.entries(queues).map(([k, count]) => {
          const meta = QUEUE_META[k] ?? { label: k, accent: 'blue' as const };
          return (
            <M3Card key={k} variant="elevated" accent={meta.accent} className="p-3.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-m3-on-surface-variant truncate">
                {meta.label}
              </div>
              <div className="mt-1 text-2xl font-bold text-m3-on-surface">{count}</div>
            </M3Card>
          );
        })}
      </div>

      {notice && <M3Alert tone="success">{notice}</M3Alert>}
      {error && <M3Alert tone="error">{error}</M3Alert>}

      {/* M3 Pill Tabs */}
      <div
        role="tablist"
        className="flex flex-wrap items-center gap-1.5 bg-white p-1.5 rounded-2xl border border-m3-outline-variant/70 shadow-m3-1 w-fit max-w-full text-xs"
      >
        {(
          [
            ['recruitment', 'Recruitment & Contracts', ClipboardList],
            ...(hasPermission(user.role, 'training:review_readiness') || hasPermission(user.role, 'onboarding:activate_teacher')
              ? ([['training', 'Training & Activation', GraduationCap]] as const)
              : []),
            ...(hasPermission(user.role, 'reminders:monitor_all')
              ? ([['opsMonitor', 'Class Ops Monitor', Bell]] as const)
              : []),
            ['matching', 'Course Matching', Users],
            ...(hasPermission(user.role, 'bookings:manage_all')
              ? ([['availability', 'Teacher Availability', CalendarClock]] as const)
              : []),
            ['exceptions', 'Exceptions & Media', AlertTriangle],
            [
              'finance',
              (queues.pendingPayments ?? 0) + (queues.pendingHoursApprovals ?? 0) > 0
                ? `Finance & Comp (${(queues.pendingPayments ?? 0) + (queues.pendingHoursApprovals ?? 0)} pending)`
                : 'Finance & Comp',
              DollarSign,
            ],
            ...(hasPermission(user.role, 'admin:manage_roles')
              ? ([['adminSettings', 'Admin & Policies', Settings]] as const)
              : []),
            ['audit', 'Audit Trail', FileCheck2],
          ] as const
        ).map(([k, label, Icon]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full font-semibold transition ${
              tab === k
                ? 'bg-m3-primary text-white shadow-m3-1'
                : 'text-m3-on-surface-variant hover:bg-m3-surface-container'
            }`}
          >
            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {/* Recruitment Pipeline: Compact Scannable Table + Detail Drawer */}
      {tab === 'recruitment' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <M3Card variant="elevated" className="lg:col-span-5 p-4 space-y-3">
            <h2 className="font-bold text-sm text-m3-on-surface">
              Teacher Applications ({applications.length})
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-m3-surface-container text-m3-on-surface-variant uppercase">
                  <tr>
                    <th className="px-2.5 py-2 rounded-l-lg">Applicant</th>
                    <th className="px-2.5 py-2">Stage</th>
                    <th className="px-2.5 py-2 rounded-r-lg">Aging</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-m3-outline-variant/60">
                  {applications.map((a) => {
                    const id = a.application_id ?? a.id;
                    const active = selectedApp?.application?.id === id;
                    return (
                      <tr
                        key={id}
                        onClick={() => inspectApp(id)}
                        className={`cursor-pointer transition ${
                          active ? 'bg-m3-primary-container-soft/70' : 'hover:bg-m3-surface-low'
                        }`}
                      >
                        <td className="px-2.5 py-2.5">
                          <div className="font-bold text-m3-on-surface">{a.full_name}</div>
                          <div className="text-[11px] text-m3-on-surface-variant">{a.applicant_email}</div>
                        </td>
                        <td className="px-2.5 py-2.5">
                          <M3Chip tone={a.stage === 'ACTIVE' ? 'green' : 'blue'}>{a.stage}</M3Chip>
                        </td>
                        <td className="px-2.5 py-2.5 text-m3-on-surface-variant font-mono">
                          {a.agingHours !== undefined ? `${a.agingHours}h` : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </M3Card>

          <M3Card variant="elevated" className="lg:col-span-7 p-6 space-y-5">
            {!selectedApp ? (
              <p className="text-sm text-m3-on-surface-variant py-8 text-center">
                Select an applicant row to inspect gates, submit scorecards, evaluate margin, or manage contracts.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-m3-outline-variant/60">
                  <div>
                    <h3 className="text-xl font-bold text-m3-on-surface">{selectedApp.application.full_name}</h3>
                    <p className="text-xs text-m3-on-surface-variant mt-0.5">
                      {selectedApp.application.applicant_email} · {formatTimeZoneLabel(selectedApp.application.iana_time_zone)}
                    </p>
                  </div>
                  <M3Chip tone="blue" className="text-xs px-3 py-1">{selectedApp.application.stage}</M3Chip>
                </div>

                <div className="flex flex-wrap gap-1.5 text-xs">
                  {['SCREENING', 'INTERVIEW_ROUND_1', 'INTERVIEW_ROUND_2', 'FINAL_REVIEW', 'CONTRACT_PENDING'].map((st) => (
                    <M3Button
                      key={st}
                      type="button"
                      variant="outlined"
                      tone="blue"
                      size="sm"
                      onClick={() => transitionApp(selectedApp.application.id, st)}
                    >
                      → {st}
                    </M3Button>
                  ))}
                </div>

                {hasPermission(user.role, 'eoi:submit_scorecard') && (
                  <div className="p-4 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant space-y-3 text-xs">
                    <div className="font-bold text-m3-on-surface">Submit Private Interview Scorecard</div>
                    <div className="flex flex-wrap gap-3">
                      <label className="font-semibold">
                        Round:
                        <input
                          type="number"
                          min={1}
                          max={5}
                          value={scoreForm.roundNumber}
                          onChange={(e) => setScoreForm({ ...scoreForm, roundNumber: Number(e.target.value) })}
                          className="ml-1.5 w-14 rounded border border-m3-outline-variant px-2 py-1 bg-white"
                        />
                      </label>
                      <label className="font-semibold">
                        Recommendation:
                        <select
                          value={scoreForm.recommendation}
                          onChange={(e) => setScoreForm({ ...scoreForm, recommendation: e.target.value })}
                          className="ml-1.5 rounded border border-m3-outline-variant px-2 py-1 bg-white"
                        >
                          <option value="STRONG_YES">STRONG_YES</option>
                          <option value="YES">YES</option>
                          <option value="HOLD">HOLD</option>
                          <option value="NO">NO</option>
                        </select>
                      </label>
                    </div>
                    <textarea
                      rows={2}
                      value={scoreForm.privateNotes}
                      onChange={(e) => setScoreForm({ ...scoreForm, privateNotes: e.target.value })}
                      className="w-full rounded-m3-md border border-m3-outline-variant p-2.5 bg-white"
                    />
                    <M3Button type="button" tone="blue" size="sm" onClick={() => submitScorecard(selectedApp.application.id)}>
                      Save Private Scorecard
                    </M3Button>
                  </div>
                )}

                {hasPermission(user.role, 'eoi:approve_margin') && (
                  <div className="p-4 rounded-m3-lg bg-m3-tertiary-container-soft border border-m3-tertiary-container space-y-3 text-xs">
                    <div className="font-bold text-m3-on-tertiary-container">
                      Finance Margin Evaluation (Restricted Visibility)
                    </div>
                    <div>
                      Applicant Expected Rate:{' '}
                      <strong>
                        {formatMinorCurrency(
                          selectedApp.application.expected_rate_minor_per_hour ?? 0,
                          selectedApp.application.currency
                        )}
                        /hr
                      </strong>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="font-semibold">
                        Package Rate (cents/hr):
                        <input
                          type="number"
                          value={marginForm.applicablePackageRateMinorPerHour}
                          onChange={(e) =>
                            setMarginForm({ ...marginForm, applicablePackageRateMinorPerHour: Number(e.target.value) })
                          }
                          className="ml-1.5 w-24 rounded border border-m3-tertiary/40 px-2 py-1 bg-white"
                        />
                      </label>
                      <select
                        value={marginForm.decision}
                        onChange={(e) => setMarginForm({ ...marginForm, decision: e.target.value })}
                        className="rounded border border-m3-tertiary/40 px-2 py-1 bg-white"
                      >
                        <option value="APPROVED">APPROVED</option>
                        <option value="COUNTER_OFFER">COUNTER_OFFER</option>
                        <option value="REJECTED">REJECTED</option>
                      </select>
                      <M3Button type="button" tone="yellow" size="sm" onClick={() => submitMarginReview(selectedApp.application.id)}>
                        Record Margin Decision
                      </M3Button>
                    </div>
                  </div>
                )}

                {hasPermission(user.role, 'eoi:manage_contracts') && (
                  <div className="p-4 rounded-m3-lg bg-m3-primary-container-soft/60 border border-m3-primary-container flex flex-wrap gap-2.5 text-xs">
                    <M3Button
                      type="button"
                      tone="blue"
                      size="sm"
                      onClick={async () => {
                        try {
                          const res = await apiFetch(
                            `/api/v1/staff/applications/${selectedApp.application.id}/contracts/send`,
                            {
                              method: 'POST',
                              json: { templateId: 'TPL-INDEPENDENT-TUTOR-CA', templateVersion: '2026.1' },
                            }
                          );
                          setNotice(`Contract dispatched (${res.providerEnvelopeId}).`);
                          await inspectApp(selectedApp.application.id);
                        } catch (err: any) {
                          setError(err.message);
                        }
                      }}
                    >
                      Send Contract Envelope
                    </M3Button>
                    <M3Button
                      type="button"
                      tone="green"
                      size="sm"
                      onClick={async () => {
                        try {
                          await apiFetch(
                            `/api/v1/staff/applications/${selectedApp.application.id}/contracts/legal-approve`,
                            { method: 'POST', json: {} }
                          );
                          setNotice('Legal contract approval recorded.');
                          await inspectApp(selectedApp.application.id);
                        } catch (err: any) {
                          setError(err.message);
                        }
                      }}
                    >
                      Grant Legal Approval
                    </M3Button>
                  </div>
                )}

                <div>
                  <h4 className="font-bold text-xs text-m3-on-surface mb-1.5">Transition History</h4>
                  <ul className="space-y-1 text-xs text-m3-on-surface-variant">
                    {selectedApp.transitions.map((t: any) => (
                      <li key={t.id}>
                        {t.from_stage} → <strong className="text-m3-on-surface">{t.to_stage}</strong> ({t.reason ?? 'No note'})
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            )}
          </M3Card>
        </div>
      )}

      {tab === 'matching' && (
        <M3Card variant="elevated" className="p-5">
          <h2 className="font-bold text-sm text-m3-on-surface mb-3">Course Matching Queue ({courseRequests.length})</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-m3-surface-container text-m3-on-surface-variant uppercase">
                <tr>
                  <th className="px-3 py-2.5 rounded-l-lg">Learner</th>
                  <th className="px-3 py-2.5">Subject &amp; Level</th>
                  <th className="px-3 py-2.5">Goals</th>
                  <th className="px-3 py-2.5 rounded-r-lg">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-m3-outline-variant/60">
                {courseRequests.map((cr) => (
                  <tr key={cr.id} className="hover:bg-m3-surface-low">
                    <td className="px-3 py-2.5 font-semibold text-m3-on-surface">{cr.learner_name}</td>
                    <td className="px-3 py-2.5">{cr.subject} ({cr.grade_or_level})</td>
                    <td className="px-3 py-2.5 text-m3-on-surface-variant">{cr.goals}</td>
                    <td className="px-3 py-2.5"><M3Chip tone="blue">{cr.status}</M3Chip></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </M3Card>
      )}

      {tab === 'availability' && hasPermission(user.role, 'bookings:manage_all') && (() => {
        const selectedTeacher = staffTeachers.find((t) => t.id === selectedTeacherId) ?? null;

        async function loadTeacherSchedule(tid: string) {
          setSelectedTeacherId(tid);
          const tObj = staffTeachers.find((t) => t.id === tid);
          if (tObj?.ianaTimeZone) {
            setTeacherRuleForm((prev) => ({ ...prev, ianaTimeZone: tObj.ianaTimeZone }));
          }
          try {
            const av = await apiFetch(`/api/v1/staff/teachers/${tid}/availability`);
            setTeacherAvail({ rules: av.rules ?? [], exceptions: av.exceptions ?? [] });
          } catch (err: any) {
            setError(err.message);
          }
        }

        return (
          <div className="space-y-5">
            <M3Card variant="elevated" accent="blue" className="p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-bold text-sm text-m3-on-surface flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4 text-m3-primary" aria-hidden="true" />
                  Manage Teacher Availability (Admin &amp; Operations)
                </h2>
                <p className="text-xs text-m3-on-surface-variant mt-0.5">
                  Add or remove weekly teaching windows and one-off date blocks on a teacher&apos;s behalf. Changes are audited and the teacher is notified automatically.
                </p>
              </div>
              <div className="min-w-[260px]">
                <select
                  aria-label="Select teacher to manage availability"
                  value={selectedTeacherId}
                  onChange={(e) => loadTeacherSchedule(e.target.value)}
                  className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-xs font-semibold text-m3-on-surface"
                >
                  {staffTeachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.fullName} ({t.email}) · {t.ruleCount} weekly rules
                    </option>
                  ))}
                </select>
              </div>
            </M3Card>

            {selectedTeacher && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Weekly Recurring Rules */}
                <M3Card variant="elevated" accent="blue" className="lg:col-span-6 p-5 space-y-4 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-sm text-m3-on-surface">
                      Weekly Recurring Windows — {selectedTeacher.fullName}
                    </h3>
                    <M3Chip tone="blue">{formatTimeZoneLabel(selectedTeacher.ianaTimeZone)}</M3Chip>
                  </div>

                  <ul className="space-y-2">
                    {teacherAvail.rules.length === 0 ? (
                      <li className="p-3 rounded-m3-md bg-m3-surface-low text-m3-on-surface-variant">
                        No active weekly windows configured for this teacher.
                      </li>
                    ) : (
                      teacherAvail.rules.map((r) => (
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
                            aria-label="Remove teacher availability rule"
                            disabled={busyAvail}
                            onClick={async () => {
                              setBusyAvail(true);
                              setError(null);
                              try {
                                await apiFetch(`/api/v1/staff/teachers/${selectedTeacher.id}/availability/rules/${r.id}`, {
                                  method: 'DELETE',
                                });
                                setNotice(`Removed availability window for ${selectedTeacher.fullName}.`);
                                await loadTeacherSchedule(selectedTeacher.id);
                                await loadAll();
                              } catch (err: any) {
                                setError(err.message);
                              } finally {
                                setBusyAvail(false);
                              }
                            }}
                            className="p-2 rounded-full text-m3-error hover:bg-m3-error-container-soft transition"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </li>
                      ))
                    )}
                  </ul>

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setBusyAvail(true);
                      setError(null);
                      setNotice(null);
                      try {
                        await apiFetch(`/api/v1/staff/teachers/${selectedTeacher.id}/availability/rules`, {
                          method: 'POST',
                          json: teacherRuleForm,
                        });
                        setNotice(`Added ${DAYS[teacherRuleForm.dayOfWeek]} ${teacherRuleForm.startLocalTime}–${teacherRuleForm.endLocalTime} for ${selectedTeacher.fullName}.`);
                        await loadTeacherSchedule(selectedTeacher.id);
                        await loadAll();
                      } catch (err: any) {
                        setError(err.message);
                      } finally {
                        setBusyAvail(false);
                      }
                    }}
                    className="pt-4 border-t border-m3-outline-variant/60 grid grid-cols-2 gap-2.5"
                  >
                    <select
                      value={teacherRuleForm.dayOfWeek}
                      onChange={(e) => setTeacherRuleForm({ ...teacherRuleForm, dayOfWeek: Number(e.target.value) })}
                      className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                    >
                      {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                        <option key={d} value={d}>{DAYS[d]}</option>
                      ))}
                    </select>
                    <select
                      value={teacherRuleForm.ianaTimeZone}
                      onChange={(e) => setTeacherRuleForm({ ...teacherRuleForm, ianaTimeZone: e.target.value })}
                      className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                    >
                      {COMMON_TIME_ZONES.map((z) => (
                        <option key={z.iana} value={z.iana}>{formatTimeZoneLabel(z.iana)}</option>
                      ))}
                    </select>
                    <input
                      type="time"
                      value={teacherRuleForm.startLocalTime}
                      onChange={(e) => setTeacherRuleForm({ ...teacherRuleForm, startLocalTime: e.target.value })}
                      className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                    />
                    <input
                      type="time"
                      value={teacherRuleForm.endLocalTime}
                      onChange={(e) => setTeacherRuleForm({ ...teacherRuleForm, endLocalTime: e.target.value })}
                      className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                    />
                    <div className="col-span-2">
                      <M3Button type="submit" tone="blue" fullWidth disabled={busyAvail}>
                        <Plus className="w-4 h-4" aria-hidden="true" />
                        Add Weekly Availability for {selectedTeacher.fullName}
                      </M3Button>
                    </div>
                  </form>
                </M3Card>

                {/* One-Off Blocks & Extra Openings */}
                <M3Card variant="elevated" accent="yellow" className="lg:col-span-6 p-5 space-y-4 text-xs">
                  <h3 className="font-bold text-sm text-m3-on-surface">
                    One-Off Date Blocks &amp; Extra Openings
                  </h3>

                  <ul className="space-y-2">
                    {teacherAvail.exceptions.length === 0 ? (
                      <li className="p-3 rounded-m3-md bg-m3-surface-low text-m3-on-surface-variant">
                        No one-off schedule overrides for this teacher.
                      </li>
                    ) : (
                      teacherAvail.exceptions.map((ex) => (
                        <li
                          key={ex.id}
                          className="flex items-center justify-between gap-2 p-3 rounded-m3-md bg-m3-surface-low border border-m3-outline-variant/70"
                        >
                          <div>
                            <div className="flex items-center gap-1.5">
                              <M3Chip tone={ex.kind === 'BLOCK' ? 'red' : 'green'}>
                                {ex.kind === 'BLOCK' ? 'Block' : 'Extra Open'}
                              </M3Chip>
                              {ex.reason && <span className="font-semibold text-m3-on-surface">{ex.reason}</span>}
                            </div>
                            <div className="text-m3-on-surface-variant mt-1">
                              {new Date(ex.starts_at_utc).toLocaleString()} → {new Date(ex.ends_at_utc).toLocaleString()}
                            </div>
                          </div>
                          <button
                            type="button"
                            aria-label="Remove teacher schedule exception"
                            disabled={busyAvail}
                            onClick={async () => {
                              setBusyAvail(true);
                              try {
                                await apiFetch(`/api/v1/staff/teachers/${selectedTeacher.id}/availability/exceptions/${ex.id}`, {
                                  method: 'DELETE',
                                });
                                setNotice('Schedule exception removed.');
                                await loadTeacherSchedule(selectedTeacher.id);
                              } catch (err: any) {
                                setError(err.message);
                              } finally {
                                setBusyAvail(false);
                              }
                            }}
                            className="p-2 rounded-full text-m3-error hover:bg-m3-error-container-soft transition"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </li>
                      ))
                    )}
                  </ul>

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setBusyAvail(true);
                      setError(null);
                      setNotice(null);
                      try {
                        const res = await apiFetch(`/api/v1/staff/teachers/${selectedTeacher.id}/availability/exceptions`, {
                          method: 'POST',
                          json: {
                            kind: teacherExForm.kind,
                            startsAtUtc: new Date(teacherExForm.startsAtLocal).toISOString(),
                            endsAtUtc: new Date(teacherExForm.endsAtLocal).toISOString(),
                            reason: teacherExForm.reason.trim() || undefined,
                          },
                        });
                        setNotice(
                          `Added ${teacherExForm.kind === 'BLOCK' ? 'time-off block' : 'extra open slot'} for ${selectedTeacher.fullName}.${res.conflictedBookingIdsRoutedToOps?.length ? ` ${res.conflictedBookingIdsRoutedToOps.length} booking(s) flagged for review.` : ''}`
                        );
                        setTeacherExForm((prev) => ({ ...prev, reason: '' }));
                        await loadTeacherSchedule(selectedTeacher.id);
                      } catch (err: any) {
                        setError(err.message);
                      } finally {
                        setBusyAvail(false);
                      }
                    }}
                    className="pt-4 border-t border-m3-outline-variant/60 space-y-2.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <select
                        value={teacherExForm.kind}
                        onChange={(e) => setTeacherExForm({ ...teacherExForm, kind: e.target.value as 'BLOCK' | 'ONE_OFF_OPEN' })}
                        className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                      >
                        <option value="BLOCK">Block Time Off</option>
                        <option value="ONE_OFF_OPEN">Add Extra Open Slot</option>
                      </select>
                      <input
                        placeholder="Reason / Note (optional)"
                        value={teacherExForm.reason}
                        onChange={(e) => setTeacherExForm({ ...teacherExForm, reason: e.target.value })}
                        className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="datetime-local"
                        required
                        value={teacherExForm.startsAtLocal}
                        onChange={(e) => setTeacherExForm({ ...teacherExForm, startsAtLocal: e.target.value })}
                        className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                      />
                      <input
                        type="datetime-local"
                        required
                        value={teacherExForm.endsAtLocal}
                        onChange={(e) => setTeacherExForm({ ...teacherExForm, endsAtLocal: e.target.value })}
                        className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                      />
                    </div>
                    <M3Button type="submit" tone={teacherExForm.kind === 'BLOCK' ? 'yellow' : 'green'} fullWidth disabled={busyAvail}>
                      <Plus className="w-4 h-4" aria-hidden="true" />
                      Save Override for {selectedTeacher.fullName}
                    </M3Button>
                  </form>
                </M3Card>
              </div>
            )}
          </div>
        );
      })()}

      {tab === 'exceptions' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <M3Card variant="elevated" accent="yellow" className="p-5 space-y-3 text-xs">
            <h2 className="font-bold text-sm text-m3-on-surface">Booking Conflicts / Exceptions ({bookingExceptions.length})</h2>
            {bookingExceptions.length === 0 ? (
              <p className="text-m3-on-surface-variant">No open booking exceptions.</p>
            ) : (
              bookingExceptions.map((b) => (
                <div key={b.id} className="p-3.5 rounded-m3-lg bg-m3-tertiary-container-soft border border-m3-tertiary-container">
                  <div className="font-bold text-m3-on-tertiary-container">{b.subject}: {b.learner_name} with {b.teacher_name}</div>
                  <div className="text-m3-on-surface-variant mt-0.5">{b.starts_at_utc}</div>
                </div>
              ))
            )}
          </M3Card>
          <M3Card variant="elevated" accent="red" className="p-5 space-y-3 text-xs">
            <h2 className="font-bold text-sm text-m3-on-surface">Failed Recording / Transcript Jobs ({failedMedia.length})</h2>
            {failedMedia.length === 0 ? (
              <p className="text-m3-on-surface-variant">All recording and transcript jobs are healthy.</p>
            ) : (
              failedMedia.map((m) => (
                <div key={m.booking_id} className="p-3.5 rounded-m3-lg bg-m3-error-container-soft border border-m3-error-container flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-m3-on-error-container">{m.subject} ({m.learner_name})</div>
                    <div className="text-m3-on-surface-variant">Rec: {m.recording_status} · Transcript: {m.transcript_status}</div>
                  </div>
                  <M3Button
                    type="button"
                    tone="red"
                    size="sm"
                    onClick={async () => {
                      await apiFetch(`/api/v1/staff/sessions/${m.booking_id}/retry-media`, { method: 'POST', json: {} });
                      setNotice('Retry queued.');
                      await loadAll();
                    }}
                  >
                    Retry Job
                  </M3Button>
                </div>
              ))
            )}
          </M3Card>
        </div>
      )}

      {tab === 'finance' && (
        <div className="space-y-6">
          {/* 1. Package Purchase Orders — Manual Confirmation & Reconciliation */}
          {hasPermission(user.role, 'finance:reconcile_payments') && (() => {
            const pendingCount = paymentOrders.filter((o) => o.status === 'PENDING' || o.status === 'DISCREPANCY' || o.status === 'FAILED').length;
            const paidCount = paymentOrders.filter((o) => o.status === 'PAID').length;
            const refundedCount = paymentOrders.filter((o) => o.status === 'REFUNDED').length;
            const filteredOrders = paymentOrders.filter((o) => {
              if (orderFilter === 'ALL') return true;
              if (orderFilter === 'PENDING') return o.status === 'PENDING' || o.status === 'DISCREPANCY' || o.status === 'FAILED';
              return o.status === orderFilter;
            });

            return (
              <M3Card variant="elevated" accent="blue" className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-bold text-sm text-m3-on-surface flex items-center gap-1.5">
                      <CreditCard className="w-4 h-4 text-m3-primary" aria-hidden="true" />
                      Package Purchase Orders — Manual Confirmation ({paymentOrders.length})
                    </h2>
                    <p className="text-xs text-m3-on-surface-variant mt-0.5">
                      Confirm pending package orders once offline payment (bank transfer / UPI / Zelle / cash) is verified. Credits hours idempotently and sends a receipt notification.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {(
                      [
                        ['ALL', `All (${paymentOrders.length})`],
                        ['PENDING', `Pending (${pendingCount})`],
                        ['PAID', `Paid (${paidCount})`],
                        ['REFUNDED', `Refunded (${refundedCount})`],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setOrderFilter(key)}
                        className={`px-3 py-1.5 rounded-full font-semibold border transition ${
                          orderFilter === key
                            ? 'bg-m3-primary text-white border-m3-primary'
                            : 'bg-m3-surface-low text-m3-on-surface-variant border-m3-outline-variant hover:border-m3-primary'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredOrders.length === 0 ? (
                  <p className="text-xs text-m3-on-surface-variant py-4 text-center bg-m3-surface-low rounded-m3-md">
                    No {orderFilter === 'ALL' ? '' : orderFilter.toLowerCase() + ' '}package orders yet. When a student or guardian clicks Buy Hours Package, the pending order appears here for confirmation.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-m3-surface-container uppercase text-m3-on-surface-variant">
                        <tr>
                          <th className="px-3 py-2.5 rounded-l-lg">Student</th>
                          <th className="px-3 py-2.5">Package &amp; Hours</th>
                          <th className="px-3 py-2.5">Total</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5">Created / Receipt</th>
                          <th className="px-3 py-2.5 rounded-r-lg text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-m3-outline-variant/60">
                        {filteredOrders.map((order) => {
                          const totalMinor = Number(order.amount_minor ?? 0) + Number(order.tax_minor ?? 0);
                          const canConfirm = order.status !== 'PAID' && order.status !== 'REFUNDED';
                          const isConfirming = confirmingOrderId === order.id;
                          const pkgName = order.package_name ?? order.terms_snapshot_json?.packageName ?? 'Tutoring Package';
                          return (
                            <React.Fragment key={order.id}>
                              <tr className={canConfirm ? 'bg-m3-tertiary-container-soft/35 hover:bg-m3-tertiary-container-soft/60' : 'hover:bg-m3-surface-low'}>
                                <td className="px-3 py-2.5">
                                  <div className="font-semibold text-m3-on-surface">{order.learner_name}</div>
                                  <div className="text-[11px] text-m3-on-surface-variant">{order.learner_email}</div>
                                  {order.purchaser_user_id && order.purchaser_user_id !== order.learner_user_id && (
                                    <div className="text-[10px] text-m3-primary font-medium mt-0.5">
                                      Ordered by: {order.purchaser_name}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="font-semibold text-m3-on-surface">{pkgName}</div>
                                  <div className="text-[11px] text-m3-on-surface-variant">
                                    +{formatHoursFromMinutes(order.minutes_granted)} ({order.minutes_granted} min)
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 font-bold text-m3-on-surface">
                                  {formatMinorCurrency(totalMinor, order.currency)}
                                  {Number(order.tax_minor ?? 0) > 0 && (
                                    <div className="text-[10px] font-normal text-m3-on-surface-variant">
                                      incl. {formatMinorCurrency(order.tax_minor, order.currency)} tax
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5">
                                  <M3Chip
                                    tone={
                                      order.status === 'PAID'
                                        ? 'green'
                                        : order.status === 'PENDING'
                                          ? 'yellow'
                                          : order.status === 'REFUNDED'
                                            ? 'neutral'
                                            : 'red'
                                    }
                                  >
                                    {order.status}
                                  </M3Chip>
                                </td>
                                <td className="px-3 py-2.5 text-m3-on-surface-variant">
                                  <div>{new Date(order.created_at).toLocaleString()}</div>
                                  {order.receipt_number && (
                                    <div className="font-mono text-[11px] font-semibold text-m3-secondary mt-0.5">
                                      {order.receipt_number}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  {canConfirm ? (
                                    <M3Button
                                      type="button"
                                      tone="green"
                                      size="sm"
                                      disabled={busyFinance}
                                      onClick={() => {
                                        setConfirmingOrderId(isConfirming ? null : order.id);
                                        setConfirmForm({
                                          paymentReference: '',
                                          reason: `Verified payment for ${pkgName}`,
                                        });
                                      }}
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                      {isConfirming ? 'Close' : 'Confirm Payment'}
                                    </M3Button>
                                  ) : order.status === 'PAID' && hasPermission(user.role, 'finance:refund') ? (
                                    <M3Button
                                      type="button"
                                      variant="outlined"
                                      tone="red"
                                      size="sm"
                                      disabled={busyFinance}
                                      onClick={async () => {
                                        const refundReason = window.prompt(
                                          `Enter mandatory audit reason to refund ${order.receipt_number ?? order.id} (-${order.minutes_granted} min):`
                                        );
                                        if (!refundReason || refundReason.trim().length < 5) return;
                                        setBusyFinance(true);
                                        setError(null);
                                        setNotice(null);
                                        try {
                                          await apiFetch(`/api/v1/staff/payments/${order.id}/refund`, {
                                            method: 'POST',
                                            json: { reason: refundReason.trim() },
                                          });
                                          setNotice(`Refunded ${order.receipt_number ?? order.id} and deducted ${order.minutes_granted} min.`);
                                          await loadAll();
                                        } catch (err: any) {
                                          setError(err.message);
                                        } finally {
                                          setBusyFinance(false);
                                        }
                                      }}
                                    >
                                      Refund
                                    </M3Button>
                                  ) : (
                                    <span className="text-[11px] text-m3-on-surface-variant">—</span>
                                  )}
                                </td>
                              </tr>
                              {isConfirming && (
                                <tr className="bg-m3-secondary-container/40">
                                  <td colSpan={6} className="px-4 py-3.5">
                                    <div className="flex flex-wrap items-end gap-2.5">
                                      <label className="flex-1 min-w-[180px]">
                                        <span className="block text-[11px] font-bold text-m3-on-surface mb-1">
                                          Payment Reference (optional — UPI / Bank / Zelle / Receipt #)
                                        </span>
                                        <input
                                          type="text"
                                          placeholder="e.g. UPI-883920 / Bank Transfer #104"
                                          value={confirmForm.paymentReference}
                                          onChange={(e) => setConfirmForm({ ...confirmForm, paymentReference: e.target.value })}
                                          className="w-full rounded-m3-md border border-m3-outline-variant bg-white px-3 py-2 text-xs"
                                        />
                                      </label>
                                      <label className="flex-[1.5] min-w-[220px]">
                                        <span className="block text-[11px] font-bold text-m3-on-surface mb-1">
                                          Audit Reason (required, min 5 chars)
                                        </span>
                                        <input
                                          type="text"
                                          value={confirmForm.reason}
                                          onChange={(e) => setConfirmForm({ ...confirmForm, reason: e.target.value })}
                                          className="w-full rounded-m3-md border border-m3-outline-variant bg-white px-3 py-2 text-xs"
                                        />
                                      </label>
                                      <div className="flex items-center gap-2">
                                        <M3Button
                                          type="button"
                                          tone="green"
                                          size="sm"
                                          disabled={busyFinance || confirmForm.reason.trim().length < 5}
                                          onClick={async () => {
                                            setBusyFinance(true);
                                            setError(null);
                                            setNotice(null);
                                            try {
                                              const res = await apiFetch(`/api/v1/staff/payments/${order.id}/confirm-manual`, {
                                                method: 'POST',
                                                json: {
                                                  paymentReference: confirmForm.paymentReference,
                                                  reason: confirmForm.reason,
                                                },
                                              });
                                              setConfirmingOrderId(null);
                                              setNotice(
                                                `Confirmed order ${res.receiptNumber} for ${order.learner_name}: +${formatHoursFromMinutes(res.minutesGranted)} (${res.minutesGranted} min) credited. New available balance: ${formatHoursFromMinutes(res.balance.availableMinutes)} (${res.balance.availableMinutes} min).`
                                              );
                                              await loadAll();
                                            } catch (err: any) {
                                              setError(err.message);
                                            } finally {
                                              setBusyFinance(false);
                                            }
                                          }}
                                        >
                                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                          {busyFinance ? 'Confirming...' : `Confirm & Credit +${formatHoursFromMinutes(order.minutes_granted)}`}
                                        </M3Button>
                                        <M3Button
                                          type="button"
                                          variant="outlined"
                                          tone="blue"
                                          size="sm"
                                          onClick={() => setConfirmingOrderId(null)}
                                        >
                                          Cancel
                                        </M3Button>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </M3Card>
            );
          })()}

          {/* 2. Request Manual Hours Adjustment (Manager Email Approval Required for Everyone) */}
          {hasPermission(user.role, 'finance:adjust_hours') && (() => {
            const q = learnerSearch.trim().toLowerCase();
            const filteredLearners = q
              ? learners.filter(
                  (l) =>
                    l.fullName.toLowerCase().includes(q) ||
                    l.email.toLowerCase().includes(q) ||
                    l.id.toLowerCase().includes(q)
                )
              : learners;
            const selectedLearner = learners.find((l) => l.id === adjustForm.learnerId) ?? null;
            const previewNewBalance = selectedLearner
              ? selectedLearner.availableMinutes + (Number.isFinite(adjustForm.minutesDelta) ? adjustForm.minutesDelta : 0)
              : null;

            return (
              <M3Card variant="elevated" accent="yellow" className="p-5 space-y-5 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-bold text-sm text-m3-on-surface flex items-center gap-1.5">
                      <PlusCircle className="w-4 h-4 text-m3-tertiary" aria-hidden="true" />
                      Request Student Hours Adjustment (Manager Email Approval Required)
                    </h2>
                    <p className="text-xs text-m3-on-surface-variant mt-0.5">
                      Every manual hour addition or deduction (including by Admin) sends a signed Approve/Reject email to the Manager. Hours are credited only after Manager confirmation.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <M3Chip tone={emailProvider === 'AWS_SES_V2' ? 'green' : 'blue'}>
                      <Mail className="w-3 h-3" aria-hidden="true" />
                      Email: {emailProvider === 'AWS_SES_V2' ? 'AWS SES Active' : 'Dev Sandbox'}
                    </M3Chip>
                    {selectedLearner && (
                      <M3Chip tone="blue">
                        Current: {formatHoursFromMinutes(selectedLearner.availableMinutes)} ({selectedLearner.availableMinutes}m)
                      </M3Chip>
                    )}
                    {selectedLearner && previewNewBalance !== null && (
                      <M3Chip tone={previewNewBalance >= selectedLearner.availableMinutes ? 'green' : 'yellow'}>
                        If Approved: {formatHoursFromMinutes(previewNewBalance)} ({previewNewBalance}m)
                      </M3Chip>
                    )}
                  </div>
                </div>

                {/* Configurable Manager Approval Email */}
                <div className="p-3 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/80 flex flex-wrap items-center gap-2.5">
                  <span className="font-bold text-m3-on-surface flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-m3-primary" aria-hidden="true" />
                    Manager Approval Email:
                  </span>
                  <input
                    type="email"
                    value={managerEmail}
                    onChange={(e) => setManagerEmail(e.target.value)}
                    placeholder="manager@yourdomain.com"
                    className="flex-1 min-w-[220px] rounded-m3-md border border-m3-outline-variant bg-white px-3 py-1.5 font-mono text-xs"
                  />
                  <M3Button
                    type="button"
                    variant="outlined"
                    tone="blue"
                    size="sm"
                    disabled={busyFinance}
                    onClick={async () => {
                      setBusyFinance(true);
                      setError(null);
                      setNotice(null);
                      try {
                        const res = await apiFetch('/api/v1/staff/hours-requests/manager-email', {
                          method: 'PUT',
                          json: { managerEmail },
                        });
                        setManagerEmail(res.managerEmail);
                        setNotice(`Manager approval email updated to ${res.managerEmail}.`);
                      } catch (err: any) {
                        setError(err.message);
                      } finally {
                        setBusyFinance(false);
                      }
                    }}
                  >
                    Save Manager Email
                  </M3Button>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                  <div className="lg:col-span-5 space-y-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-m3-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                      <input
                        type="text"
                        placeholder="Filter student by name or email..."
                        value={learnerSearch}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLearnerSearch(val);
                          const match = learners.find(
                            (l) =>
                              l.fullName.toLowerCase().includes(val.trim().toLowerCase()) ||
                              l.email.toLowerCase().includes(val.trim().toLowerCase())
                          );
                          if (match) setAdjustForm((prev) => ({ ...prev, learnerId: match.id }));
                        }}
                        className="w-full rounded-m3-md border border-m3-outline-variant bg-white pl-8 pr-3 py-2"
                      />
                    </div>
                    <select
                      aria-label="Select student learner"
                      value={adjustForm.learnerId}
                      onChange={(e) => setAdjustForm({ ...adjustForm, learnerId: e.target.value })}
                      className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2 font-medium text-m3-on-surface"
                    >
                      <option value="">— Select a student —</option>
                      {filteredLearners.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.fullName} ({l.email}) — {formatHoursFromMinutes(l.availableMinutes)} ({l.availableMinutes}m avail)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="lg:col-span-3 space-y-2">
                    <label className="block">
                      <span className="block text-[11px] font-bold text-m3-on-surface-variant mb-1">
                        Minutes to Add (+) or Deduct (−)
                      </span>
                      <input
                        type="number"
                        step={30}
                        placeholder="Minutes delta (+/-)"
                        value={adjustForm.minutesDelta}
                        onChange={(e) => setAdjustForm({ ...adjustForm, minutesDelta: Number(e.target.value) })}
                        className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2 font-mono font-semibold"
                      />
                    </label>
                    <div className="flex flex-wrap gap-1">
                      {[
                        { label: '+1h', mins: 60 },
                        { label: '+2h', mins: 120 },
                        { label: '+5h', mins: 300 },
                        { label: '+10h', mins: 600 },
                        { label: '−1h', mins: -60 },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => setAdjustForm({ ...adjustForm, minutesDelta: preset.mins })}
                          className={`px-2 py-1 rounded-full text-[11px] font-semibold border transition ${
                            adjustForm.minutesDelta === preset.mins
                              ? 'bg-m3-primary text-white border-m3-primary'
                              : 'bg-white text-m3-on-surface border-m3-outline-variant hover:border-m3-primary'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="lg:col-span-4 space-y-2">
                    <label className="block">
                      <span className="block text-[11px] font-bold text-m3-on-surface-variant mb-1">
                        Mandatory Audit Reason (min 5 chars)
                      </span>
                      <input
                        placeholder="e.g. Offline bank transfer / trial credit / makeup class"
                        value={adjustForm.reason}
                        onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
                        className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2"
                      />
                    </label>
                    <M3Button
                      type="button"
                      tone="blue"
                      size="sm"
                      disabled={busyFinance || !adjustForm.learnerId || !adjustForm.minutesDelta || adjustForm.reason.trim().length < 5}
                      onClick={async () => {
                        setBusyFinance(true);
                        setError(null);
                        setNotice(null);
                        setLastApprovalLink(null);
                        try {
                          const res = await apiFetch('/api/v1/staff/hours-requests', {
                            method: 'POST',
                            json: { ...adjustForm, managerEmail },
                          });
                          const name = selectedLearner?.fullName ?? adjustForm.learnerId;
                          if (res.devApprovalUrl) {
                            setLastApprovalLink(res.devApprovalUrl);
                          }
                          if (res.emailError) {
                            setNotice(
                              `Approval request created for ${name} (${adjustForm.minutesDelta > 0 ? '+' : ''}${adjustForm.minutesDelta}m), but email delivery reported: ${res.emailError}`
                            );
                          } else {
                            setNotice(
                              `Approval email sent to ${res.managerEmail} for ${name} (${adjustForm.minutesDelta > 0 ? '+' : ''}${adjustForm.minutesDelta}m). Hours will be credited once the Manager approves.`
                            );
                          }
                          setAdjustForm((prev) => ({ ...prev, reason: '' }));
                          await loadAll();
                        } catch (err: any) {
                          setError(err.message);
                        } finally {
                          setBusyFinance(false);
                        }
                      }}
                    >
                      <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                      {busyFinance ? 'Sending Approval Email...' : 'Send for Manager Email Approval'}
                    </M3Button>
                  </div>
                </div>

                {lastApprovalLink && (
                  <div className="p-3 rounded-m3-md bg-m3-primary-container-soft/60 border border-m3-primary-container flex flex-wrap items-center justify-between gap-2">
                    <span className="text-m3-on-primary-container font-medium">
                      Sandbox email preview link (dev mode):
                    </span>
                    <a
                      href={lastApprovalLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-m3-primary underline"
                    >
                      Open Manager Approval Page →
                    </a>
                  </div>
                )}

                {/* Hours Approval Requests Queue & History */}
                <div className="pt-3 border-t border-m3-outline-variant/60 space-y-2">
                  <div className="font-bold text-xs text-m3-on-surface">
                    Hours Adjustment Approval Queue &amp; History ({hoursRequests.length})
                  </div>
                  {hoursRequests.length === 0 ? (
                    <p className="text-m3-on-surface-variant">No hours approval requests submitted yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-m3-surface-container uppercase text-m3-on-surface-variant">
                          <tr>
                            <th className="px-3 py-2 rounded-l-lg">Student</th>
                            <th className="px-3 py-2">Change</th>
                            <th className="px-3 py-2">Requested By &amp; Reason</th>
                            <th className="px-3 py-2">Manager Email</th>
                            <th className="px-3 py-2 rounded-r-lg">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-m3-outline-variant/60">
                          {hoursRequests.map((hr) => (
                            <tr key={hr.id} className="hover:bg-m3-surface-low">
                              <td className="px-3 py-2">
                                <div className="font-semibold text-m3-on-surface">{hr.learner_name}</div>
                                <div className="text-[11px] text-m3-on-surface-variant">{hr.learner_email}</div>
                              </td>
                              <td className="px-3 py-2 font-bold text-m3-primary whitespace-nowrap">
                                {hr.minutes_delta > 0 ? '+' : ''}
                                {formatHoursFromMinutes(hr.minutes_delta)} ({hr.minutes_delta}m)
                              </td>
                              <td className="px-3 py-2">
                                <div className="text-m3-on-surface font-medium">{hr.reason}</div>
                                <div className="text-[11px] text-m3-on-surface-variant">
                                  By {hr.requested_by_name} ({hr.requested_by_role}) · {new Date(hr.created_at).toLocaleString()}
                                </div>
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px]">
                                <div>{hr.manager_email}</div>
                                <div className="text-[10px] text-m3-on-surface-variant">{hr.email_delivery_status}</div>
                              </td>
                              <td className="px-3 py-2">
                                <M3Chip
                                  tone={
                                    hr.status === 'APPROVED'
                                      ? 'green'
                                      : hr.status === 'PENDING_APPROVAL'
                                        ? 'yellow'
                                        : 'red'
                                  }
                                >
                                  {hr.status.replace(/_/g, ' ')}
                                </M3Chip>
                                {hr.decision_note && (
                                  <div className="text-[10px] text-m3-on-surface-variant mt-0.5">{hr.decision_note}</div>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </M3Card>
            );
          })()}

          <M3Card variant="elevated" accent="green" className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-sm text-m3-on-surface">
                Teacher Compensation Accruals ({compAccruals.length})
              </h2>
              <a
                href={`${API_BASE_URL}/api/v1/staff/compensation/export.csv`}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-m3-secondary text-white text-xs font-semibold hover:bg-m3-secondary-hover shadow-m3-1"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Export CSV
              </a>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-m3-surface-container uppercase text-m3-on-surface-variant">
                  <tr>
                    <th className="px-3 py-2.5 rounded-l-lg">Teacher</th>
                    <th className="px-3 py-2.5">Subject</th>
                    <th className="px-3 py-2.5">Minutes</th>
                    <th className="px-3 py-2.5">Amount</th>
                    <th className="px-3 py-2.5 rounded-r-lg">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-m3-outline-variant/60">
                  {compAccruals.map((c) => (
                    <tr key={c.id} className="hover:bg-m3-surface-low">
                      <td className="px-3 py-2.5 font-semibold text-m3-on-surface">{c.teacher_name}</td>
                      <td className="px-3 py-2.5">{c.subject}</td>
                      <td className="px-3 py-2.5">{c.minutes_credited} min</td>
                      <td className="px-3 py-2.5 font-bold text-m3-secondary">{formatMinorCurrency(c.amount_minor, c.currency)}</td>
                      <td className="px-3 py-2.5"><M3Chip tone="green">{c.status}</M3Chip></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </M3Card>
        </div>
      )}

      {tab === 'training' && <StaffTrainingOnboardingPanel user={user} />}

      {tab === 'opsMonitor' && <StaffClassOpsMonitorPanel user={user} />}

      {tab === 'adminSettings' && <StaffAdminSettingsPanel />}

      {tab === 'audit' && (
        <M3Card variant="elevated" className="p-5">
          <h2 className="font-bold text-sm text-m3-on-surface mb-3">
            Immutable Audit Trail (No Secrets or Documents Logged)
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-m3-surface-container text-m3-on-surface-variant uppercase">
                <tr>
                  <th className="px-3 py-2.5 rounded-l-lg">Time</th>
                  <th className="px-3 py-2.5">Actor</th>
                  <th className="px-3 py-2.5">Action</th>
                  <th className="px-3 py-2.5">Entity</th>
                  <th className="px-3 py-2.5 rounded-r-lg">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-m3-outline-variant/60">
                {auditLogs.map((l) => (
                  <tr key={l.id} className="hover:bg-m3-surface-low">
                    <td className="px-3 py-2.5 text-m3-on-surface-variant">{new Date(l.created_at).toLocaleString()}</td>
                    <td className="px-3 py-2.5">{l.actor_name ?? 'System'} ({l.actor_role ?? '-'})</td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-m3-primary">{l.action}</td>
                    <td className="px-3 py-2.5 font-mono">{l.entity_type}:{l.entity_id.slice(0, 8)}</td>
                    <td className="px-3 py-2.5 text-m3-on-surface-variant">{l.reason ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </M3Card>
      )}
    </div>
  );
}
