'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Circle,
  Eraser,
  Hand,
  Highlighter,
  Lock,
  Maximize2,
  Minus,
  Pen,
  Pencil,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  ShieldCheck,
  Square,
  Trash2,
  Type,
  Undo2,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  WHITEBOARD_VIRTUAL_HEIGHT,
  WHITEBOARD_VIRTUAL_WIDTH,
  type ClassroomWhiteboard as BoardType,
  type WhiteboardEditMode,
  type WhiteboardStroke,
  type WhiteboardTool,
} from '@tutoring/shared';
import { renderWhiteboardStrokes } from './WhiteboardCanvas';
import { M3Button, M3Chip } from './m3/M3Primitives';

export interface ClassroomBoardItem extends Omit<BoardType, 'updatedAt'> {
  canUndoClear?: boolean;
  updatedAt?: string;
}

interface ClassroomWhiteboardProps {
  boards: ClassroomBoardItem[];
  activeBoardId: string | null;
  currentUserId: string;
  isTeacher: boolean;
  saveStatus: 'Saved' | 'Saving...' | 'Syncing' | 'Control Revoked';
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: (name: string) => Promise<void>;
  onRenameBoard: (boardId: string, name: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
  onChangeEditMode: (boardId: string, mode: WhiteboardEditMode) => Promise<void>;
  onRequestControl: (boardId: string) => Promise<void>;
  onDecideControl: (boardId: string, decision: 'APPROVE' | 'DECLINE', mode?: 'STUDENT_ONLY' | 'COLLABORATIVE') => Promise<void>;
  onStrokesChange: (boardId: string, nextStrokes: WhiteboardStroke[], commitToServer: boolean) => void;
  onClearBoard: (boardId: string) => Promise<void>;
  onUndoClearBoard: (boardId: string) => Promise<void>;
  onSaveSnapshot: (boardId: string, strokes: WhiteboardStroke[], snapshotName?: string) => Promise<void>;
}

const GOOGLE_INK_SWATCHES = ['#1F1F1F', '#1A73E8', '#D93025', '#1E8E3E', '#F9AB00', '#9334E6'];

function buildToolCursor(tool: WhiteboardTool | 'pan', color: string, strokeWidth: number, zoom: number, canEdit: boolean): string {
  if (!canEdit && tool !== 'pan') return 'not-allowed';
  if (tool === 'pan') return 'grab';
  if (tool === 'text') return 'text';
  if (tool === 'rect' || tool === 'circle' || tool === 'line' || tool === 'arrow') return 'crosshair';

  if (tool === 'eraser') {
    const diameter = Math.max(12, Math.min(48, Math.round(strokeWidth * 4 * zoom)));
    const half = Math.round(diameter / 2);
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${diameter + 4}' height='${diameter + 4}' viewBox='0 0 ${diameter + 4} ${diameter + 4}'><circle cx='${half + 2}' cy='${half + 2}' r='${half}' fill='rgba(255,255,255,0.65)' stroke='#1F1F1F' stroke-width='1.5' stroke-dasharray='3 2'/></svg>`;
    return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}") ${half + 2} ${half + 2}, crosshair`;
  }

  if (tool === 'highlighter') {
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'><rect x='2' y='10' width='18' height='8' rx='2' transform='rotate(-35 11 14)' fill='${color}' fill-opacity='0.55' stroke='#1F1F1F' stroke-width='1.2'/><circle cx='4' cy='22' r='3' fill='${color}'/></svg>`;
    return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}") 4 22, crosshair`;
  }

  // Pen cursor with ink color preview dot
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='26' height='26' viewBox='0 0 26 26'><path d='M3 23 L7 14 L18 3 L23 8 L12 19 Z' fill='#FFFFFF' stroke='#1F1F1F' stroke-width='1.4'/><circle cx='4' cy='22' r='3.2' fill='${color}' stroke='#FFFFFF' stroke-width='1'/></svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}") 4 22, crosshair`;
}

