'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpen, CheckCircle2, ClipboardList, GraduationCap, Lock, Play, Send } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { M3Alert, M3Button, M3Card, M3Chip } from '@/components/m3/M3Primitives';

export default function TeacherTrainingPortalPage() {
  const [data, setData] = useState<any>(null);
  const [evidenceDrafts, setEvidenceDrafts] = useState<Record<string, string>>({});
  const [moduleDrafts, setModuleDrafts] = useState<Record<string, { submissionText: string; quizScore: number }>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const res = await apiFetch('/api/v1/teacher/onboarding');
      setData(res);
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function submitChecklistItem(itemKey: string) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/teacher/onboarding/checklist/${itemKey}`, {
        method: 'POST',
        json: { evidenceText: evidenceDrafts[itemKey] || 'Completed and acknowledged by teacher.' },
      });
      setNotice(`Updated onboarding item: ${itemKey}`);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitTrainingModule(assignmentId: string) {
    const draft = moduleDrafts[assignmentId] ?? { submissionText: 'Completed all module lessons and reflection.', quizScore: 90 };
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/teacher/training/${assignmentId}/submit`, {
        method: 'POST',
        json: {
          submissionText: draft.submissionText,
          quizScore: Number(draft.quizScore),
          progressPct: 100,
        },
      });
      setNotice('Training submission recorded for coordinator review.');
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const checklist = data?.checklist ?? [];
  const assignments = data?.trainingAssignments ?? [];
  const summary = data?.readinessSummary;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <M3Card variant="elevated" accent="google" className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap gap-2">
              <M3Chip tone="yellow">Selected Teacher Onboarding</M3Chip>
              <M3Chip tone={data?.teacherLifecycleStatus === 'ACTIVE' ? 'green' : 'blue'}>
                Status: {data?.teacherLifecycleStatus || 'SELECTED_TRAINING'}
              </M3Chip>
            </div>
            <h1 className="mt-2.5 text-2xl sm:text-3xl font-bold text-m3-on-surface">
              Training, Readiness &amp; Activation Checklist
            </h1>
            <p className="mt-1 text-sm text-m3-on-surface-variant">
              Complete all required agreements, training modules, quizzes, and a practice classroom check to unlock live teaching and bookable availability.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/teacher/practice"
              className="inline-flex items-center gap-2 rounded-full bg-m3-primary text-white px-5 py-2.5 text-sm font-semibold shadow-m3-1"
            >
              <Play className="w-4 h-4" />
              Open Practice Classroom
            </Link>
            {data?.teacherLifecycleStatus === 'ACTIVE' && (
              <Link
                href="/teacher"
                className="inline-flex items-center gap-2 rounded-full bg-m3-secondary text-white px-5 py-2.5 text-sm font-semibold shadow-m3-1"
              >
                Go to Active Teacher Portal
              </Link>
            )}
          </div>
        </div>

        {summary && (
          <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/60">
              <div className="text-xs font-semibold text-m3-on-surface-variant">Checklist Completed</div>
              <div className="text-xl font-bold text-m3-primary">{summary.completedChecklist} / {summary.requiredChecklist}</div>
            </div>
            <div className="p-3.5 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/60">
              <div className="text-xs font-semibold text-m3-on-surface-variant">Required Training Modules</div>
              <div className="text-xl font-bold text-m3-secondary">{summary.completedModules} / {summary.requiredModules}</div>
            </div>
            <div className="p-3.5 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/60">
              <div className="text-xs font-semibold text-m3-on-surface-variant">Activation Readiness</div>
              <div className="text-sm font-bold mt-1 text-m3-on-surface">
                {summary.readyForActivation ? 'Ready for Onboarding Activation' : 'Requirements Remaining'}
              </div>
            </div>
          </div>
        )}
      </M3Card>

      {data?.teacherLifecycleStatus !== 'ACTIVE' && (
        <M3Alert tone="info">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Lock className="w-4 h-4" />
            Publishing bookable availability and teaching live classes remain locked until Onboarding Staff activates your account.
          </span>
        </M3Alert>
      )}

      {notice && <M3Alert tone="success">{notice}</M3Alert>}
      {error && <M3Alert tone="error">{error}</M3Alert>}

      {/* Onboarding Checklist */}
      <M3Card variant="elevated" accent="blue" className="p-6 space-y-4">
        <div className="flex items-center gap-2">
          <ClipboardList className="w-5 h-5 text-m3-primary" />
          <h2 className="text-lg font-bold text-m3-on-surface">Onboarding Checklist</h2>
        </div>
        <div className="space-y-3">
          {checklist.map((item: any) => (
            <div key={item.id} className="p-4 rounded-m3-lg border border-m3-outline-variant bg-m3-surface-low space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-m3-on-surface">{item.title}</h3>
                  <p className="text-xs text-m3-on-surface-variant">
                    Category: {item.item_type} {item.due_at ? `· Due ${new Date(item.due_at).toLocaleDateString()}` : ''}
                  </p>
                </div>
                <M3Chip tone={item.status === 'COMPLETED' ? 'green' : item.status === 'NEEDS_REVISION' ? 'red' : 'yellow'}>
                  {item.status}
                </M3Chip>
              </div>
              {item.feedback && <M3Alert tone="warning">Coordinator Feedback: {item.feedback}</M3Alert>}
              {item.status !== 'COMPLETED' && (
                <div className="flex flex-wrap gap-2">
                  <input
                    placeholder="Add confirmation note, document reference, or agreement signature..."
                    value={evidenceDrafts[item.item_key] ?? ''}
                    onChange={(e) => setEvidenceDrafts((p) => ({ ...p, [item.item_key]: e.target.value }))}
                    className="flex-1 min-w-[220px] rounded-m3-md border border-m3-outline-variant bg-white px-3 py-1.5 text-sm"
                  />
                  <M3Button type="button" size="sm" tone="blue" disabled={busy} onClick={() => submitChecklistItem(item.item_key)}>
                    <CheckCircle2 className="w-4 h-4" />
                    Submit / Sign
                  </M3Button>
                </div>
              )}
            </div>
          ))}
        </div>
      </M3Card>

      {/* Assigned Training Modules */}
      <M3Card variant="elevated" accent="green" className="p-6 space-y-4">
        <div className="flex items-center gap-2">
          <GraduationCap className="w-5 h-5 text-m3-secondary" />
          <h2 className="text-lg font-bold text-m3-on-surface">Assigned Training Modules &amp; Mock Lesson Sign-Off</h2>
        </div>
        <div className="space-y-4">
          {assignments.map((m: any) => {
            const draft = moduleDrafts[m.id] ?? { submissionText: '', quizScore: 90 };
            const canSubmit = ['ASSIGNED', 'IN_PROGRESS', 'NEEDS_RETAKE'].includes(m.status);
            return (
              <div key={m.id} className="p-4 rounded-m3-lg border border-m3-outline-variant bg-m3-surface-low space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-m3-on-surface">
                      {m.title} <span className="text-xs font-normal text-m3-on-surface-variant">(v{m.module_version} · {m.module_type})</span>
                    </h3>
                    <p className="text-xs text-m3-on-surface-variant">
                      {m.description} · Passing Score: {m.passing_score}% · Attempts: {m.attempts_used}
                    </p>
                  </div>
                  <M3Chip tone={['PASSED', 'SIGNED_OFF'].includes(m.status) ? 'green' : m.status === 'NEEDS_RETAKE' ? 'red' : 'blue'}>
                    {m.status} {m.quiz_score != null ? `(${m.quiz_score}%)` : ''}
                  </M3Chip>
                </div>
                {m.feedback && <M3Alert tone="info">Trainer Feedback: {m.feedback}</M3Alert>}
                {canSubmit && (
                  <div className="space-y-2">
                    <textarea
                      rows={2}
                      placeholder="Module reflection, mock lesson summary, or quiz notes..."
                      value={draft.submissionText}
                      onChange={(e) => setModuleDrafts((p) => ({ ...p, [m.id]: { ...draft, submissionText: e.target.value } }))}
                      className="w-full rounded-m3-md border border-m3-outline-variant bg-white px-3 py-2 text-sm"
                    />
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="text-xs font-semibold flex items-center gap-2">
                        Quiz Score (%):
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={draft.quizScore}
                          onChange={(e) => setModuleDrafts((p) => ({ ...p, [m.id]: { ...draft, quizScore: Number(e.target.value) } }))}
                          className="w-20 rounded-m3-md border border-m3-outline-variant bg-white px-2 py-1 text-sm"
                        />
                      </label>
                      <M3Button type="button" size="sm" tone="green" disabled={busy} onClick={() => submitTrainingModule(m.id)}>
                        <Send className="w-4 h-4" />
                        Submit Module
                      </M3Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </M3Card>
    </div>
  );
}
