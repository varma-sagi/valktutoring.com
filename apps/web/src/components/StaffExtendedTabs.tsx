'use client';

import React, { useEffect, useState } from 'react';
import { Bell, CheckCircle2, GraduationCap, Settings, ShieldAlert, UserCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { hasPermission, type AuthUser } from '@tutoring/shared';
import { M3Alert, M3Button, M3Card, M3Chip } from '@/components/m3/M3Primitives';

export function StaffTrainingOnboardingPanel({ user }: { user: AuthUser }) {
  const [modules, setModules] = useState<any[]>([]);
  const [queue, setQueue] = useState<{ candidates: any[]; assignments: any[]; checklistItems: any[] }>({
    candidates: [],
    assignments: [],
    checklistItems: [],
  });
  const [modForm, setModForm] = useState({ code: 'MOD-SAFEGUARDING-101', title: 'Child Safeguarding & Online Safety', description: 'Annual safety standard', moduleType: 'COURSE', passingScore: 80 });
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      const [mRes, qRes] = await Promise.all([
        hasPermission(user.role, 'training:manage_modules') || hasPermission(user.role, 'training:review_readiness')
          ? apiFetch('/api/v1/staff/training/modules')
          : Promise.resolve({ modules: [] }),
        apiFetch('/api/v1/staff/training/queue'),
      ]);
      setModules(mRes.modules ?? []);
      setQueue(qRes);
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function createModule(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiFetch('/api/v1/staff/training/modules', { method: 'POST', json: modForm });
      setNotice(`Published training module ${res.code} v${res.version}.`);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function reviewAssignment(id: string, decision: 'PASSED' | 'SIGNED_OFF' | 'NEEDS_RETAKE') {
    setError(null);
    try {
      await apiFetch(`/api/v1/staff/training/${id}/review`, {
        method: 'POST',
        json: { decision, feedback: `Reviewed by ${user.fullName}: ${decision}` },
      });
      setNotice(`Training assignment marked ${decision}.`);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function verifyChecklist(teacherUserId: string, itemKey: string) {
    setError(null);
    try {
      await apiFetch(`/api/v1/staff/onboarding/${teacherUserId}/verify-item/${itemKey}`, {
        method: 'POST',
        json: { status: 'COMPLETED', feedback: 'Verified by onboarding staff' },
      });
      setNotice(`Verified ${itemKey}.`);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function activateTeacher(teacherUserId: string) {
    setError(null);
    try {
      await apiFetch(`/api/v1/staff/onboarding/${teacherUserId}/activate`, { method: 'POST', json: {} });
      setNotice('Teacher activated and published to student discovery!');
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-6">
      {notice && <M3Alert tone="success">{notice}</M3Alert>}
      {error && <M3Alert tone="error">{error}</M3Alert>}

      {/* Candidates in SELECTED_TRAINING */}
      <M3Card variant="elevated" accent="green" className="p-5 space-y-4">
        <div className="flex items-center gap-2">
          <UserCheck className="w-5 h-5 text-m3-secondary" />
          <h2 className="font-bold text-m3-on-surface">Selected Teachers in Onboarding &amp; Training ({queue.candidates.length})</h2>
        </div>
        {queue.candidates.length === 0 ? (
          <p className="text-sm text-m3-on-surface-variant">No selected teachers currently in training.</p>
        ) : (
          <div className="space-y-4">
            {queue.candidates.map((c) => {
              const items = queue.checklistItems.filter((i) => i.teacher_user_id === c.id);
              const mods = queue.assignments.filter((a) => a.teacher_user_id === c.id);
              return (
                <div key={c.id} className="p-4 rounded-m3-lg border border-m3-outline-variant bg-m3-surface-low space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-m3-on-surface">{c.full_name} ({c.email})</div>
                      <div className="text-xs text-m3-on-surface-variant">Lifecycle: {c.teacher_lifecycle_status}</div>
                    </div>
                    {hasPermission(user.role, 'onboarding:activate_teacher') && (
                      <M3Button type="button" size="sm" tone="green" onClick={() => activateTeacher(c.id)}>
                        <CheckCircle2 className="w-4 h-4" />
                        Activate Teacher
                      </M3Button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="space-y-1.5">
                      <div className="font-bold text-m3-on-surface">Checklist Items</div>
                      {items.map((it) => (
                        <div key={it.id} className="flex items-center justify-between gap-2 p-2 rounded-m3-md bg-white border border-m3-outline-variant/60">
                          <span>{it.title} ({it.status})</span>
                          {it.status !== 'COMPLETED' && (
                            <M3Button type="button" size="sm" variant="tonal" tone="blue" onClick={() => verifyChecklist(c.id, it.item_key)}>
                              Verify
                            </M3Button>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="space-y-1.5">
                      <div className="font-bold text-m3-on-surface">Training Modules</div>
                      {mods.map((m) => (
                        <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-m3-md bg-white border border-m3-outline-variant/60">
                          <span>{m.title} v{m.module_version} — <strong>{m.status}</strong></span>
                          {hasPermission(user.role, 'training:review_readiness') && !['PASSED', 'SIGNED_OFF'].includes(m.status) && (
                            <div className="flex gap-1">
                              <M3Button type="button" size="sm" tone="green" onClick={() => reviewAssignment(m.id, 'SIGNED_OFF')}>Sign Off</M3Button>
                              <M3Button type="button" size="sm" variant="text" tone="red" onClick={() => reviewAssignment(m.id, 'NEEDS_RETAKE')}>Retake</M3Button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </M3Card>

      {/* Versioned Training Modules */}
      {hasPermission(user.role, 'training:manage_modules') && (
        <M3Card variant="elevated" accent="blue" className="p-5 space-y-4">
          <div className="flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-m3-primary" />
            <h2 className="font-bold text-m3-on-surface">Versioned Training Modules ({modules.length})</h2>
          </div>
          <form onSubmit={createModule} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input placeholder="Module code" value={modForm.code} onChange={(e) => setModForm({ ...modForm, code: e.target.value })} className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5 text-xs" />
            <input placeholder="Title" value={modForm.title} onChange={(e) => setModForm({ ...modForm, title: e.target.value })} className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5 text-xs" />
            <select value={modForm.moduleType} onChange={(e) => setModForm({ ...modForm, moduleType: e.target.value })} className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5 text-xs">
              <option value="COURSE">COURSE</option>
              <option value="QUIZ">QUIZ</option>
              <option value="MOCK_LESSON">MOCK_LESSON</option>
              <option value="AGREEMENT">AGREEMENT</option>
            </select>
            <M3Button type="submit" size="sm" tone="blue">Publish New Version</M3Button>
          </form>
          <div className="flex flex-wrap gap-2">
            {modules.map((m) => (
              <M3Chip key={m.id} tone="blue">{m.code} v{m.version}: {m.title}</M3Chip>
            ))}
          </div>
        </M3Card>
      )}
    </div>
  );
}

export function StaffClassOpsMonitorPanel({ user }: { user: AuthUser }) {
  const [data, setData] = useState<any>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const res = await apiFetch('/api/v1/staff/ops/monitor');
      setData(res);
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function runOpsOverride(requestId: string, resolution: 'FORCE_CANCEL' | 'KEEP_ORIGINAL') {
    if (overrideReason.trim().length < 5) {
      setError('Enter an audit reason (min 5 characters) before applying an Ops override.');
      return;
    }
    setError(null);
    try {
      await apiFetch(`/api/v1/staff/change-requests/${requestId}/ops-override`, {
        method: 'POST',
        json: { resolution, reason: overrideReason.trim() },
      });
      setNotice(`Ops override (${resolution}) applied and audited.`);
      setOverrideReason('');
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-6">
      {notice && <M3Alert tone="success">{notice}</M3Alert>}
      {error && <M3Alert tone="error">{error}</M3Alert>}

      <M3Card variant="elevated" accent="blue" className="p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Bell className="w-5 h-5 text-m3-primary" />
          <h2 className="font-bold text-m3-on-surface">Upcoming Lessons &amp; Teacher Confirmation Monitor ({data?.lessons?.length ?? 0})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-m3-outline-variant text-m3-on-surface-variant">
                <th className="py-2 pr-3">Class</th>
                <th className="py-2 pr-3">Teacher</th>
                <th className="py-2 pr-3">Start (UTC)</th>
                <th className="py-2 pr-3">Teacher Response</th>
                <th className="py-2">Escalation</th>
              </tr>
            </thead>
            <tbody>
              {(data?.lessons ?? []).map((l: any) => (
                <tr key={l.id} className="border-b border-m3-outline-variant/40">
                  <td className="py-2 pr-3 font-semibold">{l.subject} ({l.learner_name})</td>
                  <td className="py-2 pr-3">{l.teacher_name}</td>
                  <td className="py-2 pr-3">{new Date(l.starts_at_utc).toLocaleString()}</td>
                  <td className="py-2 pr-3">
                    <M3Chip tone={l.teacher_confirmation_status === 'CONFIRMED' ? 'green' : l.teacher_confirmation_status === 'UNABLE_TO_ATTEND' ? 'red' : 'yellow'}>
                      {l.teacher_confirmation_status} {l.response_channel ? `(${l.response_channel})` : ''}
                    </M3Chip>
                  </td>
                  <td className="py-2">
                    {l.conflict_routed_to_ops ? (
                      <M3Chip tone="red">{l.escalation_reason || 'Escalated to Ops'}</M3Chip>
                    ) : (
                      <span className="text-m3-on-surface-variant">Normal</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </M3Card>

      <M3Card variant="elevated" accent="yellow" className="p-5 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-5 h-5 text-m3-tertiary" />
          <h2 className="font-bold text-m3-on-surface">Open Urgent Schedule-Change Requests ({data?.openChangeRequests?.length ?? 0})</h2>
        </div>
        {hasPermission(user.role, 'bookings:ops_override') && (
          <input
            placeholder="Mandatory Ops override audit reason (min 5 chars)..."
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
            className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-xs"
          />
        )}
        {(data?.openChangeRequests ?? []).map((cr: any) => (
          <div key={cr.id} className="p-3 rounded-m3-md border border-m3-outline-variant bg-m3-surface-low flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <strong>{cr.subject}</strong> · {cr.teacher_name} / {cr.learner_name} · {cr.request_kind} v{cr.proposal_version} ({cr.status})
              <div className="text-m3-on-surface-variant">Reason: {cr.reason}</div>
            </div>
            {hasPermission(user.role, 'bookings:ops_override') && (
              <div className="flex gap-1.5">
                <M3Button type="button" size="sm" tone="red" onClick={() => runOpsOverride(cr.id, 'FORCE_CANCEL')}>Ops Cancel</M3Button>
                <M3Button type="button" size="sm" variant="outlined" tone="blue" onClick={() => runOpsOverride(cr.id, 'KEEP_ORIGINAL')}>Keep Original</M3Button>
              </div>
            )}
          </div>
        ))}
      </M3Card>

      <M3Card variant="elevated" accent="green" className="p-5 space-y-3">
        <h2 className="font-bold text-m3-on-surface text-sm">Reminder Delivery Log (Tracked Separately From Teacher Response)</h2>
        <div className="space-y-1.5 max-h-64 overflow-y-auto text-xs">
          {(data?.reminders ?? []).map((r: any) => (
            <div key={r.id} className="p-2 rounded-m3-md bg-m3-surface-low flex flex-wrap items-center justify-between gap-2">
              <span><strong>{r.recipient_role}</strong> ({r.recipient_name}) · {r.reminder_kind} · {r.used_channel || r.primary_channel}</span>
              <M3Chip tone={r.delivery_status === 'DELIVERED' || r.delivery_status === 'FALLBACK_SENT' ? 'green' : r.delivery_status === 'FAILED' ? 'red' : 'neutral'}>
                {r.delivery_status}
              </M3Chip>
            </div>
          ))}
        </div>
      </M3Card>
    </div>
  );
}

export function StaffAdminSettingsPanel() {
  const [users, setUsers] = useState<any[]>([]);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [policies, setPolicies] = useState<any>(null);
  const [catForm, setCatForm] = useState({ kind: 'SUBJECT' as 'SUBJECT' | 'CURRICULUM' | 'GRADE' | 'LANGUAGE', name: '' });
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const [uRes, cRes, pRes] = await Promise.all([
        apiFetch('/api/v1/admin/users'),
        apiFetch('/api/v1/admin/catalog'),
        apiFetch('/api/v1/admin/policies'),
      ]);
      setUsers(uRes.users ?? []);
      setCatalog(cRes.items ?? []);
      setPolicies(pRes.policies);
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function updateRole(userId: string, role: string) {
    setError(null);
    try {
      await apiFetch(`/api/v1/admin/users/${userId}/role`, {
        method: 'PATCH',
        json: { role, reason: 'Admin role update via Governance Portal' },
      });
      setNotice(`Updated user role to ${role}.`);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function addCatalogItem(e: React.FormEvent) {
    e.preventDefault();
    if (!catForm.name.trim()) return;
    setError(null);
    try {
      await apiFetch('/api/v1/admin/catalog', { method: 'POST', json: catForm });
      setNotice(`Added ${catForm.kind}: ${catForm.name}`);
      setCatForm({ ...catForm, name: '' });
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function savePolicies(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/v1/admin/policies', { method: 'PUT', json: { policies } });
      setNotice('Platform cancellation, reminder, and recruitment policies saved & audited.');
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-6">
      {notice && <M3Alert tone="success">{notice}</M3Alert>}
      {error && <M3Alert tone="error">{error}</M3Alert>}

      {policies && (
        <M3Card variant="elevated" accent="blue" className="p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Settings className="w-5 h-5 text-m3-primary" />
            <h2 className="font-bold text-m3-on-surface">Cancellation, Reminder &amp; Escalation Policies</h2>
          </div>
          <form onSubmit={savePolicies} className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <label className="block">
              <span className="font-semibold">Teacher Direct Cancel Cutoff (hours)</span>
              <input type="number" value={policies.teacherDirectCancelCutoffHours ?? 48} onChange={(e) => setPolicies({ ...policies, teacherDirectCancelCutoffHours: Number(e.target.value) })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5" />
            </label>
            <label className="block">
              <span className="font-semibold">Earlier Same-Day Reminder (min before)</span>
              <input type="number" value={policies.teacherEarlierReminderMinutesBefore ?? 180} onChange={(e) => setPolicies({ ...policies, teacherEarlierReminderMinutesBefore: Number(e.target.value) })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5" />
            </label>
            <label className="block">
              <span className="font-semibold">Urgent Reminder (min before)</span>
              <input type="number" value={policies.teacherUrgentReminderMinutesBefore ?? 30} onChange={(e) => setPolicies({ ...policies, teacherUrgentReminderMinutesBefore: Number(e.target.value) })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5" />
            </label>
            <label className="block">
              <span className="font-semibold">Escalation Cutoff (min before)</span>
              <input type="number" value={policies.teacherConfirmationEscalationMinutesBefore ?? 15} onChange={(e) => setPolicies({ ...policies, teacherConfirmationEscalationMinutesBefore: Number(e.target.value) })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5" />
            </label>
            <label className="block">
              <span className="font-semibold">Primary Urgent Channel</span>
              <select value={policies.teacherPrimaryUrgentChannel ?? 'SMS'} onChange={(e) => setPolicies({ ...policies, teacherPrimaryUrgentChannel: e.target.value })} className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5">
                <option value="SMS">SMS</option>
                <option value="VOICE">Automated Voice Call</option>
              </select>
            </label>
            <div className="flex items-end">
              <M3Button type="submit" size="sm" tone="blue">Save Policies</M3Button>
            </div>
          </form>
        </M3Card>
      )}

      <M3Card variant="elevated" accent="green" className="p-5 space-y-3">
        <h2 className="font-bold text-m3-on-surface text-sm">Catalog Management ({catalog.length} items)</h2>
        <form onSubmit={addCatalogItem} className="flex flex-wrap gap-2">
          <select value={catForm.kind} onChange={(e) => setCatForm({ ...catForm, kind: e.target.value as any })} className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5 text-xs">
            <option value="SUBJECT">SUBJECT</option>
            <option value="CURRICULUM">CURRICULUM</option>
            <option value="GRADE">GRADE</option>
            <option value="LANGUAGE">LANGUAGE</option>
          </select>
          <input placeholder="New catalog name" value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} className="flex-1 min-w-[180px] rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5 text-xs" />
          <M3Button type="submit" size="sm" tone="green">Add Item</M3Button>
        </form>
        <div className="flex flex-wrap gap-1.5">
          {catalog.slice(0, 24).map((c) => (
            <M3Chip key={c.id} tone="neutral">{c.category}: {c.name}</M3Chip>
          ))}
        </div>
      </M3Card>

      <M3Card variant="elevated" accent="yellow" className="p-5 space-y-3">
        <h2 className="font-bold text-m3-on-surface text-sm">User Roles &amp; Least-Privilege Assignments ({users.length})</h2>
        <div className="space-y-1.5 max-h-72 overflow-y-auto text-xs">
          {users.map((u) => (
            <div key={u.id} className="p-2 rounded-m3-md bg-m3-surface-low flex flex-wrap items-center justify-between gap-2">
              <span><strong>{u.full_name}</strong> ({u.email})</span>
              <select
                value={u.role}
                onChange={(e) => updateRole(u.id, e.target.value)}
                className="rounded-full border border-m3-outline-variant bg-white px-2.5 py-1 text-xs font-semibold"
              >
                {['STUDENT', 'GUARDIAN', 'TEACHER', 'RECRUITER', 'ASSESSOR', 'INTERVIEWER', 'SELECTION_APPROVER', 'TRAINING_COORDINATOR', 'ONBOARDING_STAFF', 'OPS', 'LEGAL', 'FINANCE', 'ADMIN'].map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
          ))}
        </div>
      </M3Card>
    </div>
  );
}
