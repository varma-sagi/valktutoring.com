import React, { useRef, useState } from 'react';
import { Modal, PanResponder, Pressable, StyleSheet, Text, TextInput, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Ellipse, Line, Polygon, Polyline, Rect, Text as SvgText } from 'react-native-svg';
import {
  WHITEBOARD_VIRTUAL_HEIGHT,
  WHITEBOARD_VIRTUAL_WIDTH,
  type WhiteboardStroke,
  type WhiteboardTool,
} from '@tutoring/shared';
import { M3_COLORS, M3_RADIUS } from '../theme/m3';

interface MobileWhiteboardProps {
  strokes: WhiteboardStroke[];
  onStrokesChange: (next: WhiteboardStroke[], commit?: boolean) => void;
  onClearBoard?: () => void;
  canUndoClear?: boolean;
  onUndoClearBoard?: () => void;
  onSaveSnapshot?: (strokes: WhiteboardStroke[], snapshotName?: string) => void;
  boardName?: string;
  authorId: string;
  readOnly?: boolean;
}

const SWATCHES = ['#1F1F1F', '#1A73E8', '#D93025', '#1E8E3E', '#F9AB00'];

export function MobileWhiteboard({
  strokes,
  onStrokesChange,
  onClearBoard,
  canUndoClear = false,
  onUndoClearBoard,
  onSaveSnapshot,
  boardName = 'Board 1',
  authorId,
  readOnly = false,
}: MobileWhiteboardProps) {
  const [tool, setTool] = useState<WhiteboardTool | 'pan'>('pen');
  const [color, setColor] = useState('#1A73E8');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [redoStack, setRedoStack] = useState<WhiteboardStroke[]>([]);
  const [canvasSize, setCanvasSize] = useState({ width: 340, height: 220 });
  const [snapModalOpen, setSnapModalOpen] = useState(false);
  const [snapNameDraft, setSnapNameDraft] = useState('');

  const activeStrokeRef = useRef<WhiteboardStroke | null>(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const colorRef = useRef(color);
  colorRef.current = color;
  const widthRef = useRef(strokeWidth);
  widthRef.current = strokeWidth;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const sizeRef = useRef(canvasSize);
  sizeRef.current = canvasSize;
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panOriginRef = useRef<{ x: number; y: number } | null>(null);

  function toVirtual(lx: number, ly: number) {
    const { width, height } = sizeRef.current;
    const vx = ((lx - panRef.current.x) / Math.max(1, width * zoomRef.current)) * WHITEBOARD_VIRTUAL_WIDTH;
    const vy = ((ly - panRef.current.y) / Math.max(1, height * zoomRef.current)) * WHITEBOARD_VIRTUAL_HEIGHT;
    return {
      x: Math.max(0, Math.min(WHITEBOARD_VIRTUAL_WIDTH, Math.round(vx))),
      y: Math.max(0, Math.min(WHITEBOARD_VIRTUAL_HEIGHT, Math.round(vy))),
    };
  }

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        const touches = evt.nativeEvent.touches?.length ?? 1;
        // Separate multi-touch pan/pinch from drawing so navigation never leaves stray strokes
        if (touches >= 2 || toolRef.current === 'pan' || readOnlyRef.current) {
          panOriginRef.current = { x: panRef.current.x, y: panRef.current.y };
          activeStrokeRef.current = null;
          return;
        }
        const { locationX, locationY, force } = evt.nativeEvent as any;
        const pt = toVirtual(locationX, locationY);
        const curTool = toolRef.current;
        const isShape = curTool === 'rect' || curTool === 'circle' || curTool === 'line' || curTool === 'arrow';
        const stroke: WhiteboardStroke = isShape
          ? {
              id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              tool: curTool,
              color: colorRef.current,
              width: widthRef.current,
              x: pt.x,
              y: pt.y,
              endX: pt.x,
              endY: pt.y,
              authorId,
              createdAt: new Date().toISOString(),
            }
          : {
              id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              tool: curTool === 'text' ? 'pen' : curTool,
              color: colorRef.current,
              width: force && force > 0 ? Math.max(2, Math.min(10, Math.round(force * 6))) : widthRef.current,
              points: [{ x: pt.x, y: pt.y, pressure: force ?? 0.5 }],
              authorId,
              createdAt: new Date().toISOString(),
            };
        activeStrokeRef.current = stroke;
        setRedoStack([]);
        onStrokesChange([...strokesRef.current, stroke], false);
      },
      onPanResponderMove: (evt, gesture) => {
        const touches = evt.nativeEvent.touches?.length ?? 1;
        if (touches >= 2 || toolRef.current === 'pan' || readOnlyRef.current) {
          if (activeStrokeRef.current) {
            const strayId = activeStrokeRef.current.id;
            activeStrokeRef.current = null;
            onStrokesChange(
              strokesRef.current.filter((s) => s.id !== strayId),
              false
            );
          }
          if (panOriginRef.current) {
            setPan({
              x: Math.round(panOriginRef.current.x + gesture.dx),
              y: Math.round(panOriginRef.current.y + gesture.dy),
            });
          }
          return;
        }
        if (!activeStrokeRef.current) return;
        const { locationX, locationY, force } = evt.nativeEvent as any;
        const pt = toVirtual(locationX, locationY);
        const cur = activeStrokeRef.current;
        const updated: WhiteboardStroke =
          cur.tool === 'rect' || cur.tool === 'circle' || cur.tool === 'line' || cur.tool === 'arrow'
            ? { ...cur, endX: pt.x, endY: pt.y }
            : { ...cur, points: [...(cur.points ?? []), { x: pt.x, y: pt.y, pressure: force ?? 0.5 }] };
        activeStrokeRef.current = updated;
        onStrokesChange([...strokesRef.current.filter((s) => s.id !== cur.id), updated], false);
      },
      onPanResponderRelease: () => {
        panOriginRef.current = null;
        if (activeStrokeRef.current) {
          const committed = activeStrokeRef.current;
          activeStrokeRef.current = null;
          onStrokesChange([...strokesRef.current.filter((s) => s.id !== committed.id), committed], true);
        }
      },
    })
  ).current;

  function handleLayout(e: LayoutChangeEvent) {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) setCanvasSize({ width, height });
  }

  function handleUndo() {
    if (readOnly) return;
    const revIdx = [...strokes].reverse().findIndex((s) => s.authorId === authorId);
    if (revIdx === -1) return;
    const idx = strokes.length - 1 - revIdx;
    const removed = strokes[idx];
    setRedoStack((r) => [...r, removed]);
    onStrokesChange([...strokes.slice(0, idx), ...strokes.slice(idx + 1)], true);
  }

  function handleRedo() {
    if (readOnly || redoStack.length === 0) return;
    const restored = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    onStrokesChange([...strokes, restored], true);
  }

  const tools: Array<{ key: WhiteboardTool | 'pan'; label: string }> = [
    { key: 'pen', label: 'Pen' },
    { key: 'highlighter', label: 'Hi' },
    { key: 'eraser', label: 'Erase' },
    { key: 'rect', label: 'Rect' },
    { key: 'circle', label: 'Circle' },
    { key: 'arrow', label: 'Arrow' },
    { key: 'pan', label: 'Pan' },
  ];

  return (
    <View style={styles.wrapper}>
      {!readOnly && (
        <View style={styles.toolbar}>
          <View style={styles.toolRow}>
            {tools.map((t) => (
              <Pressable
                key={t.key}
                onPress={() => setTool(t.key)}
                style={[styles.btn, tool === t.key && styles.btnActive]}
                accessibilityRole="button"
              >
                <Text style={[styles.btnText, tool === t.key && { color: '#FFFFFF' }]}>{t.label}</Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.toolRow}>
            {SWATCHES.map((c) => (
              <Pressable
                key={c}
                onPress={() => setColor(c)}
                accessibilityRole="button"
                accessibilityLabel={`Select ink color ${c}`}
                style={[styles.swatch, { backgroundColor: c }, color === c && styles.swatchActive]}
              />
            ))}
            <Pressable
              onPress={() => setStrokeWidth((w) => (w >= 8 ? 2 : w + 2))}
              style={styles.btn}
              accessibilityRole="button"
            >
              <Text style={styles.btnText}>{strokeWidth}px</Text>
            </Pressable>
            <Pressable onPress={handleUndo} style={styles.btn} accessibilityRole="button">
              <Text style={styles.btnText}>Undo</Text>
            </Pressable>
            <Pressable onPress={handleRedo} style={styles.btn} accessibilityRole="button">
              <Text style={styles.btnText}>Redo</Text>
            </Pressable>
            <Pressable onPress={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(1))))} style={styles.btn}>
              <Text style={styles.btnText}>-</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              style={styles.btn}
            >
              <Text style={styles.btnText}>Fit</Text>
            </Pressable>
            <Pressable onPress={() => setZoom((z) => Math.min(2.5, Number((z + 0.2).toFixed(1))))} style={styles.btn}>
              <Text style={styles.btnText}>+</Text>
            </Pressable>
            <Pressable
              onPress={() => (onClearBoard ? onClearBoard() : onStrokesChange([], true))}
              style={[styles.btn, { borderColor: M3_COLORS.error }]}
              accessibilityRole="button"
            >
              <Text style={[styles.btnText, { color: M3_COLORS.error }]}>Clear Board</Text>
            </Pressable>
            {onSaveSnapshot && (
              <Pressable
                onPress={() => {
                  const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                  setSnapNameDraft(`${boardName} — Snapshot (${timeLabel})`);
                  setSnapModalOpen(true);
                }}
                style={[styles.btn, styles.saveBtn]}
                accessibilityRole="button"
              >
                <Text style={[styles.btnText, { color: '#FFFFFF' }]}>Save Snapshot</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}

      {canUndoClear && !readOnly && onUndoClearBoard && (
        <View style={styles.undoClearBanner}>
          <Text style={styles.undoClearText}>Current board cleared.</Text>
          <Pressable onPress={onUndoClearBoard} style={[styles.btn, { backgroundColor: M3_COLORS.tertiary }]}>
            <Text style={[styles.btnText, { color: '#FFFFFF' }]}>Undo Clear</Text>
          </Pressable>
        </View>
      )}

      <View style={styles.canvas} onLayout={handleLayout} {...panResponder.panHandlers}>
        <Svg
          style={[
            StyleSheet.absoluteFill,
            { transform: [{ translateX: pan.x }, { translateY: pan.y }, { scale: zoom }] },
          ]}
          viewBox={`0 0 ${WHITEBOARD_VIRTUAL_WIDTH} ${WHITEBOARD_VIRTUAL_HEIGHT}`}
          preserveAspectRatio="xMidYMid meet"
        >
          {strokes.map((s) => {
            if (s.tool === 'text' && s.text) {
              return (
                <SvgText key={s.id} x={s.x ?? 40} y={s.y ?? 50} fill={s.color} fontSize={22} fontWeight="700">
                  {s.text}
                </SvgText>
              );
            }
            if (s.tool === 'rect' && s.x !== undefined && s.y !== undefined && s.endX !== undefined && s.endY !== undefined) {
              return (
                <Rect
                  key={s.id}
                  x={Math.min(s.x, s.endX)}
                  y={Math.min(s.y, s.endY)}
                  width={Math.abs(s.endX - s.x)}
                  height={Math.abs(s.endY - s.y)}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.width * 1.5}
                />
              );
            }
            if (s.tool === 'circle' && s.x !== undefined && s.y !== undefined && s.endX !== undefined && s.endY !== undefined) {
              return (
                <Ellipse
                  key={s.id}
                  cx={(s.x + s.endX) / 2}
                  cy={(s.y + s.endY) / 2}
                  rx={Math.max(2, Math.abs(s.endX - s.x) / 2)}
                  ry={Math.max(2, Math.abs(s.endY - s.y) / 2)}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.width * 1.5}
                />
              );
            }
            if ((s.tool === 'line' || s.tool === 'arrow') && s.x !== undefined && s.y !== undefined && s.endX !== undefined && s.endY !== undefined) {
              const angle = Math.atan2(s.endY - s.y, s.endX - s.x);
              const head = 18;
              const p1x = s.endX - head * Math.cos(angle - Math.PI / 6);
              const p1y = s.endY - head * Math.sin(angle - Math.PI / 6);
              const p2x = s.endX - head * Math.cos(angle + Math.PI / 6);
              const p2y = s.endY - head * Math.sin(angle + Math.PI / 6);
              return (
                <React.Fragment key={s.id}>
                  <Line x1={s.x} y1={s.y} x2={s.endX} y2={s.endY} stroke={s.color} strokeWidth={s.width * 1.5} strokeLinecap="round" />
                  {s.tool === 'arrow' && (
                    <Polygon points={`${s.endX},${s.endY} ${p1x},${p1y} ${p2x},${p2y}`} fill={s.color} />
                  )}
                </React.Fragment>
              );
            }
            if (s.points && s.points.length > 1) {
              return (
                <Polyline
                  key={s.id}
                  points={s.points.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="none"
                  stroke={s.tool === 'eraser' ? '#FFFFFF' : s.color}
                  strokeOpacity={s.tool === 'highlighter' ? 0.35 : 1}
                  strokeWidth={s.tool === 'eraser' ? s.width * 5 : s.width * 1.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            }
            return null;
          })}
        </Svg>
        <Text allowFontScaling style={styles.hint}>
          {readOnly ? 'View Only · Pan / Zoom Active' : 'Normalized 1200×750 · Touch & Stylus Ready'}
        </Text>
      </View>

      <Modal visible={snapModalOpen} transparent animationType="fade" onRequestClose={() => setSnapModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Save Whiteboard Snapshot</Text>
            <Text style={styles.modalSub}>Name this snapshot to organize it in Lesson Recap, or keep the default name.</Text>
            <TextInput
              value={snapNameDraft}
              onChangeText={setSnapNameDraft}
              placeholder="Snapshot name..."
              autoFocus
              maxLength={120}
              style={styles.modalInput}
            />
            <View style={styles.modalActions}>
              <Pressable onPress={() => setSnapModalOpen(false)} style={styles.btn}>
                <Text style={styles.btnText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setSnapModalOpen(false);
                  onSaveSnapshot?.(strokes, snapNameDraft.trim() || `${boardName} — Snapshot`);
                }}
                style={[styles.btn, styles.saveBtn]}
              >
                <Text style={[styles.btnText, { color: '#FFFFFF' }]}>Save Snapshot</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    borderRadius: M3_RADIUS.xl,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  toolbar: {
    gap: 8,
    padding: 10,
    backgroundColor: M3_COLORS.surfaceContainerLow,
    borderBottomWidth: 1,
    borderBottomColor: M3_COLORS.outlineVariant,
  },
  toolRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  swatch: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: '#FFFFFF' },
  swatchActive: { borderColor: M3_COLORS.onSurface, transform: [{ scale: 1.1 }] },
  btn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: M3_RADIUS.full,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    backgroundColor: '#FFFFFF',
  },
  btnActive: { backgroundColor: M3_COLORS.primary, borderColor: M3_COLORS.primary },
  saveBtn: { backgroundColor: M3_COLORS.secondary, borderColor: M3_COLORS.secondary },
  btnText: { fontSize: 11, fontWeight: '700', color: M3_COLORS.onSurface },
  undoClearBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: M3_COLORS.tertiaryContainerSoft,
    borderBottomWidth: 1,
    borderBottomColor: M3_COLORS.outlineVariant,
  },
  undoClearText: { fontSize: 12, fontWeight: '600', color: M3_COLORS.onTertiaryContainer },
  canvas: { height: 270, backgroundColor: '#FFFFFF', position: 'relative', overflow: 'hidden' },
  hint: { position: 'absolute', bottom: 6, right: 10, fontSize: 10, color: M3_COLORS.outline },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#FFFFFF',
    borderRadius: M3_RADIUS.xl,
    padding: 18,
    gap: 10,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: M3_COLORS.onSurface },
  modalSub: { fontSize: 12, color: M3_COLORS.onSurfaceVariant },
  modalInput: {
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    backgroundColor: M3_COLORS.surfaceContainerLow,
    borderRadius: M3_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: M3_COLORS.onSurface,
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4 },
});
