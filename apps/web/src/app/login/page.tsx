'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { KeyRound, LogIn, ShieldCheck } from 'lucide-react';
import { apiFetch, setStoredToken } from '@/lib/api';
import { isStaffRole } from '@tutoring/shared';
import { M3Alert, M3Button, M3Card, M3Chip } from '@/components/m3/M3Primitives';

const DEMO_ACCOUNTS = [
  { label: 'Student (Arjun)', email: 'student.arjun@lumina.test', tone: 'blue' as const },
  { label: 'Guardian (Meera)', email: 'guardian.meera@lumina.test', tone: 'green' as const },
  { label: 'Teacher (Dr. Maya)', email: 'teacher.maya@lumina.test', tone: 'yellow' as const },
  { label: 'Recruiter (MFA)', email: 'recruiter@lumina.test', tone: 'neutral' as const },
  { label: 'Assessor (MFA)', email: 'assessor@lumina.test', tone: 'neutral' as const },
  { label: 'Selection Approver (MFA)', email: 'approver@lumina.test', tone: 'neutral' as const },
  { label: 'Training Coord (MFA)', email: 'trainer@lumina.test', tone: 'neutral' as const },
  { label: 'Onboarding Staff (MFA)', email: 'onboarding@lumina.test', tone: 'neutral' as const },
  { label: 'Ops Staff (MFA)', email: 'ops@lumina.test', tone: 'neutral' as const },
  { label: 'Finance Staff (MFA)', email: 'finance@lumina.test', tone: 'neutral' as const },
  { label: 'Legal Staff (MFA)', email: 'legal@lumina.test', tone: 'neutral' as const },
  { label: 'Admin (MFA)', email: 'admin@lumina.test', tone: 'red' as const },
];

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('student.arjun@lumina.test');
  const [password, setPassword] = useState('Password123!');
  const [totpCode, setTotpCode] = useState('');
  const [needsMfa, setNeedsMfa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/v1/auth/login', {
        method: 'POST',
        json: { email, password, totpCode: totpCode || undefined },
      });
      setStoredToken(res.token);
      if (isStaffRole(res.user.role)) router.push('/staff');
      else if (res.user.role === 'TEACHER') {
        if (res.user.teacherLifecycleStatus === 'APPLICANT') router.push('/applicant');
        else if (res.user.teacherLifecycleStatus === 'SELECTED_TRAINING') router.push('/teacher/training');
        else router.push('/teacher');
      } else router.push('/student');
    } catch (err: any) {
      if (err.code === 'MFA_CODE_REQUIRED' || err.code === 'INVALID_MFA_CODE') {
        setNeedsMfa(true);
      }
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-md mx-auto px-4 py-10 space-y-5">
      <M3Card variant="elevated" accent="google">
        <div className="p-6 sm:p-8 space-y-5">
          <div>
            <M3Chip tone="blue">Single Unified Account</M3Chip>
            <h1 className="mt-2.5 text-2xl font-bold text-m3-on-surface">Sign in to VALK</h1>
            <p className="text-xs font-semibold text-m3-primary mt-0.5">Value-Added Learning for Kids</p>
            <p className="mt-1 text-sm text-m3-on-surface-variant">
              Use the same credentials on laptop web, Android, and iPhone/iPad. Staff accounts enforce 6-digit TOTP MFA.
            </p>
          </div>

          {error && <M3Alert tone="error">{error}</M3Alert>}

          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block text-sm">
              <span className="font-semibold text-m3-on-surface">Email</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm focus:bg-white"
              />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-m3-on-surface">Password</span>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm focus:bg-white"
              />
            </label>
            {needsMfa && (
              <label className="block text-sm p-3.5 rounded-m3-lg bg-m3-primary-container-soft/60 border border-m3-primary-container">
                <span className="font-semibold text-m3-on-primary-container flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-m3-primary" aria-hidden="true" />
                  Staff 6-Digit Authenticator Code (TOTP)
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456"
                  className="mt-2 w-full rounded-m3-md border border-m3-primary/50 bg-white px-4 py-2.5 tracking-[0.25em] font-mono text-base"
                />
              </label>
            )}
            <M3Button type="submit" tone="blue" size="lg" fullWidth disabled={loading}>
              <LogIn className="w-4 h-4" aria-hidden="true" />
              {loading ? 'Signing in...' : 'Sign in'}
            </M3Button>
          </form>

          <p className="text-center text-xs text-m3-on-surface-variant">
            New learner or guardian?{' '}
            <Link href="/register" className="font-semibold text-m3-primary hover:underline">
              Create an account
            </Link>
          </p>
        </div>
      </M3Card>

      <M3Card variant="filled" className="p-5 space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-bold text-m3-on-surface">
          <KeyRound className="w-3.5 h-3.5 text-m3-primary" aria-hidden="true" />
          Seeded Demo Accounts (Password: Password123!)
        </div>
        <div className="flex flex-wrap gap-1.5">
          {DEMO_ACCOUNTS.map((a) => (
            <button
              key={a.email}
              type="button"
              onClick={() => {
                setEmail(a.email);
                setPassword('Password123!');
                setNeedsMfa(a.label.includes('MFA'));
              }}
              className="px-3 py-1.5 rounded-full bg-white border border-m3-outline-variant hover:border-m3-primary text-xs font-semibold text-m3-on-surface transition"
            >
              {a.label}
            </button>
          ))}
        </div>
      </M3Card>
    </div>
  );
}
