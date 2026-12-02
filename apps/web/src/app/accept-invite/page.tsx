'use client';

import React, { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { apiFetch, setStoredToken } from '@/lib/api';
import { M3Alert, M3Button, M3Card, M3Chip } from '@/components/m3/M3Primitives';

function AcceptInviteForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [token, setToken] = useState(searchParams.get('token') ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/v1/auth/accept-invite', {
        method: 'POST',
        json: { token, password },
      });
      setStoredToken(res.token);
      router.push(res.role === 'TEACHER' ? '/teacher' : '/staff');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-md mx-auto px-4 py-12">
      <M3Card variant="elevated" accent="green">
        <div className="p-6 sm:p-8 space-y-5">
          <div>
            <M3Chip tone="green">Single-Use Invitation</M3Chip>
            <h1 className="mt-2.5 text-2xl font-bold text-m3-on-surface">Activate Your Account</h1>
            <p className="mt-1 text-sm text-m3-on-surface-variant">
              Short-lived invitation link for newly vetted educators and staff.
            </p>
          </div>
          {error && <M3Alert tone="error">{error}</M3Alert>}
          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block text-sm">
              <span className="font-semibold text-m3-on-surface">Invitation Token</span>
              <input
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 font-mono text-xs"
              />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-m3-on-surface">Set Strong Password (min 8 chars)</span>
              <input
                required
                type="password"
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
              />
            </label>
            <M3Button type="submit" tone="green" size="lg" fullWidth disabled={loading}>
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              {loading ? 'Activating...' : 'Activate Account'}
            </M3Button>
          </form>
        </div>
      </M3Card>
    </div>
  );
}

export default function AcceptInvitePage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-m3-on-surface-variant">Loading...</div>}>
      <AcceptInviteForm />
    </Suspense>
  );
}
