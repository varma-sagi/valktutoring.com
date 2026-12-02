'use client';

import React, { useState } from 'react';
import { ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { M3Alert, M3Button, M3Card, M3Chip } from '@/components/m3/M3Primitives';

export function GuardianManagementPanel({
  role,
  guardians,
  invitations,
  onUpdated,
}: {
  role: 'STUDENT' | 'GUARDIAN';
  guardians: any[];
  invitations: any[];
  onUpdated: () => Promise<void> | void;
}) {
  const [inviteEmail, setInviteEmail] = useState('');
  const [relationship, setRelationship] = useState('PARENT');
  const [perms, setPerms] = useState({
    canPurchase: true,
    canBook: true,
    canApproveRecording: true,
    canViewMaterials: true,
    canViewRecordings: true,
    canViewBilling: true,
    receiveReminders: true,
  });
  const [acceptToken, setAcceptToken] = useState('');
  const [lastToken, setLastToken] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function sendInvite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch('/api/v1/learners/guardian-invitations', {
        method: 'POST',
        json: { guardianEmail: inviteEmail.trim(), relationship, ...perms },
      });
      setLastToken(res.devInviteToken ?? res.inviteToken ?? null);
      setNotice(`Guardian invitation sent to ${inviteEmail.trim()}.`);
      setInviteEmail('');
      await onUpdated();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function togglePermission(guardianUserId: string, field: string, currentValue: boolean) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/learners/guardians/${guardianUserId}`, {
        method: 'PATCH',
        json: { [field]: !currentValue },
      });
      setNotice('Guardian permissions updated immediately.');
      await onUpdated();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function revokeGuardian(guardianUserId: string) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/learners/guardians/${guardianUserId}`, { method: 'DELETE' });
      setNotice('Guardian access revoked immediately.');
      await onUpdated();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function acceptInvitation(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/v1/guardian/invitations/accept', {
        method: 'POST',
        json: { token: acceptToken.trim() },
      });
      setNotice('Learner invitation accepted! Use the learner switcher above to view their schedule & recaps.');
      setAcceptToken('');
      await onUpdated();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (role === 'GUARDIAN') {
    return (
      <M3Card variant="elevated" accent="green" className="p-6 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-m3-secondary" />
          <h2 className="text-lg font-bold text-m3-on-surface">Accept a Learner-Specific Guardian Invitation</h2>
        </div>
        <p className="text-sm text-m3-on-surface-variant">
          Enter the invitation token emailed by a student to link their learning progress under your Guardian account. Live classrooms remain strictly restricted to students and teachers.
        </p>
        {notice && <M3Alert tone="success">{notice}</M3Alert>}
        {error && <M3Alert tone="error">{error}</M3Alert>}
        <form onSubmit={acceptInvitation} className="flex flex-wrap gap-2">
          <input
            required
            placeholder="Paste learner invitation token"
            value={acceptToken}
            onChange={(e) => setAcceptToken(e.target.value)}
            className="flex-1 min-w-[240px] rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm"
          />
          <M3Button type="submit" tone="green" disabled={busy}>
            Accept Invitation
          </M3Button>
        </form>
      </M3Card>
    );
  }

  return (
    <div className="space-y-6">
      {notice && <M3Alert tone="success">{notice}</M3Alert>}
      {error && <M3Alert tone="error">{error}</M3Alert>}
      {lastToken && (
        <M3Alert tone="info">
          <strong>Sandbox Guardian Invite Token:</strong> <code className="font-mono break-all">{lastToken}</code>
        </M3Alert>
      )}

      <M3Card variant="elevated" accent="blue" className="p-6 space-y-4">
        <div className="flex items-center gap-2">
          <UserPlus className="w-5 h-5 text-m3-primary" />
          <h2 className="text-lg font-bold text-m3-on-surface">Invite a Parent or Guardian</h2>
        </div>
        <form onSubmit={sendInvite} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-sm block">
              <span className="font-semibold">Guardian Email</span>
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="parent@example.com"
                className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm"
              />
            </label>
            <label className="text-sm block">
              <span className="font-semibold">Relationship</span>
              <input
                value={relationship}
                onChange={(e) => setRelationship(e.target.value)}
                className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-sm"
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-3 text-xs">
            {(
              [
                ['canViewMaterials', 'View Shared Materials'],
                ['canViewRecordings', 'View Recordings & Transcripts'],
                ['canViewBilling', 'View Billing & Credits'],
                ['canBook', 'Book / Manage Classes'],
                ['canPurchase', 'Purchase Credit Packages'],
                ['receiveReminders', 'Receive Class Reminders'],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="inline-flex items-center gap-1.5 rounded-full border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={perms[k]}
                  onChange={(e) => setPerms((p) => ({ ...p, [k]: e.target.checked }))}
                />
                <span className="font-semibold">{label}</span>
              </label>
            ))}
          </div>

          <M3Button type="submit" tone="blue" disabled={busy}>
            Send Guardian Invitation
          </M3Button>
        </form>
      </M3Card>

      <M3Card variant="elevated" accent="green" className="p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Users className="w-5 h-5 text-m3-secondary" />
          <h2 className="text-lg font-bold text-m3-on-surface">Linked Guardians ({guardians.length})</h2>
        </div>
        {guardians.length === 0 ? (
          <p className="text-sm text-m3-on-surface-variant">No guardians linked yet.</p>
        ) : (
          <div className="space-y-3">
            {guardians.map((g) => (
              <div key={g.id ?? g.guardian_user_id} className="p-4 rounded-m3-lg border border-m3-outline-variant bg-m3-surface-low space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-m3-on-surface">{g.guardian_name ?? g.full_name}</div>
                    <div className="text-xs text-m3-on-surface-variant">{g.guardian_email ?? g.email} · {g.relationship}</div>
                  </div>
                  <M3Button type="button" size="sm" variant="text" tone="red" disabled={busy} onClick={() => revokeGuardian(g.id ?? g.guardian_user_id)}>
                    <Trash2 className="w-3.5 h-3.5" />
                    Revoke Access
                  </M3Button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['canViewMaterials', 'can_view_materials', 'Materials'],
                      ['canViewRecordings', 'can_view_recordings', 'Recordings'],
                      ['canViewBilling', 'can_view_billing', 'Billing'],
                      ['receiveReminders', 'receive_reminders', 'Reminders'],
                    ] as const
                  ).map(([apiKey, col, label]) => (
                    <button
                      key={apiKey}
                      type="button"
                      onClick={() => togglePermission(g.id ?? g.guardian_user_id, apiKey, Boolean(g[col]))}
                      className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${
                        g[col]
                          ? 'bg-m3-secondary-container text-m3-on-secondary-container border-m3-secondary/30'
                          : 'bg-white text-m3-on-surface-variant border-m3-outline-variant'
                      }`}
                    >
                      {label}: {g[col] ? 'Allowed' : 'Restricted'}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {invitations.length > 0 && (
          <div className="pt-3 border-t border-m3-outline-variant/60 space-y-2">
            <h3 className="text-xs font-bold uppercase text-m3-on-surface-variant">Recent Invitations</h3>
            {invitations.map((inv) => (
              <div key={inv.id} className="text-xs flex items-center justify-between p-2 rounded-m3-md bg-white border border-m3-outline-variant/60">
                <span>{inv.guardian_email} ({inv.relationship})</span>
                <M3Chip tone={inv.status === 'ACCEPTED' ? 'green' : 'yellow'}>{inv.status}</M3Chip>
              </div>
            ))}
          </div>
        )}
      </M3Card>
    </div>
  );
}
