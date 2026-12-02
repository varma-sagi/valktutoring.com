'use client';

import React, { useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Move,
  PenTool,
  PictureInPicture2,
  SquareArrowOutUpLeft,
} from 'lucide-react';
import type { WhiteboardEditMode, WhiteboardStroke } from '@tutoring/shared';
import { ClassroomWhiteboard, type ClassroomBoardItem } from './ClassroomWhiteboard';

export type FloatingWhiteboardMode = 'docked' | 'floating' | 'minimized';

interface FloatingWhiteboardProps {
  mode: FloatingWhiteboardMode;
  onModeChange: (mode: FloatingWhiteboardMode) => void;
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
  onDecideControl: (
    boardId: string,
    decision: 'APPROVE' | 'DECLINE',
    mode?: 'STUDENT_ONLY' | 'COLLABORATIVE'
  ) => Promise<void>;
  onStrokesChange: (boardId: string, nextStrokes: WhiteboardStroke[], commitToServer: boolean) => void;
  onClearBoard: (boardId: string) => Promise<void>;
  onUndoClearBoard: (boardId: string) => Promise<void>;
  onSaveSnapshot: (boardId: string, strokes: WhiteboardStroke[], snapshotName?: string) => Promise<void>;
}

/**
 * Shared Floatable Whiteboard overlay for both Teacher and Student.
 * - When 'minimized': renders a compact floating widget anchored at bottom-right.
 * - When 'floating': renders a draggable, resizable floating whiteboard window over presentations/websites/screen share.
 */
