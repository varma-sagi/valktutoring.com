import React, { useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { WhiteboardStroke } from '@tutoring/shared';
import { mobileApiFetch } from '../services/api';
import { downloadProtectedRecording } from '../services/offlineDrmManager';
import { MobileWhiteboard } from '../components/MobileWhiteboard';
import { M3Button, M3Card, M3Chip } from '../components/M3Components';
import { M3_COLORS, M3_RADIUS, useResponsiveLayout } from '../theme/m3';

export function ReplayAndNotesScreen({ route }: any) {
  const { bookingId, subject } = route.params as { bookingId: string; subject?: string };
  const { isTablet, isLandscape } = useResponsiveLayout();
  const splitMode = isTablet || isLandscape;

  const [replay, setReplay] = useState<any>(null);
  const [notes, setNotes] = useState<any[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [currentSec, setCurrentSec] = useState(0);
  const [selectedBoardId, setSelectedBoardId] = useState<string>('');
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
  const [tab, setTab] = useState<'transcript' | 'boards' | 'homework' | 'notes'>('transcript');
  const [noteType, setNoteType] = useState<'TYPED' | 'HANDWRITTEN' | 'VOICE'>('TYPED');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteText, setNoteText] = useState('');
  const [inkStrokes, setInkStrokes] = useState<WhiteboardStroke[]>([]);
  const [dlProgress, setDlProgress] = useState<string | null>(null);

  async function load(q = '') {
    try {
      const [r, n] = await Promise.all([
        mobileApiFetch(`/api/v1/sessions/${bookingId}/replay${q ? `?q=${encodeURIComponent(q)}` : ''}`),
        mobileApiFetch(`/api/v1/sessions/${bookingId}/notes`),
      ]);
      setReplay(r);
      setNotes(n.notes ?? []);
      if (!selectedBoardId && r.savedBoards?.[0]?.id) {
        setSelectedBoardId(r.savedBoards[0].id);
      }
    } catch (err: any) {
      Alert.alert('Lesson Recap Error', err.message);
    }
  }

  useEffect(() => {
    load();
  }, [bookingId]);

  async function saveNote() {
    if (!noteTitle.trim()) return;
    if (noteType === 'VOICE') {
      await mobileApiFetch(`/api/v1/sessions/${bookingId}/notes/voice-upload`, {
        method: 'POST',
        json: {
          title: noteTitle.trim(),
          mimeType: 'audio/m4a',
          audioBase64: 'TU9CSUxFX1ZPSUNFX05PVEVfQVVESU8=',
          durationSec: 15,
          timestampSec: currentSec,
        },
      });
    } else {
      await mobileApiFetch(`/api/v1/sessions/${bookingId}/notes`, {
        method: 'POST',
        json: {
          noteType,
          title: noteTitle.trim(),
          contentText: noteType === 'TYPED' ? noteText : undefined,
          inkStrokesJson: noteType === 'HANDWRITTEN' ? inkStrokes : undefined,
          timestampSec: currentSec,
        },
      });
    }
    setNoteTitle('');
    setNoteText('');
    setInkStrokes([]);
    await load(searchQ);
  }

  async function startOfflineDownload() {
    try {
      setDlProgress('Starting protected offline download...');
      await downloadProtectedRecording({
        bookingId,
        subject: subject ?? replay?.booking?.subject ?? 'Session',
        onProgress: (pct, state) => setDlProgress(`${state} (${pct}%)`),
      });
      setDlProgress('READY for offline airplane-mode playback');
    } catch (err: any) {
      setDlProgress(`Failed: ${err.message}`);
    }
  }

  const savedBoards: any[] = replay?.savedBoards ?? [];
  const activeSavedBoard = savedBoards.find((b) => b.id === selectedBoardId) ?? savedBoards[0] ?? null;

  const playerPane = (
    <View style={styles.playerBox}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
        <Text allowFontScaling style={styles.playerTitle}>
          {replay?.booking?.subject ?? subject} — Lesson Recap
        </Text>
        <M3Chip tone="green" label={replay?.recording?.status ?? 'LOADING'} />
      </View>
      <Text allowFontScaling style={styles.playerTime}>
        {Math.floor(currentSec / 60)}:{String(currentSec % 60).padStart(2, '0')}
      </Text>
      <Text allowFontScaling style={styles.playerMeta}>
        {replay?.recording?.captureCoverageNote ?? 'Private authenticated stream · Export & share controls disabled'}
      </Text>
      {replay?.recording?.offlineDownloadEligible && (
        <View style={{ marginTop: 4, alignSelf: 'flex-start' }}>
          <M3Button label="Download Protected Offline Copy (DRM)" tone="green" compact onPress={startOfflineDownload} />
        </View>
      )}
      {dlProgress && <Text allowFontScaling style={styles.dlStatus}>{dlProgress}</Text>}
    </View>
  );

  const recapTabsPane = (
    <M3Card accent="blue">
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabRow}>
        {(
          [
            ['transcript', `Transcript (${replay?.transcript?.length ?? 0})`],
            ['boards', `Boards (${savedBoards.length})`],
            ['homework', `Homework (${replay?.assignments?.length ?? 0})`],
            ['notes', `Private Notes (${notes.length})`],
          ] as const
        ).map(([key, label]) => (
          <Pressable
            key={key}
            style={[styles.tabBtn, tab === key && styles.tabBtnActive]}
            onPress={() => setTab(key)}
          >
            <Text allowFontScaling style={[styles.tabText, tab === key && { color: '#FFFFFF' }]}>{label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {tab === 'transcript' && (
        <View style={{ gap: 8, marginTop: 8 }}>
          <TextInput
            value={searchQ}
            onChangeText={(t) => {
              setSearchQ(t);
              load(t);
            }}
            placeholder="Search transcript..."
            placeholderTextColor={M3_COLORS.outline}
            style={styles.searchInput}
          />
          {(replay?.transcript ?? []).map((seg: any) => (
            <Pressable key={seg.id} style={styles.segCard} onPress={() => setCurrentSec(seg.start_sec)}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text allowFontScaling style={styles.segHeader}>{seg.speaker_label}</Text>
                <M3Chip tone="blue" label={`${seg.start_sec}s`} />
              </View>
              <Text allowFontScaling style={styles.segText}>{seg.text}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {tab === 'boards' && (
        <View style={{ gap: 8, marginTop: 8 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {savedBoards.map((b) => (
              <Pressable
                key={b.id}
                onPress={() => {
                  setSelectedBoardId(b.id);
                  setSelectedSnapshotId(null);
                }}
                style={[styles.modePill, activeSavedBoard?.id === b.id && styles.modePillActive]}
              >
                <Text style={[styles.modeText, activeSavedBoard?.id === b.id && { color: '#FFFFFF' }]}>
                  {b.name} ({b.strokes?.length ?? 0})
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          {(replay?.whiteboardSnapshots ?? []).length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              <Pressable
                onPress={() => setSelectedSnapshotId(null)}
                style={[styles.modePill, !selectedSnapshotId && { backgroundColor: M3_COLORS.secondary }]}
              >
                <Text style={[styles.modeText, !selectedSnapshotId && { color: '#FFFFFF' }]}>Latest</Text>
              </Pressable>
              {(replay?.whiteboardSnapshots ?? [])
                .filter((s: any) => !activeSavedBoard || !s.board_id || s.board_id === activeSavedBoard.id)
                .map((snap: any) => (
                  <Pressable
                    key={snap.id}
                    onPress={() => setSelectedSnapshotId(snap.id)}
                    style={[styles.modePill, selectedSnapshotId === snap.id && { backgroundColor: M3_COLORS.secondary }]}
                  >
                    <Text style={[styles.modeText, selectedSnapshotId === snap.id && { color: '#FFFFFF' }]}>
                      {snap.snapshot_name || `v${snap.version}`} ({(snap.strokes_json ?? []).length})
                    </Text>
                  </Pressable>
                ))}
            </ScrollView>
          )}

          <MobileWhiteboard
            strokes={
              selectedSnapshotId
                ? ((replay?.whiteboardSnapshots ?? []).find((s: any) => s.id === selectedSnapshotId)?.strokes_json ?? [])
                : (activeSavedBoard?.strokes ?? replay?.whiteboardSnapshots?.[0]?.strokes_json ?? [])
            }
            onStrokesChange={() => {}}
            authorId="viewer"
            readOnly
          />
          {(replay?.sharedMaterials ?? []).length > 0 && (
            <View style={{ gap: 4, marginTop: 4 }}>
              <Text style={styles.segHeader}>Shared Presentation Materials</Text>
              {replay.sharedMaterials.map((m: any) => (
                <View key={m.id} style={styles.segCard}>
                  <Text style={styles.segHeader}>{m.title}</Text>
                  <Text style={styles.segText}>{m.fileName}</Text>
                </View>
              ))}
            </View>
          )}
        </View>
      )}

      {tab === 'homework' && (
        <View style={{ gap: 8, marginTop: 8 }}>
          {(replay?.assignments ?? []).length === 0 ? (
            <Text style={styles.segText}>No homework linked to this lesson.</Text>
          ) : (
            replay.assignments.map((a: any) => (
              <View key={a.id} style={styles.segCard}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.segHeader}>{a.title}</Text>
                  <M3Chip tone={a.status === 'REVIEWED' ? 'green' : 'blue'} label={a.status} />
                </View>
                <Text style={styles.segText}>{a.instructions}</Text>
                {a.teacherFeedback && (
                  <Text style={[styles.segText, { color: M3_COLORS.secondary, fontWeight: '600' }]}>
                    Feedback: {a.teacherFeedback}
                  </Text>
                )}
              </View>
            ))
          )}
        </View>
      )}

      {tab === 'notes' && (
        <View style={{ gap: 10, marginTop: 8 }}>
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {(['TYPED', 'HANDWRITTEN', 'VOICE'] as const).map((m) => (
              <Pressable
                key={m}
                onPress={() => setNoteType(m)}
                style={[styles.modePill, noteType === m && styles.modePillActive]}
              >
                <Text allowFontScaling style={[styles.modeText, noteType === m && { color: '#FFFFFF' }]}>
                  {m}
                </Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            value={noteTitle}
            onChangeText={setNoteTitle}
            placeholder="Private note title..."
            placeholderTextColor={M3_COLORS.outline}
            style={styles.input}
          />
          {noteType === 'TYPED' && (
            <TextInput
              value={noteText}
              onChangeText={setNoteText}
              multiline
              placeholder="Write personal study note (synced across web, Android & iPad)..."
              placeholderTextColor={M3_COLORS.outline}
              style={[styles.input, { height: 76 }]}
            />
          )}
          {noteType === 'HANDWRITTEN' && (
            <MobileWhiteboard
              strokes={inkStrokes}
              onStrokesChange={(s) => setInkStrokes(s)}
              authorId="mobile-note"
            />
          )}
          <M3Button
            label={noteType === 'VOICE' ? 'Save Private Voice Note' : 'Save Private Note'}
            tone="green"
            compact
            onPress={saveNote}
          />

          {notes.map((n) => (
            <View key={n.id} style={styles.segCard}>
              <Text allowFontScaling style={styles.segHeader}>
                {n.title} ({n.note_type}) {n.timestamp_sec !== null ? `@${n.timestamp_sec}s` : ''}
              </Text>
              {n.content_text && <Text allowFontScaling style={styles.segText}>{n.content_text}</Text>}
            </View>
          ))}
        </View>
      )}
    </M3Card>
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ padding: 14, gap: 14, paddingBottom: 32 }}>
      {splitMode ? (
        <View style={{ flexDirection: 'row', gap: 14 }}>
          <View style={{ flex: 1 }}>{playerPane}</View>
          <View style={{ flex: 1 }}>{recapTabsPane}</View>
        </View>
      ) : (
        <>
          {playerPane}
          {recapTabsPane}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: M3_COLORS.surface },
  playerBox: { backgroundColor: '#202124', borderRadius: M3_RADIUS.xl, padding: 18, gap: 8 },
  playerTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  playerTime: { color: '#8AB4F8', fontSize: 32, fontWeight: '800' },
  playerMeta: { color: '#BDC1C6', fontSize: 12, lineHeight: 17 },
  dlStatus: { color: '#FDD663', fontSize: 12, fontWeight: '600' },
  tabRow: { flexDirection: 'row', gap: 6, paddingVertical: 2 },
  tabBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: M3_RADIUS.full,
    backgroundColor: M3_COLORS.surfaceContainer,
  },
  tabBtnActive: { backgroundColor: M3_COLORS.primary },
  tabText: { fontSize: 12, fontWeight: '700', color: M3_COLORS.onSurfaceVariant },
  searchInput: {
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    backgroundColor: M3_COLORS.surfaceContainerLow,
    borderRadius: M3_RADIUS.full,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 13,
    color: M3_COLORS.onSurface,
  },
  input: {
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    backgroundColor: M3_COLORS.surfaceContainerLow,
    borderRadius: M3_RADIUS.md,
    padding: 12,
    fontSize: 13,
    color: M3_COLORS.onSurface,
  },
  segCard: {
    backgroundColor: M3_COLORS.surfaceContainerLow,
    padding: 12,
    borderRadius: M3_RADIUS.md,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    gap: 4,
  },
  segHeader: { fontSize: 12, fontWeight: '700', color: M3_COLORS.onSurface },
  segText: { fontSize: 13, color: M3_COLORS.onSurfaceVariant, lineHeight: 18 },
  modePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: M3_RADIUS.full,
    backgroundColor: M3_COLORS.surfaceContainer,
  },
  modePillActive: { backgroundColor: M3_COLORS.primary },
  modeText: { fontSize: 12, fontWeight: '700', color: M3_COLORS.onSurfaceVariant },
});