export function ClassroomWhiteboard({
  boards,
  activeBoardId,
  currentUserId,
  isTeacher,
  saveStatus,
  onSelectBoard,
  onCreateBoard,
  onRenameBoard,
  onDeleteBoard,
  onChangeEditMode,
  onRequestControl,
  onDecideControl,
  onStrokesChange,
  onClearBoard,
  onUndoClearBoard,
  onSaveSnapshot,
}: ClassroomWhiteboardProps) {
  const activeBoard = boards.find((b) => b.id === activeBoardId) ?? boards[0] ?? null;
  const strokes = activeBoard?.strokes ?? [];

  const canEdit = useMemo(() => {
    if (!activeBoard) return false;
    if (isTeacher) return activeBoard.editMode === 'TEACHER_ONLY' || activeBoard.editMode === 'COLLABORATIVE';
    return activeBoard.editMode === 'STUDENT_ONLY' || activeBoard.editMode === 'COLLABORATIVE';
  }, [activeBoard, isTeacher]);

  const [tool, setTool] = useState<WhiteboardTool | 'pan'>('pen');
  const [color, setColor] = useState('#1A73E8');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [textDraft, setTextDraft] = useState('');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [redoStack, setRedoStack] = useState<WhiteboardStroke[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteConfirmBoard, setDeleteConfirmBoard] = useState<ClassroomBoardItem | null>(null);
  const [snapshotModalOpen, setSnapshotModalOpen] = useState(false);
  const [snapshotNameDraft, setSnapshotNameDraft] = useState('');
  const [savingSnap, setSavingSnap] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const drawingStrokeRef = useRef<WhiteboardStroke | null>(null);
  const panStartRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; zoom: number; midX: number; midY: number; panX: number; panY: number } | null>(null);

  useEffect(() => {
    setRedoStack([]);
  }, [activeBoard?.id]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderWhiteboardStrokes(ctx, strokes, WHITEBOARD_VIRTUAL_WIDTH, WHITEBOARD_VIRTUAL_HEIGHT);
  }, [strokes, activeBoard?.id]);

  function clientToVirtual(clientX: number, clientY: number) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * WHITEBOARD_VIRTUAL_WIDTH;
    const y = ((clientY - rect.top) / rect.height) * WHITEBOARD_VIRTUAL_HEIGHT;
    return {
      x: Math.max(0, Math.min(WHITEBOARD_VIRTUAL_WIDTH, Math.round(x))),
      y: Math.max(0, Math.min(WHITEBOARD_VIRTUAL_HEIGHT, Math.round(y))),
    };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!activeBoard) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Two-finger touch gesture -> pinch-to-zoom & pan, cancelling any accidental stray stroke
    if (activePointersRef.current.size === 2) {
      if (drawingStrokeRef.current) {
        const strayId = drawingStrokeRef.current.id;
        drawingStrokeRef.current = null;
        onStrokesChange(
          activeBoard.id,
          strokes.filter((s) => s.id !== strayId),
          false
        );
      }
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchStartRef.current = {
        dist: Math.max(10, dist),
        zoom,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
        panX: pan.x,
        panY: pan.y,
      };
      return;
    }

    if (tool === 'pan' || e.button === 1 || e.shiftKey) {
      e.currentTarget.setPointerCapture(e.pointerId);
      panStartRef.current = { x: e.clientX, y: e.clientY, origX: pan.x, origY: pan.y };
      return;
    }

    if (!canEdit) return;

    const pt = clientToVirtual(e.clientX, e.clientY);
    if (tool === 'text') {
      const label = textDraft.trim() || window.prompt('Enter whiteboard text:')?.trim();
      if (!label) return;
      const stroke: WhiteboardStroke = {
        id: crypto.randomUUID(),
        tool: 'text',
        color,
        width: strokeWidth,
        x: pt.x,
        y: pt.y,
        text: label,
        authorId: currentUserId,
        createdAt: new Date().toISOString(),
      };
      setRedoStack([]);
      setTextDraft('');
      onStrokesChange(activeBoard.id, [...strokes, stroke], true);
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    const isShape = tool === 'rect' || tool === 'circle' || tool === 'line' || tool === 'arrow';
    const nextStroke: WhiteboardStroke = isShape
      ? {
          id: crypto.randomUUID(),
          tool,
          color,
          width: strokeWidth,
          x: pt.x,
          y: pt.y,
          endX: pt.x,
          endY: pt.y,
          authorId: currentUserId,
          createdAt: new Date().toISOString(),
        }
      : {
          id: crypto.randomUUID(),
          tool,
          color,
          width: strokeWidth,
          points: [{ x: pt.x, y: pt.y, pressure: e.pointerType === 'pen' ? e.pressure : 0.5 }],
          authorId: currentUserId,
          createdAt: new Date().toISOString(),
        };

    drawingStrokeRef.current = nextStroke;
    setRedoStack([]);
    onStrokesChange(activeBoard.id, [...strokes, nextStroke], false);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!activeBoard) return;
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const nextZoom = Math.max(0.5, Math.min(3, pinchStartRef.current.zoom * (dist / pinchStartRef.current.dist)));
      setZoom(Number(nextZoom.toFixed(2)));
      setPan({
        x: Math.round(pinchStartRef.current.panX + (midX - pinchStartRef.current.midX)),
        y: Math.round(pinchStartRef.current.panY + (midY - pinchStartRef.current.midY)),
      });
      return;
    }

    if (panStartRef.current) {
      setPan({
        x: panStartRef.current.origX + (e.clientX - panStartRef.current.x),
        y: panStartRef.current.origY + (e.clientY - panStartRef.current.y),
      });
      return;
    }

    if (!canEdit || !drawingStrokeRef.current) return;
    const pt = clientToVirtual(e.clientX, e.clientY);
    const cur = drawingStrokeRef.current;
    if (cur.tool === 'rect' || cur.tool === 'circle' || cur.tool === 'line' || cur.tool === 'arrow') {
      drawingStrokeRef.current = { ...cur, endX: pt.x, endY: pt.y };
    } else {
      drawingStrokeRef.current = {
        ...cur,
        points: [...(cur.points ?? []), { x: pt.x, y: pt.y, pressure: e.pointerType === 'pen' ? e.pressure : 0.5 }],
      };
    }
    const withoutCur = strokes.filter((s) => s.id !== cur.id);
    onStrokesChange(activeBoard.id, [...withoutCur, drawingStrokeRef.current], false);
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    if (panStartRef.current) {
      panStartRef.current = null;
      return;
    }
    if (drawingStrokeRef.current && activeBoard) {
      const committed = drawingStrokeRef.current;
      drawingStrokeRef.current = null;
      const withoutCur = strokes.filter((s) => s.id !== committed.id);
      onStrokesChange(activeBoard.id, [...withoutCur, committed], true);
    }
  }

  function handleUserUndo() {
    if (!activeBoard || !canEdit) return;
    // User-scoped undo: find the most recent stroke authored by currentUserId
    const idx = [...strokes].reverse().findIndex((s) => s.authorId === currentUserId);
    if (idx === -1) return;
    const realIndex = strokes.length - 1 - idx;
    const removed = strokes[realIndex];
    const next = [...strokes.slice(0, realIndex), ...strokes.slice(realIndex + 1)];
    setRedoStack((r) => [...r, removed]);
    onStrokesChange(activeBoard.id, next, true);
  }

  function handleUserRedo() {
    if (!activeBoard || !canEdit || redoStack.length === 0) return;
    const restored = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    onStrokesChange(activeBoard.id, [...strokes, restored], true);
  }

  function fitToView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  const cursorStyle = useMemo(
    () => buildToolCursor(tool, color, strokeWidth, zoom, canEdit),
    [tool, color, strokeWidth, zoom, canEdit]
  );

  const myStrokeCount = strokes.filter((s) => s.authorId === currentUserId).length;

  const toolButtons: Array<{ key: WhiteboardTool | 'pan'; label: string; Icon: any }> = [
    { key: 'pen', label: 'Pen', Icon: Pen },
    { key: 'highlighter', label: 'Highlight', Icon: Highlighter },
    { key: 'eraser', label: 'Eraser', Icon: Eraser },
    { key: 'text', label: 'Text', Icon: Type },
    { key: 'rect', label: 'Rect', Icon: Square },
    { key: 'circle', label: 'Circle', Icon: Circle },
    { key: 'line', label: 'Line', Icon: Minus },
    { key: 'arrow', label: 'Arrow', Icon: ArrowUpRight },
    { key: 'pan', label: 'Pan', Icon: Hand },
  ];

  if (!activeBoard) {
    return (
      <div className="rounded-m3-xl border border-m3-outline-variant bg-white p-6 text-center text-sm text-m3-on-surface-variant">
        Loading classroom whiteboards...
      </div>
    );
  }

  return (
    <div className="flex flex-col rounded-m3-xl border border-m3-outline-variant bg-white shadow-m3-1 overflow-hidden">
      {/* 1. Multi-Board Tab Bar + Autosave Status */}
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 bg-m3-surface-container/60 border-b border-m3-outline-variant/70 text-xs">
        <div className="flex flex-wrap items-center gap-1 flex-1 min-w-0" role="tablist" aria-label="Lesson whiteboards">
          {boards.map((board) => {
            const isActive = board.id === activeBoard.id;
            const isRenaming = renamingId === board.id;
            return (
              <div
                key={board.id}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 font-semibold transition border ${
                  isActive
                    ? 'bg-white text-m3-primary border-m3-primary/40 shadow-m3-1'
                    : 'bg-m3-surface-low text-m3-on-surface-variant border-transparent hover:bg-white'
                }`}
              >
                {isRenaming ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (renameValue.trim()) {
                        await onRenameBoard(board.id, renameValue.trim());
                      }
                      setRenamingId(null);
                    }}
                    className="inline-flex items-center gap-1"
                  >
                    <input
                      autoFocus
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      className="w-28 rounded px-1.5 py-0.5 border border-m3-primary text-xs bg-white text-m3-on-surface"
                      aria-label="Rename board"
                    />
                    <button type="submit" aria-label="Confirm rename" className="text-m3-secondary">
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => setRenamingId(null)} aria-label="Cancel rename" className="text-m3-error">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => onSelectBoard(board.id)}
                      className="truncate max-w-[140px]"
                    >
                      {board.name}
                    </button>
                    {(isTeacher || canEdit) && isActive && (
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(board.id);
                          setRenameValue(board.name);
                        }}
                        aria-label={`Rename ${board.name}`}
                        title="Rename board"
                        className="p-0.5 text-m3-on-surface-variant hover:text-m3-primary"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    )}
                    {isTeacher && boards.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmBoard(board)}
                        aria-label={`Delete ${board.name}`}
                        title="Delete board"
                        className="p-0.5 text-m3-on-surface-variant hover:text-m3-error"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}

          {(isTeacher || canEdit) && (
            <button
              type="button"
              onClick={() => onCreateBoard(`Board ${boards.length + 1}`)}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 bg-m3-primary-container-soft text-m3-on-primary-container hover:bg-m3-primary-container font-semibold transition"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>New Board</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <M3Chip tone={saveStatus === 'Saved' ? 'green' : saveStatus === 'Control Revoked' ? 'red' : 'yellow'}>
            {saveStatus}
          </M3Chip>
          <button
            type="button"
            disabled={savingSnap}
            onClick={() => {
              const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              setSnapshotNameDraft(`${activeBoard.name} — Snapshot (${timeLabel})`);
              setSnapshotModalOpen(true);
            }}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-m3-secondary text-white font-semibold hover:bg-m3-secondary-hover transition"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{savingSnap ? 'Saving...' : 'Save Snapshot'}</span>
          </button>
        </div>
      </div>

      {/* 2. Whiteboard Control & Handover Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-m3-surface-low border-b border-m3-outline-variant/60 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <M3Chip
            tone={
              activeBoard.editMode === 'COLLABORATIVE'
                ? 'green'
                : activeBoard.editMode === 'STUDENT_ONLY'
                  ? 'yellow'
                  : 'blue'
            }
          >
            {activeBoard.editMode === 'COLLABORATIVE' ? (
              <Users className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {activeBoard.editMode === 'TEACHER_ONLY'
              ? 'Teacher Editing'
              : activeBoard.editMode === 'STUDENT_ONLY'
                ? 'Student Editing'
                : 'Collaborative Editing'}
          </M3Chip>

          {!canEdit && (
            <span className="inline-flex items-center gap-1 text-m3-on-surface-variant font-medium">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              View Only (Pan &amp; Zoom available)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isTeacher ? (
            <>
              {activeBoard.controlRequestStatus === 'PENDING' && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-m3-tertiary-container text-m3-on-tertiary-container font-semibold">
                  <span>Student requested control</span>
                  <button
                    type="button"
                    onClick={() => onDecideControl(activeBoard.id, 'APPROVE', 'STUDENT_ONLY')}
                    className="px-2 py-0.5 rounded-full bg-m3-secondary text-white hover:bg-m3-secondary-hover"
                  >
                    Give Control
                  </button>
                  <button
                    type="button"
                    onClick={() => onDecideControl(activeBoard.id, 'APPROVE', 'COLLABORATIVE')}
                    className="px-2 py-0.5 rounded-full bg-m3-primary text-white hover:bg-m3-primary-hover"
                  >
                    Co-Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => onDecideControl(activeBoard.id, 'DECLINE')}
                    className="px-2 py-0.5 rounded-full bg-white text-m3-error border border-m3-error/30"
                  >
                    Decline
                  </button>
                </div>
              )}
              {activeBoard.editMode !== 'TEACHER_ONLY' ? (
                <M3Button
                  type="button"
                  size="sm"
                  tone="blue"
                  onClick={() => onChangeEditMode(activeBoard.id, 'TEACHER_ONLY')}
                >
                  Take Back Control
                </M3Button>
              ) : (
                <M3Button
                  type="button"
                  size="sm"
                  variant="tonal"
                  tone="yellow"
                  onClick={() => onChangeEditMode(activeBoard.id, 'STUDENT_ONLY')}
                >
                  Give Student Control
                </M3Button>
              )}
              <M3Button
                type="button"
                size="sm"
                variant={activeBoard.editMode === 'COLLABORATIVE' ? 'filled' : 'tonal'}
                tone="green"
                onClick={() =>
                  onChangeEditMode(
                    activeBoard.id,
                    activeBoard.editMode === 'COLLABORATIVE' ? 'TEACHER_ONLY' : 'COLLABORATIVE'
                  )
                }
              >
                {activeBoard.editMode === 'COLLABORATIVE' ? 'Stop Co-Edit' : 'Allow Co-Edit'}
              </M3Button>
            </>
          ) : !canEdit ? (
            <M3Button
              type="button"
              size="sm"
              tone="blue"
              disabled={activeBoard.controlRequestStatus === 'PENDING'}
              onClick={() => onRequestControl(activeBoard.id)}
            >
              {activeBoard.controlRequestStatus === 'PENDING' ? 'Control Requested...' : 'Request Control'}
            </M3Button>
          ) : (
            <span className="text-m3-secondary font-semibold">You can draw on this board</span>
          )}
        </div>
      </div>

      {/* 3. Drawing & Navigation Toolbar */}
      <div
        role="toolbar"
        aria-label="Digital classroom whiteboard tools"
        className="flex flex-wrap items-center gap-2 px-3 py-2 bg-white border-b border-m3-outline-variant/60 text-xs"
      >
        <div className="flex flex-wrap items-center gap-0.5 bg-m3-surface-low p-1 rounded-2xl border border-m3-outline-variant/60">
          {toolButtons.map(({ key, label, Icon }) => {
            const disabled = !canEdit && key !== 'pan';
            return (
              <button
                key={key}
                type="button"
                disabled={disabled}
                onClick={() => setTool(key)}
                aria-pressed={tool === key}
                title={label}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-full font-semibold transition disabled:opacity-35 ${
                  tool === key
                    ? 'bg-m3-primary text-white shadow-sm'
                    : 'text-m3-on-surface-variant hover:bg-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden xl:inline">{label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          {GOOGLE_INK_SWATCHES.map((swatch) => (
            <button
              key={swatch}
              type="button"
              disabled={!canEdit}
              onClick={() => setColor(swatch)}
              aria-label={`Ink color ${swatch}`}
              className={`h-5 w-5 rounded-full border-2 transition disabled:opacity-40 ${
                color === swatch ? 'border-m3-on-surface scale-110' : 'border-white shadow-sm'
              }`}
              style={{ backgroundColor: swatch }}
            />
          ))}
        </div>

        <label className="inline-flex items-center gap-1.5 text-m3-on-surface-variant">
          <span className="font-medium">Width</span>
          <input
            type="range"
            min={1}
            max={12}
            value={strokeWidth}
            disabled={!canEdit}
            onChange={(e) => setStrokeWidth(Number(e.target.value))}
            aria-label="Stroke width"
            className="w-16 accent-m3-primary"
          />
        </label>

        {tool === 'text' && canEdit && (
          <input
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            placeholder="Text to stamp on click..."
            className="px-2.5 py-1 rounded-full border border-m3-outline-variant bg-m3-surface-low w-40"
          />
        )}

        <div className="ml-auto flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={handleUserUndo}
            disabled={!canEdit || myStrokeCount === 0}
            title="Undo your last stroke"
            aria-label="Undo your last stroke"
            className="p-1.5 rounded-full border border-m3-outline-variant bg-white disabled:opacity-35 hover:bg-m3-surface-container"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleUserRedo}
            disabled={!canEdit || redoStack.length === 0}
            title="Redo"
            aria-label="Redo stroke"
            className="p-1.5 rounded-full border border-m3-outline-variant bg-white disabled:opacity-35 hover:bg-m3-surface-container"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <span className="mx-1 h-4 w-px bg-m3-outline-variant" aria-hidden="true" />

          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
            aria-label="Zoom out"
            className="p-1.5 rounded-full border border-m3-outline-variant bg-white hover:bg-m3-surface-container"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-mono font-semibold w-10 text-center text-m3-on-surface">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.2).toFixed(2))))}
            aria-label="Zoom in"
            className="p-1.5 rounded-full border border-m3-outline-variant bg-white hover:bg-m3-surface-container"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={fitToView}
            title="Fit to view"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-m3-outline-variant bg-white hover:bg-m3-surface-container font-semibold"
          >
            <Maximize2 className="w-3 h-3" aria-hidden="true" />
            <span className="hidden sm:inline">Fit</span>
          </button>

          {canEdit && (
            <button
              type="button"
              onClick={() => onClearBoard(activeBoard.id)}
              title="Clear only this board (undoable)"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-m3-error/30 text-m3-error bg-white hover:bg-m3-error-container-soft font-semibold"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear Board</span>
            </button>
          )}
        </div>
      </div>

      {/* Undo Clear Banner (current board only) */}
      {activeBoard.canUndoClear && canEdit && (
        <div className="flex items-center justify-between gap-2 px-4 py-2 bg-m3-tertiary-container-soft border-b border-m3-tertiary-container text-xs">
          <span className="font-semibold text-m3-on-tertiary-container">
            Board &ldquo;{activeBoard.name}&rdquo; was cleared. Other boards were untouched.
          </span>
          <M3Button type="button" size="sm" tone="yellow" onClick={() => onUndoClearBoard(activeBoard.id)}>
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Undo Clear
          </M3Button>
        </div>
      )}

      {/* 4. Normalized Virtual Coordinate Canvas Viewport (1200x750) */}
      <div
        ref={viewportRef}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.1 : -0.1;
            setZoom((z) => Math.max(0.5, Math.min(3, Number((z + delta).toFixed(2)))));
          }
        }}
        className="relative w-full h-[460px] sm:h-[540px] bg-[#F1F3F4] overflow-hidden flex items-center justify-center select-none"
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
          }}
          className="transition-transform duration-75 shadow-m3-2 rounded-lg overflow-hidden bg-white"
        >
          <canvas
            ref={canvasRef}
            width={WHITEBOARD_VIRTUAL_WIDTH}
            height={WHITEBOARD_VIRTUAL_HEIGHT}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{ cursor: cursorStyle }}
            className="w-full max-w-[920px] aspect-[16/10] touch-none block bg-white"
            aria-label={`Whiteboard ${activeBoard.name} (${activeBoard.editMode})`}
          />
        </div>
      </div>

      {/* Save Snapshot Name Popup Modal */}
      {snapshotModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Name whiteboard snapshot"
          className="fixed inset-0 z-[60] bg-black/45 flex items-center justify-center p-4"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const finalName = snapshotNameDraft.trim() || `${activeBoard.name} — Snapshot`;
              setSavingSnap(true);
              try {
                await onSaveSnapshot(activeBoard.id, strokes, finalName);
                setSnapshotModalOpen(false);
              } finally {
                setSavingSnap(false);
              }
            }}
            className="bg-white rounded-m3-xl shadow-m3-3 border border-m3-outline-variant max-w-md w-full p-5 space-y-4"
          >
            <div>
              <h3 className="text-base font-bold text-m3-on-surface">Save Whiteboard Snapshot</h3>
              <p className="text-xs text-m3-on-surface-variant mt-1">
                Give this snapshot a name to organize it in Lesson Recap, or keep the default name below.
              </p>
            </div>
            <label className="block text-xs">
              <span className="font-semibold text-m3-on-surface">Snapshot Name</span>
              <input
                autoFocus
                maxLength={120}
                value={snapshotNameDraft}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setSnapshotNameDraft(e.target.value)}
                placeholder="e.g., Quadratic Formula Derivation"
                className="mt-1.5 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2.5 text-sm text-m3-on-surface focus:bg-white focus:border-m3-primary outline-none"
              />
            </label>
            <div className="flex justify-end gap-2">
              <M3Button
                type="button"
                variant="outlined"
                tone="neutral"
                size="sm"
                disabled={savingSnap}
                onClick={() => setSnapshotModalOpen(false)}
              >
                Cancel
              </M3Button>
              <M3Button type="submit" tone="green" size="sm" disabled={savingSnap}>
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                {savingSnap ? 'Saving...' : 'Save Snapshot'}
              </M3Button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmed Delete Board Modal (Distinct from Clear Board) */}
      {deleteConfirmBoard && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete whiteboard"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-m3-xl shadow-m3-3 border border-m3-outline-variant max-w-sm w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-m3-on-surface">Delete &ldquo;{deleteConfirmBoard.name}&rdquo;?</h3>
            <p className="text-xs text-m3-on-surface-variant leading-relaxed">
              Deleting removes this board tab from the classroom. If you only want to wipe the drawings on this page, use <strong>Clear Board</strong> instead.
            </p>
            <div className="flex justify-end gap-2">
              <M3Button type="button" variant="outlined" tone="neutral" size="sm" onClick={() => setDeleteConfirmBoard(null)}>
                Cancel
              </M3Button>
              <M3Button
                type="button"
                tone="red"
                size="sm"
                onClick={async () => {
                  const target = deleteConfirmBoard;
                  setDeleteConfirmBoard(null);
                  await onDeleteBoard(target.id);
                }}
              >
                Delete Board
              </M3Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