export function FloatingWhiteboard({
  mode,
  onModeChange,
  boards,
  activeBoardId,
  ...wbProps
}: FloatingWhiteboardProps) {
  const activeBoard = boards.find((b) => b.id === activeBoardId) ?? boards[0] ?? null;

  // Position relative to bottom-right so it stays nicely on screen across laptops & tablets
  const [offset, setOffset] = useState({ right: 20, bottom: 20 });
  const [size, setSize] = useState({ width: 700, height: 520 });
  const dragRef = useRef<{ startX: number; startY: number; startRight: number; startBottom: number } | null>(null);
  const resizeRef = useRef<{ startX: number; startY: number; startW: number; startH: number } | null>(null);

  if (mode === 'docked') return null;

  // Compact Floating Widget at Bottom-Right
  if (mode === 'minimized') {
    const strokeCount = activeBoard?.strokes?.length ?? 0;
    const modeText =
      activeBoard?.editMode === 'COLLABORATIVE'
        ? 'Co-Edit'
        : activeBoard?.editMode === 'STUDENT_ONLY'
          ? 'Student'
          : 'Teacher';
    return (
      <div
        role="region"
        aria-label="Minimized whiteboard widget"
        className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full bg-[#202124] text-white pl-3.5 pr-2 py-2 shadow-m3-3 border border-white/15"
      >
        <span className="h-8 w-8 rounded-full bg-m3-brand-blue text-white flex items-center justify-center shrink-0">
          <PenTool className="w-4 h-4" aria-hidden="true" />
        </span>
        <button
          type="button"
          onClick={() => onModeChange('floating')}
          className="text-left pr-1"
          title="Restore floating whiteboard"
        >
          <div className="text-xs font-bold leading-tight flex items-center gap-1.5">
            <span className="max-w-[130px] truncate">{activeBoard?.name ?? 'Whiteboard'}</span>
            <span className="h-2 w-2 rounded-full bg-m3-brand-green inline-block" aria-hidden="true" />
          </div>
          <div className="text-[10px] text-neutral-300">
            {strokeCount} stroke{strokeCount === 1 ? '' : 's'} · {modeText}
          </div>
        </button>
        <button
          type="button"
          onClick={() => onModeChange('floating')}
          aria-label="Open floating whiteboard"
          title="Float whiteboard"
          className="p-1.5 rounded-full bg-m3-brand-blue hover:bg-m3-primary-hover text-white transition"
        >
          <PictureInPicture2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onModeChange('docked')}
          aria-label="Dock whiteboard to main workspace"
          title="Return to full workspace"
          className="p-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white transition"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  // Draggable & Resizable Floating Whiteboard Overlay
  return (
    <div
      role="dialog"
      aria-label="Floating shared whiteboard"
      style={{
        right: Math.max(8, offset.right),
        bottom: Math.max(8, offset.bottom),
        width: `min(calc(100vw - 24px), ${size.width}px)`,
        maxHeight: 'calc(100vh - 32px)',
      }}
      className="fixed z-50 rounded-m3-xl bg-white shadow-2xl border-2 border-m3-primary/50 flex flex-col overflow-hidden"
    >
      {/* Drag Handle Header */}
      <div
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            startRight: offset.right,
            startBottom: offset.bottom,
          };
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          const dx = e.clientX - dragRef.current.startX;
          const dy = e.clientY - dragRef.current.startY;
          setOffset({
            right: Math.max(8, Math.min(window.innerWidth - 260, dragRef.current.startRight - dx)),
            bottom: Math.max(8, Math.min(window.innerHeight - 160, dragRef.current.startBottom - dy)),
          });
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        className="flex items-center justify-between gap-2 px-3.5 py-2 bg-[#202124] text-white cursor-move select-none touch-none"
      >
        <div className="flex items-center gap-2 min-w-0 text-xs font-bold">
          <Move className="w-3.5 h-3.5 text-m3-brand-blue shrink-0" aria-hidden="true" />
          <span className="truncate">Floating Whiteboard — {activeBoard?.name ?? 'Board 1'}</span>
          <span className="hidden sm:inline-block px-2 py-0.5 rounded-full bg-white/15 text-[10px] font-semibold">
            Live Sync
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onModeChange('docked')}
            title="Dock to full workspace"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-[11px] font-semibold transition"
          >
            <SquareArrowOutUpLeft className="w-3 h-3" aria-hidden="true" />
            <span className="hidden sm:inline">Dock</span>
          </button>
          <button
            type="button"
            onClick={() => onModeChange('minimized')}
            aria-label="Minimize whiteboard to bottom-right widget"
            title="Minimize to bottom-right"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-m3-brand-blue hover:bg-m3-primary-hover text-[11px] font-semibold transition"
          >
            <Minimize2 className="w-3 h-3" aria-hidden="true" />
            <span>Minimize</span>
          </button>
        </div>
      </div>

      {/* Live Shared Classroom Whiteboard Inside Floating Panel */}
      <div className="overflow-y-auto" style={{ maxHeight: `min(calc(100vh - 90px), ${size.height}px)` }}>
        <ClassroomWhiteboard
          boards={boards}
          activeBoardId={activeBoardId}
          {...wbProps}
        />
      </div>

      {/* Top-Left Resize Handle (since panel anchors bottom-right) */}
      <div
        title="Drag to resize floating whiteboard"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          resizeRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            startW: size.width,
            startH: size.height,
          };
        }}
        onPointerMove={(e) => {
          if (!resizeRef.current) return;
          const dw = resizeRef.current.startX - e.clientX;
          const dh = resizeRef.current.startY - e.clientY;
          setSize({
            width: Math.max(360, Math.min(1100, resizeRef.current.startW + dw)),
            height: Math.max(340, Math.min(780, resizeRef.current.startH + dh)),
          });
        }}
        onPointerUp={() => {
          resizeRef.current = null;
        }}
        className="hidden sm:flex items-center justify-between px-3 py-1 bg-m3-surface-low border-t border-m3-outline-variant/70 text-[10px] text-m3-on-surface-variant cursor-nwse-resize select-none"
      >
        <span>Drag top bar to move · Drag here to resize</span>
        <span>Shared live with {wbProps.isTeacher ? 'student' : 'teacher'}</span>
      </div>
    </div>
  );
}
