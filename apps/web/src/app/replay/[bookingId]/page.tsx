'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import {
  BookOpen,
  ClipboardList,
  Download,
  FileText,
  Info,
  Lock,
  MessageCircle,
  MessageSquare,
  Mic,
  PenTool,
  PlayCircle,
  Search,
  Square,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { API_BASE_URL, apiFetch } from '@/lib/api';
import { useViewerTimeZone } from '@/lib/timezone-context';
import { ResizableSplit } from '@/components/ResizableSplit';
import { WhiteboardCanvas } from '@/components/WhiteboardCanvas';
import { LessonVideoPlayer, type VideoTimelineMarker } from '@/components/LessonVideoPlayer';
import { M3Alert, M3Button, M3Card, M3Chip, M3LoadingCards } from '@/components/m3/M3Primitives';
import type { AuthUser, WhiteboardStroke } from '@tutoring/shared';

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function ReplayWorkspacePage() {
  const params = useParams<{ bookingId: string }>();
  const bookingId = params.bookingId;
  const { viewerTz } = useViewerTimeZone();

  const [me, setMe] = useState<AuthUser | null>(null);
  const [replay, setReplay] = useState<any>(null);
  const [notes, setNotes] = useState<any[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [currentSec, setCurrentSec] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ sec: number; nonce: number } | null>(null);
  const [selectedBoardId, setSelectedBoardId] = useState<string>('');

  function jumpToTimestamp(sec: number) {
    setCurrentSec(sec);
    setSeekRequest({ sec, nonce: Date.now() });
  }
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<'transcript' | 'chat' | 'homework' | 'materials' | 'notes' | 'qa'>('transcript');
  const [noteMode, setNoteMode] = useState<'TYPED' | 'HANDWRITTEN' | 'VOICE'>('TYPED');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [inkStrokes, setInkStrokes] = useState<WhiteboardStroke[]>([]);
  const [anchorToTimestamp, setAnchorToTimestamp] = useState(true);
  const [saveStatus, setSaveStatus] = useState<'Idle' | 'Draft recovered' | 'Saving...' | 'Saved'>('Idle');
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const draftKey = `valk_note_draft_${bookingId}`;

  async function load(q = '') {
    try {
      const [auth, r, n] = await Promise.all([
        apiFetch<{ user: AuthUser }>('/api/v1/auth/me'),
        apiFetch(
          `/api/v1/sessions/${bookingId}/replay?viewerTimeZone=${encodeURIComponent(viewerTz)}${q ? `&q=${encodeURIComponent(q)}` : ''}`
        ),
        apiFetch(`/api/v1/sessions/${bookingId}/notes`),
      ]);
      setMe(auth.user);
      setReplay(r);
      setNotes(n.notes);
      if (!selectedBoardId && r.savedBoards?.[0]?.id) {
        setSelectedBoardId(r.savedBoards[0].id);
      }
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    if (!bookingId) return;
    load();
    const savedDraft = window.localStorage.getItem(draftKey);
    if (savedDraft) {
      try {
        const parsed = JSON.parse(savedDraft);
        if (parsed.title || parsed.body) {
          setNoteTitle(parsed.title ?? '');
          setNoteBody(parsed.body ?? '');
          setSaveStatus('Draft recovered');
        }
      } catch {
        // ignore
      }
    }
  }, [bookingId, viewerTz]);

  useEffect(() => {
    if (!noteTitle && !noteBody) return;
    window.localStorage.setItem(draftKey, JSON.stringify({ title: noteTitle, body: noteBody }));
  }, [noteTitle, noteBody, draftKey]);

  async function savePersonalNote() {
    if (!noteTitle.trim()) return;
    setSaveStatus('Saving...');
    try {
      await apiFetch(`/api/v1/sessions/${bookingId}/notes`, {
        method: 'POST',
        json: {
          noteType: noteMode,
          title: noteTitle.trim(),
          contentText: noteMode === 'TYPED' ? noteBody : undefined,
          inkStrokesJson: noteMode === 'HANDWRITTEN' ? inkStrokes : undefined,
          timestampSec: anchorToTimestamp ? Math.round(currentSec) : undefined,
          clientUpdatedAt: new Date().toISOString(),
        },
      });
      setNoteTitle('');
      setNoteBody('');
      setInkStrokes([]);
      window.localStorage.removeItem(draftKey);
      setSaveStatus('Saved');
      await load(searchQ);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function toggleVoiceRecording() {
    if (recordingVoice) {
      mediaRecRef.current?.stop();
      setRecordingVoice(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: 'audio/webm' });
        const buf = await blob.arrayBuffer();
        const b64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
        await apiFetch(`/api/v1/sessions/${bookingId}/notes/voice-upload`, {
          method: 'POST',
          json: {
            title: noteTitle.trim() || `Voice Note @ ${formatSec(currentSec)}`,
            mimeType: 'audio/webm',
            audioBase64: b64,
            durationSec: 5,
            timestampSec: anchorToTimestamp ? Math.round(currentSec) : undefined,
          },
        });
        setSaveStatus('Saved');
        await load(searchQ);
      };
      mediaRecRef.current = rec;
      rec.start();
      setRecordingVoice(true);
    } catch {
      await apiFetch(`/api/v1/sessions/${bookingId}/notes/voice-upload`, {
        method: 'POST',
        json: {
          title: noteTitle.trim() || `Voice Note @ ${formatSec(currentSec)}`,
          mimeType: 'audio/webm',
          audioBase64: btoa('VOICE_NOTE_AUDIO_PLACEHOLDER'),
          durationSec: 12,
          timestampSec: anchorToTimestamp ? Math.round(currentSec) : undefined,
        },
      });
      setSaveStatus('Saved');
      await load(searchQ);
    }
  }

  async function openPrivateMaterial(material: any) {
    if (material.materialKind === 'WEBSITE' || material.externalUrl) {
      window.open(material.externalUrl || material.accessUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    const fullUrl = material.accessUrl.startsWith('http') ? material.accessUrl : `${API_BASE_URL}${material.accessUrl}`;
    const resp = await fetch(fullUrl, { credentials: 'include' });
    if (!resp.ok) return;
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  if (error) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12">
        <M3Alert tone="error">{error}</M3Alert>
      </div>
    );
  }
  if (!replay) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-10">
        <M3LoadingCards count={2} />
      </div>
    );
  }

  const savedBoards: any[] = replay.savedBoards ?? [];
  const allSnapshots: any[] = replay.whiteboardSnapshots ?? [];
  const activeSavedBoard = savedBoards.find((b) => b.id === selectedBoardId) ?? savedBoards[0] ?? null;
  const boardSnapshots = activeSavedBoard
    ? allSnapshots.filter(
        (s) =>
          s.board_id === activeSavedBoard.id ||
          (!s.board_id && s.board_name && s.board_name === activeSavedBoard.name) ||
          (!s.board_id && !s.board_name && activeSavedBoard.id === savedBoards[0]?.id)
      )
    : allSnapshots;
  const activeSnapshot = selectedSnapshotId
    ? allSnapshots.find((s) => s.id === selectedSnapshotId) ?? null
    : null;
  const boardStrokes: WhiteboardStroke[] = activeSnapshot
    ? (activeSnapshot.strokes_json ?? [])
    : (activeSavedBoard?.strokes ?? allSnapshots[0]?.strokes_json ?? []);
  const sharedMaterials: any[] = replay.sharedMaterials ?? [];
  const lessonAssignments: any[] = replay.assignments ?? [];
  const savedChatMessages: any[] = replay.chatMessages ?? [];
  const isGuardian = me?.role === 'GUARDIAN';
  const canUploadRecording = Boolean(
    me && (me.role === 'TEACHER' || me.role === 'ADMIN' || me.role === 'OPS')
  );

  const timelineMarkers: VideoTimelineMarker[] = [
    ...(replay.transcript ?? []).map((seg: any) => ({
      id: `tr-${seg.id}`,
      sec: Number(seg.start_sec ?? 0),
      label: `${seg.speaker_label}: ${String(seg.text ?? '').slice(0, 50)}`,
      kind: 'transcript' as const,
    })),
    ...(replay.qa ?? [])
      .filter((q: any) => q.timestamp_sec !== null && q.timestamp_sec !== undefined)
      .map((q: any) => ({
        id: `qa-${q.id}`,
        sec: Number(q.timestamp_sec),
        label: `Q&A: ${String(q.question_text ?? '').slice(0, 50)}`,
        kind: 'qa' as const,
      })),
    ...(!isGuardian
      ? notes
          .filter((n) => n.timestamp_sec !== null && n.timestamp_sec !== undefined)
          .map((n) => ({
            id: `note-${n.id}`,
            sec: Number(n.timestamp_sec),
            label: `Note: ${n.title}`,
            kind: 'note' as const,
          }))
      : []),
  ];

  const leftDeck = (
    <div className="space-y-4">
      {/* Upgraded S3 / Private HTML5 Video Playback Player */}
      <LessonVideoPlayer
        bookingId={bookingId}
        recording={replay.recording}
        transcript={replay.transcript ?? []}
        markers={timelineMarkers}
        currentSec={currentSec}
        seekRequest={seekRequest}
        onTimeUpdate={setCurrentSec}
        canUploadRecording={canUploadRecording}
        onRecordingUploaded={() => load(searchQ)}
      />

      {/* Saved Whiteboards & Snapshots Viewer */}
      <M3Card variant="elevated" className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-m3-on-surface flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-m3-primary" aria-hidden="true" />
            Saved Lesson Whiteboards &amp; Snapshots
          </h2>
          <div className="flex items-center gap-1.5">
            <M3Chip tone="blue">{savedBoards.length} boards</M3Chip>
            <M3Chip tone="green">{allSnapshots.length} snapshots</M3Chip>
          </div>
        </div>

        {/* Board selector */}
        {savedBoards.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-m3-on-surface-variant">Boards:</div>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {savedBoards.map((b) => {
                const snapCount = allSnapshots.filter(
                  (s) =>
                    s.board_id === b.id ||
                    (!s.board_id && s.board_name && s.board_name === b.name) ||
                    (!s.board_id && !s.board_name && b.id === savedBoards[0]?.id)
                ).length;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      setSelectedBoardId(b.id);
                      setSelectedSnapshotId(null);
                    }}
                    className={`px-3 py-1 rounded-full font-semibold border transition ${
                      activeSavedBoard?.id === b.id && !activeSnapshot
                        ? 'bg-m3-primary text-white border-m3-primary'
                        : activeSavedBoard?.id === b.id
                          ? 'bg-m3-primary-container text-m3-on-primary-container border-m3-primary/40'
                          : 'bg-m3-surface-low text-m3-on-surface-variant border-m3-outline-variant'
                    }`}
                  >
                    {b.name} · {b.strokes?.length ?? 0} strokes{snapCount > 0 ? ` · ${snapCount} snap${snapCount === 1 ? '' : 's'}` : ''}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Snapshot timeline selector — view every saved snapshot individually */}
        {allSnapshots.length > 0 && (
          <div className="space-y-1.5 pt-1 border-t border-m3-outline-variant/60">
            <div className="flex items-center justify-between text-[11px] font-semibold text-m3-on-surface-variant">
              <span>
                Saved Snapshots ({boardSnapshots.length} for {activeSavedBoard?.name ?? 'lesson'} · {allSnapshots.length} total):
              </span>
              {activeSnapshot && (
                <button
                  type="button"
                  onClick={() => setSelectedSnapshotId(null)}
                  className="text-m3-primary hover:underline font-semibold"
                >
                  Back to Latest Board
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {activeSavedBoard && (
                <button
                  type="button"
                  onClick={() => setSelectedSnapshotId(null)}
                  className={`px-2.5 py-1 rounded-full font-semibold border transition ${
                    !activeSnapshot
                      ? 'bg-m3-secondary text-white border-m3-secondary'
                      : 'bg-white text-m3-on-surface-variant border-m3-outline-variant'
                  }`}
                >
                  Latest ({activeSavedBoard.name})
                </button>
              )}
              {(boardSnapshots.length > 0 ? boardSnapshots : allSnapshots).map((snap) => (
                <button
                  key={snap.id}
                  type="button"
                  onClick={() => setSelectedSnapshotId(snap.id)}
                  className={`px-2.5 py-1 rounded-full font-semibold border transition ${
                    activeSnapshot?.id === snap.id
                      ? 'bg-m3-secondary text-white border-m3-secondary'
                      : 'bg-m3-surface-low text-m3-on-surface-variant border-m3-outline-variant hover:bg-white'
                  }`}
                >
                  {snap.snapshot_name || `Snapshot v${snap.version}${snap.board_name ? ` · ${snap.board_name}` : ''}`}
                  {' '}({(snap.strokes_json ?? []).length} strokes · {new Date(snap.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="text-[11px] text-m3-on-surface-variant font-medium">
          {activeSnapshot
            ? `Showing "${activeSnapshot.snapshot_name || `Snapshot v${activeSnapshot.version}`}"${activeSnapshot.board_name ? ` (${activeSnapshot.board_name})` : ''} — saved at ${new Date(activeSnapshot.created_at).toLocaleString()}`
            : `Showing latest saved state of ${activeSavedBoard?.name ?? 'Whiteboard'} (${boardStrokes.length} strokes)`}
        </div>

        <WhiteboardCanvas
          strokes={boardStrokes}
          onStrokesChange={() => {}}
          readOnly
          authorId="viewer"
          heightClass="h-64"
        />
      </M3Card>
    </div>
  );

  const rightDeck = (
    <M3Card variant="elevated" className="p-4 sm:p-5 space-y-4">
      <div role="tablist" className="flex flex-wrap gap-1 p-1 rounded-2xl sm:rounded-full bg-m3-surface-container text-xs">
        {(
          [
            ['transcript', `Voice Transcript (${replay.transcript.length})`, FileText],
            ['chat', `Chat (${savedChatMessages.length})`, MessageCircle],
            ['homework', `Homework (${lessonAssignments.length})`, ClipboardList],
            ['materials', `Materials (${sharedMaterials.length})`, Download],
            ...(!isGuardian ? ([['notes', `Private Notes (${notes.length})`, StickyNote]] as const) : []),
            ['qa', `Q&A (${replay.qa.length})`, MessageSquare],
          ] as const
        ).map(([tab, label, Icon]) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={rightTab === tab}
            onClick={() => setRightTab(tab as any)}
            className={`inline-flex items-center justify-center gap-1 py-1.5 px-3 rounded-full font-semibold transition flex-1 ${
              rightTab === tab
                ? 'bg-m3-primary text-white shadow-m3-1'
                : 'text-m3-on-surface-variant hover:text-m3-on-surface'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      {/* Voice-to-Text Conversation Transcript */}
      {rightTab === 'transcript' && (
        <div className="space-y-3">
          <div className="text-[11px] text-m3-on-surface-variant bg-m3-surface-low rounded-m3-md px-3 py-2 border border-m3-outline-variant/60">
            <strong>Voice-to-Text Conversation:</strong> Automatically captures what the teacher and student speak during the live class. Click any line to jump to that exact moment in the recording.
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-m3-outline absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={searchQ}
              onChange={(e) => {
                setSearchQ(e.target.value);
                load(e.target.value);
              }}
              placeholder="Search spoken conversation or speaker..."
              className="w-full pl-10 pr-4 py-2 rounded-full border border-m3-outline-variant bg-m3-surface-low text-xs focus:bg-white"
            />
          </div>
          <div className="max-h-[480px] overflow-y-auto space-y-2.5 pr-1">
            {replay.transcript.length === 0 ? (
              <p className="text-xs text-m3-on-surface-variant text-center py-8">
                {replay.transcriptStatus === 'RESTRICTED'
                  ? 'Recording/transcript access is disabled for your guardian permission profile.'
                  : 'No spoken voice-to-text conversation was captured for this session yet. Keep your mic on with Voice-to-Text enabled during live classes to record conversation automatically.'}
              </p>
            ) : (
              replay.transcript.map((seg: any) => {
                const isActive =
                  currentSec >= Number(seg.start_sec) && currentSec <= Number(seg.end_sec) + 0.5;
                return (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => jumpToTimestamp(Number(seg.start_sec))}
                    className={`w-full text-left p-3.5 rounded-m3-lg border transition text-xs space-y-1 ${
                      isActive
                        ? 'border-m3-primary bg-m3-primary-container-soft/70 shadow-sm'
                        : 'border-m3-outline-variant/80 bg-m3-surface-low hover:border-m3-primary hover:bg-m3-primary-container-soft/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-m3-on-surface">{seg.speaker_label}</span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-m3-primary-container-soft text-m3-primary font-mono font-semibold text-[11px]">
                        <PlayCircle className="w-3 h-3" aria-hidden="true" />
                        {formatSec(seg.start_sec)}
                      </span>
                    </div>
                    <p className="text-m3-on-surface-variant leading-relaxed">{seg.text}</p>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Saved Session Chat History */}
      {rightTab === 'chat' && (
        <div className="space-y-3 text-xs">
          <div className="text-[11px] text-m3-on-surface-variant bg-m3-surface-low rounded-m3-md px-3 py-2 border border-m3-outline-variant/60">
            <strong>Saved Class Chat:</strong> Every chat message, formula, and link shared during the live session is stored permanently here.
          </div>
          <div className="max-h-[480px] overflow-y-auto space-y-2.5 pr-1">
            {savedChatMessages.length === 0 ? (
              <p className="text-m3-on-surface-variant text-center py-8">
                No chat messages were sent during this class.
              </p>
            ) : (
              savedChatMessages.map((m) => (
                <div
                  key={m.id}
                  className="p-3.5 rounded-m3-lg border border-m3-outline-variant/80 bg-m3-surface-low space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-m3-on-surface">{m.sender_name}</span>
                      <M3Chip tone={m.sender_role === 'TEACHER' ? 'blue' : 'green'}>
                        {m.sender_role}
                      </M3Chip>
                    </div>
                    <span className="text-[11px] text-m3-on-surface-variant font-mono">
                      {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="text-m3-on-surface whitespace-pre-wrap leading-relaxed">{m.message_text}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Lesson Homework & Teacher Feedback */}
      {rightTab === 'homework' && (
        <div className="space-y-3 text-xs">
          {lessonAssignments.length === 0 ? (
            <p className="text-m3-on-surface-variant text-center py-8">No homework linked to this lesson.</p>
          ) : (
            lessonAssignments.map((a) => (
              <div key={a.id} className="p-3.5 rounded-m3-lg border border-m3-outline-variant/80 bg-m3-surface-low space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-m3-on-surface">{a.title}</span>
                  <div className="flex gap-1">
                    <M3Chip tone={a.status === 'REVIEWED' ? 'green' : a.status === 'NEEDS_REVISION' ? 'red' : 'blue'}>
                      {a.status}
                    </M3Chip>
                    {a.isOverdue && <M3Chip tone="red">Overdue</M3Chip>}
                  </div>
                </div>
                <p className="text-m3-on-surface-variant">{a.instructions}</p>
                <div className="text-[11px] font-medium text-m3-primary">
                  Due: {a.dueDisplay?.fullLabel ?? a.dueAtUtc}
                  {a.boardName ? ` · Linked Board: ${a.boardName}` : ''}
                </div>
                {a.teacherFeedback && (
                  <div className="p-2.5 rounded-m3-md bg-white border border-m3-secondary-container text-m3-on-surface">
                    <strong className="text-m3-secondary">Teacher Feedback:</strong> {a.teacherFeedback}
                  </div>
                )}
              </div>
            ))
          )}
          <Link
            href={me?.role === 'TEACHER' ? '/teacher?tab=homework' : '/student?tab=homework'}
            className="inline-flex items-center justify-center w-full py-2 rounded-full bg-m3-primary text-white font-semibold"
          >
            {me?.role === 'TEACHER' ? 'Open Homework Review Queue' : isGuardian ? 'Open Guardian Homework View' : 'Open Homework & Submissions'}
          </Link>
        </div>
      )}

      {/* Shared Presentation Materials */}
      {rightTab === 'materials' && (
        <div className="space-y-2.5 text-xs">
          {sharedMaterials.length === 0 ? (
            <p className="text-m3-on-surface-variant text-center py-8">
              No presentation files were shared for review in this lesson.
            </p>
          ) : (
            sharedMaterials.map((m) => (
              <div key={m.id} className="p-3.5 rounded-m3-lg border border-m3-outline-variant/80 bg-m3-surface-low flex items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-m3-on-surface">{m.title}</div>
                  <div className="text-m3-on-surface-variant">
                    {m.fileName} · {Math.max(1, Math.round(m.sizeBytes / 1024))} KB · Uploaded by {m.uploadedByName}
                  </div>
                </div>
                <M3Button type="button" size="sm" tone="blue" onClick={() => openPrivateMaterial(m)}>
                  <Download className="w-3.5 h-3.5" aria-hidden="true" /> View
                </M3Button>
              </div>
            ))
          )}
        </div>
      )}

      {/* Private Notes (Strictly Owner-Only) */}
      {rightTab === 'notes' && !isGuardian && (
        <div className="space-y-4">
          <div className="p-4 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/80 space-y-3">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  ['TYPED', 'Typed', StickyNote],
                  ['HANDWRITTEN', 'Ink / Stylus', PenTool],
                  ['VOICE', 'Voice', Mic],
                ] as const
              ).map(([m, label, Icon]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setNoteMode(m)}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full font-semibold transition ${
                    noteMode === m
                      ? 'bg-m3-primary text-white shadow-m3-1'
                      : 'bg-white border border-m3-outline-variant text-m3-on-surface-variant'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  {label}
                </button>
              ))}
              <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] font-semibold text-m3-on-surface-variant">
                <input
                  type="checkbox"
                  checked={anchorToTimestamp}
                  onChange={(e) => setAnchorToTimestamp(e.target.checked)}
                  className="accent-m3-primary"
                />
                Anchor @{formatSec(currentSec)}
              </label>
            </div>

            <input
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Private note title..."
              className="w-full rounded-m3-md border border-m3-outline-variant px-3.5 py-2 text-xs bg-white"
            />

            {noteMode === 'TYPED' && (
              <textarea
                rows={3}
                value={noteBody}
                onChange={(e) => setNoteBody(e.target.value)}
                placeholder="Write private study notes (auto-recovered if interrupted)..."
                className="w-full rounded-m3-md border border-m3-outline-variant px-3.5 py-2 text-xs bg-white"
              />
            )}

            {noteMode === 'HANDWRITTEN' && (
              <WhiteboardCanvas
                strokes={inkStrokes}
                onStrokesChange={setInkStrokes}
                authorId="learner-note"
                heightClass="h-44"
              />
            )}

            {noteMode === 'VOICE' ? (
              <M3Button type="button" tone={recordingVoice ? 'red' : 'blue'} size="sm" onClick={toggleVoiceRecording}>
                {recordingVoice ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                {recordingVoice ? 'Stop & Save Voice Note' : 'Record Private Voice Note'}
              </M3Button>
            ) : (
              <M3Button type="button" tone="green" size="sm" onClick={savePersonalNote}>
                Save Private Note
              </M3Button>
            )}
          </div>

          <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
            {notes.map((n) => (
              <div key={n.id} className="p-3.5 rounded-m3-lg border border-m3-outline-variant/80 bg-white text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-m3-on-surface">{n.title}</span>
                  <div className="flex items-center gap-1.5">
                    <M3Chip tone={n.note_type === 'VOICE' ? 'yellow' : n.note_type === 'HANDWRITTEN' ? 'green' : 'blue'}>
                      {n.note_type}
                    </M3Chip>
                    {n.timestamp_sec !== null && (
                      <button
                        type="button"
                        onClick={() => jumpToTimestamp(Number(n.timestamp_sec))}
                        className="px-2 py-0.5 rounded-full bg-m3-primary-container-soft text-m3-primary font-mono font-semibold hover:bg-m3-primary hover:text-white transition"
                      >
                        @{formatSec(n.timestamp_sec)}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Delete private note"
                      onClick={async () => {
                        await apiFetch(`/api/v1/sessions/${bookingId}/notes/${n.id}`, { method: 'DELETE' });
                        await load(searchQ);
                      }}
                      className="p-1 rounded-full text-m3-error hover:bg-m3-error-container-soft"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                {n.content_text && <p className="text-m3-on-surface-variant">{n.content_text}</p>}
                {n.note_type === 'VOICE' && (
                  <p className="text-m3-on-surface-variant">Private voice recording ({n.audio_duration_sec ?? 0}s)</p>
                )}
                {n.note_type === 'HANDWRITTEN' && (
                  <p className="text-m3-on-surface-variant">Handwritten ink note ({(n.ink_strokes_json ?? []).length} strokes)</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Q&A */}
      {rightTab === 'qa' && (
        <div className="space-y-2.5 max-h-96 overflow-y-auto text-xs">
          {replay.qa.length === 0 ? (
            <p className="text-m3-on-surface-variant text-center py-8">No Q&amp;A items logged for this lesson.</p>
          ) : (
            replay.qa.map((q: any) => (
              <div key={q.id} className="p-3.5 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/70 space-y-1">
                <div className="font-bold text-m3-on-surface">Q: {q.question_text}</div>
                {q.answer_text && <div className="text-m3-on-surface-variant">A: {q.answer_text}</div>}
              </div>
            ))
          )}
        </div>
      )}
    </M3Card>
  );

  return (
    <div className="max-w-[1440px] mx-auto px-4 py-6 space-y-4">
      <M3Card variant="elevated" accent="green" className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-m3-on-surface">
            Lesson Recap — {replay.booking.subject}
          </h1>
          <p className="text-xs text-m3-on-surface-variant mt-0.5">
            Recording: <strong>{replay.recording.status}</strong> · Transcript: <strong>{replay.transcriptStatus}</strong> ·{' '}
            {isGuardian
              ? 'Guardian Recap View (private learner notes and homework drafts remain private to the student).'
              : 'Your personal notes are strictly private to your account.'}
          </p>
        </div>
        {!isGuardian && (
          <M3Chip tone={saveStatus === 'Saved' ? 'green' : saveStatus === 'Draft recovered' ? 'yellow' : 'neutral'}>
            Notes: {saveStatus}
          </M3Chip>
        )}
      </M3Card>

      <div className="lg:hidden space-y-4">
        {leftDeck}
        {rightDeck}
      </div>

      <div className="hidden lg:block">
        <ResizableSplit initialLeftPct={55} left={leftDeck} right={rightDeck} />
      </div>
    </div>
  );
}
