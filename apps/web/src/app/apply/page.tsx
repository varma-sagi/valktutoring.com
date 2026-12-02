'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { GraduationCap, Save, Send, UploadCloud } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { COMMON_TIME_ZONES, formatTimeZoneLabel } from '@tutoring/shared';
import { M3Alert, M3Button, M3Card, M3Chip } from '@/components/m3/M3Primitives';

export default function TeacherApplyPage() {
  const [form, setForm] = useState({
    applicantEmail: '',
    fullName: '',
    phone: '',
    country: 'Canada',
    city: 'Toronto',
    ianaTimeZone: 'America/Toronto',
    subjects: 'Mathematics, Physics',
    gradeLevels: 'Grade 11-12',
    curricula: 'IB Diploma, Ontario OSSD',
    languages: 'English',
    qualifications: '',
    yearsExperience: 3,
    teachingApproach: '',
    expectedRateDollars: 40,
    currency: 'USD',
    preferredSchedule: 'Weekday evenings 17:00-21:00',
    refName: '',
    refRel: '',
    refContact: '',
  });
  const [statusToken, setStatusToken] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [docUploadStatus, setDocUploadStatus] = useState<string | null>(null);

  const splitCsv = (s: string) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);

  async function saveEoi(submitNow: boolean) {
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        applicantEmail: form.applicantEmail,
        fullName: form.fullName,
        phone: form.phone,
        country: form.country,
        city: form.city,
        ianaTimeZone: form.ianaTimeZone,
        subjects: splitCsv(form.subjects),
        gradeLevels: splitCsv(form.gradeLevels),
        curricula: splitCsv(form.curricula),
        languages: splitCsv(form.languages),
        qualifications: form.qualifications,
        yearsExperience: Number(form.yearsExperience),
        teachingApproach: form.teachingApproach,
        expectedRateMinorPerHour: Math.round(Number(form.expectedRateDollars) * 100),
        currency: form.currency,
        preferredSchedule: form.preferredSchedule,
        references: form.refName
          ? [{ name: form.refName, relationship: form.refRel || 'Colleague', contact: form.refContact }]
          : [],
        submitNow,
      };

      const res = statusToken
        ? await apiFetch(`/api/v1/public/teacher-eoi/${statusToken}`, { method: 'PUT', json: payload })
        : await apiFetch('/api/v1/public/teacher-eoi', { method: 'POST', json: payload });
      setStatusToken(res.statusToken);
      setStage(res.stage);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !statusToken) return;
    setDocUploadStatus('Uploading privately...');
    const buf = await file.arrayBuffer();
    const b64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
    try {
      await apiFetch(`/api/v1/public/teacher-eoi/${statusToken}/documents`, {
        method: 'POST',
        json: {
          fileName: file.name,
          mimeType: file.type || 'application/pdf',
          contentBase64: b64,
        },
      });
      setDocUploadStatus(`Uploaded ${file.name} securely to private storage.`);
    } catch (err: any) {
      setDocUploadStatus(`Upload failed: ${err.message}`);
    }
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <M3Card variant="elevated" accent="google">
        <div className="p-6 sm:p-8 space-y-2">
          <M3Chip tone="green">
            <GraduationCap className="w-3.5 h-3.5" aria-hidden="true" />
            Educator Recruitment
          </M3Chip>
          <h1 className="text-2xl sm:text-3xl font-bold text-m3-on-surface">
            Teacher Expression of Interest (EOI)
          </h1>
          <p className="text-sm text-m3-on-surface-variant">
            Works cleanly on desktop and mobile browsers. Save a draft anytime and track your recruitment gates via your private status page.
          </p>
          <div className="pt-2">
            <Link
              href="/register?role=teacher"
              className="inline-flex items-center gap-1.5 rounded-full bg-m3-primary-container-soft text-m3-on-primary-container px-4 py-1.5 text-xs font-semibold hover:bg-m3-primary-container transition"
            >
              Want a full Applicant Portal login (assessments, interviews &amp; training)? Register Applicant Account →
            </Link>
          </div>
        </div>
      </M3Card>

      {error && <M3Alert tone="error">{error}</M3Alert>}

      {statusToken && (
        <M3Alert tone="success">
          <strong>Application saved (Stage: {stage}).</strong> Bookmark your private status tracker:{' '}
          <Link href={`/apply/status/${statusToken}`} className="underline font-bold">
            /apply/status/{statusToken}
          </Link>
        </M3Alert>
      )}

      <M3Card variant="elevated">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveEoi(true);
          }}
          className="p-6 sm:p-8 space-y-5"
        >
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
              <span className="font-semibold text-m3-on-surface">Email Address *</span>
              <input
                required
                type="email"
                value={form.applicantEmail}
                onChange={(e) => setForm({ ...form, applicantEmail: e.target.value })}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm focus:bg-white"
              />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-m3-on-surface">Phone</span>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm focus:bg-white"
              />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-m3-on-surface">Local Time Zone *</span>
              <select
                value={form.ianaTimeZone}
                onChange={(e) => setForm({ ...form, ianaTimeZone: e.target.value })}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
              >
                {COMMON_TIME_ZONES.map((z) => (
                  <option key={z.iana} value={z.iana}>{formatTimeZoneLabel(z.iana)}</option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-m3-on-surface">Subjects (comma-separated)</span>
              <input
                value={form.subjects}
                onChange={(e) => setForm({ ...form, subjects: e.target.value })}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
              />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-m3-on-surface">Grade Levels</span>
              <input
                value={form.gradeLevels}
                onChange={(e) => setForm({ ...form, gradeLevels: e.target.value })}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
              />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-m3-on-surface">Curricula</span>
              <input
                value={form.curricula}
                onChange={(e) => setForm({ ...form, curricula: e.target.value })}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
              />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-m3-on-surface">Expected Hourly Rate (USD)</span>
              <input
                type="number"
                min={10}
                max={500}
                value={form.expectedRateDollars}
                onChange={(e) => setForm({ ...form, expectedRateDollars: Number(e.target.value) })}
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
              />
            </label>
          </div>

          <label className="block text-sm">
            <span className="font-semibold text-m3-on-surface">Qualifications &amp; Credentials</span>
            <textarea
              rows={2}
              value={form.qualifications}
              onChange={(e) => setForm({ ...form, qualifications: e.target.value })}
              className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm focus:bg-white"
            />
          </label>

          <label className="block text-sm">
            <span className="font-semibold text-m3-on-surface">Teaching Approach</span>
            <textarea
              rows={3}
              value={form.teachingApproach}
              onChange={(e) => setForm({ ...form, teachingApproach: e.target.value })}
              className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm focus:bg-white"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-m3-outline-variant/60">
            <input
              placeholder="Reference Name"
              value={form.refName}
              onChange={(e) => setForm({ ...form, refName: e.target.value })}
              className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2.5 text-sm"
            />
            <input
              placeholder="Relationship"
              value={form.refRel}
              onChange={(e) => setForm({ ...form, refRel: e.target.value })}
              className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2.5 text-sm"
            />
            <input
              placeholder="Reference Email / Phone"
              value={form.refContact}
              onChange={(e) => setForm({ ...form, refContact: e.target.value })}
              className="rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2.5 text-sm"
            />
          </div>

          {statusToken && (
            <div className="p-4 rounded-m3-lg bg-m3-primary-container-soft/50 border border-m3-primary-container space-y-2">
              <label className="flex items-center gap-2 text-sm font-semibold text-m3-on-primary-container">
                <UploadCloud className="w-4 h-4 text-m3-primary" aria-hidden="true" />
                Upload Supporting Documents (PDF/PNG/JPEG/DOCX — stored privately)
              </label>
              <input type="file" onChange={handleFileUpload} className="text-sm" />
              {docUploadStatus && <p className="text-xs text-m3-on-primary-container">{docUploadStatus}</p>}
            </div>
          )}

          <div className="pt-2 flex flex-wrap gap-3">
            <M3Button type="button" variant="tonal" tone="neutral" disabled={submitting} onClick={() => saveEoi(false)}>
              <Save className="w-4 h-4" aria-hidden="true" />
              Save Draft
            </M3Button>
            <M3Button type="submit" tone="blue" disabled={submitting}>
              <Send className="w-4 h-4" aria-hidden="true" />
              {submitting ? 'Submitting...' : 'Submit Expression of Interest'}
            </M3Button>
          </div>
        </form>
      </M3Card>
    </div>
  );
}
