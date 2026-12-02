import React, { useEffect, useState } from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Camera, CameraView } from 'expo-camera';
import { Audio } from 'expo-av';
import type { WhiteboardEditMode, WhiteboardStroke } from '@tutoring/shared';
import { mobileApiFetch } from '../services/api';
import { MobileWhiteboard } from '../components/MobileWhiteboard';
import { MobileMaterialViewer } from '../components/MobileMaterialViewer';
import { M3Button, M3Card, M3Chip } from '../components/M3Components';
import { M3_COLORS, M3_RADIUS, useResponsiveLayout } from '../theme/m3';

export function LiveClassroomScreen({ route, navigation }: any) {
  const { bookingId, subject } = route.params as { bookingId: string; subject?: string };
  const { isTablet, isLandscape } = useResponsiveLayout();
  const splitMode = isTablet || isLandscape;

  const [permissionsReady, setPermissionsReady] = useState(false);
  const [joined, setJoined] = useState(false);
  const [joinData, setJoinData] = useState<any>(null);
  const [sessionState, setSessionState] = useState<any>(null);
  const [boards, setBoards] = useState<any[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [materials, setMaterials] = useState<any[]>([]);
  const [localPresPage, setLocalPresPage] = useState(1);
  const [followingPresenter, setFollowingPresenter] = useState(true);
  const [recordingStatus, setRecordingStatus] = useState('NOT_STARTED');
  const [camOn, setCamOn] = useState(true);
  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const [micOn, setMicOn] = useState(true);
  const [qaItems, setQaItems] = useState<any[]>([]);
  const [chatMessages, setChatMessages] = useState<any[]>([]);
  const [privateNotes, setPrivateNotes] = useState<any[]>([]);
  const [question, setQuestion] = useState('');
  const [chatText, setChatText] = useState('');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [websiteTitle, setWebsiteTitle] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [activeTab, setActiveTab] = useState<'whiteboard' | 'presentation' | 'screenshare' | 'qa' | 'chat' | 'notes'>('whiteboard');
  const [sidePanelTab, setSidePanelTab] = useState<'qa' | 'chat' | 'notes'>('qa');
  const [wbFloatMode, setWbFloatMode] = useState<'docked' | 'floating' | 'minimized'>('docked');

  const isTeacher = joinData?.participantRole === 'TEACHER';
  const currentUserId = isTeacher ? joinData?.teacherId : joinData?.learnerId;
  const activeBoard = boards.find((b) => b.id === activeBoardId) ?? boards[0] ?? null;
  const canEditBoard =
    !!activeBoard &&
    (isTeacher
      ? activeBoard.editMode === 'TEACHER_ONLY' || activeBoard.editMode === 'COLLABORATIVE'
      : activeBoard.editMode === 'STUDENT_ONLY' || activeBoard.editMode === 'COLLABORATIVE');

  async function refreshState() {
    try {
      const s = await mobileApiFetch(`/api/v1/sessions/${bookingId}/state`);
      setSessionState(s.sessionState);
      setBoards(s.boards ?? []);
      setActiveBoardId((prev) => prev ?? s.sessionState?.activeBoardId ?? s.boards?.[0]?.id ?? null);
      setMaterials(s.materials ?? []);
      if (followingPresenter && s.sessionState?.activePresentationPage) {
        setLocalPresPage(s.sessionState.activePresentationPage);
      }
      setQaItems(s.qa ?? []);
      setChatMessages(s.chat ?? []);
      setRecordingStatus(s.sessionState?.recordingStatus ?? 'NOT_STARTED');
      if (s.sessionState?.endedForEveryoneAt) {
        Alert.alert('Lesson Ended', 'The teacher ended this lesson for everyone.', [
          { text: 'Open Lesson Recap', onPress: () => navigation.replace('ReplayAndNotes', { bookingId, subject }) },
        ]);
      }
    } catch {
      // handled on join
    }
  }

  useEffect(() => {
    (async () => {
      const camPerm = await Camera.requestCameraPermissionsAsync();
      const micPerm = await Audio.requestPermissionsAsync();
      if (camPerm.status === 'granted' && micPerm.status === 'granted') {
        setPermissionsReady(true);
        await Audio.setAudioModeAsync({
          allowsRecordingIOS: true,
          playsInSilentModeIOS: true,
          staysActiveInBackground: false,
        });
      }
    })();

    mobileApiFetch(`/api/v1/sessions/${bookingId}/join-token`, {
      method: 'POST',
      json: { ignoreJoinWindowForTest: true },
    })
      .then(async (res) => {
        setJoinData(res);
        setRecordingStatus(res.recordingStatus);
        await refreshState();
        if (res.participantRole === 'LEARNER') {
          const n = await mobileApiFetch(`/api/v1/sessions/${bookingId}/notes`).catch(() => ({ notes: [] }));
          setPrivateNotes(n.notes ?? []);
        }
      })
      .catch((err) => Alert.alert('Classroom Access', err.message, [{ text: 'Back', onPress: () => navigation.goBack() }]));
  }, [bookingId]);

  // Live WebSocket sync on Android & iOS phones/tablets
  useEffect(() => {
    if (!joined || !joinData?.wsUrl || !joinData?.token) return;
    let active = true;
    const ws = new WebSocket(`${joinData.wsUrl}?token=${encodeURIComponent(joinData.token)}`);
    ws.onmessage = (evt) => {
      if (!active) return;
      try {
        const msg = JSON.parse(String(evt.data));
        if (msg.type === 'BOARD_STATE' && msg.board) {
          setBoards((prev) => {
            const exists = prev.some((b) => b.id === msg.board.id);
            return exists ? prev.map((b) => (b.id === msg.board.id ? msg.board : b)) : [...prev, msg.board];
          });
          if (msg.activeBoardId) setActiveBoardId(msg.activeBoardId);
        } else if (msg.type === 'BOARD_STROKES_SYNC' || msg.type === 'WB_STROKE') {
          if (msg.boardId && Array.isArray(msg.strokes)) {
            setBoards((prev) => prev.map((b) => (b.id === msg.boardId ? { ...b, strokes: msg.strokes } : b)));
          }
        } else if (msg.type === 'MATERIALS_UPDATED' || msg.type === 'PRESENTATION_STATE' || msg.type === 'CHAT_MESSAGE' || msg.type === 'QA_CREATED' || msg.type === 'QA_ANSWERED') {
          refreshState();
        } else if (msg.type === 'LESSON_ENDED_FOR_EVERYONE') {
          Alert.alert('Lesson Ended', 'The teacher ended this lesson for everyone.', [
            { text: 'Open Lesson Recap', onPress: () => navigation.replace('ReplayAndNotes', { bookingId, subject }) },
          ]);
        }
      } catch {
        // ignore malformed frame
      }
    };
    return () => {
      active = false;
      ws.close();
    };
  }, [joined, joinData]);

  async function handleConsent(granted: boolean) {
    try {
      const res = await mobileApiFetch(`/api/v1/sessions/${bookingId}/consent`, {
        method: 'POST',
        json: { granted, reason: 'Mobile live classroom consent' },
      });
      setRecordingStatus(res.recordingStatus);
    } catch (err: any) {
      Alert.alert('Consent Error', err.message);
    }
  }

  async function handleStrokesChange(next: WhiteboardStroke[], commit = false) {
    if (!activeBoard) return;
    setBoards((prev) => prev.map((b) => (b.id === activeBoard.id ? { ...b, strokes: next } : b)));
    if (commit) {
      try {
        const res = await mobileApiFetch(`/api/v1/sessions/${bookingId}/boards/${activeBoard.id}/strokes`, {
          method: 'PUT',
          json: { strokes: next },
        });
        setBoards((prev) => prev.map((b) => (b.id === activeBoard.id ? res.board : b)));
      } catch (err: any) {
        Alert.alert('Whiteboard Control', err.message);
        await refreshState();
      }
    }
  }

  async function handleCreateBoard() {
    try {
      const res = await mobileApiFetch(`/api/v1/sessions/${bookingId}/boards`, {
        method: 'POST',
        json: { name: `Board ${boards.length + 1}` },
      });
      setBoards((prev) =>
        prev.some((b) => b.id === res.board.id)
          ? prev.map((b) => (b.id === res.board.id ? res.board : b))
          : [...prev, res.board]
      );
      setActiveBoardId(res.board.id);
    } catch (err: any) {
      Alert.alert('Cannot Create Board', err.message);
    }
  }

  async function handleEditMode(mode: WhiteboardEditMode) {
    if (!activeBoard) return;
    const res = await mobileApiFetch(`/api/v1/sessions/${bookingId}/boards/${activeBoard.id}`, {
      method: 'PATCH',
      json: { editMode: mode },
    });
    setBoards((prev) => prev.map((b) => (b.id === activeBoard.id ? res.board : b)));
  }

  async function handleRequestControl() {
    if (!activeBoard) return;
    const res = await mobileApiFetch(`/api/v1/sessions/${bookingId}/boards/${activeBoard.id}/control-request`, {
      method: 'POST',
    });
    setBoards((prev) => prev.map((b) => (b.id === activeBoard.id ? res.board : b)));
    Alert.alert('Requested', 'Whiteboard control request sent to teacher.');
  }

  async function handleClearBoard() {
    if (!activeBoard) return;
    const res = await mobileApiFetch(`/api/v1/sessions/${bookingId}/boards/${activeBoard.id}/clear`, { method: 'POST' });
    setBoards((prev) => prev.map((b) => (b.id === activeBoard.id ? res.board : b)));
  }

  async function handleUndoClearBoard() {
    if (!activeBoard) return;
    const res = await mobileApiFetch(`/api/v1/sessions/${bookingId}/boards/${activeBoard.id}/undo-clear`, { method: 'POST' });
    setBoards((prev) => prev.map((b) => (b.id === activeBoard.id ? res.board : b)));
  }

  async function handleSaveSnapshot(current: WhiteboardStroke[], snapshotName?: string) {
    if (!activeBoard) return;
    const res = await mobileApiFetch(`/api/v1/sessions/${bookingId}/boards/${activeBoard.id}/snapshot`, {
      method: 'POST',
      json: { strokes: current, snapshotName },
    });
    Alert.alert('Saved', `Saved "${res.snapshotName || activeBoard.name}" to Lesson Recap.`);
  }

  async function handleShareWebsite() {
    const raw = websiteUrl.trim();
    if (!raw) return;
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      const res = await mobileApiFetch(`/api/v1/sessions/${bookingId}/materials/website`, {
        method: 'POST',
        json: {
          title: websiteTitle.trim() || url.replace(/^https?:\/\//i, '').slice(0, 50),
          url,
          sharedForRecap: true,
        },
      });
      setMaterials((prev) => [res.material, ...prev.filter((m) => m.id !== res.material.id)]);
      setWebsiteTitle('');
      setWebsiteUrl('');
      setActiveTab('presentation');
      setWbFloatMode((prev) => (prev === 'docked' ? 'minimized' : prev));
      await refreshState();
    } catch (err: any) {
      Alert.alert('Website Error', err.message);
    }
  }

  async function handleSelectPresentationPage(materialId: string, page: number) {
    setLocalPresPage(page);
    if (!isTeacher) setFollowingPresenter(false);
    if (isTeacher) {
      await mobileApiFetch(`/api/v1/sessions/${bookingId}/presentation-state`, {
        method: 'POST',
        json: { activeMaterialMode: 'PRESENTATION', activePresentationId: materialId, activePresentationPage: page },
      }).catch(() => {});
    }
  }

  async function askQuestion() {
    if (!question.trim()) return;
    await mobileApiFetch(`/api/v1/sessions/${bookingId}/qa`, {
      method: 'POST',
      json: { questionText: question.trim() },
    });
    setQuestion('');
    await refreshState();
  }

  async function sendChat() {
    if (!chatText.trim()) return;
    await mobileApiFetch(`/api/v1/sessions/${bookingId}/chat`, {
      method: 'POST',
      json: { messageText: chatText.trim() },
    });
    setChatText('');
    await refreshState();
  }

  async function savePrivateNote() {
    if (!noteTitle.trim()) return;
    await mobileApiFetch(`/api/v1/sessions/${bookingId}/notes`, {
      method: 'POST',
      json: { noteType: 'TYPED', title: noteTitle.trim(), contentText: noteBody.trim() },
    });
    setNoteTitle('');
    setNoteBody('');
    const n = await mobileApiFetch(`/api/v1/sessions/${bookingId}/notes`);
    setPrivateNotes(n.notes ?? []);
  }

  async function toggleRaiseHand() {
    const raised = sessionState?.handRaisedUserId !== currentUserId;
    await mobileApiFetch(`/api/v1/sessions/${bookingId}/raise-hand`, {
      method: 'POST',
      json: { raised },
    });
    await refreshState();
  }

  function handleEndForEveryone() {
    Alert.alert(
      'End Lesson for Everyone?',
      'This disconnects all participants and seals the live classroom. Saved whiteboards and homework remain in Lesson Recap.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'End for Everyone',
          style: 'destructive',
          onPress: async () => {
            await mobileApiFetch(`/api/v1/sessions/${bookingId}/end-for-everyone`, { method: 'POST' });
            navigation.replace('ReplayAndNotes', { bookingId, subject });
          },
        },
      ]
    );
  }

  // Pre-Join Audio/Video Check Screen
  if (!joined) {
    return (
      <ScrollView style={styles.container} contentContainerStyle={{ padding: 16, gap: 14 }}>
        <M3Card accent="google">
          <M3Chip tone="blue" label="Pre-Join Audio & Video Check" />
          <Text allowFontScaling style={styles.lobbyTitle}>{subject ?? joinData?.subject ?? 'Live Classroom'}</Text>
          <Text allowFontScaling style={styles.lobbySub}>
            {permissionsReady ? 'Camera & Mic Ready' : 'Check device permissions below'}
          </Text>

          <View style={styles.lobbyPreviewSquare}>
            {permissionsReady && camOn ? (
              <CameraView style={{ flex: 1 }} facing={facing} />
            ) : (
              <View style={styles.tileFallback}>
                <Text style={styles.avatarText}>{(joinData?.participantRole ?? 'U')[0]}</Text>
                <Text style={styles.tileSub}>Camera Off</Text>
              </View>
            )}
          </View>

          <View style={styles.controlRow}>
            <M3Button label={micOn ? 'Mic On' : 'Muted'} tone={micOn ? 'neutral' : 'red'} compact onPress={() => setMicOn(!micOn)} />
            <M3Button label={camOn ? 'Cam On' : 'Cam Off'} tone={camOn ? 'neutral' : 'red'} compact onPress={() => setCamOn(!camOn)} />
            <M3Button label="Flip Cam" tone="neutral" variant="outlined" compact onPress={() => setFacing(facing === 'front' ? 'back' : 'front')} />
          </View>

          <View style={{ marginTop: 8 }}>
            <M3Button label="Join Live Lesson" tone="blue" onPress={() => setJoined(true)} />
          </View>
        </M3Card>
      </ScrollView>
    );
  }

  const remoteName = isTeacher ? (joinData?.learnerName ?? 'Student') : (joinData?.teacherName ?? 'Teacher');
  const pendingQa = qaItems.filter((q) => !q.is_resolved).length;
  const activeMaterial = materials.find((m) => m.id === sessionState?.activePresentationId) ?? materials[0] ?? null;

  const whiteboardBlock = (
    <View style={{ gap: 8 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, alignItems: 'center' }}>
        {boards.map((b) => (
          <Pressable
            key={b.id}
            onPress={() => setActiveBoardId(b.id)}
            style={[styles.boardChip, activeBoard?.id === b.id && styles.boardChipActive]}
          >
            <Text style={[styles.tabText, activeBoard?.id === b.id && { color: '#FFFFFF' }]}>{b.name}</Text>
          </Pressable>
        ))}
        {(isTeacher || canEditBoard) && (
          <Pressable onPress={handleCreateBoard} style={styles.boardChip}>
            <Text style={styles.tabText}>+ New Board</Text>
          </Pressable>
        )}
      </ScrollView>

      <View style={styles.handoverBar}>
        <M3Chip
          tone={activeBoard?.editMode === 'COLLABORATIVE' ? 'green' : activeBoard?.editMode === 'STUDENT_ONLY' ? 'yellow' : 'blue'}
          label={
            activeBoard?.editMode === 'TEACHER_ONLY'
              ? 'Teacher Editing'
              : activeBoard?.editMode === 'STUDENT_ONLY'
                ? 'Student Editing'
                : 'Collaborative'
          }
        />
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {wbFloatMode === 'docked' ? (
            <>
              <M3Button label="Float" tone="blue" variant="outlined" compact onPress={() => setWbFloatMode('floating')} />
              <M3Button label="Minimize" tone="neutral" variant="tonal" compact onPress={() => setWbFloatMode('minimized')} />
            </>
          ) : (
            <M3Button label="Dock" tone="blue" variant="outlined" compact onPress={() => setWbFloatMode('docked')} />
          )}
          {isTeacher ? (
            <>
              {activeBoard?.editMode !== 'TEACHER_ONLY' ? (
                <M3Button label="Take Back" tone="blue" compact onPress={() => handleEditMode('TEACHER_ONLY')} />
              ) : (
                <M3Button label="Give Student" tone="yellow" compact onPress={() => handleEditMode('STUDENT_ONLY')} />
              )}
              <M3Button label="Co-Edit" tone="green" variant="tonal" compact onPress={() => handleEditMode('COLLABORATIVE')} />
            </>
          ) : !canEditBoard ? (
            <M3Button label="Request Control" tone="blue" compact onPress={handleRequestControl} />
          ) : null}
        </View>
      </View>

      <MobileWhiteboard
        strokes={activeBoard?.strokes ?? []}
        boardName={activeBoard?.name ?? 'Board 1'}
        onStrokesChange={handleStrokesChange}
        onClearBoard={handleClearBoard}
        canUndoClear={Boolean(activeBoard?.canUndoClear)}
        onUndoClearBoard={handleUndoClearBoard}
        onSaveSnapshot={handleSaveSnapshot}
        authorId={currentUserId ?? 'mobile'}
        readOnly={!canEditBoard}
      />
    </View>
  );

  // Compact Pinned Square Video Tiles Strip
  const pinnedVideoHeader = (
    <View style={styles.videoCard}>
      <View style={styles.squareTileRow}>
        <View style={styles.remoteSquare}>
          <View style={styles.tileFallback}>
            <Text style={styles.avatarText}>{remoteName[0] ?? 'P'}</Text>
            <Text style={styles.tileName} numberOfLines={1}>{remoteName}</Text>
          </View>
        </View>

        <View style={styles.selfSquare}>
          {permissionsReady && camOn ? (
            <CameraView style={{ flex: 1 }} facing={facing} />
          ) : (
            <View style={styles.tileFallback}>
              <Text style={styles.tileSub}>Cam Off</Text>
            </View>
          )}
          <Text style={styles.selfLabel}>{micOn ? 'You' : 'You (Muted)'}</Text>
        </View>

        <View style={{ flex: 1, gap: 6 }}>
          <M3Chip tone={recordingStatus === 'RECORDING' ? 'red' : 'neutral'} label={`Rec: ${recordingStatus}`} />
          <View style={styles.controlRow}>
            <M3Button label={micOn ? 'Mute' : 'Unmute'} tone={micOn ? 'neutral' : 'red'} compact onPress={() => setMicOn(!micOn)} />
            <M3Button label={camOn ? 'Cam' : 'Cam Off'} tone={camOn ? 'neutral' : 'red'} compact onPress={() => setCamOn(!camOn)} />
            <M3Button label="Hand" tone={sessionState?.handRaisedUserId === currentUserId ? 'yellow' : 'neutral'} compact onPress={toggleRaiseHand} />
          </View>
        </View>
      </View>

      <View style={styles.controlRow}>
        <M3Button label="Consent Rec" tone="green" compact onPress={() => handleConsent(true)} />
        <M3Button label="Stop Rec" tone="red" variant="tonal" compact onPress={() => handleConsent(false)} />
        <M3Button label="Leave Lesson" tone="neutral" variant="outlined" compact onPress={() => navigation.goBack()} />
        {isTeacher && <M3Button label="End for Everyone" tone="red" compact onPress={handleEndForEveryone} />}
      </View>
    </View>
  );

  const toolsPanelContent = (currentTool: 'qa' | 'chat' | 'notes') => (
    <>
      {currentTool === 'qa' && (
        <M3Card accent="blue">
          <Text allowFontScaling style={styles.qaHeading}>Session Q&amp;A ({qaItems.length})</Text>
          {qaItems.map((q) => (
            <View key={q.id} style={styles.qaItem}>
              <Text allowFontScaling style={styles.qaQ}>Q: {q.question_text}</Text>
              {q.answer_text && <Text allowFontScaling style={styles.qaA}>A: {q.answer_text}</Text>}
            </View>
          ))}
          <View style={styles.qaInputRow}>
            <TextInput value={question} onChangeText={setQuestion} placeholder="Ask a question..." style={styles.input} />
            <M3Button label="Ask" tone="blue" compact onPress={askQuestion} />
          </View>
        </M3Card>
      )}

      {currentTool === 'chat' && (
        <M3Card accent="green">
          <Text allowFontScaling style={styles.qaHeading}>Classroom Chat ({chatMessages.length})</Text>
          {chatMessages.map((m) => (
            <View key={m.id} style={styles.qaItem}>
              <Text style={styles.qaQ}>{m.sender_name}</Text>
              <Text style={styles.emptyQa}>{m.message_text}</Text>
            </View>
          ))}
          <View style={styles.qaInputRow}>
            <TextInput value={chatText} onChangeText={setChatText} placeholder="Message classroom..." style={styles.input} />
            <M3Button label="Send" tone="green" compact onPress={sendChat} />
          </View>
        </M3Card>
      )}

      {currentTool === 'notes' && !isTeacher && (
        <M3Card accent="green">
          <Text allowFontScaling style={styles.qaHeading}>Private Personal Notes</Text>
          <Text style={styles.emptyQa}>Strictly private to your account — separate from shared lesson whiteboards.</Text>
          <TextInput value={noteTitle} onChangeText={setNoteTitle} placeholder="Note heading..." style={[styles.input, { marginTop: 6 }]} />
          <TextInput value={noteBody} onChangeText={setNoteBody} placeholder="Private study notes..." multiline style={[styles.input, { marginTop: 6, minHeight: 60 }]} />
          <View style={{ marginTop: 8, alignSelf: 'flex-start' }}>
            <M3Button label="Save Private Note" tone="green" compact onPress={savePrivateNote} />
          </View>
          {privateNotes.map((n) => (
            <View key={n.id} style={[styles.qaItem, { marginTop: 6 }]}>
              <Text style={styles.qaQ}>{n.title}</Text>
              {n.content_text && <Text style={styles.emptyQa}>{n.content_text}</Text>}
            </View>
          ))}
        </M3Card>
      )}
    </>
  );

  const primaryTabs: Array<[typeof activeTab, string]> = splitMode
    ? [
        ['whiteboard', `Boards (${boards.length})`],
        ['presentation', `Docs, Slides & Web (${materials.length})`],
        ['screenshare', 'Screen Share'],
      ]
    : [
        ['whiteboard', `Boards (${boards.length})`],
        ['presentation', `Slides & Web (${materials.length})`],
        ['screenshare', 'Screen Share'],
        ['qa', `Q&A (${pendingQa})`],
        ['chat', 'Chat'],
        ...(!isTeacher ? ([['notes', 'Private Notes']] as Array<[typeof activeTab, string]>) : []),
      ];

  const mainWorkspace = (
    <View style={{ flex: 1, gap: 10 }}>
      {pinnedVideoHeader}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabRow}>
        {primaryTabs.map(([key, label]) => (
          <Pressable
            key={key}
            onPress={() => {
              setActiveTab(key);
              if (key === 'whiteboard') {
                setWbFloatMode('docked');
              } else if (wbFloatMode === 'docked') {
                setWbFloatMode('minimized');
              }
            }}
            style={[styles.tabBtn, activeTab === key && styles.tabBtnActive]}
          >
            <Text style={[styles.tabText, activeTab === key && { color: '#FFFFFF' }]}>{label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {activeTab === 'whiteboard' &&
        (wbFloatMode === 'docked' ? (
          whiteboardBlock
        ) : (
          <M3Card accent="blue">
            <Text style={styles.qaHeading}>
              Whiteboard is {wbFloatMode === 'floating' ? 'Floating' : 'Minimized at Bottom-Right'}
            </Text>
            <Text style={styles.emptyQa}>
              Tap the bottom-right widget anytime to pop open your shared whiteboard over slides, Excel sheets, Word docs, or websites.
            </Text>
            <View style={styles.controlRow}>
              <M3Button label="Dock Here" tone="blue" compact onPress={() => setWbFloatMode('docked')} />
              <M3Button label="Open Floating" tone="green" variant="tonal" compact onPress={() => setWbFloatMode('floating')} />
            </View>
          </M3Card>
        ))}

      {activeTab === 'presentation' && (
        <M3Card accent="blue">
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            <Text style={styles.qaHeading}>PPT, Word, Excel, PDF &amp; Websites</Text>
            <M3Chip
              tone={followingPresenter ? 'green' : 'yellow'}
              label={
                followingPresenter
                  ? `Following Presenter (Page ${sessionState?.activePresentationPage ?? 1})`
                  : `Browsing Independently (Page ${localPresPage})`
              }
            />
          </View>

          {/* Present Live Website directly from Mobile/Tablet */}
          <View style={styles.websiteBox}>
            <TextInput
              value={websiteTitle}
              onChangeText={setWebsiteTitle}
              placeholder="Site title (e.g., Desmos)"
              style={styles.input}
            />
            <TextInput
              value={websiteUrl}
              onChangeText={setWebsiteUrl}
              placeholder="https://..."
              autoCapitalize="none"
              keyboardType="url"
              style={styles.input}
            />
            <M3Button label="Present Website" tone="green" compact onPress={handleShareWebsite} />
          </View>

          {materials.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginVertical: 6 }}>
              {materials.map((m) => (
                <Pressable
                  key={m.id}
                  onPress={() => {
                    setFollowingPresenter(true);
                    handleSelectPresentationPage(m.id, 1);
                  }}
                  style={[styles.boardChip, activeMaterial?.id === m.id && styles.boardChipActive]}
                >
                  <Text style={[styles.tabText, activeMaterial?.id === m.id && { color: '#FFFFFF' }]}>
                    {m.title} ({m.materialKind ?? 'DOC'})
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          )}

          {!activeMaterial ? (
            <Text style={styles.emptyQa}>
              Upload PowerPoint, Word, Excel, PDF, or images from web, or share a live Website URL above to present together.
            </Text>
          ) : (
            <View style={{ gap: 8, marginTop: 4 }}>
              <MobileMaterialViewer
                material={activeMaterial}
                currentPage={localPresPage}
                onSelectPage={(p) => handleSelectPresentationPage(activeMaterial.id, p)}
              />
              {activeMaterial.materialKind !== 'WEBSITE' && (
                <View style={styles.controlRow}>
                  <M3Button
                    label="Prev"
                    tone="neutral"
                    variant="outlined"
                    compact
                    onPress={() => handleSelectPresentationPage(activeMaterial.id, Math.max(1, localPresPage - 1))}
                  />
                  <M3Chip tone="blue" label={`Page ${localPresPage} / ${activeMaterial.pageCount ?? 1}`} />
                  <M3Button
                    label="Next"
                    tone="neutral"
                    variant="outlined"
                    compact
                    onPress={() => handleSelectPresentationPage(activeMaterial.id, Math.min(activeMaterial.pageCount ?? 1, localPresPage + 1))}
                  />
                  {!followingPresenter && (
                    <M3Button
                      label="Follow Presenter"
                      tone="blue"
                      compact
                      onPress={() => {
                        setFollowingPresenter(true);
                        setLocalPresPage(sessionState?.activePresentationPage ?? 1);
                      }}
                    />
                  )}
                </View>
              )}
            </View>
          )}
        </M3Card>
      )}

      {activeTab === 'screenshare' && (
        <M3Card accent="yellow">
          <Text style={styles.qaHeading}>Mobile &amp; Tablet Screen Sharing</Text>
          <Text style={styles.emptyQa}>
            Native system screen capture on {Platform.OS === 'ios' ? 'iOS/iPadOS (ReplayKit Broadcast Extension)' : 'Android (MediaProjection foreground service)'} is not bundled in the managed Expo client with the current WebRTC provider. Use laptop web for live screen sharing, or present PPT, Word, Excel, PDFs, images, and Websites directly in-app!
          </Text>
          <View style={{ marginTop: 8, alignSelf: 'flex-start' }}>
            <M3Button label="Open Docs, Slides & Web" tone="blue" compact onPress={() => setActiveTab('presentation')} />
          </View>
        </M3Card>
      )}

      {!splitMode && (activeTab === 'qa' || activeTab === 'chat' || activeTab === 'notes') && toolsPanelContent(activeTab)}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: M3_COLORS.surface }}>
      <ScrollView style={styles.container} contentContainerStyle={{ padding: 12, gap: 12, paddingBottom: 96 }}>
        {splitMode ? (
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
            <View style={{ flex: 3 }}>{mainWorkspace}</View>
            <View style={{ flex: 2, gap: 10 }}>
              <View style={styles.tabRow}>
                {(['qa', 'chat', ...(!isTeacher ? (['notes'] as const) : [])] as const).map((t) => (
                  <Pressable
                    key={t}
                    onPress={() => setSidePanelTab(t)}
                    style={[styles.tabBtn, sidePanelTab === t && styles.tabBtnActive]}
                  >
                    <Text style={[styles.tabText, sidePanelTab === t && { color: '#FFFFFF' }]}>
                      {t === 'qa' ? `Q&A (${pendingQa})` : t === 'chat' ? 'Chat' : 'Notes'}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {toolsPanelContent(sidePanelTab)}
            </View>
          </View>
        ) : (
          mainWorkspace
        )}
      </ScrollView>

      {/* Floatable Whiteboard Overlay (Both Student & Teacher on Phone & Tablet) */}
      {wbFloatMode === 'floating' && (
        <View style={styles.floatingOverlay}>
          <View style={styles.floatingHeader}>
            <Text style={styles.floatingTitle} numberOfLines={1}>
              Floating Whiteboard — {activeBoard?.name ?? 'Board 1'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Pressable onPress={() => { setWbFloatMode('docked'); setActiveTab('whiteboard'); }} style={styles.floatHeaderBtn}>
                <Text style={styles.floatHeaderBtnText}>Dock</Text>
              </Pressable>
              <Pressable onPress={() => setWbFloatMode('minimized')} style={[styles.floatHeaderBtn, { backgroundColor: M3_COLORS.brandBlue }]}>
                <Text style={styles.floatHeaderBtnText}>Minimize</Text>
              </Pressable>
            </View>
          </View>
          <ScrollView style={{ maxHeight: isTablet ? 430 : 340 }} contentContainerStyle={{ padding: 8 }}>
            {whiteboardBlock}
          </ScrollView>
        </View>
      )}

      {/* Minimized Floating Widget Pinned at Bottom-Right */}
      {wbFloatMode === 'minimized' && (
        <View style={styles.minimizedWidget}>
          <Pressable onPress={() => setWbFloatMode('floating')} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={styles.minBadge}>
              <Text style={styles.minBadgeText}>WB</Text>
            </View>
            <View>
              <Text style={styles.minTitle} numberOfLines={1}>{activeBoard?.name ?? 'Whiteboard'}</Text>
              <Text style={styles.minSub}>{(activeBoard?.strokes ?? []).length} strokes · Tap to Float</Text>
            </View>
          </Pressable>
          <Pressable
            onPress={() => {
              setWbFloatMode('docked');
              setActiveTab('whiteboard');
            }}
            style={styles.minExpandBtn}
          >
            <Text style={styles.floatHeaderBtnText}>Full</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: M3_COLORS.surface },
  lobbyTitle: { fontSize: 20, fontWeight: '800', color: M3_COLORS.onSurface, marginTop: 6 },
  lobbySub: { fontSize: 12, color: M3_COLORS.onSurfaceVariant },
  lobbyPreviewSquare: {
    width: 200,
    height: 200,
    borderRadius: 24,
    overflow: 'hidden',
    backgroundColor: '#202124',
    alignSelf: 'center',
    marginVertical: 10,
  },
  videoCard: { backgroundColor: '#202124', borderRadius: M3_RADIUS.xl, padding: 12, gap: 10 },
  squareTileRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  remoteSquare: {
    width: 84,
    height: 84,
    borderRadius: 16,
    backgroundColor: '#2D2E30',
    borderWidth: 2,
    borderColor: M3_COLORS.brandBlue,
    overflow: 'hidden',
  },
  selfSquare: {
    width: 68,
    height: 68,
    borderRadius: 14,
    backgroundColor: '#2D2E30',
    borderWidth: 1,
    borderColor: '#5F6368',
    overflow: 'hidden',
    position: 'relative',
  },
  tileFallback: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 4 },
  avatarText: { color: '#FFFFFF', fontSize: 20, fontWeight: '800' },
  tileName: { color: '#E8EAED', fontSize: 10, fontWeight: '700', marginTop: 2 },
  tileSub: { color: '#BDC1C6', fontSize: 10 },
  selfLabel: {
    position: 'absolute',
    bottom: 2,
    left: 4,
    right: 4,
    backgroundColor: 'rgba(0,0,0,0.65)',
    color: '#FFFFFF',
    fontSize: 9,
    textAlign: 'center',
    borderRadius: 4,
  },
  controlRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tabRow: { flexDirection: 'row', gap: 6, paddingVertical: 2 },
  tabBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: M3_RADIUS.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
  },
  tabBtnActive: { backgroundColor: M3_COLORS.primary, borderColor: M3_COLORS.primary },
  tabText: { fontSize: 12, fontWeight: '700', color: M3_COLORS.onSurfaceVariant },
  boardChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: M3_RADIUS.full,
    backgroundColor: M3_COLORS.surfaceContainer,
  },
  boardChipActive: { backgroundColor: M3_COLORS.primary },
  handoverBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: M3_RADIUS.lg,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
  },
  websiteBox: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
    alignItems: 'center',
  },
  qaHeading: { fontSize: 15, fontWeight: '700', color: M3_COLORS.onSurface },
  emptyQa: { fontSize: 12, color: M3_COLORS.onSurfaceVariant, paddingVertical: 4, lineHeight: 18 },
  qaItem: {
    backgroundColor: M3_COLORS.surfaceContainerLow,
    padding: 10,
    borderRadius: M3_RADIUS.md,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    marginTop: 6,
  },
  qaQ: { fontSize: 13, fontWeight: '600', color: M3_COLORS.onSurface },
  qaA: { fontSize: 12, color: M3_COLORS.secondary, marginTop: 4, fontWeight: '600' },
  qaInputRow: { flexDirection: 'row', gap: 8, marginTop: 8, alignItems: 'center' },
  input: {
    flex: 1,
    minWidth: 120,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    backgroundColor: M3_COLORS.surfaceContainerLow,
    borderRadius: M3_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: M3_COLORS.onSurface,
  },
  floatingOverlay: {
    position: 'absolute',
    right: 12,
    left: 12,
    bottom: 14,
    zIndex: 50,
    backgroundColor: '#FFFFFF',
    borderRadius: M3_RADIUS.xl,
    borderWidth: 2,
    borderColor: M3_COLORS.primary,
    overflow: 'hidden',
    elevation: 12,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  floatingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#202124',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  floatingTitle: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', flex: 1 },
  floatHeaderBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: M3_RADIUS.full,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  floatHeaderBtnText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  minimizedWidget: {
    position: 'absolute',
    right: 16,
    bottom: 18,
    zIndex: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#202124',
    paddingLeft: 10,
    paddingRight: 8,
    paddingVertical: 8,
    borderRadius: M3_RADIUS.full,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    elevation: 10,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  minBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: M3_COLORS.brandBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  minBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  minTitle: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', maxWidth: 110 },
  minSub: { color: '#BDC1C6', fontSize: 10 },
  minExpandBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: M3_RADIUS.full,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
});
