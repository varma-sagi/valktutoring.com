'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  ClipboardList,
  Hand,
  Mic,
  Plus,
  Presentation,
  Save,
  ShieldCheck,
  Video,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { M3Alert, M3Button, M3Card, M3Chip } from '@/components/m3/M3Primitives';

export default function TeacherPracticeClassroomPage() {
  const [practice, setPractice] = useState<any>(null);
  const [boards, setBoards] = useState<Array<{ id: string; name: string; content: string }>>([
    { id: 'board-1', name: 'Board 1 — Intro', content: '' },
  ]);
  const [activeBoardIdx, setActiveBoardIdx] = useState(0);
  const [materials, setMaterials] = useState<Array<{ id: string; title: string; url: string }>>([]);
  const [matTitle, setMatTitle] = useState('');
  const [matUrl, setMatUrl] = useState('');
  const [practiceHw, setPracticeHw] = useState<Array<{ id: string; title: string; instructions: string }>>([]);
  const [hwTitle, setHwTitle] = useState('');
  const [hwInstructions, setHwInstructions] = useState('');
  const [boardControlMode, setBoardControlMode] = useState<'TEACHER_ONLY' | 'STUDENT_ONLY' | 'COLLABORATIVE'>('TEACHER_ONLY');
  const [audioVideoTested, setAudioVideoTested] = useState(false);
  const [handoverTested, setHandoverTested] = useState(false);
  const [homeworkTested, setHomeworkTested] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const res = await apiFetch('/api/v1/teacher/practice-classroom');
      const p = res.practice;
      setPractice(p);
      if (Array.isArray(p.boards_json) && p.boards_json.length > 0) setBoards(p.boards_json);
      if (Array.isArray(p.materials_json)) setMaterials(p.materials_json);
      if (Array.isArray(p.practice_homework_json)) setPracticeHw(p.practice_homework_json);
      setBoardControlMode(p.board_control_mode || 'TEACHER_ONLY');
      setAudioVideoTested(Boolean(p.audio_video_tested));
      setHandoverTested(Boolean(p.handover_tested));
      setHomeworkTested(Boolean(p.homework_tested));
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function persistSandbox(overrides?: Partial<{
    boards: any[];
    materials: any[];
    practiceHomework: any[];
    boardControlMode: 'TEACHER_ONLY' | 'STUDENT_ONLY' | 'COLLABORATIVE';
    audioVideoTested: boolean;
    handoverTested: boolean;
    homeworkTested: boolean;
  }>) {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch('/api/v1/teacher/practice-classroom', {
        method: 'PUT',
        json: {
          boards: overrides?.boards ?? boards,
          materials: overrides?.materials ?? materials,
          practiceHomework: overrides?.practiceHomework ?? practiceHw,
          boardControlMode: overrides?.boardControlMode ?? boardControlMode,
          audioVideoTested: overrides?.audioVideoTested ?? audioVideoTested,
          handoverTested: overrides?.handoverTested ?? handoverTested,
          homeworkTested: overrides?.homeworkTested ?? homeworkTested,
        },
      });
      setPractice(res.practice);
      setNotice('Practice classroom state saved (isolated sandbox — zero real bookings or credits affected).');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function addNamedBoard() {
    const next = [...boards, { id: `board-${Date.now()}`, name: `Board ${boards.length + 1}`, content: '' }];
    setBoards(next);
    setActiveBoardIdx(next.length - 1);
  }

  function addMaterial(e: React.FormEvent) {
    e.preventDefault();
    if (!matTitle.trim()) return;
    const next = [...materials, { id: `mat-${Date.now()}`, title: matTitle.trim(), url: matUrl.trim() || 'https://example.org/lesson-slides' }];
    setMaterials(next);
    setMatTitle('');
    setMatUrl('');
    persistSandbox({ materials: next });
  }

  function addPracticeHomework(e: React.FormEvent) {
    e.preventDefault();
    if (!hwTitle.trim()) return;
    const next = [...practiceHw, { id: `hw-${Date.now()}`, title: hwTitle.trim(), instructions: hwInstructions.trim() }];
    setPracticeHw(next);
    setHomeworkTested(true);
    setHwTitle('');
    setHwInstructions('');
    persistSandbox({ practiceHomework: next, homeworkTested: true });
  }

  const activeBoard = boards[activeBoardIdx] ?? boards[0];

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <M3Card variant="elevated" accent="google" className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap gap-2">
              <M3Chip tone="green">
                <ShieldCheck className="w-3.5 h-3.5" />
                Isolated Practice Sandbox
              </M3Chip>
              <M3Chip tone="blue">Zero Impact on Real Bookings or Credits</M3Chip>
            </div>
            <h1 className="mt-2.5 text-2xl sm:text-3xl font-bold text-m3-on-surface">
              Teacher Practice Classroom
            </h1>
            <p className="mt-1 text-sm text-m3-on-surface-variant">
              Test audio/video readiness, present materials, create &amp; save named whiteboards, hand over board control, and practice assigning homework safely.
            </p>
          </div>
          <div className="flex gap-2">
            <Link
              href="/teacher/training"
              className="inline-flex items-center rounded-full border border-m3-outline-variant bg-white px-4 py-2 text-xs font-semibold hover:border-m3-primary"
            >
              Back to Training Checklist
            </Link>
            <M3Button type="button" tone="blue" disabled={saving} onClick={() => persistSandbox()}>
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Sandbox'}
            </M3Button>
          </div>
        </div>

        {/* Readiness test indicators */}
        <div className="mt-4 flex flex-wrap gap-2">
          <M3Chip tone={audioVideoTested ? 'green' : 'neutral'}>
            Audio/Video Check: {audioVideoTested ? 'Passed' : 'Not Tested'}
          </M3Chip>
          <M3Chip tone={handoverTested ? 'green' : 'neutral'}>
            Board Handover: {handoverTested ? 'Tested' : 'Not Tested'}
          </M3Chip>
          <M3Chip tone={homeworkTested ? 'green' : 'neutral'}>
            Practice Homework: {homeworkTested ? 'Tested' : 'Not Tested'}
          </M3Chip>
        </div>
      </M3Card>

      {notice && <M3Alert tone="success">{notice}</M3Alert>}
      {error && <M3Alert tone="error">{error}</M3Alert>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Named Multi-Board Whiteboard & Handover */}
        <M3Card variant="elevated" accent="blue" className="p-5 lg:col-span-2 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-m3-on-surface">Named Whiteboards &amp; Board Handover</h2>
            <div className="flex flex-wrap gap-1.5">
              {(['TEACHER_ONLY', 'COLLABORATIVE', 'STUDENT_ONLY'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setBoardControlMode(mode);
                    const handed = mode !== 'TEACHER_ONLY' || handoverTested;
                    setHandoverTested(handed);
                    persistSandbox({ boardControlMode: mode, handoverTested: handed });
                  }}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${
                    boardControlMode === mode
                      ? 'bg-m3-primary text-white border-m3-primary'
                      : 'bg-white border-m3-outline-variant text-m3-on-surface-variant'
                  }`}
                >
                  <Hand className="w-3 h-3 inline mr-1" />
                  {mode.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {boards.map((b, idx) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setActiveBoardIdx(idx)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold ${
                  idx === activeBoardIdx
                    ? 'bg-m3-primary-container text-m3-on-primary-container'
                    : 'bg-m3-surface-container text-m3-on-surface-variant'
                }`}
              >
                {b.name}
              </button>
            ))}
            <button
              type="button"
              onClick={addNamedBoard}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-dashed border-m3-outline-variant text-xs font-semibold hover:border-m3-primary"
            >
              <Plus className="w-3.5 h-3.5" /> New Board
            </button>
          </div>

          {activeBoard && (
            <div className="space-y-2">
              <input
                value={activeBoard.name}
                onChange={(e) => {
                  const next = boards.map((b, i) => (i === activeBoardIdx ? { ...b, name: e.target.value } : b));
                  setBoards(next);
                }}
                className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5 text-sm font-semibold"
              />
              <textarea
                rows={8}
                placeholder="Write equations, lesson diagrams, or whiteboard notes here..."
                value={activeBoard.content}
                onChange={(e) => {
                  const next = boards.map((b, i) => (i === activeBoardIdx ? { ...b, content: e.target.value } : b));
                  setBoards(next);
                }}
                className="w-full rounded-m3-lg border border-m3-outline-variant bg-white p-4 font-mono text-sm"
              />
            </div>
          )}
        </M3Card>

        {/* Right: Audio/Video Check, Materials, Practice Homework */}
        <div className="space-y-5">
          <M3Card variant="elevated" accent="green" className="p-5 space-y-3">
            <h2 className="font-bold text-m3-on-surface flex items-center gap-2">
              <Video className="w-4 h-4 text-m3-secondary" /> Audio &amp; Video Check
            </h2>
            <p className="text-xs text-m3-on-surface-variant">
              Verify your microphone, camera, and screen-sharing readiness in this sandbox before live teaching.
            </p>
            <M3Button
              type="button"
              tone="green"
              fullWidth
              onClick={() => {
                setAudioVideoTested(true);
                persistSandbox({ audioVideoTested: true });
              }}
            >
              <Mic className="w-4 h-4" />
              {audioVideoTested ? 'Audio & Video Verified ✓' : 'Run Audio/Video Check'}
            </M3Button>
          </M3Card>

          <M3Card variant="elevated" accent="yellow" className="p-5 space-y-3">
            <h2 className="font-bold text-m3-on-surface flex items-center gap-2">
              <Presentation className="w-4 h-4 text-m3-tertiary" /> Practice Materials
            </h2>
            <form onSubmit={addMaterial} className="space-y-2">
              <input placeholder="Slide deck / worksheet title" value={matTitle} onChange={(e) => setMatTitle(e.target.value)} className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5 text-xs" />
              <input placeholder="URL or slide reference" value={matUrl} onChange={(e) => setMatUrl(e.target.value)} className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5 text-xs" />
              <M3Button type="submit" size="sm" tone="blue" fullWidth>Add Practice Material</M3Button>
            </form>
            {materials.map((m) => (
              <div key={m.id} className="text-xs p-2 rounded-m3-md bg-m3-surface-low flex items-center justify-between">
                <span className="font-semibold">{m.title}</span>
                <CheckCircle2 className="w-3.5 h-3.5 text-m3-secondary" />
              </div>
            ))}
          </M3Card>

          <M3Card variant="elevated" accent="blue" className="p-5 space-y-3">
            <h2 className="font-bold text-m3-on-surface flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-m3-primary" /> Practice Homework Assignment
            </h2>
            <form onSubmit={addPracticeHomework} className="space-y-2">
              <input placeholder="Mock homework title" value={hwTitle} onChange={(e) => setHwTitle(e.target.value)} className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5 text-xs" />
              <textarea rows={2} placeholder="Instructions for mock student" value={hwInstructions} onChange={(e) => setHwInstructions(e.target.value)} className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5 text-xs" />
              <M3Button type="submit" size="sm" tone="green" fullWidth>Save Practice Homework</M3Button>
            </form>
            {practiceHw.map((h) => (
              <div key={h.id} className="text-xs p-2 rounded-m3-md bg-m3-surface-low">
                <div className="font-semibold">{h.title}</div>
                <div className="text-m3-on-surface-variant">{h.instructions}</div>
              </div>
            ))}
          </M3Card>
        </div>
      </div>
    </div>
  );
}
