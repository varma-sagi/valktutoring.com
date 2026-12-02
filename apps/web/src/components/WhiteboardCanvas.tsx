'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Eraser, Highlighter, Pen, Redo2, Save, Trash2, Type, Undo2 } from 'lucide-react';
import {
  WHITEBOARD_VIRTUAL_HEIGHT,
  WHITEBOARD_VIRTUAL_WIDTH,
  type WhiteboardStroke,
} from '@tutoring/shared';

interface WhiteboardCanvasProps {
  strokes: WhiteboardStroke[];
  onStrokesChange: (next: WhiteboardStroke[]) => void;
  onSaveSnapshot?: (strokes: WhiteboardStroke[]) => Promise<void> | void;
  readOnly?: boolean;
  authorId: string;
  heightClass?: string;
}

const GOOGLE_INK_SWATCHES = ['#1F1F1F', '#1A73E8', '#D93025', '#1E8E3E', '#B06000'];

export function renderWhiteboardStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: WhiteboardStroke[],
  width: number,
  height: number
) {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = '#F1F3F4';
  ctx.lineWidth = 1;
  for (let x = 0; x < width; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y < height; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  for (const s of strokes) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (s.tool === 'text' && s.text) {
      ctx.fillStyle = s.color;
      ctx.font = `600 ${Math.max(14, (s.width ?? 3) * 5)}px system-ui, sans-serif`;
      ctx.fillText(s.text, s.x ?? 24, s.y ?? 36);
      ctx.restore();
      continue;
    }
    if (s.tool === 'rect' && s.x !== undefined && s.y !== undefined && s.endX !== undefined && s.endY !== undefined) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.strokeRect(s.x, s.y, s.endX - s.x, s.endY - s.y);
      ctx.restore();
      continue;
    }
    if (s.tool === 'circle' && s.x !== undefined && s.y !== undefined && s.endX !== undefined && s.endY !== undefined) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      const rx = Math.abs(s.endX - s.x) / 2;
      const ry = Math.abs(s.endY - s.y) / 2;
      const cx = (s.x + s.endX) / 2;
      const cy = (s.y + s.endY) / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      continue;
    }
    if ((s.tool === 'line' || s.tool === 'arrow') && s.x !== undefined && s.y !== undefined && s.endX !== undefined && s.endY !== undefined) {
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.endX, s.endY);
      ctx.stroke();
      if (s.tool === 'arrow') {
        const angle = Math.atan2(s.endY - s.y, s.endX - s.x);
        const headLen = Math.max(12, s.width * 4);
        ctx.beginPath();
        ctx.moveTo(s.endX, s.endY);
        ctx.lineTo(s.endX - headLen * Math.cos(angle - Math.PI / 6), s.endY - headLen * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(s.endX - headLen * Math.cos(angle + Math.PI / 6), s.endY - headLen * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      continue;
    }
    if (!s.points || s.points.length < 2) {
      ctx.restore();
      continue;
    }
    ctx.strokeStyle = s.tool === 'eraser' ? '#FFFFFF' : s.color;
    ctx.globalAlpha = s.tool === 'highlighter' ? 0.35 : 1;
    for (let i = 1; i < s.points.length; i++) {
      const p0 = s.points[i - 1];
      const p1 = s.points[i];
      const pressureScale = p1.pressure && p1.pressure > 0 ? 0.5 + p1.pressure * 1.4 : 1;
      ctx.lineWidth = (s.tool === 'eraser' ? s.width * 4 : s.width) * pressureScale;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function WhiteboardCanvas({
  strokes,
  onStrokesChange,
  onSaveSnapshot,
  readOnly = false,
  authorId,
  heightClass = 'h-96',
}: WhiteboardCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [tool, setTool] = useState<'pen' | 'highlighter' | 'eraser' | 'text'>('pen');
  const [color, setColor] = useState('#1A73E8');
  const [width, setWidth] = useState(3);
  const [redoStack, setRedoStack] = useState<WhiteboardStroke[]>([]);
  const [textDraft, setTextDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const drawingRef = useRef<WhiteboardStroke | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderWhiteboardStrokes(ctx, strokes, canvas.width, canvas.height);
  }, [strokes]);

  function getPoint(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = e.currentTarget.width / rect.width;
    const scaleY = e.currentTarget.height / rect.height;
    return {
      x: Math.round((e.clientX - rect.left) * scaleX),
      y: Math.round((e.clientY - rect.top) * scaleY),
      pressure: e.pointerType === 'pen' ? e.pressure : 0.5,
    };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (readOnly) return;
    const pt = getPoint(e);
    if (tool === 'text') {
      const label = textDraft.trim() || 'Note';
      const nextStroke: WhiteboardStroke = {
        id: crypto.randomUUID(),
        tool: 'text',
        color,
        width,
        x: pt.x,
        y: pt.y,
        text: label,
        authorId,
        createdAt: new Date().toISOString(),
      };
      setRedoStack([]);
      onStrokesChange([...strokes, nextStroke]);
      setTextDraft('');
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const nextStroke: WhiteboardStroke = {
      id: crypto.randomUUID(),
      tool,
      color,
      width,
      points: [pt],
      authorId,
      createdAt: new Date().toISOString(),
    };
    drawingRef.current = nextStroke;
    setRedoStack([]);
    onStrokesChange([...strokes, nextStroke]);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (readOnly || !drawingRef.current) return;
    const pt = getPoint(e);
    drawingRef.current = {
      ...drawingRef.current,
      points: [...(drawingRef.current.points ?? []), pt],
    };
    onStrokesChange([...strokes.slice(0, -1), drawingRef.current]);
  }

  function handlePointerUp() {
    drawingRef.current = null;
  }

  function handleUndo() {
    if (strokes.length === 0) return;
    const last = strokes[strokes.length - 1];
    setRedoStack((r) => [...r, last]);
    onStrokesChange(strokes.slice(0, -1));
  }

  function handleRedo() {
    if (redoStack.length === 0) return;
    const restored = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    onStrokesChange([...strokes, restored]);
  }

  function handleKeyboardTextInsert() {
    if (!textDraft.trim()) return;
    const yOffset = 48 + (strokes.length % 10) * 38;
    const nextStroke: WhiteboardStroke = {
      id: crypto.randomUUID(),
      tool: 'text',
      color,
      width,
      x: 42,
      y: yOffset,
      text: textDraft.trim(),
      authorId,
      createdAt: new Date().toISOString(),
    };
    onStrokesChange([...strokes, nextStroke]);
    setTextDraft('');
  }

  const tools = [
    { key: 'pen' as const, label: 'Pen', Icon: Pen },
    { key: 'highlighter' as const, label: 'Highlight', Icon: Highlighter },
    { key: 'eraser' as const, label: 'Erase', Icon: Eraser },
    { key: 'text' as const, label: 'Text', Icon: Type },
  ];

  return (
    <div className="flex flex-col rounded-m3-xl border border-m3-outline-variant bg-white shadow-m3-1 overflow-hidden">
      {!readOnly && (
        <div
          role="toolbar"
          aria-label="Whiteboard controls"
          className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 bg-m3-surface-low border-b border-m3-outline-variant/70 text-xs"
        >
          <div className="flex items-center gap-1 bg-white p-1 rounded-full border border-m3-outline-variant/70">
            {tools.map(({ key, label, Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => setTool(key)}
                aria-pressed={tool === key}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold transition ${
                  tool === key
                    ? 'bg-m3-primary-container text-m3-on-primary-container'
                    : 'text-m3-on-surface-variant hover:bg-m3-surface-container'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            {GOOGLE_INK_SWATCHES.map((swatch) => (
              <button
                key={swatch}
                type="button"
                onClick={() => setColor(swatch)}
                aria-label={`Select color ${swatch}`}
                className={`h-6 w-6 rounded-full border-2 transition ${
                  color === swatch ? 'border-m3-on-surface scale-110' : 'border-white shadow-sm'
                }`}
                style={{ backgroundColor: swatch }}
              />
            ))}
          </div>

          <label className="flex items-center gap-1.5 text-m3-on-surface-variant">
            <span className="font-medium">Size</span>
            <input
              type="range"
              min={1}
              max={10}
              value={width}
              onChange={(e) => setWidth(Number(e.target.value))}
              aria-label="Stroke width"
              className="w-16 accent-m3-primary"
            />
          </label>

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              placeholder="Add text label..."
              className="px-3 py-1 border border-m3-outline-variant rounded-full w-36 bg-white"
              aria-label="Whiteboard text input"
            />
            <button
              type="button"
              onClick={handleKeyboardTextInsert}
              className="px-3 py-1 rounded-full bg-m3-surface-container hover:bg-m3-surface-high font-semibold text-m3-on-surface"
            >
              Add
            </button>
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleUndo}
              disabled={strokes.length === 0}
              aria-label="Undo stroke"
              className="p-1.5 rounded-full border border-m3-outline-variant bg-white disabled:opacity-40 hover:bg-m3-surface-container"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              aria-label="Redo stroke"
              className="p-1.5 rounded-full border border-m3-outline-variant bg-white disabled:opacity-40 hover:bg-m3-surface-container"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onStrokesChange([])}
              aria-label="Clear whiteboard"
              className="p-1.5 rounded-full border border-m3-error/30 text-m3-error bg-white hover:bg-m3-error-container-soft"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            {onSaveSnapshot && (
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await onSaveSnapshot(strokes);
                  } finally {
                    setSaving(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-m3-secondary text-white font-semibold hover:bg-m3-secondary-hover shadow-m3-1"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{saving ? 'Saving…' : 'Save Snapshot'}</span>
              </button>
            )}
          </div>
        </div>
      )}
      <canvas
        ref={canvasRef}
        width={WHITEBOARD_VIRTUAL_WIDTH}
        height={WHITEBOARD_VIRTUAL_HEIGHT}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`w-full ${heightClass} touch-none cursor-crosshair bg-white object-contain`}
        aria-label="Interactive tutoring whiteboard supporting mouse, touch, and active stylus pressure"
      />
    </div>
  );
}
