'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldAlert, UserPlus } from 'lucide-react';
import { apiFetch, setStoredToken } from '@/lib/api';
import { COMMON_TIME_ZONES, formatTimeZoneLabel } from '@tutoring/shared';
import { M3Alert, M3Button, M3Card, M3Chip } from '@/components/m3/M3Primitives';

export default function RegisterPage() {
  const router = useRouter();
  const [teacherMode, setTeacherMode] = useState(false);
  const [form, setForm] = useState({
    role: 'STUDENT' as 'STUDENT' | 'GUARDIAN' | 'TEACHER_APPLICANT',
    fullName: '',
    email: '',
    password: '',
    phoneNumber: '',
    ianaTimeZone: 'America/Toronto',
    age: 16,
    gradeLevel: 'Grade 11-12',
    curriculum: 'IB Diploma',
    subjects: 'Mathematics, Physics',
    skillLevel: 'Intermediate',
    goals: '',
    preferredSchedule: 'Weekday evenings',
    preferredLanguage: 'English',
    learningPreferences: '',
    guardianName: '',
    guardianEmail: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('role') === 'teacher' || sp.get('type') === 'teacher') {
        setTeacherMode(true);
        setForm((prev) => ({ ...prev, role: 'TEACHER_APPLICANT' }));
      }
    }
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      if (form.role === 'TEACHER_APPLICANT') {
        const res = await apiFetch('/api/v1/auth/register-teacher', {
          method: 'POST',
          json: {
            fullName: form.fullName,
            email: form.email,
            password: form.password,
            ianaTimeZone: form.ianaTimeZone,
            phoneNumber: form.phoneNumber || undefined,
          },
        });
        setStoredToken(res.token);
        if (res.devVerificationToken && typeof window !== 'undefined') {
          window.sessionStorage.setItem('valk_dev_email_verify_token', res.devVerificationToken);
        }
        router.push('/applicant');
        return;
      }
      const res = await apiFetch('/api/v1/auth/register', {
        method: 'POST',
        json: {
          ...form,
          age: form.role === 'STUDENT' ? Number(form.age) : undefined,
          subjects: form.subjects
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          guardianName: form.guardianName || undefined,
          guardianEmail: form.guardianEmail || undefined,
        },
      });
      setStoredToken(res.token);
      router.push('/student');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-10">
      <M3Card variant="elevated" accent="google">
        <div className="p-6 sm:p-8 space-y-6">
          <div>
            <M3Chip tone={teacherMode ? 'blue' : 'green'}>
              {teacherMode ? 'Educator Application Account' : 'Student & Parent Onboarding'}
            </M3Chip>
            <h1 className="mt-2.5 text-2xl sm:text-3xl font-bold text-m3-on-surface">
              {teacherMode ? 'Create Teacher Applicant Account' : 'Create Your VALK Account'}
            </h1>
            <p className="mt-1.5 text-sm text-m3-on-surface-variant">
              {teacherMode
                ? 'Verify your email, submit your Expression of Interest, and track your educator onboarding stages from one account.'
                : 'Learners under 18 require guardian details so parents can oversee schedules, purchases, homework, and recording consent.'}
            </p>
          </div>

          {error && <M3Alert tone="error">{error}</M3Alert>}

          <form onSubmit={handleSubmit} className="space-y-5">
            {!teacherMode && (
              <div className="grid grid-cols-2 gap-2 p-1 rounded-full bg-m3-surface-container">
                {(['STUDENT', 'GUARDIAN'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setForm({ ...form, role: r })}
                    className={`py-2.5 px-2 rounded-full text-xs sm:text-sm font-semibold transition ${
                      form.role === r
                        ? 'bg-m3-primary text-white shadow-m3-1'
                        : 'text-m3-on-surface-variant hover:text-m3-on-surface'
                    }`}
                  >
                    {r === 'STUDENT' ? 'Student Account' : 'Parent / Guardian'}
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block text-sm">
                <span className="font-semibold text-m3-on-surface">Full Name *</span>
                <input
                  required
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm focus:bg-white"
                />
              </label>
              <label className="block text-sm">
                <span className="font-semibold text-m3-on-surface">Email *</span>
                <input
                  required
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm focus:bg-white"
                />
              </label>
              <label className="block text-sm">
                <span className="font-semibold text-m3-on-surface">Password (min 8 chars) *</span>
                <input
                  required
                  type="password"
                  minLength={8}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm focus:bg-white"
                />
              </label>
              <label className="block text-sm">
                <span className="font-semibold text-m3-on-surface">Local Time Zone *</span>
                <select
                  value={form.ianaTimeZone}
                  onChange={(e) => setForm({ ...form, ianaTimeZone: e.target.value })}
                  className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm focus:bg-white"
                >
                  {COMMON_TIME_ZONES.map((z) => (
                    <option key={z.iana} value={z.iana}>{formatTimeZoneLabel(z.iana)}</option>
                  ))}
                </select>
              </label>
            </div>

            {form.role === 'TEACHER_APPLICANT' && (
              <div className="p-4 rounded-m3-lg bg-m3-primary-container-soft/60 border border-m3-primary-container space-y-3">
                <p className="text-xs font-semibold text-m3-on-primary-container">
                  Your single teacher account progresses from Applicant (EOI &amp; Assessments) → Selected Teacher Training → Active Teacher.
                </p>
                <label className="block text-sm">
                  <span className="font-semibold text-m3-on-surface">Mobile Phone (for class SMS/voice reminders)</span>
                  <input
                    placeholder="+1-416-555-0199"
                    value={form.phoneNumber}
                    onChange={(e) => setForm({ ...form, phoneNumber: e.target.value })}
                    className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-white px-4 py-2.5 text-sm"
                  />
                </label>
              </div>
            )}

            {form.role === 'STUDENT' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-m3-outline-variant/60">
                  <label className="block text-sm">
                    <span className="font-semibold text-m3-on-surface">Age</span>
                    <input
                      type="number"
                      min={4}
                      max={100}
                      value={form.age}
                      onChange={(e) => setForm({ ...form, age: Number(e.target.value) })}
                      className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className="font-semibold text-m3-on-surface">Grade</span>
                    <input
                      value={form.gradeLevel}
                      onChange={(e) => setForm({ ...form, gradeLevel: e.target.value })}
                      className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className="font-semibold text-m3-on-surface">Curriculum</span>
                    <input
                      value={form.curriculum}
                      onChange={(e) => setForm({ ...form, curriculum: e.target.value })}
                      className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
                    />
                  </label>
                </div>

                {form.age < 18 && (
                  <div className="p-4 rounded-m3-lg bg-m3-tertiary-container-soft border border-m3-tertiary-container space-y-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-m3-on-tertiary-container">
                      <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                      Guardian details required for learners under 18
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block text-xs">
                        <span className="font-semibold text-m3-on-tertiary-container">Guardian Full Name *</span>
                        <input
                          required
                          value={form.guardianName}
                          onChange={(e) => setForm({ ...form, guardianName: e.target.value })}
                          className="mt-1 w-full rounded-m3-md border border-m3-tertiary/40 bg-white px-3.5 py-2 text-sm"
                        />
                      </label>
                      <label className="block text-xs">
                        <span className="font-semibold text-m3-on-tertiary-container">Guardian Email *</span>
                        <input
                          required
                          type="email"
                          value={form.guardianEmail}
                          onChange={(e) => setForm({ ...form, guardianEmail: e.target.value })}
                          className="mt-1 w-full rounded-m3-md border border-m3-tertiary/40 bg-white px-3.5 py-2 text-sm"
                        />
                      </label>
                    </div>
                  </div>
                )}

                <label className="block text-sm">
                  <span className="font-semibold text-m3-on-surface">Learning Goals</span>
                  <textarea
                    rows={2}
                    value={form.goals}
                    onChange={(e) => setForm({ ...form, goals: e.target.value })}
                    className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm focus:bg-white"
                  />
                </label>
              </>
            )}

            <M3Button type="submit" tone="blue" size="lg" fullWidth disabled={loading}>
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              {loading ? 'Creating account...' : 'Create Account'}
            </M3Button>
          </form>
        </div>
      </M3Card>
    </div>
  );
}
