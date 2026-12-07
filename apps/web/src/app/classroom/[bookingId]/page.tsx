'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  BookOpen,
  Camera,
  CameraOff,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Eye,
  FileText,
  Globe,
  Hand,
  LogOut,
  MessageCircle,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  PictureInPicture2,
  PlayCircle,
  Presentation,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  StickyNote,
  Upload,
  Volume2,
  Wifi,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { API_BASE_URL, apiFetch, getStoredToken } from '@/lib/api';
import { ResizableSplit } from '@/components/ResizableSplit';
import { ClassroomWhiteboard, type ClassroomBoardItem } from '@/components/ClassroomWhiteboard';
import { FloatingWhiteboard, type FloatingWhiteboardMode } from '@/components/FloatingWhiteboard';
import { ClassroomMaterialViewer } from '@/components/ClassroomMaterialViewer';
import { M3Alert, M3Button, M3Card, M3Chip, M3LoadingCards } from '@/components/m3/M3Primitives';
import type {
  ClassroomMaterialMode,
  WhiteboardEditMode,
  WhiteboardStroke,
} from '@tutoring/shared';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

function initials(name?: string | null): string {
  if (!name) return '?';
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export default function LiveClassroomPage() {
  const params = useParams<{ bookingId: string }>();
  const router = useRouter();
  const bookingId = params.bookingId;

  // Auth & Pre-Join Lobby
  const [joinData, setJoinData] = useState<any>(null);
  const [joined, setJoined] = useState(false);
  const [endedNotice, setEndedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [classroomNotice, setClassroomNotice] = useState<string | null>(null);

  // Media & Pre-Join Device Controls
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [mediaReady, setMediaReady] = useState(false);
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [remoteCamOn, setRemoteCamOn] = useState(true);
  const [remoteMicOn, setRemoteMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [screenSharingLocal, setScreenSharingLocal] = useState(false);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputDevices, setAudioOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState('');
  const [selectedAudioId, setSelectedAudioId] = useState('');
  const [selectedSpeakerId, setSelectedSpeakerId] = useState('');

  // Connection & Authoritative Classroom State
  const [connectionState, setConnectionState] = useState<'CONNECTING' | 'CONNECTED' | 'RECONNECTING'>('CONNECTING');
  const [recordingStatus, setRecordingStatus] = useState('NOT_STARTED');
  const [localRecordingActive, setLocalRecordingActive] = useState(false);
  const [recordingCaptureMode, setRecordingCaptureMode] = useState<'SCREEN' | 'COMPOSITE' | null>(null);
  const [recordFullScreenOnJoin, setRecordFullScreenOnJoin] = useState(true);
  const [recordingElapsedSec, setRecordingElapsedSec] = useState(0);
  const [uploadingRecording, setUploadingRecording] = useState(false);
  const [voiceToTextEnabled, setVoiceToTextEnabled] = useState(true);
  const [liveCaptionText, setLiveCaptionText] = useState<string>('');
  const [transcriptCount, setTranscriptCount] = useState(0);
  const [activeMaterialMode, setActiveMaterialMode] = useState<ClassroomMaterialMode>('WHITEBOARD');
  const [boards, setBoards] = useState<ClassroomBoardItem[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'Saved' | 'Saving...' | 'Syncing' | 'Control Revoked'>('Saved');

  // Screen share state (server-authoritative)
  const [screenSharePolicy, setScreenSharePolicy] = useState<'ALLOW_BY_DEFAULT' | 'ON_REQUEST'>('ON_REQUEST');
  const [screenSharePresenterUserId, setScreenSharePresenterUserId] = useState<string | null>(null);
  const [screenShareRequestUserId, setScreenShareRequestUserId] = useState<string | null>(null);

  // Presentations (PDFs & Images)
  const [materials, setMaterials] = useState<any[]>([]);
  const [activePresentationId, setActivePresentationId] = useState<string | null>(null);
  const [presenterPage, setPresenterPage] = useState(1);
  const [localPage, setLocalPage] = useState(1);
  const [followingPresenter, setFollowingPresenter] = useState(true);
  const [presZoom, setPresZoom] = useState(1);
  const [materialBlobUrl, setMaterialBlobUrl] = useState<string | null>(null);
  const [materialMime, setMaterialMime] = useState<string>('');
  const [loadingMaterialPreview, setLoadingMaterialPreview] = useState(false);
  const [uploadingMaterial, setUploadingMaterial] = useState(false);
  const [materialTitle, setMaterialTitle] = useState('');
  const [materialPages, setMaterialPages] = useState(1);
  const [shareMaterialForRecap, setShareMaterialForRecap] = useState(true);
  const [websiteTitle, setWebsiteTitle] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [whiteboardFloatMode, setWhiteboardFloatMode] = useState<FloatingWhiteboardMode>('docked');

  // Hand Raise, Q&A, Chat, Assignments, Private Notes
  const [handRaisedUserId, setHandRaisedUserId] = useState<string | null>(null);
  const [qaItems, setQaItems] = useState<any[]>([]);
  const [newQuestion, setNewQuestion] = useState('');
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [chatMessages, setChatMessages] = useState<any[]>([]);
  const [newChat, setNewChat] = useState('');
  const [lessonAssignments, setLessonAssignments] = useState<any[]>([]);
  const [hwForm, setHwForm] = useState({
    title: '',
    instructions: '',
    dueAtLocal: new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 16),
    linkActiveBoard: true,
    allowResubmission: true,
  });
  const [privateNotes, setPrivateNotes] = useState<any[]>([]);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteText, setNoteText] = useState('');

  // Panels & Modals
  const [sideTab, setSideTab] = useState<'qa' | 'chat' | 'homework' | 'notes'>('qa');
  const [mobileView, setMobileView] = useState<'workspace' | 'qa' | 'chat' | 'notes'>('workspace');
  const [confirmEndAll, setConfirmEndAll] = useState(false);
  const [reconnectTick, setReconnectTick] = useState(0);

  // Refs
  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const lobbyVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenStageVideoRef = useRef<HTMLVideoElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingDisplayStreamRef = useRef<MediaStream | null>(null);
  const recordingCanvasRafRef = useRef<number | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingMimeRef = useRef<string>('video/webm');
  const recordingStartedAtRef = useRef<number>(0);
  const sessionJoinedAtRef = useRef<number>(0);
  const speechRecRef = useRef<any>(null);
  const recordingAudioCtxRef = useRef<AudioContext | null>(null);
  const recordingAudioDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const connectedAudioTrackIdsRef = useRef<Set<string>>(new Set());
  const boardsRef = useRef<ClassroomBoardItem[]>([]);
  boardsRef.current = boards;
  const activeBoardIdRef = useRef<string | null>(null);
  activeBoardIdRef.current = activeBoardId;
  const activeMaterialModeRef = useRef<ClassroomMaterialMode>('WHITEBOARD');
  activeMaterialModeRef.current = activeMaterialMode;
  const screenSharingLocalRef = useRef(false);
  screenSharingLocalRef.current = screenSharingLocal;
  const followingRef = useRef(followingPresenter);
  followingRef.current = followingPresenter;

  const isTeacher = joinData?.participantRole === 'TEACHER';
  const currentUserId: string = isTeacher ? joinData?.teacherId : joinData?.learnerId;
  const remoteName: string = isTeacher ? (joinData?.learnerName ?? 'Student') : (joinData?.teacherName ?? 'Teacher');
  const selfName: string = isTeacher ? (joinData?.teacherName ?? 'Teacher') : (joinData?.learnerName ?? 'Student');
  const pendingQaCount = useMemo(() => qaItems.filter((q) => !q.is_resolved).length, [qaItems]);

  const attachVideoStreams = useCallback(() => {
    const camStream = localStreamRef.current;
    if (lobbyVideoRef.current && camStream) {
      lobbyVideoRef.current.srcObject = camStream;
      lobbyVideoRef.current.play().catch(() => {});
    }
    if (localVideoRef.current && camStream) {
      localVideoRef.current.srcObject = camStream;
      localVideoRef.current.play().catch(() => {});
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
      remoteVideoRef.current.play().catch(() => {});
    }
    if (screenStageVideoRef.current) {
      const stageStream = screenSharingLocal ? screenStreamRef.current : remoteStreamRef.current;
      if (stageStream) {
        screenStageVideoRef.current.srcObject = stageStream;
        screenStageVideoRef.current.play().catch(() => {});
      }
    }
  }, [screenSharingLocal]);

  const refreshDeviceList = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setVideoDevices(devices.filter((d) => d.kind === 'videoinput'));
      setAudioDevices(devices.filter((d) => d.kind === 'audioinput'));
      setAudioOutputDevices(devices.filter((d) => d.kind === 'audiooutput'));
    } catch {
      // ignore
    }
  }, []);

  const startLocalMedia = useCallback(
    async (videoDeviceId?: string, audioDeviceId?: string) => {
      setMediaError(null);
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setMediaError('Camera/microphone API requires a modern browser on HTTPS or localhost.');
        return null;
      }
      localStreamRef.current?.getTracks().forEach((t) => t.stop());

      try {
        const constraints: MediaStreamConstraints = {
          video: videoDeviceId ? { deviceId: { exact: videoDeviceId } } : { width: { ideal: 640 }, height: { ideal: 640 } },
          audio: audioDeviceId ? { deviceId: { exact: audioDeviceId } } : true,
        };
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
        } catch {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          } catch {
            stream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
          }
        }
        localStreamRef.current = stream;
        setMediaReady(true);
        setCamOn(stream.getVideoTracks().some((t) => t.enabled));
        setMicOn(stream.getAudioTracks().some((t) => t.enabled));
        attachVideoStreams();
        await refreshDeviceList();

        const pc = pcRef.current;
        if (pc) {
          const vTrack = stream.getVideoTracks()[0];
          const aTrack = stream.getAudioTracks()[0];
          pc.getSenders().forEach((sender) => {
            if (sender.track?.kind === 'video' && vTrack && !screenSharingLocal) sender.replaceTrack(vTrack).catch(() => {});
            if (sender.track?.kind === 'audio' && aTrack) sender.replaceTrack(aTrack).catch(() => {});
          });
        }
        return stream;
      } catch (err: any) {
        setMediaReady(false);
        setCamOn(false);
        setMediaError(
          err?.name === 'NotAllowedError'
            ? 'Camera/microphone permission blocked. Allow access in your browser bar or continue with camera off.'
            : err?.name === 'NotFoundError'
              ? 'No camera/microphone detected on this device. You can still join with whiteboard and chat.'
              : `Media unavailable: ${err?.message ?? 'Unknown error'}`
        );
        return null;
      }
    },
    [attachVideoStreams, refreshDeviceList, screenSharingLocal]
  );

  // Load authoritative state from HTTP (keeps boards, presentation page, and sharing intact across tab switches & reconnects)
  const loadAuthoritativeState = useCallback(async () => {
    try {
      const s = await apiFetch(`/api/v1/sessions/${bookingId}/state`);
      setBoards(s.boards ?? []);
      setActiveBoardId(s.sessionState?.activeBoardId ?? s.boards?.[0]?.id ?? null);
      setActiveMaterialMode(s.sessionState?.activeMaterialMode ?? 'WHITEBOARD');
      setActivePresentationId(s.sessionState?.activePresentationId ?? null);
      const pPage = s.sessionState?.activePresentationPage ?? 1;
      setPresenterPage(pPage);
      if (followingRef.current) setLocalPage(pPage);
      setScreenSharePolicy(s.sessionState?.screenSharePolicy ?? 'ON_REQUEST');
      setScreenSharePresenterUserId(s.sessionState?.screenSharePresenterUserId ?? null);
      setScreenShareRequestUserId(s.sessionState?.screenShareRequestUserId ?? null);
      setHandRaisedUserId(s.sessionState?.handRaisedUserId ?? null);
      setRecordingStatus(s.sessionState?.recordingStatus ?? 'NOT_STARTED');
      setMaterials(s.materials ?? []);
      setQaItems(s.qa ?? []);
      setChatMessages(s.chat ?? []);
      setLessonAssignments(s.assignments ?? []);
      if (s.sessionState?.endedForEveryoneAt) {
        setEndedNotice('This lesson was ended by the teacher. You can review everything in the Lesson Recap.');
      }
    } catch {
      // handled by join-token
    }
  }, [bookingId]);

  const loadPrivateNotes = useCallback(async () => {
    try {
      const r = await apiFetch(`/api/v1/sessions/${bookingId}/notes`);
      setPrivateNotes(r.notes ?? []);
    } catch {
      // ignore
    }
  }, [bookingId]);

  // Step 1: Fetch join token & run pre-join audio/video check
  useEffect(() => {
    if (!bookingId) return;
    let active = true;
    (async () => {
      try {
        const res = await apiFetch(`/api/v1/sessions/${bookingId}/join-token`, {
          method: 'POST',
          json: { ignoreJoinWindowForTest: true },
        });
        if (!active) return;
        setJoinData(res);
        setRecordingStatus(res.recordingStatus);
        await startLocalMedia();
        await loadAuthoritativeState();
        if (res.participantRole === 'LEARNER') {
          await loadPrivateNotes();
        }
      } catch (err: any) {
        if (active) setError(err.message);
      }
    })();

    return () => {
      active = false;
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [bookingId, startLocalMedia, loadAuthoritativeState, loadPrivateNotes]);

  const ensurePeerConnection = useCallback(() => {
    if (pcRef.current) return pcRef.current;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcRef.current = pc;

    localStreamRef.current?.getTracks().forEach((track) => {
      pc.addTrack(track, localStreamRef.current!);
    });

    pc.ontrack = (evt) => {
      const [remoteStream] = evt.streams;
      if (remoteStream) {
        remoteStreamRef.current = remoteStream;
        setRemoteConnected(true);
        attachVideoStreams();
        // Pipe remote call audio dynamically into the active session recorder mixer
        const audioCtx = recordingAudioCtxRef.current;
        const audioDest = recordingAudioDestRef.current;
        if (audioCtx && audioDest) {
          remoteStream.getAudioTracks().forEach((track) => {
            if (!connectedAudioTrackIdsRef.current.has(track.id)) {
              try {
                audioCtx.createMediaStreamSource(new MediaStream([track])).connect(audioDest);
                connectedAudioTrackIdsRef.current.add(track.id);
              } catch {
                // ignore
              }
            }
          });
        }
      }
    };

    pc.onicecandidate = (evt) => {
      if (evt.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'RTC_ICE', candidate: evt.candidate }));
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        setRemoteConnected(false);
      }
    };

    return pc;
  }, [attachVideoStreams]);

  // Step 2: Connect live WebSocket after user clicks "Join Lesson" (with automatic reconnect)
  useEffect(() => {
    if (!joined || !joinData) return;
    let active = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    setConnectionState('CONNECTING');
    const ws = new WebSocket(`${joinData.wsUrl}?token=${encodeURIComponent(joinData.token)}`);
    wsRef.current = ws;

    ws.onopen = () => {
      if (!active) return;
      setConnectionState('CONNECTED');
      ws.send(JSON.stringify({ type: 'RTC_READY' }));
      ws.send(JSON.stringify({ type: 'MEDIA_STATE', camOn, micOn }));
      loadAuthoritativeState();
    };

    ws.onmessage = async (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.type === 'SYNC_STATE') {
        if (Array.isArray(msg.boards)) setBoards(msg.boards);
        if (msg.sessionState) {
          if (msg.sessionState.activeBoardId) setActiveBoardId(msg.sessionState.activeBoardId);
          if (msg.sessionState.activeMaterialMode) setActiveMaterialMode(msg.sessionState.activeMaterialMode);
          if (msg.sessionState.activePresentationId !== undefined) setActivePresentationId(msg.sessionState.activePresentationId);
          if (msg.sessionState.activePresentationPage) {
            setPresenterPage(msg.sessionState.activePresentationPage);
            if (followingRef.current) setLocalPage(msg.sessionState.activePresentationPage);
          }
          if (msg.sessionState.screenSharePolicy) setScreenSharePolicy(msg.sessionState.screenSharePolicy);
          setScreenSharePresenterUserId(msg.sessionState.screenSharePresenterUserId ?? null);
          setScreenShareRequestUserId(msg.sessionState.screenShareRequestUserId ?? null);
          setHandRaisedUserId(msg.sessionState.handRaisedUserId ?? null);
        }
        if (Array.isArray(msg.materials)) setMaterials(msg.materials);
        if (Array.isArray(msg.qa)) setQaItems(msg.qa);
        if (Array.isArray(msg.chat)) setChatMessages(msg.chat);
        if (msg.recordingStatus) setRecordingStatus(msg.recordingStatus);
      } else if (msg.type === 'BOARD_STATE') {
        if (msg.board) {
          setBoards((prev) => {
            const exists = prev.some((b) => b.id === msg.board.id);
            return exists ? prev.map((b) => (b.id === msg.board.id ? msg.board : b)) : [...prev, msg.board];
          });
        }
        if (msg.activeBoardId) setActiveBoardId(msg.activeBoardId);
        if (msg.activeMaterialMode) setActiveMaterialMode(msg.activeMaterialMode);
      } else if (msg.type === 'BOARD_DELETED') {
        if (Array.isArray(msg.boards)) setBoards(msg.boards);
        if (msg.activeBoardId) setActiveBoardId(msg.activeBoardId);
      } else if (msg.type === 'CONTROL_REQUESTED' && msg.board) {
        setBoards((prev) => prev.map((b) => (b.id === msg.board.id ? msg.board : b)));
        setClassroomNotice(`${msg.requesterName || 'Student'} requested whiteboard control.`);
      } else if (msg.type === 'BOARD_STROKES_SYNC' || msg.type === 'WB_STROKE') {
        if (msg.boardId && Array.isArray(msg.strokes)) {
          setBoards((prev) =>
            prev.map((b) =>
              b.id === msg.boardId
                ? { ...b, strokes: msg.strokes, canUndoClear: msg.canUndoClear ?? b.canUndoClear }
                : b
            )
          );
        }
      } else if (msg.type === 'BOARD_CLEARED' && msg.board) {
        setBoards((prev) => prev.map((b) => (b.id === msg.board.id ? msg.board : b)));
      } else if (msg.type === 'WB_REJECTED') {
        setSaveStatus('Control Revoked');
        setClassroomNotice('Whiteboard control was revoked by the teacher. Refreshing latest board state...');
        loadAuthoritativeState();
      } else if (msg.type === 'SCREEN_SHARE_STATE') {
        setScreenSharePolicy(msg.screenSharePolicy ?? 'ON_REQUEST');
        setScreenSharePresenterUserId(msg.screenSharePresenterUserId ?? null);
        setScreenShareRequestUserId(msg.screenShareRequestUserId ?? null);
        if (msg.activeMaterialMode) setActiveMaterialMode(msg.activeMaterialMode);
      } else if (msg.type === 'MATERIALS_UPDATED') {
        if (msg.material) setMaterials((prev) => [msg.material, ...prev.filter((m) => m.id !== msg.material.id)]);
        if (msg.activePresentationId) setActivePresentationId(msg.activePresentationId);
        if (msg.activePresentationPage) {
          setPresenterPage(msg.activePresentationPage);
          if (followingRef.current) setLocalPage(msg.activePresentationPage);
        }
        if (msg.activeMaterialMode) setActiveMaterialMode(msg.activeMaterialMode);
      } else if (msg.type === 'MATERIAL_DELETED' && msg.materialId) {
        setMaterials((prev) => prev.filter((m) => m.id !== msg.materialId));
        setActivePresentationId((prev) => (prev === msg.materialId ? null : prev));
      } else if (msg.type === 'PRESENTATION_STATE') {
        if (msg.activeMaterialMode) setActiveMaterialMode(msg.activeMaterialMode);
        if (msg.activePresentationId !== undefined) setActivePresentationId(msg.activePresentationId);
        if (msg.activePresentationPage) {
          setPresenterPage(msg.activePresentationPage);
          if (followingRef.current) setLocalPage(msg.activePresentationPage);
        }
      } else if (msg.type === 'HAND_STATE') {
        setHandRaisedUserId(msg.handRaisedUserId ?? null);
      } else if (msg.type === 'CHAT_MESSAGE' && msg.message) {
        setChatMessages((prev) => (prev.some((m) => m.id === msg.message.id) ? prev : [...prev, msg.message]));
      } else if (msg.type === 'TRANSCRIPT_SEGMENT' && msg.segment) {
        setTranscriptCount((c) => c + 1);
        setLiveCaptionText(`${msg.segment.speaker_label}: ${msg.segment.text}`);
      } else if (msg.type === 'QA_CREATED' || msg.type === 'QA_ANSWERED') {
        apiFetch(`/api/v1/sessions/${bookingId}/qa`).then((r) => setQaItems(r.items)).catch(() => {});
      } else if (msg.type === 'RECORDING_STATUS') {
        setRecordingStatus(msg.recordingStatus);
      } else if (msg.type === 'LESSON_ENDED_FOR_EVERYONE') {
        setEndedNotice(`${msg.endedByName || 'The teacher'} ended this lesson for everyone.`);
        ws.close();
        pcRef.current?.close();
        localStreamRef.current?.getTracks().forEach((t) => t.stop());
      } else if (msg.type === 'MEDIA_STATE') {
        if (typeof msg.camOn === 'boolean') setRemoteCamOn(msg.camOn);
        if (typeof msg.micOn === 'boolean') setRemoteMicOn(msg.micOn);
      } else if (msg.type === 'RTC_READY') {
        const pc = ensurePeerConnection();
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        ws.send(JSON.stringify({ type: 'RTC_OFFER', sdp: offer }));
        ws.send(JSON.stringify({ type: 'MEDIA_STATE', camOn, micOn }));
      } else if (msg.type === 'RTC_OFFER' && msg.sdp) {
        const pc = ensurePeerConnection();
        await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        ws.send(JSON.stringify({ type: 'RTC_ANSWER', sdp: answer }));
      } else if (msg.type === 'RTC_ANSWER' && msg.sdp) {
        const pc = pcRef.current;
        if (pc && pc.signalingState !== 'stable') {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        }
      } else if (msg.type === 'RTC_ICE' && msg.candidate) {
        const pc = pcRef.current;
        if (pc) await pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
      } else if (msg.type === 'RTC_LEAVE') {
        setRemoteConnected(false);
        remoteStreamRef.current = null;
        if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
        pcRef.current?.close();
        pcRef.current = null;
      }
    };

    ws.onclose = () => {
      if (!active) return;
      setConnectionState('RECONNECTING');
      reconnectTimer = setTimeout(() => {
        if (active) setReconnectTick((t) => t + 1);
      }, 2500);
    };

    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws.close();
      pcRef.current?.close();
      pcRef.current = null;
    };
  }, [joined, joinData, bookingId, reconnectTick, ensurePeerConnection, loadAuthoritativeState]);

  // Keep video elements bound across tab/layout switches
  useEffect(() => {
    attachVideoStreams();
  }, [joined, mediaReady, activeMaterialMode, mobileView, screenSharingLocal, remoteConnected, attachVideoStreams]);

  // Load private Blob URL whenever active PDF/Image/PPT/Word presentation changes
  useEffect(() => {
    if (!activePresentationId || !joined) {
      setMaterialBlobUrl(null);
      setMaterialMime('');
      return;
    }
    const targetMat = materials.find((m) => m.id === activePresentationId);
    if (targetMat && (targetMat.materialKind === 'WEBSITE' || targetMat.materialKind === 'EXCEL')) {
      setMaterialBlobUrl(null);
      setMaterialMime('');
      return;
    }
    let revoked = false;
    let objectUrl: string | null = null;
    const isOfficeDoc = targetMat && (targetMat.materialKind === 'PPT' || targetMat.materialKind === 'WORD');
    setLoadingMaterialPreview(true);
    setMaterialBlobUrl(null);
    setMaterialMime('');
    (async () => {
      try {
        const meta = await apiFetch(
          `/api/v1/sessions/${bookingId}/materials/${activePresentationId}/url${isOfficeDoc ? '?preferPdf=true' : ''}`
        );
        if (meta.isWebsite) return;
        // For PPT/Word, only load blob when server returned a rendered high-fidelity PDF
        if (isOfficeDoc && !meta.renderedPdf) return;
        if (meta.pageCount && targetMat && meta.pageCount !== targetMat.pageCount) {
          setMaterials((prev) =>
            prev.map((m) => (m.id === activePresentationId ? { ...m, pageCount: meta.pageCount } : m))
          );
        }
        const fullUrl = meta.url.startsWith('http') ? meta.url : `${API_BASE_URL}${meta.url}`;
        const resp = await fetch(fullUrl, { credentials: 'include' });
        if (!resp.ok) return;
        const blob = await resp.blob();
        if (revoked) return;
        objectUrl = URL.createObjectURL(blob);
        setMaterialBlobUrl(objectUrl);
        setMaterialMime(meta.mimeType);
      } catch {
        setMaterialBlobUrl(null);
      } finally {
        if (!revoked) setLoadingMaterialPreview(false);
      }
    })();
    return () => {
      revoked = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activePresentationId, bookingId, joined, materials.length]);

  // Apply selected audio output speaker where browser supports setSinkId
  async function handleSelectSpeaker(deviceId: string) {
    setSelectedSpeakerId(deviceId);
    const el = remoteVideoRef.current as any;
    if (el && typeof el.setSinkId === 'function') {
      try {
        await el.setSinkId(deviceId);
      } catch {
        // browser may restrict speaker selection
      }
    }
  }

  function toggleCamera() {
    const stream = localStreamRef.current;
    if (!stream || stream.getVideoTracks().length === 0) {
      startLocalMedia(selectedVideoId || undefined, selectedAudioId || undefined);
      return;
    }
    const next = !camOn;
    stream.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    setCamOn(next);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'MEDIA_STATE', camOn: next, micOn }));
    }
  }

  function toggleMic() {
    const stream = localStreamRef.current;
    if (!stream || stream.getAudioTracks().length === 0) {
      startLocalMedia(selectedVideoId || undefined, selectedAudioId || undefined);
      return;
    }
    const next = !micOn;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    setMicOn(next);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'MEDIA_STATE', camOn, micOn: next }));
    }
  }

  // Screen Share (Single active presenter, teacher policy & explicit handover)
  async function startScreenShare() {
    setClassroomNotice(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      setClassroomNotice('Screen sharing is not supported in this browser. Use the Presentation tab to share PDFs and images.');
      return;
    }
    try {
      await apiFetch(`/api/v1/sessions/${bookingId}/screen-share`, {
        method: 'POST',
        json: { action: 'START' },
      });
    } catch (err: any) {
      setClassroomNotice(err.message);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      screenStreamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      track.onended = () => {
        stopScreenShare();
      };
      if (pcRef.current) {
        const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
        sender?.replaceTrack(track).catch(() => {});
      }
      setScreenSharingLocal(true);
      setScreenSharePresenterUserId(currentUserId);
      setActiveMaterialMode('SCREEN_SHARE');
      attachVideoStreams();
    } catch {
      await apiFetch(`/api/v1/sessions/${bookingId}/screen-share`, { method: 'POST', json: { action: 'STOP' } }).catch(() => {});
    }
  }

  async function stopScreenShare() {
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    setScreenSharingLocal(false);
    const camTrack = localStreamRef.current?.getVideoTracks()[0];
    if (camTrack && pcRef.current) {
      const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
      sender?.replaceTrack(camTrack).catch(() => {});
    }
    await apiFetch(`/api/v1/sessions/${bookingId}/screen-share`, { method: 'POST', json: { action: 'STOP' } }).catch(() => {});
    setScreenSharePresenterUserId(null);
    setActiveMaterialMode('WHITEBOARD');
  }

  async function handleScreenShareAction(
    action: 'SET_POLICY' | 'REQUEST' | 'APPROVE' | 'DECLINE' | 'HANDOVER',
    extra?: Record<string, unknown>
  ) {
    try {
      const res = await apiFetch(`/api/v1/sessions/${bookingId}/screen-share`, {
        method: 'POST',
        json: { action, ...extra },
      });
      setScreenSharePolicy(res.screenSharePolicy);
      setScreenSharePresenterUserId(res.screenSharePresenterUserId);
      setScreenShareRequestUserId(res.screenShareRequestUserId);
      if (res.activeMaterialMode) setActiveMaterialMode(res.activeMaterialMode);
    } catch (err: any) {
      setClassroomNotice(err.message);
    }
  }

  // Whiteboard handlers (with autosave & backend-enforced permissions)
  async function handleSelectBoard(boardId: string) {
    setActiveBoardId(boardId);
    setActiveMaterialMode('WHITEBOARD');
    await apiFetch(`/api/v1/sessions/${bookingId}/boards/${boardId}`, {
      method: 'PATCH',
      json: { activate: true },
    }).catch(() => {});
  }

  async function handleCreateBoard(name: string) {
    try {
      const res = await apiFetch(`/api/v1/sessions/${bookingId}/boards`, {
        method: 'POST',
        json: { name },
      });
      setBoards((prev) =>
        prev.some((b) => b.id === res.board.id)
          ? prev.map((b) => (b.id === res.board.id ? res.board : b))
          : [...prev, res.board]
      );
      setActiveBoardId(res.board.id);
    } catch (err: any) {
      setClassroomNotice(err.message);
    }
  }

  async function handleRenameBoard(boardId: string, name: string) {
    try {
      const res = await apiFetch(`/api/v1/sessions/${bookingId}/boards/${boardId}`, {
        method: 'PATCH',
        json: { name },
      });
      setBoards((prev) => prev.map((b) => (b.id === boardId ? res.board : b)));
    } catch (err: any) {
      setClassroomNotice(err.message);
    }
  }

  async function handleDeleteBoard(boardId: string) {
    try {
      const res = await apiFetch(`/api/v1/sessions/${bookingId}/boards/${boardId}`, { method: 'DELETE' });
      setBoards(res.boards);
      setActiveBoardId(res.activeBoardId);
    } catch (err: any) {
      setClassroomNotice(err.message);
    }
  }

  async function handleChangeEditMode(boardId: string, editMode: WhiteboardEditMode) {
    try {
      const res = await apiFetch(`/api/v1/sessions/${bookingId}/boards/${boardId}`, {
        method: 'PATCH',
        json: { editMode },
      });
      setBoards((prev) => prev.map((b) => (b.id === boardId ? res.board : b)));
      setSaveStatus('Saved');
    } catch (err: any) {
      setClassroomNotice(err.message);
    }
  }

  async function handleRequestControl(boardId: string) {
    try {
      const res = await apiFetch(`/api/v1/sessions/${bookingId}/boards/${boardId}/control-request`, { method: 'POST' });
      setBoards((prev) => prev.map((b) => (b.id === boardId ? res.board : b)));
      setClassroomNotice('Requested whiteboard control from teacher.');
    } catch (err: any) {
      setClassroomNotice(err.message);
    }
  }

  async function handleDecideControl(boardId: string, decision: 'APPROVE' | 'DECLINE', mode?: 'STUDENT_ONLY' | 'COLLABORATIVE') {
    try {
      const res = await apiFetch(`/api/v1/sessions/${bookingId}/boards/${boardId}/control-decision`, {
        method: 'POST',
        json: { decision, mode },
      });
      setBoards((prev) => prev.map((b) => (b.id === boardId ? res.board : b)));
    } catch (err: any) {
      setClassroomNotice(err.message);
    }
  }

  function handleStrokesChange(boardId: string, nextStrokes: WhiteboardStroke[], commitToServer: boolean) {
    setBoards((prev) => prev.map((b) => (b.id === boardId ? { ...b, strokes: nextStrokes } : b)));
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'WB_STROKE', boardId, strokes: nextStrokes }));
    }
    if (commitToServer) {
      setSaveStatus('Saving...');
      apiFetch(`/api/v1/sessions/${bookingId}/boards/${boardId}/strokes`, {
        method: 'PUT',
        json: { strokes: nextStrokes },
      })
        .then((res) => {
          setBoards((prev) => prev.map((b) => (b.id === boardId ? res.board : b)));
          setSaveStatus('Saved');
        })
        .catch((err) => {
          setSaveStatus('Control Revoked');
          setClassroomNotice(err.message);
          loadAuthoritativeState();
        });
    }
  }

  async function handleClearBoard(boardId: string) {
    try {
      const res = await apiFetch(`/api/v1/sessions/${bookingId}/boards/${boardId}/clear`, { method: 'POST' });
      setBoards((prev) => prev.map((b) => (b.id === boardId ? res.board : b)));
    } catch (err: any) {
      setClassroomNotice(err.message);
    }
  }

  async function handleUndoClearBoard(boardId: string) {
    try {
      const res = await apiFetch(`/api/v1/sessions/${bookingId}/boards/${boardId}/undo-clear`, { method: 'POST' });
      setBoards((prev) => prev.map((b) => (b.id === boardId ? res.board : b)));
    } catch (err: any) {
      setClassroomNotice(err.message);
    }
  }

  async function handleSaveSnapshot(boardId: string, currentStrokes: WhiteboardStroke[], snapshotName?: string) {
    const res = await apiFetch(`/api/v1/sessions/${bookingId}/boards/${boardId}/snapshot`, {
      method: 'POST',
      json: { strokes: currentStrokes, snapshotName },
    });
    setClassroomNotice(`Saved "${res.snapshotName || `Snapshot v${res.version}`}" to Lesson Recap.`);
  }

  // Presentation Upload (PDF, Images, PPT/PPTX, Word DOC/DOCX, Excel XLS/XLSX/CSV) & Live Website Sharing
  function inferMaterialMime(file: File): string {
    if (file.type) return file.type;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.pptx')) return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    if (lower.endsWith('.ppt')) return 'application/vnd.ms-powerpoint';
    if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (lower.endsWith('.doc')) return 'application/msword';
    if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
    if (lower.endsWith('.csv')) return 'text/csv';
    if (lower.endsWith('.pdf')) return 'application/pdf';
    return 'application/octet-stream';
  }

  async function handleUploadMaterial(file: File | null) {
    if (!file) return;
    const mimeType = inferMaterialMime(file);
    const allowed = [
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/webp',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/csv',
    ];
    if (!allowed.includes(mimeType)) {
      setClassroomNotice('Supported presentation files: PPT/PPTX, Word DOC/DOCX, Excel XLS/XLSX/CSV, PDF, and PNG/JPEG/WEBP images.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setClassroomNotice('File must be 15 MB or smaller.');
      return;
    }
    setUploadingMaterial(true);
    try {
      const b64 = await fileToBase64(file);
      const res = await apiFetch(`/api/v1/sessions/${bookingId}/materials`, {
        method: 'POST',
        json: {
          title: materialTitle.trim() || file.name,
          fileName: file.name,
          mimeType,
          contentBase64: b64,
          pageCount: mimeType === 'application/pdf' ? Math.max(1, materialPages) : 1,
          sharedForRecap: shareMaterialForRecap,
        },
      });
      setMaterials((prev) => [res.material, ...prev.filter((m) => m.id !== res.material.id)]);
      setActivePresentationId(res.material.id);
      setPresenterPage(1);
      setLocalPage(1);
      setFollowingPresenter(true);
      setActiveMaterialMode('PRESENTATION');
      setWhiteboardFloatMode((prev) => (prev === 'docked' ? 'minimized' : prev));
      setMaterialTitle('');
      setClassroomNotice(`Presented "${res.material.title}" (${res.material.materialKind}) privately in-app.`);
    } catch (err: any) {
      setClassroomNotice(err.message);
    } finally {
      setUploadingMaterial(false);
    }
  }

  async function handleDeleteMaterial(materialId: string) {
    try {
      await apiFetch(`/api/v1/sessions/${bookingId}/materials/${materialId}`, { method: 'DELETE' });
      setMaterials((prev) => prev.filter((m) => m.id !== materialId));
      setActivePresentationId((prev) => (prev === materialId ? null : prev));
    } catch (err: any) {
      setClassroomNotice(err.message);
    }
  }

  async function handleShareWebsite(e: React.FormEvent) {
    e.preventDefault();
    const rawUrl = websiteUrl.trim();
    if (!rawUrl) return;
    const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    setUploadingMaterial(true);
    try {
      const res = await apiFetch(`/api/v1/sessions/${bookingId}/materials/website`, {
        method: 'POST',
        json: {
          title: websiteTitle.trim() || normalizedUrl.replace(/^https?:\/\//i, '').slice(0, 60),
          url: normalizedUrl,
          sharedForRecap: shareMaterialForRecap,
        },
      });
      setMaterials((prev) => [res.material, ...prev.filter((m) => m.id !== res.material.id)]);
      setActivePresentationId(res.material.id);
      setPresenterPage(1);
      setLocalPage(1);
      setFollowingPresenter(true);
      setActiveMaterialMode('PRESENTATION');
      setWhiteboardFloatMode((prev) => (prev === 'docked' ? 'minimized' : prev));
      setWebsiteTitle('');
      setWebsiteUrl('');
      setClassroomNotice(`Presenting live website "${res.material.title}" inside classroom.`);
    } catch (err: any) {
      setClassroomNotice(err.message);
    } finally {
      setUploadingMaterial(false);
    }
  }

  async function handleDownloadPrivateMaterial(materialId: string, fileName: string) {
    try {
      const meta = await apiFetch(`/api/v1/sessions/${bookingId}/materials/${materialId}/url`);
      if (meta.isWebsite) {
        window.open(meta.url, '_blank', 'noopener,noreferrer');
        return;
      }
      const fullUrl = meta.url.startsWith('http') ? meta.url : `${API_BASE_URL}${meta.url}`;
      const resp = await fetch(fullUrl, { credentials: 'include' });
      if (!resp.ok) return;
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      // ignore
    }
  }

  async function syncPresentationState(nextMode: ClassroomMaterialMode, nextPresId?: string | null, nextPage?: number) {
    setActiveMaterialMode(nextMode);
    if (nextPresId !== undefined) setActivePresentationId(nextPresId);
    if (nextPage !== undefined) {
      setLocalPage(nextPage);
      if (isTeacher || followingPresenter) {
        setPresenterPage(nextPage);
      }
    }
    if (isTeacher || nextMode !== 'PRESENTATION') {
      await apiFetch(`/api/v1/sessions/${bookingId}/presentation-state`, {
        method: 'POST',
        json: {
          activeMaterialMode: nextMode,
          ...(nextPresId !== undefined ? { activePresentationId: nextPresId } : {}),
          ...(nextPage !== undefined && isTeacher ? { activePresentationPage: nextPage } : {}),
        },
      }).catch(() => {});
    }
  }

  // Raise Hand, Q&A, Chat, Assign Homework, Private Notes, Leave / End Lesson
  async function toggleRaiseHand() {
    const raised = handRaisedUserId !== currentUserId;
    const res = await apiFetch(`/api/v1/sessions/${bookingId}/raise-hand`, {
      method: 'POST',
      json: { raised },
    });
    setHandRaisedUserId(res.handRaisedUserId);
  }

  // Real-Time Browser Voice-to-Text (SpeechRecognition) -> Persists Spoken Conversation to Session Transcript
  useEffect(() => {
    if (!joined || !voiceToTextEnabled || !micOn || endedNotice) {
      if (speechRecRef.current) {
        try {
          speechRecRef.current.onend = null;
          speechRecRef.current.stop();
        } catch {
          // ignore
        }
        speechRecRef.current = null;
      }
      return;
    }

    if (typeof window === 'undefined') return;
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;

    if (sessionJoinedAtRef.current === 0) {
      sessionJoinedAtRef.current = Date.now();
    }

    let active = true;
    const recognition = new SpeechRec();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = navigator.language || 'en-US';
    speechRecRef.current = recognition;

    let utteranceStartMs = Date.now();

    recognition.onspeechstart = () => {
      utteranceStartMs = Date.now();
    };

    recognition.onresult = (event: any) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = String(res[0]?.transcript ?? '').trim();
        if (!transcript) continue;
        if (res.isFinal) {
          const baseStart = recordingStartedAtRef.current > 0 ? recordingStartedAtRef.current : sessionJoinedAtRef.current;
          const nowMs = Date.now();
          const startSec = Math.max(0, Math.floor((utteranceStartMs - baseStart) / 1000));
          const endSec = Math.max(startSec + 1, Math.ceil((nowMs - baseStart) / 1000));
          utteranceStartMs = nowMs;

          setLiveCaptionText(`${selfName}: ${transcript}`);
          apiFetch(`/api/v1/sessions/${bookingId}/transcript`, {
            method: 'POST',
            json: { text: transcript, startSec, endSec },
          })
            .then(() => setTranscriptCount((c) => c + 1))
            .catch(() => {});
        } else {
          interim = transcript;
        }
      }
      if (interim) {
        setLiveCaptionText(`${selfName} (speaking): ${interim}`);
      }
    };

    recognition.onerror = (ev: any) => {
      if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
        active = false;
      }
    };

    recognition.onend = () => {
      if (!active) return;
      // Auto-restart continuous recognition cleanly after natural silence pauses
      window.setTimeout(() => {
        if (!active || speechRecRef.current !== recognition) return;
        try {
          recognition.start();
        } catch {
          // ignore if already started
        }
      }, 400);
    };

    try {
      recognition.start();
    } catch {
      // ignore
    }

    return () => {
      active = false;
      recognition.onend = null;
      try {
        recognition.stop();
      } catch {
        // ignore
      }
      if (speechRecRef.current === recognition) {
        speechRecRef.current = null;
      }
    };
  }, [bookingId, endedNotice, joined, micOn, selfName, voiceToTextEnabled]);

  // Full-Classroom Screen Recording + Dynamic Call Audio Mixer (captures Whiteboard, Slides, Screen Shares, Video & Both Voices -> S3)
  useEffect(() => {
    if (!localRecordingActive) return;
    const id = window.setInterval(() => {
      if (recordingStartedAtRef.current > 0) {
        setRecordingElapsedSec(Math.floor((Date.now() - recordingStartedAtRef.current) / 1000));
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [localRecordingActive]);

  const stopRecordingResources = useCallback(() => {
    if (recordingCanvasRafRef.current !== null) {
      window.clearInterval(recordingCanvasRafRef.current);
      recordingCanvasRafRef.current = null;
    }
    recordingDisplayStreamRef.current?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    recordingDisplayStreamRef.current = null;
    recordingAudioCtxRef.current?.close().catch(() => {});
    recordingAudioCtxRef.current = null;
    recordingAudioDestRef.current = null;
    connectedAudioTrackIdsRef.current.clear();
  }, []);

  const stopAndUploadRecording = useCallback(async (): Promise<boolean> => {
    const rec = recorderRef.current;
    if (!rec || rec.state === 'inactive') {
      stopRecordingResources();
      setLocalRecordingActive(false);
      setRecordingCaptureMode(null);
      return false;
    }

    const durationSec = Math.max(1, Math.round((Date.now() - recordingStartedAtRef.current) / 1000));
    const mimeType = recordingMimeRef.current || 'video/webm';

    const blob = await new Promise<Blob | null>((resolve) => {
      rec.onstop = () => {
        const chunks = recordingChunksRef.current;
        resolve(chunks.length > 0 ? new Blob(chunks, { type: mimeType }) : null);
      };
      try {
        rec.stop();
      } catch {
        resolve(null);
      }
    });

    recorderRef.current = null;
    stopRecordingResources();
    setLocalRecordingActive(false);
    setRecordingCaptureMode(null);

    if (!blob || blob.size === 0) return false;

    setUploadingRecording(true);
    try {
      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
      const fileName = `class-screen-${bookingId.slice(0, 8)}-${Date.now()}.${ext}`;
      const init = await apiFetch<{
        directToS3: boolean;
        uploadUrl: string;
        storageKey: string | null;
        headers: Record<string, string>;
        mimeType: string;
      }>(`/api/v1/sessions/${bookingId}/recording/upload-url`, {
        method: 'POST',
        json: { fileName, mimeType },
      });

      if (init.directToS3 && init.storageKey) {
        const putRes = await fetch(init.uploadUrl, {
          method: 'PUT',
          headers: init.headers,
          body: blob,
        });
        if (!putRes.ok) throw new Error(`S3 recording upload failed (${putRes.status})`);
        await apiFetch(`/api/v1/sessions/${bookingId}/recording/complete`, {
          method: 'POST',
          json: {
            storageKey: init.storageKey,
            mimeType: init.mimeType,
            sizeBytes: blob.size,
            durationSec,
          },
        });
      } else {
        const token = getStoredToken();
        const url = `${API_BASE_URL}${init.uploadUrl}&durationSec=${durationSec}`;
        const upRes = await fetch(url, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': init.mimeType,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: blob,
        });
        if (!upRes.ok) throw new Error(`Recording upload failed (${upRes.status})`);
      }

      setRecordingStatus('READY');
      setClassroomNotice('Full class recording saved privately to S3 and ready in Lesson Recap!');
      return true;
    } catch (err: any) {
      setClassroomNotice(`Recording upload issue: ${err.message}`);
      return false;
    } finally {
      setUploadingRecording(false);
    }
  }, [bookingId, stopRecordingResources]);

  const startClassroomRecording = useCallback(
    async (preferredMode: 'SCREEN' | 'COMPOSITE' = 'SCREEN') => {
      if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') return;
      if (recordingStatus === 'DECLINED') return;

      // If switching from composite fallback to full screen, save/stop previous cleanly
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        if (preferredMode === 'SCREEN' && recordingCaptureMode === 'COMPOSITE') {
          await stopAndUploadRecording();
        } else {
          return;
        }
      }

      try {
        const tracks: MediaStreamTrack[] = [];
        let displayStream: MediaStream | null = null;
        let actualMode: 'SCREEN' | 'COMPOSITE' = 'COMPOSITE';

        // 1. Primary: Full Classroom Screen / Tab Capture (captures Whiteboard, PPT/Word/Excel, Websites, Screen Shares & Video Tiles)
        if (preferredMode === 'SCREEN' && navigator.mediaDevices?.getDisplayMedia) {
          try {
            displayStream = await navigator.mediaDevices.getDisplayMedia({
              video: {
                displaySurface: 'browser',
                width: { ideal: 1920 },
                height: { ideal: 1080 },
                frameRate: { ideal: 24 },
              } as MediaTrackConstraints,
              audio: true,
              preferCurrentTab: true,
              selfBrowserSurface: 'include',
              systemAudio: 'include',
            } as DisplayMediaStreamOptions);
            recordingDisplayStreamRef.current = displayStream;
            const dVideo = displayStream.getVideoTracks()[0];
            if (dVideo) {
              tracks.push(dVideo);
              actualMode = 'SCREEN';
              dVideo.onended = () => {
                // If user clicks browser "Stop sharing", persist everything captured so far to S3!
                stopAndUploadRecording();
              };
            }
          } catch {
            // Teacher dismissed screen picker or browser restricted it -> fall back to smart classroom composite canvas
            setClassroomNotice(
              'Screen picker was skipped — recording Classroom Stage (Whiteboard + Screen Share + Video + Call Audio). Click "Record Full Screen" anytime for full tab capture.'
            );
          }
        }

        // 2. Fallback: Live 1280x720 Classroom Stage Composite Canvas (Screen Share + Live Whiteboard + Teacher & Student Video Tiles)
        if (actualMode === 'COMPOSITE') {
          const canvas = document.createElement('canvas');
          canvas.width = 1280;
          canvas.height = 720;
          const cctx = canvas.getContext('2d');

          const drawCompositeFrame = () => {
            if (!cctx) return;
            cctx.fillStyle = '#141619';
            cctx.fillRect(0, 0, 1280, 720);

            // Header bar
            cctx.fillStyle = '#202124';
            cctx.fillRect(0, 0, 1280, 44);
            cctx.fillStyle = '#ffffff';
            cctx.font = 'bold 16px sans-serif';
            cctx.fillText(`VALK Classroom — ${joinData?.subject ?? 'Live Class'}`, 20, 28);

            // Main Stage Area (left 980 x 652)
            const stageX = 16;
            const stageY = 56;
            const stageW = 980;
            const stageH = 648;
            const stageVid = screenStageVideoRef.current;
            const hasLiveScreenStage =
              (activeMaterialModeRef.current === 'SCREEN_SHARE' || screenSharingLocalRef.current) &&
              stageVid &&
              stageVid.readyState >= 2 &&
              stageVid.videoWidth > 0;

            if (hasLiveScreenStage && stageVid) {
              cctx.fillStyle = '#000000';
              cctx.fillRect(stageX, stageY, stageW, stageH);
              const aspect = stageVid.videoWidth / stageVid.videoHeight;
              let dw = stageW;
              let dh = dw / aspect;
              if (dh > stageH) {
                dh = stageH;
                dw = dh * aspect;
              }
              cctx.drawImage(stageVid, stageX + (stageW - dw) / 2, stageY + (stageH - dh) / 2, dw, dh);
            } else {
              // Render active Whiteboard strokes cleanly onto the recording stage
              cctx.fillStyle = '#ffffff';
              cctx.fillRect(stageX, stageY, stageW, stageH);
              const board =
                boardsRef.current.find((b) => b.id === activeBoardIdRef.current) ?? boardsRef.current[0];
              if (board) {
                cctx.fillStyle = '#5f6368';
                cctx.font = 'bold 14px sans-serif';
                cctx.fillText(`Whiteboard: ${board.name}`, stageX + 16, stageY + 26);
                for (const stroke of board.strokes ?? []) {
                  const pts = stroke.points ?? [];
                  if (pts.length === 0) continue;
                  cctx.save();
                  cctx.strokeStyle = stroke.tool === 'eraser' ? '#ffffff' : stroke.color || '#1a73e8';
                  cctx.lineWidth = Math.max(2, stroke.width || 3);
                  cctx.lineCap = 'round';
                  cctx.lineJoin = 'round';
                  cctx.globalAlpha = stroke.tool === 'highlighter' ? 0.35 : 1;
                  if (stroke.tool === 'text' && stroke.text) {
                    cctx.fillStyle = stroke.color || '#202124';
                    cctx.font = `${Math.max(14, (stroke.width || 3) * 5)}px sans-serif`;
                    cctx.fillText(stroke.text, stageX + pts[0].x * stageW, stageY + pts[0].y * stageH);
                  } else if (pts.length >= 2) {
                    cctx.beginPath();
                    cctx.moveTo(stageX + pts[0].x * stageW, stageY + pts[0].y * stageH);
                    for (let i = 1; i < pts.length; i++) {
                      cctx.lineTo(stageX + pts[i].x * stageW, stageY + pts[i].y * stageH);
                    }
                    cctx.stroke();
                  }
                  cctx.restore();
                }
              }
            }

            // Right Sidebar: Remote & Local Video Tiles
            const drawTile = (vid: HTMLVideoElement | null, label: string, y: number) => {
              const tx = 1012;
              const tw = 252;
              const th = 220;
              cctx.fillStyle = '#2d2e30';
              cctx.fillRect(tx, y, tw, th);
              if (vid && vid.readyState >= 2 && vid.videoWidth > 0) {
                cctx.drawImage(vid, tx, y, tw, th);
              } else {
                cctx.fillStyle = '#9aa0a6';
                cctx.font = '14px sans-serif';
                cctx.fillText(label, tx + 20, y + th / 2);
              }
              cctx.fillStyle = 'rgba(0,0,0,0.65)';
              cctx.fillRect(tx, y + th - 28, tw, 28);
              cctx.fillStyle = '#ffffff';
              cctx.font = 'bold 12px sans-serif';
              cctx.fillText(label, tx + 10, y + th - 10);
            };
            drawTile(remoteVideoRef.current, remoteName, 56);
            drawTile(localVideoRef.current, `${selfName} (You)`, 292);
          };

          drawCompositeFrame();
          recordingCanvasRafRef.current = window.setInterval(drawCompositeFrame, Math.round(1000 / 15));
          const canvasStream = canvas.captureStream(15);
          const cvTrack = canvasStream.getVideoTracks()[0];
          if (cvTrack) tracks.push(cvTrack);
        }

        // 3. Dynamic Audio Mixer: Teacher Mic + Student Remote Audio (live & future joins!) + Display/Tab Audio
        try {
          const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
          if (AudioCtx) {
            const audioCtx = new AudioCtx();
            const dest = audioCtx.createMediaStreamDestination();
            recordingAudioCtxRef.current = audioCtx;
            recordingAudioDestRef.current = dest;
            connectedAudioTrackIdsRef.current.clear();

            const connectAudioTracks = (stream: MediaStream | null) => {
              if (!stream) return;
              stream.getAudioTracks().forEach((t) => {
                if (t.readyState === 'live' && !connectedAudioTrackIdsRef.current.has(t.id)) {
                  try {
                    audioCtx.createMediaStreamSource(new MediaStream([t])).connect(dest);
                    connectedAudioTrackIdsRef.current.add(t.id);
                  } catch {
                    // ignore
                  }
                }
              });
            };

            connectAudioTracks(localStreamRef.current);
            connectAudioTracks(remoteStreamRef.current);
            connectAudioTracks(displayStream);

            dest.stream.getAudioTracks().forEach((t) => tracks.push(t));
          }
        } catch {
          const fallbackAudio =
            displayStream?.getAudioTracks()[0] ?? localStreamRef.current?.getAudioTracks()[0];
          if (fallbackAudio) tracks.push(fallbackAudio);
        }

        if (tracks.length === 0) return;

        const combined = new MediaStream(tracks);
        const preferredMimes = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
        const chosenMime = preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
        const recorder = chosenMime
          ? new MediaRecorder(combined, { mimeType: chosenMime, videoBitsPerSecond: 2_500_000 })
          : new MediaRecorder(combined);

        recordingChunksRef.current = [];
        recordingMimeRef.current = (chosenMime || recorder.mimeType || 'video/webm').split(';')[0];
        recordingStartedAtRef.current = Date.now();
        setRecordingElapsedSec(0);

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            recordingChunksRef.current.push(ev.data);
          }
        };

        recorder.start(2000);
        recorderRef.current = recorder;
        setRecordingCaptureMode(actualMode);
        setLocalRecordingActive(true);
        setRecordingStatus('RECORDING');

        await apiFetch(`/api/v1/sessions/${bookingId}/recording/start`, { method: 'POST' }).catch(() => {});
      } catch (err: any) {
        stopRecordingResources();
        setClassroomNotice(`Could not start recording: ${err?.message ?? 'Browser permission required'}`);
      }
    },
    [bookingId, joinData?.subject, recordingCaptureMode, recordingStatus, remoteName, selfName, stopAndUploadRecording, stopRecordingResources]
  );

  async function submitConsent(granted: boolean) {
    if (!granted && localRecordingActive) {
      // Stop local recording without uploading if recording consent is declined/revoked
      try {
        recorderRef.current?.stop();
      } catch {
        // ignore
      }
      recorderRef.current = null;
      recordingChunksRef.current = [];
      stopRecordingResources();
      setLocalRecordingActive(false);
      setRecordingCaptureMode(null);
    }
    const res = await apiFetch(`/api/v1/sessions/${bookingId}/consent`, {
      method: 'POST',
      json: { granted, reason: granted ? 'Participant consented in live classroom' : 'Participant declined/revoked recording' },
    });
    setRecordingStatus(res.recordingStatus);
    if (granted && isTeacher && !localRecordingActive) {
      startClassroomRecording('SCREEN');
    }
  }

  async function askQuestion(e: React.FormEvent) {
    e.preventDefault();
    if (!newQuestion.trim()) return;
    await apiFetch(`/api/v1/sessions/${bookingId}/qa`, {
      method: 'POST',
      json: { questionText: newQuestion.trim() },
    });
    setNewQuestion('');
    const r = await apiFetch(`/api/v1/sessions/${bookingId}/qa`);
    setQaItems(r.items);
  }

  async function answerQuestion(qaId: string) {
    const ans = answerDrafts[qaId];
    if (!ans?.trim()) return;
    await apiFetch(`/api/v1/sessions/${bookingId}/qa/${qaId}`, {
      method: 'PATCH',
      json: { answerText: ans.trim(), isResolved: true },
    });
    const r = await apiFetch(`/api/v1/sessions/${bookingId}/qa`);
    setQaItems(r.items);
  }

  async function sendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!newChat.trim()) return;
    const res = await apiFetch(`/api/v1/sessions/${bookingId}/chat`, {
      method: 'POST',
      json: { messageText: newChat.trim() },
    });
    setChatMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
    setNewChat('');
  }

  async function assignHomeworkFromClass(e: React.FormEvent) {
    e.preventDefault();
    if (!hwForm.title.trim() || !hwForm.instructions.trim()) return;
    try {
      await apiFetch('/api/v1/assignments', {
        method: 'POST',
        json: {
          bookingId,
          whiteboardId: hwForm.linkActiveBoard && activeBoardId ? activeBoardId : undefined,
          learnerId: joinData.learnerId,
          title: hwForm.title.trim(),
          instructions: hwForm.instructions.trim(),
          dueAtUtc: new Date(hwForm.dueAtLocal).toISOString(),
          allowResubmission: hwForm.allowResubmission,
        },
      });
      setHwForm({ ...hwForm, title: '', instructions: '' });
      setClassroomNotice('Homework assigned! The student and linked guardian have been notified.');
      await loadAuthoritativeState();
    } catch (err: any) {
      setClassroomNotice(err.message);
    }
  }

  async function savePrivateClassroomNote(e: React.FormEvent) {
    e.preventDefault();
    if (!noteTitle.trim()) return;
    await apiFetch(`/api/v1/sessions/${bookingId}/notes`, {
      method: 'POST',
      json: {
        noteType: 'TYPED',
        title: noteTitle.trim(),
        contentText: noteText.trim(),
      },
    });
    setNoteTitle('');
    setNoteText('');
    await loadPrivateNotes();
  }

  async function handleLeaveLesson() {
    if (isTeacher && localRecordingActive) {
      await stopAndUploadRecording();
    }
    wsRef.current?.close();
    pcRef.current?.close();
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    router.push(isTeacher ? '/teacher' : '/student');
  }

  async function handleEndLessonForEveryone() {
    setConfirmEndAll(false);
    if (localRecordingActive) {
      await stopAndUploadRecording();
    }
    await apiFetch(`/api/v1/sessions/${bookingId}/end-for-everyone`, { method: 'POST' });
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    setEndedNotice(
      'You ended this lesson for everyone. The session recording (saved to S3), whiteboards, materials, and homework are ready in Lesson Recap.'
    );
  }

  if (error) {
    const isEndedErr = error.toLowerCase().includes('ended');
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 space-y-4">
        <M3Alert tone="error">{error}</M3Alert>
        <div className="flex flex-wrap gap-2">
          {isEndedErr && (
            <M3Button
              type="button"
              tone="green"
              onClick={async () => {
                try {
                  await apiFetch(`/api/v1/sessions/${bookingId}/reopen`, { method: 'POST', json: {} });
                  window.location.reload();
                } catch (err: any) {
                  setError(err.message);
                }
              }}
            >
              Reopen Session (Teacher / Staff)
            </M3Button>
          )}
          <Link href={`/replay/${bookingId}`} className="px-4 py-2 rounded-full bg-m3-primary text-white text-sm font-semibold">
            Open Lesson Recap
          </Link>
          <Link href="/teacher" className="px-4 py-2 rounded-full border border-m3-outline-variant bg-white text-sm font-semibold">
            Return to Classes
          </Link>
        </div>
      </div>
    );
  }

  if (!joinData) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-10">
        <M3LoadingCards count={2} />
      </div>
    );
  }

  if (endedNotice) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-14 space-y-5">
        <M3Card variant="elevated" accent="green" className="p-7 text-center space-y-4">
          <h1 className="text-2xl font-bold text-m3-on-surface">Lesson Ended</h1>
          <p className="text-sm text-m3-on-surface-variant">{endedNotice}</p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Link
              href={`/replay/${bookingId}`}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-m3-primary text-white text-sm font-semibold hover:bg-m3-primary-hover shadow-m3-1"
            >
              <PlayCircle className="w-4 h-4" aria-hidden="true" />
              Open Lesson Recap
            </Link>
            <Link
              href={isTeacher ? '/teacher' : '/student'}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full border border-m3-outline-variant bg-white text-sm font-semibold"
            >
              Back to Dashboard
            </Link>
          </div>
        </M3Card>
      </div>
    );
  }

  // PRE-JOIN AUDIO & VIDEO CHECK LOBBY
  if (!joined) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-8 space-y-5">
        <M3Card variant="elevated" accent="google" className="p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <M3Chip tone="blue">Pre-Join Audio &amp; Video Check</M3Chip>
              <h1 className="mt-2 text-2xl font-bold text-m3-on-surface">
                {joinData.subject} — 1-on-1 Live Classroom
              </h1>
              <p className="text-sm text-m3-on-surface-variant mt-1">
                Joining as <strong>{selfName}</strong> ({joinData.participantRole}) with <strong>{remoteName}</strong>
              </p>
            </div>
            <Link
              href={isTeacher ? '/teacher' : '/student'}
              className="text-xs font-semibold text-m3-on-surface-variant hover:text-m3-primary"
            >
              Cancel &amp; Return
            </Link>
          </div>

          {joinData.sessionExpectationNotes && (
            <div className="rounded-m3-lg bg-m3-primary-container-soft/75 border border-m3-primary-container p-4 space-y-1">
              <div className="text-xs font-bold uppercase tracking-wide text-m3-on-primary-container">
                {isTeacher ? 'Student Session Expectations (Prep Notes)' : 'Your Session Expectations'}
              </div>
              <p className="text-sm text-m3-on-surface whitespace-pre-wrap leading-relaxed">
                {joinData.sessionExpectationNotes}
              </p>
            </div>
          )}

          {mediaError && (
            <M3Alert tone="warning">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{mediaError}</span>
                <M3Button type="button" size="sm" tone="blue" onClick={() => startLocalMedia()}>
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Retry Check
                </M3Button>
              </div>
            </M3Alert>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
            <div className="md:col-span-6 flex flex-col items-center gap-3">
              <div className="relative w-64 h-64 rounded-3xl bg-[#202124] border border-m3-outline-variant overflow-hidden flex items-center justify-center shadow-m3-2">
                <video
                  ref={lobbyVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`w-full h-full object-cover -scale-x-100 ${mediaReady && camOn ? 'block' : 'hidden'}`}
                />
                {(!mediaReady || !camOn) && (
                  <div className="flex flex-col items-center text-white text-center p-4">
                    <span className="h-16 w-16 rounded-full bg-m3-brand-blue/30 text-white flex items-center justify-center text-xl font-bold mb-2">
                      {initials(selfName)}
                    </span>
                    <span className="text-xs text-neutral-300">{camOn ? 'Waiting for camera...' : 'Camera is Off'}</span>
                  </div>
                )}
                <span className="absolute bottom-3 left-3 px-2.5 py-0.5 rounded-full bg-black/70 text-white text-[11px] font-semibold">
                  {selfName} · {micOn ? 'Mic On' : 'Muted'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <M3Button type="button" size="sm" tone={micOn ? 'neutral' : 'red'} onClick={toggleMic}>
                  {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                  {micOn ? 'Mic On' : 'Muted'}
                </M3Button>
                <M3Button type="button" size="sm" tone={camOn ? 'neutral' : 'red'} onClick={toggleCamera}>
                  {camOn ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
                  {camOn ? 'Camera On' : 'Camera Off'}
                </M3Button>
              </div>
            </div>

            <div className="md:col-span-6 space-y-4 text-sm">
              <div className="space-y-2.5">
                <label className="block text-xs">
                  <span className="font-semibold text-m3-on-surface">Camera</span>
                  <select
                    value={selectedVideoId}
                    onChange={(e) => {
                      setSelectedVideoId(e.target.value);
                      startLocalMedia(e.target.value, selectedAudioId || undefined);
                    }}
                    className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2 text-xs"
                  >
                    {videoDevices.length === 0 ? (
                      <option value="">Default camera</option>
                    ) : (
                      videoDevices.map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>
                      ))
                    )}
                  </select>
                </label>

                <label className="block text-xs">
                  <span className="font-semibold text-m3-on-surface">Microphone</span>
                  <select
                    value={selectedAudioId}
                    onChange={(e) => {
                      setSelectedAudioId(e.target.value);
                      startLocalMedia(selectedVideoId || undefined, e.target.value);
                    }}
                    className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2 text-xs"
                  >
                    {audioDevices.length === 0 ? (
                      <option value="">Default microphone</option>
                    ) : (
                      audioDevices.map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>
                      ))
                    )}
                  </select>
                </label>

                <label className="block text-xs">
                  <span className="font-semibold text-m3-on-surface">Audio Output (Speaker)</span>
                  <select
                    value={selectedSpeakerId}
                    onChange={(e) => handleSelectSpeaker(e.target.value)}
                    className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-2 text-xs"
                  >
                    {audioOutputDevices.length === 0 ? (
                      <option value="">System default speaker</option>
                    ) : (
                      audioOutputDevices.map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId}>{d.label || `Speaker ${i + 1}`}</option>
                      ))
                    )}
                  </select>
                </label>
              </div>

              <div className="rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/70 p-3.5 text-xs text-m3-on-surface-variant space-y-1">
                <div className="font-bold text-m3-on-surface">Ready inside this classroom:</div>
                <div>• {boards.length || 1} saved whiteboard(s) with real-time sync &amp; handover</div>
                <div>• In-app PPT, Word, Excel, PDF &amp; live website presenter + screen sharing</div>
                <div>• Live Q&amp;A, chat{!isTeacher ? ', and strictly private personal notes' : ', and instant homework assignment'}</div>
              </div>

              {isTeacher && (
                <label className="flex items-start gap-2.5 p-3.5 rounded-m3-lg bg-m3-primary-container-soft/60 border border-m3-primary-container text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recordFullScreenOnJoin}
                    onChange={(e) => setRecordFullScreenOnJoin(e.target.checked)}
                    className="mt-0.5 accent-m3-primary"
                  />
                  <div>
                    <div className="font-bold text-m3-on-surface">
                      Record Full Classroom Screen + Call Audio (Recommended)
                    </div>
                    <p className="text-[11px] text-m3-on-surface-variant mt-0.5 leading-relaxed">
                      Prompts once to capture this classroom tab (or your entire screen) so students get the full whiteboard, slides, screen shares, and both voices saved privately to S3 for homework &amp; exam recap.
                    </p>
                  </div>
                </label>
              )}

              <M3Button
                type="button"
                tone="blue"
                fullWidth
                onClick={async () => {
                  setJoined(true);
                  if (isTeacher && recordFullScreenOnJoin && recordingStatus !== 'DECLINED') {
                    await startClassroomRecording('SCREEN');
                  }
                }}
              >
                {isTeacher && recordFullScreenOnJoin ? 'Join Live Lesson & Record Full Screen' : 'Join Live Lesson'}
              </M3Button>
            </div>
          </div>
        </M3Card>
      </div>
    );
  }

  const activeMaterial = materials.find((m) => m.id === activePresentationId) ?? materials[0] ?? null;
  const maxPages = activeMaterial?.pageCount ?? 1;

  // MAIN TEACHING WORKSPACE (Whiteboards | Presentation | Screen Share)
  const teachingWorkspace = (
    <div className="space-y-3">
      {/* Pinned Compact Square Video Strip + Workspace Switcher + Essential Call Controls */}
      <M3Card variant="elevated" className="bg-[#202124] border-none text-white p-3 sm:p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Two Compact Square Video Tiles (Remote Prioritized + Smaller Self-View) */}
          <div className="flex items-center gap-2.5">
            {/* Prioritized Remote Square Tile */}
            <div className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-2xl bg-[#2D2E30] border-2 border-m3-brand-blue/60 overflow-hidden flex items-center justify-center shrink-0">
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className={`w-full h-full object-cover ${remoteConnected && remoteCamOn ? 'block' : 'hidden'}`}
              />
              {(!remoteConnected || !remoteCamOn) && (
                <div className="flex flex-col items-center justify-center text-center px-1">
                  <span className="h-10 w-10 rounded-full bg-m3-brand-blue/30 text-white flex items-center justify-center font-bold text-sm">
                    {initials(remoteName)}
                  </span>
                  <span className="text-[10px] text-neutral-300 mt-1">
                    {remoteConnected ? 'Camera off' : 'Waiting...'}
                  </span>
                </div>
              )}
              {handRaisedUserId && handRaisedUserId !== currentUserId && (
                <span
                  title="Hand raised"
                  className="absolute top-1.5 right-1.5 h-6 w-6 rounded-full bg-m3-brand-yellow text-[#202124] flex items-center justify-center shadow"
                >
                  <Hand className="w-3.5 h-3.5" />
                </span>
              )}
              <div className="absolute bottom-1 inset-x-1 px-1.5 py-0.5 rounded-md bg-black/70 text-[10px] font-semibold flex items-center justify-between gap-1 truncate">
                <span className="truncate">{remoteName}</span>
                {!remoteMicOn && <MicOff className="w-3 h-3 text-red-400 shrink-0" />}
              </div>
            </div>

            {/* Smaller Self-View Square Tile */}
            <div className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-[#2D2E30] border border-white/15 overflow-hidden flex items-center justify-center shrink-0">
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className={`w-full h-full object-cover -scale-x-100 ${mediaReady && camOn ? 'block' : 'hidden'}`}
              />
              {(!mediaReady || !camOn) && (
                <div className="flex flex-col items-center justify-center text-center px-1">
                  <span className="h-8 w-8 rounded-full bg-m3-brand-green/30 text-white flex items-center justify-center font-bold text-xs">
                    {initials(selfName)}
                  </span>
                  <span className="text-[9px] text-neutral-300 mt-0.5">Cam off</span>
                </div>
              )}
              {handRaisedUserId === currentUserId && (
                <span className="absolute top-1 right-1 h-5 w-5 rounded-full bg-m3-brand-yellow text-[#202124] flex items-center justify-center">
                  <Hand className="w-3 h-3" />
                </span>
              )}
              <div className="absolute bottom-1 inset-x-1 px-1.5 py-0.5 rounded-md bg-black/70 text-[10px] font-semibold flex items-center justify-between gap-1">
                <span className="truncate">You</span>
                {!micOn && <MicOff className="w-3 h-3 text-red-400 shrink-0" />}
              </div>
            </div>
          </div>

          {/* Active Material Switcher */}
          <div className="flex flex-wrap items-center gap-1.5 bg-[#303134] p-1 rounded-full">
            {(
              [
                ['WHITEBOARD', 'Whiteboards', BookOpen],
                ['PRESENTATION', `Docs, Slides & Web (${materials.length})`, Presentation],
                ['SCREEN_SHARE', screenSharePresenterUserId ? 'Screen Share (Live)' : 'Screen Share', MonitorUp],
              ] as const
            ).map(([mode, label, Icon]) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  syncPresentationState(mode);
                  if (mode === 'WHITEBOARD') {
                    setWhiteboardFloatMode('docked');
                  } else if (whiteboardFloatMode === 'docked') {
                    setWhiteboardFloatMode('minimized');
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                  activeMaterialMode === mode
                    ? 'bg-m3-brand-blue text-white shadow'
                    : 'text-neutral-200 hover:bg-white/10'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {/* Essential Call Controls (Always Reachable in Portrait & Landscape) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <M3Button type="button" size="sm" tone={micOn ? 'neutral' : 'red'} onClick={toggleMic} aria-label="Toggle microphone">
              {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
              <span className="hidden sm:inline">{micOn ? 'Mute' : 'Unmute'}</span>
            </M3Button>
            <M3Button type="button" size="sm" tone={camOn ? 'neutral' : 'red'} onClick={toggleCamera} aria-label="Toggle camera">
              {camOn ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
              <span className="hidden sm:inline">{camOn ? 'Cam' : 'Cam Off'}</span>
            </M3Button>
            <M3Button
              type="button"
              size="sm"
              tone={screenSharingLocal ? 'blue' : 'neutral'}
              onClick={screenSharingLocal ? stopScreenShare : startScreenShare}
            >
              {screenSharingLocal ? <MonitorOff className="w-4 h-4" /> : <MonitorUp className="w-4 h-4" />}
              <span className="hidden sm:inline">{screenSharingLocal ? 'Stop Share' : 'Share'}</span>
            </M3Button>
            <M3Button
              type="button"
              size="sm"
              tone={handRaisedUserId === currentUserId ? 'yellow' : 'neutral'}
              onClick={toggleRaiseHand}
            >
              <Hand className="w-4 h-4" />
              <span className="hidden sm:inline">{handRaisedUserId === currentUserId ? 'Lower' : 'Raise'}</span>
            </M3Button>
            {audioOutputDevices.length > 0 && (
              <label className="inline-flex items-center gap-1 rounded-full bg-[#3C4043] px-2.5 py-1.5 text-[11px]">
                <Volume2 className="w-3.5 h-3.5 text-neutral-300" aria-hidden="true" />
                <select
                  aria-label="Audio output speaker"
                  value={selectedSpeakerId}
                  onChange={(e) => handleSelectSpeaker(e.target.value)}
                  className="bg-transparent text-white max-w-[110px]"
                >
                  {audioOutputDevices.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId} className="text-black">
                      {d.label || `Speaker ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
      </M3Card>

      {classroomNotice && <M3Alert tone="info">{classroomNotice}</M3Alert>}

      {/* Active Workspace 1: Multiple Tabbed Whiteboards (Floatable & Minimizable to Bottom-Right) */}
      {activeMaterialMode === 'WHITEBOARD' && (
        whiteboardFloatMode === 'docked' ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
              <span className="font-semibold text-m3-on-surface-variant">
                Shared Live Whiteboard — visible to both teacher &amp; student
              </span>
              <div className="flex items-center gap-1.5">
                <M3Button
                  type="button"
                  size="sm"
                  variant="outlined"
                  tone="blue"
                  onClick={() => setWhiteboardFloatMode('floating')}
                >
                  <PictureInPicture2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Float Whiteboard
                </M3Button>
                <M3Button
                  type="button"
                  size="sm"
                  variant="tonal"
                  tone="neutral"
                  onClick={() => setWhiteboardFloatMode('minimized')}
                >
                  <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Minimize to Corner
                </M3Button>
              </div>
            </div>
            <ClassroomWhiteboard
              boards={boards}
              activeBoardId={activeBoardId}
              currentUserId={currentUserId}
              isTeacher={isTeacher}
              saveStatus={saveStatus}
              onSelectBoard={handleSelectBoard}
              onCreateBoard={handleCreateBoard}
              onRenameBoard={handleRenameBoard}
              onDeleteBoard={handleDeleteBoard}
              onChangeEditMode={handleChangeEditMode}
              onRequestControl={handleRequestControl}
              onDecideControl={handleDecideControl}
              onStrokesChange={handleStrokesChange}
              onClearBoard={handleClearBoard}
              onUndoClearBoard={handleUndoClearBoard}
              onSaveSnapshot={handleSaveSnapshot}
            />
          </div>
        ) : (
          <M3Card variant="elevated" className="p-8 text-center space-y-3">
            <h2 className="text-base font-bold text-m3-on-surface">
              Whiteboard is {whiteboardFloatMode === 'floating' ? 'Floating' : 'Minimized at Bottom-Right'}
            </h2>
            <p className="text-xs text-m3-on-surface-variant max-w-md mx-auto">
              Switch to <strong>Docs, Slides &amp; Web</strong> or <strong>Screen Share</strong> to teach alongside your floating whiteboard, or dock it back here anytime.
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <M3Button type="button" size="sm" tone="blue" onClick={() => setWhiteboardFloatMode('docked')}>
                Dock Whiteboard Here
              </M3Button>
              <M3Button type="button" size="sm" variant="tonal" tone="green" onClick={() => setWhiteboardFloatMode('floating')}>
                <PictureInPicture2 className="w-3.5 h-3.5" aria-hidden="true" />
                Open Floating Window
              </M3Button>
            </div>
          </M3Card>
        )
      )}

      {/* Active Workspace 2: In-App Presentations (PPT/PPTX, Word DOC/DOCX, Excel XLS/XLSX/CSV, PDF, Images & Live Websites) */}
      {activeMaterialMode === 'PRESENTATION' && (
        <M3Card variant="elevated" className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-m3-outline-variant/70">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-m3-on-surface flex items-center gap-1.5">
                <Presentation className="w-4 h-4 text-m3-primary" aria-hidden="true" />
                In-App Presenter (PPT, Word, Excel, PDF, Images &amp; Websites)
              </h2>
              <M3Chip tone={followingPresenter ? 'green' : 'yellow'}>
                <Eye className="w-3 h-3" aria-hidden="true" />
                {followingPresenter
                  ? `Following Presenter (Page ${presenterPage})`
                  : `Browsing Independently (Page ${localPage} · Presenter on ${presenterPage})`}
              </M3Chip>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <M3Button
                type="button"
                size="sm"
                variant="tonal"
                tone="blue"
                onClick={() => setWhiteboardFloatMode(whiteboardFloatMode === 'floating' ? 'minimized' : 'floating')}
              >
                <PictureInPicture2 className="w-3.5 h-3.5" aria-hidden="true" />
                {whiteboardFloatMode === 'floating' ? 'Minimize Whiteboard' : 'Float Whiteboard'}
              </M3Button>
              {!followingPresenter && (
                <M3Button
                  type="button"
                  size="sm"
                  tone="blue"
                  onClick={() => {
                    setFollowingPresenter(true);
                    setLocalPage(presenterPage);
                  }}
                >
                  Follow Presenter (Page {presenterPage})
                </M3Button>
              )}
            </div>
          </div>

          {/* Upload Private Office/PDF/Image OR Share Live Website URL */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2 p-3 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/60">
              <input
                value={materialTitle}
                onChange={(e) => setMaterialTitle(e.target.value)}
                placeholder="File title (optional)"
                className="px-3 py-1.5 rounded-full border border-m3-outline-variant bg-white flex-1 min-w-[130px]"
              />
              <label className="inline-flex items-center gap-1.5 text-m3-on-surface-variant">
                <input
                  type="checkbox"
                  checked={shareMaterialForRecap}
                  onChange={(e) => setShareMaterialForRecap(e.target.checked)}
                  className="accent-m3-primary"
                />
                <span>Recap</span>
              </label>
              <label className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-m3-primary text-white font-semibold cursor-pointer hover:bg-m3-primary-hover">
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{uploadingMaterial ? 'Uploading...' : 'Upload PPT / Word / Excel / PDF'}</span>
                <input
                  type="file"
                  accept=".ppt,.pptx,.doc,.docx,.xls,.xlsx,.csv,.pdf,image/png,image/jpeg,image/webp"
                  className="hidden"
                  disabled={uploadingMaterial}
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    e.currentTarget.value = '';
                    handleUploadMaterial(f);
                  }}
                />
              </label>
            </div>

            <form
              onSubmit={handleShareWebsite}
              className="flex flex-wrap items-center gap-2 p-3 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/60"
            >
              <Globe className="w-4 h-4 text-m3-secondary shrink-0" aria-hidden="true" />
              <input
                value={websiteTitle}
                onChange={(e) => setWebsiteTitle(e.target.value)}
                placeholder="Site name"
                className="px-3 py-1.5 rounded-full border border-m3-outline-variant bg-white w-28"
              />
              <input
                required
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://desmos.com/calculator..."
                className="px-3 py-1.5 rounded-full border border-m3-outline-variant bg-white flex-1 min-w-[150px]"
              />
              <M3Button type="submit" size="sm" tone="green" disabled={uploadingMaterial}>
                Present Site
              </M3Button>
            </form>
          </div>

          {/* Material Selector + Page/Slide/Sheet Navigation + Zoom */}
          {materials.length === 0 ? (
            <div className="py-16 text-center text-sm text-m3-on-surface-variant">
              Upload a PowerPoint (.ppt/.pptx), Word (.doc/.docx), Excel (.xls/.xlsx/.csv), PDF, image, or enter a live Website URL above to present directly inside the classroom.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap gap-1.5">
                  {materials.map((m) => (
                    <div
                      key={m.id}
                      className={`inline-flex items-center gap-1 pl-3 pr-2 py-1 rounded-full font-semibold border transition ${
                        activeMaterial?.id === m.id
                          ? 'bg-m3-primary-container text-m3-on-primary-container border-m3-primary/40'
                          : 'bg-white text-m3-on-surface-variant border-m3-outline-variant'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setFollowingPresenter(true);
                          syncPresentationState('PRESENTATION', m.id, 1);
                        }}
                        className="inline-flex items-center gap-1"
                      >
                        {m.materialKind === 'WEBSITE' ? (
                          <Globe className="w-3.5 h-3.5 text-m3-secondary" aria-hidden="true" />
                        ) : (
                          <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{m.title}</span>
                        {m.materialKind && (
                          <span className="text-[10px] opacity-75">({m.materialKind})</span>
                        )}
                      </button>
                      {(isTeacher || m.uploadedByUserId === currentUserId) && (
                        <button
                          type="button"
                          aria-label={`Remove ${m.title}`}
                          title="Remove from list"
                          onClick={() => handleDeleteMaterial(m.id)}
                          className="ml-0.5 px-1 rounded-full hover:bg-black/10 text-xs leading-none"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {activeMaterial?.materialKind !== 'WEBSITE' && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={localPage <= 1}
                      onClick={() => {
                        const next = Math.max(1, localPage - 1);
                        if (!isTeacher) setFollowingPresenter(false);
                        syncPresentationState('PRESENTATION', activeMaterial?.id, next);
                      }}
                      className="p-1.5 rounded-full border border-m3-outline-variant bg-white disabled:opacity-40"
                      aria-label="Previous page"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="font-mono font-semibold px-2">
                      {activeMaterial?.materialKind === 'PPT'
                        ? 'Slide'
                        : activeMaterial?.materialKind === 'EXCEL'
                          ? 'Sheet'
                          : 'Page'}{' '}
                      {localPage} / {maxPages}
                    </span>
                    <button
                      type="button"
                      disabled={localPage >= maxPages}
                      onClick={() => {
                        const next = Math.min(maxPages, localPage + 1);
                        if (!isTeacher) setFollowingPresenter(false);
                        syncPresentationState('PRESENTATION', activeMaterial?.id, next);
                      }}
                      className="p-1.5 rounded-full border border-m3-outline-variant bg-white disabled:opacity-40"
                      aria-label="Next page"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <span className="mx-1 h-4 w-px bg-m3-outline-variant" />
                    <button
                      type="button"
                      onClick={() => setPresZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
                      aria-label="Zoom out presentation"
                      className="p-1.5 rounded-full border border-m3-outline-variant bg-white"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="font-mono w-10 text-center">{Math.round(presZoom * 100)}%</span>
                    <button
                      type="button"
                      onClick={() => setPresZoom((z) => Math.min(2.5, Number((z + 0.2).toFixed(2))))}
                      aria-label="Zoom in presentation"
                      className="p-1.5 rounded-full border border-m3-outline-variant bg-white"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {activeMaterial && (
                <ClassroomMaterialViewer
                  material={activeMaterial}
                  currentPage={localPage}
                  zoom={presZoom}
                  blobUrl={materialBlobUrl}
                  blobMime={materialMime}
                  loadingPreview={loadingMaterialPreview}
                  onSelectPage={(page) => {
                    if (!isTeacher) setFollowingPresenter(false);
                    syncPresentationState('PRESENTATION', activeMaterial.id, page);
                  }}
                  onDownloadPrivate={() => handleDownloadPrivateMaterial(activeMaterial.id, activeMaterial.fileName)}
                />
              )}
            </div>
          )}
        </M3Card>
      )}

      {/* Active Workspace 3: Screen Sharing with Single-Presenter Lock & Handover */}
      {activeMaterialMode === 'SCREEN_SHARE' && (
        <M3Card variant="elevated" className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-m3-outline-variant/70 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-m3-on-surface">Live Screen Share</h2>
              <M3Chip tone={screenSharePresenterUserId ? 'green' : 'neutral'}>
                {screenSharePresenterUserId
                  ? screenSharePresenterUserId === currentUserId
                    ? 'You are sharing your screen'
                    : `${remoteName} is sharing`
                  : 'No active screen share'}
              </M3Chip>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isTeacher && (
                <button
                  type="button"
                  onClick={() =>
                    handleScreenShareAction('SET_POLICY', {
                      policy: screenSharePolicy === 'ALLOW_BY_DEFAULT' ? 'ON_REQUEST' : 'ALLOW_BY_DEFAULT',
                    })
                  }
                  className="px-3 py-1.5 rounded-full border border-m3-outline-variant bg-m3-surface-low font-semibold hover:bg-white"
                >
                  Student Share Policy: {screenSharePolicy === 'ALLOW_BY_DEFAULT' ? 'Allowed by Default' : 'Approve on Request'}
                </button>
              )}

              {screenSharePresenterUserId === currentUserId ? (
                <>
                  <M3Button type="button" size="sm" tone="red" onClick={stopScreenShare}>
                    <MonitorOff className="w-3.5 h-3.5" aria-hidden="true" />
                    Stop Sharing
                  </M3Button>
                  <M3Button
                    type="button"
                    size="sm"
                    variant="tonal"
                    tone="blue"
                    onClick={() =>
                      handleScreenShareAction('HANDOVER', {
                        targetUserId: isTeacher ? joinData.learnerId : joinData.teacherId,
                      })
                    }
                  >
                    Hand Over to {remoteName}
                  </M3Button>
                </>
              ) : screenSharePresenterUserId ? (
                isTeacher ? (
                  <M3Button
                    type="button"
                    size="sm"
                    tone="yellow"
                    onClick={() => handleScreenShareAction('HANDOVER', { targetUserId: currentUserId })}
                  >
                    Take Over Screen Share
                  </M3Button>
                ) : (
                  <span className="text-m3-on-surface-variant font-medium">
                    One share allowed at a time. Wait for {remoteName} to stop or hand over.
                  </span>
                )
              ) : isTeacher || screenSharePolicy === 'ALLOW_BY_DEFAULT' ? (
                <M3Button type="button" size="sm" tone="blue" onClick={startScreenShare}>
                  <MonitorUp className="w-3.5 h-3.5" aria-hidden="true" />
                  Share Screen / Window / Tab
                </M3Button>
              ) : (
                <M3Button
                  type="button"
                  size="sm"
                  tone="blue"
                  disabled={screenShareRequestUserId === currentUserId}
                  onClick={() => handleScreenShareAction('REQUEST')}
                >
                  {screenShareRequestUserId === currentUserId ? 'Share Requested...' : 'Request to Share Screen'}
                </M3Button>
              )}
            </div>
          </div>

          {isTeacher && screenShareRequestUserId && (
            <M3Alert tone="warning">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{joinData.learnerName} requested to share their screen.</span>
                <div className="flex gap-2">
                  <M3Button type="button" size="sm" tone="green" onClick={() => handleScreenShareAction('APPROVE')}>
                    Approve Share
                  </M3Button>
                  <M3Button type="button" size="sm" tone="red" variant="tonal" onClick={() => handleScreenShareAction('DECLINE')}>
                    Decline
                  </M3Button>
                </div>
              </div>
            </M3Alert>
          )}

          <div className="aspect-video rounded-m3-lg bg-[#202124] overflow-hidden flex items-center justify-center text-center text-white p-4">
            {screenSharingLocal || (screenSharePresenterUserId && remoteConnected) ? (
              <video ref={screenStageVideoRef} autoPlay playsInline muted={screenSharingLocal} className="w-full h-full object-contain" />
            ) : (
              <div className="space-y-2 max-w-md">
                <MonitorUp className="w-10 h-10 text-m3-brand-blue mx-auto" aria-hidden="true" />
                <div className="text-sm font-semibold">
                  {screenSharePresenterUserId === currentUserId
                    ? 'Click Share Screen / Window / Tab to choose what to share.'
                    : 'Share a browser tab, application window, or full screen.'}
                </div>
                <p className="text-xs text-neutral-400">
                  Only one active screen share is allowed at a time so presenter handover is always explicit.
                </p>
              </div>
            )}
          </div>
        </M3Card>
      )}
    </div>
  );

  // CLASS TOOLS PANEL (Q&A | Chat | Homework | Student Private Notes)
  const sidePanel = (
    <div className="space-y-3">
      {joinData.learnerContext && (
        <M3Card variant="filled" accent="blue" className="p-3.5 text-xs space-y-1">
          <div className="font-bold text-m3-on-primary-container">Learner Context</div>
          <div className="text-m3-on-surface">
            <strong>{joinData.learnerContext.full_name}</strong> · {joinData.learnerContext.grade_level} · {joinData.learnerContext.curriculum}
          </div>
          <p className="text-m3-on-surface-variant">{joinData.learnerContext.goals}</p>
        </M3Card>
      )}

      <M3Card variant="elevated" className="p-3.5 flex flex-col h-[640px]">
        <div role="tablist" className="flex flex-wrap gap-1 p-1 rounded-full bg-m3-surface-container text-xs mb-3">
          {(
            [
              ['qa', 'Q&A', MessageSquare, pendingQaCount],
              ['chat', 'Chat', MessageCircle, 0],
              ['homework', 'Homework', ClipboardList, lessonAssignments.length],
              ...(!isTeacher ? ([['notes', 'Private Notes', StickyNote, privateNotes.length]] as const) : []),
            ] as const
          ).map(([tab, label, Icon, badge]) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={sideTab === tab}
              onClick={() => setSideTab(tab as any)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full font-semibold transition flex-1 justify-center ${
                sideTab === tab ? 'bg-m3-primary text-white shadow-sm' : 'text-m3-on-surface-variant hover:text-m3-on-surface'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{label}</span>
              {badge > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                    sideTab === tab ? 'bg-white/25 text-white' : 'bg-m3-primary-container text-m3-on-primary-container'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Q&A */}
        {sideTab === 'qa' && (
          <div className="flex flex-col flex-1 min-h-0">
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {qaItems.length === 0 ? (
                <p className="text-xs text-m3-on-surface-variant text-center py-8">
                  No questions yet. Pending Q&amp;A counts show on the tab without covering your workspace.
                </p>
              ) : (
                qaItems.map((q) => (
                  <div key={q.id} className="p-3 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/70 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-m3-on-surface">{q.asked_by_name}</span>
                      <M3Chip tone={q.is_resolved ? 'green' : 'yellow'}>{q.is_resolved ? 'Resolved' : 'Pending'}</M3Chip>
                    </div>
                    <p className="text-m3-on-surface">{q.question_text}</p>
                    {q.answer_text ? (
                      <div className="p-2 rounded bg-white border border-m3-secondary-container text-m3-on-surface">
                        <strong className="text-m3-secondary">Answer:</strong> {q.answer_text}
                      </div>
                    ) : (
                      <div className="flex gap-1.5 pt-1">
                        <input
                          value={answerDrafts[q.id] ?? ''}
                          onChange={(e) => setAnswerDrafts({ ...answerDrafts, [q.id]: e.target.value })}
                          placeholder="Write answer..."
                          className="flex-1 rounded-full border border-m3-outline-variant bg-white px-3 py-1"
                        />
                        <M3Button type="button" tone="green" size="sm" onClick={() => answerQuestion(q.id)}>
                          Resolve
                        </M3Button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
            <form onSubmit={askQuestion} className="pt-3 border-t border-m3-outline-variant/60 flex gap-2">
              <input
                value={newQuestion}
                onChange={(e) => setNewQuestion(e.target.value)}
                placeholder="Ask a question..."
                className="flex-1 rounded-full border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-xs focus:bg-white"
              />
              <M3Button type="submit" tone="blue" size="sm">
                <Send className="w-3.5 h-3.5" aria-hidden="true" /> Ask
              </M3Button>
            </form>
          </div>
        )}

        {/* Chat */}
        {sideTab === 'chat' && (
          <div className="flex flex-col flex-1 min-h-0">
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {chatMessages.length === 0 ? (
                <p className="text-xs text-m3-on-surface-variant text-center py-8">Start a conversation in classroom chat.</p>
              ) : (
                chatMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`p-2.5 rounded-m3-lg text-xs max-w-[88%] ${
                      m.sender_user_id === currentUserId
                        ? 'ml-auto bg-m3-primary-container-soft text-m3-on-surface'
                        : 'bg-m3-surface-low border border-m3-outline-variant/60 text-m3-on-surface'
                    }`}
                  >
                    <div className="font-bold text-[11px] text-m3-on-surface-variant mb-0.5">{m.sender_name}</div>
                    <div>{m.message_text}</div>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={sendChat} className="pt-3 border-t border-m3-outline-variant/60 flex gap-2">
              <input
                value={newChat}
                onChange={(e) => setNewChat(e.target.value)}
                placeholder="Message classroom..."
                className="flex-1 rounded-full border border-m3-outline-variant bg-m3-surface-low px-3.5 py-2 text-xs focus:bg-white"
              />
              <M3Button type="submit" tone="blue" size="sm">
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
              </M3Button>
            </form>
          </div>
        )}

        {/* Homework (Teacher assigns in class; Student views assigned homework) */}
        {sideTab === 'homework' && (
          <div className="flex-1 overflow-y-auto space-y-3 text-xs pr-1">
            {isTeacher && (
              <form onSubmit={assignHomeworkFromClass} className="p-3 rounded-m3-lg bg-m3-surface-low border border-m3-outline-variant/70 space-y-2.5">
                <div className="font-bold text-m3-on-surface">Assign Homework for This Lesson</div>
                <input
                  required
                  value={hwForm.title}
                  onChange={(e) => setHwForm({ ...hwForm, title: e.target.value })}
                  placeholder="Assignment title (e.g., Practice Sheet #4)"
                  className="w-full rounded-m3-md border border-m3-outline-variant bg-white px-3 py-1.5"
                />
                <textarea
                  required
                  rows={3}
                  value={hwForm.instructions}
                  onChange={(e) => setHwForm({ ...hwForm, instructions: e.target.value })}
                  placeholder="Instructions, problem numbers, and expectations..."
                  className="w-full rounded-m3-md border border-m3-outline-variant bg-white px-3 py-1.5"
                />
                <label className="block">
                  <span className="text-[11px] font-semibold text-m3-on-surface-variant">Due Date &amp; Time (your local TZ)</span>
                  <input
                    type="datetime-local"
                    required
                    value={hwForm.dueAtLocal}
                    onChange={(e) => setHwForm({ ...hwForm, dueAtLocal: e.target.value })}
                    className="mt-1 w-full rounded-m3-md border border-m3-outline-variant bg-white px-3 py-1.5"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-[11px]">
                  <input
                    type="checkbox"
                    checked={hwForm.linkActiveBoard}
                    onChange={(e) => setHwForm({ ...hwForm, linkActiveBoard: e.target.checked })}
                    className="accent-m3-primary"
                  />
                  Link active whiteboard ({boards.find((b) => b.id === activeBoardId)?.name ?? 'Board 1'})
                </label>
                <M3Button type="submit" tone="green" size="sm" fullWidth>
                  Post Homework
                </M3Button>
              </form>
            )}

            <div className="space-y-2">
              <div className="font-bold text-m3-on-surface">Lesson Assignments ({lessonAssignments.length})</div>
              {lessonAssignments.length === 0 ? (
                <p className="text-m3-on-surface-variant">No homework assigned for this lesson yet.</p>
              ) : (
                lessonAssignments.map((a) => (
                  <div key={a.id} className="p-3 rounded-m3-lg border border-m3-outline-variant/70 bg-white space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-m3-on-surface">{a.title}</span>
                      <M3Chip tone={a.status === 'REVIEWED' ? 'green' : a.status === 'NEEDS_REVISION' ? 'red' : 'blue'}>
                        {a.status}
                      </M3Chip>
                    </div>
                    <p className="text-m3-on-surface-variant">{a.instructions}</p>
                    <div className="text-[11px] text-m3-primary font-medium">
                      Due: {a.dueDisplay?.fullLabel ?? a.dueAtUtc}
                      {a.boardName ? ` · Board: ${a.boardName}` : ''}
                    </div>
                  </div>
                ))
              )}
              {!isTeacher && lessonAssignments.length > 0 && (
                <Link
                  href="/student?tab=homework"
                  className="inline-flex items-center justify-center w-full py-2 rounded-full bg-m3-primary-container-soft text-m3-on-primary-container font-semibold"
                >
                  Open Homework Portal to Submit
                </Link>
              )}
            </div>
          </div>
        )}

        {/* Strictly Private Student Personal Notes (Completely Separate from Shared Whiteboards) */}
        {sideTab === 'notes' && !isTeacher && (
          <div className="flex flex-col flex-1 min-h-0 space-y-3 text-xs">
            <div className="p-2.5 rounded-m3-md bg-m3-secondary-container-soft text-m3-on-secondary-container font-medium">
              Private Notes: Only visible to you. Completely separate from shared classroom whiteboards.
            </div>
            <form onSubmit={savePrivateClassroomNote} className="space-y-2">
              <input
                required
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Note heading..."
                className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5"
              />
              <textarea
                rows={3}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="Write private study notes during class..."
                className="w-full rounded-m3-md border border-m3-outline-variant bg-m3-surface-low px-3 py-1.5"
              />
              <M3Button type="submit" tone="green" size="sm">
                Save Private Note
              </M3Button>
            </form>
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {privateNotes.map((n) => (
                <div key={n.id} className="p-2.5 rounded-m3-md border border-m3-outline-variant/70 bg-white">
                  <div className="font-bold text-m3-on-surface">{n.title}</div>
                  {n.content_text && <p className="text-m3-on-surface-variant mt-0.5">{n.content_text}</p>}
                </div>
              ))}
            </div>
          </div>
        )}
      </M3Card>
    </div>
  );

  return (
    <div className="max-w-[1480px] mx-auto px-3 sm:px-4 py-4 space-y-3">
      {/* Top Classroom Session Bar */}
      <M3Card variant="elevated" accent="blue" className="p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-bold text-sm sm:text-base text-m3-on-surface">
            {joinData.subject} — Live Classroom
          </h1>
          <M3Chip tone="blue">{joinData.participantRole}</M3Chip>
          <M3Chip tone={connectionState === 'CONNECTED' ? 'green' : 'yellow'}>
            <Wifi className="w-3 h-3" aria-hidden="true" />
            {connectionState}
          </M3Chip>
          {connectionState !== 'CONNECTED' && (
            <button
              type="button"
              onClick={() => setReconnectTick((t) => t + 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-m3-tertiary-container text-m3-on-tertiary-container text-xs font-semibold"
            >
              <RefreshCw className="w-3 h-3" /> Reconnect
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            role="status"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold ${
              uploadingRecording
                ? 'bg-m3-primary text-white'
                : recordingStatus === 'RECORDING' || localRecordingActive
                  ? 'bg-m3-error text-white shadow-m3-1'
                  : recordingStatus === 'READY'
                    ? 'bg-m3-secondary text-white'
                    : 'bg-m3-surface-container text-m3-on-surface-variant'
            }`}
          >
            <Radio
              className={`w-3.5 h-3.5 ${recordingStatus === 'RECORDING' || localRecordingActive ? 'animate-pulse' : ''}`}
              aria-hidden="true"
            />
            {uploadingRecording
              ? 'Saving to S3...'
              : localRecordingActive
                ? `${recordingCaptureMode === 'SCREEN' ? 'REC SCREEN' : 'REC STAGE'} ${String(Math.floor(recordingElapsedSec / 60)).padStart(2, '0')}:${String(recordingElapsedSec % 60).padStart(2, '0')}`
                : `Rec: ${recordingStatus}`}
          </span>
          {isTeacher ? (
            <>
              {localRecordingActive && recordingCaptureMode === 'COMPOSITE' && (
                <M3Button
                  type="button"
                  variant="tonal"
                  tone="blue"
                  size="sm"
                  disabled={uploadingRecording}
                  onClick={() => startClassroomRecording('SCREEN')}
                >
                  <MonitorUp className="w-3.5 h-3.5" aria-hidden="true" /> Switch to Full Screen
                </M3Button>
              )}
              {localRecordingActive ? (
                <M3Button
                  type="button"
                  variant="tonal"
                  tone="green"
                  size="sm"
                  disabled={uploadingRecording}
                  onClick={() => stopAndUploadRecording()}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Save Rec to S3
                </M3Button>
              ) : (
                <M3Button
                  type="button"
                  variant="tonal"
                  tone="green"
                  size="sm"
                  disabled={uploadingRecording}
                  onClick={() => startClassroomRecording('SCREEN')}
                >
                  <Radio className="w-3.5 h-3.5" aria-hidden="true" /> Record Full Screen
                </M3Button>
              )}
            </>
          ) : (
            <M3Button type="button" variant="tonal" tone="green" size="sm" onClick={() => submitConsent(true)}>
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Consent
            </M3Button>
          )}
          <M3Button type="button" variant="tonal" tone="red" size="sm" onClick={() => submitConsent(false)}>
            <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" /> Opt Out
          </M3Button>

          <button
            type="button"
            onClick={() => setVoiceToTextEnabled((v) => !v)}
            title="Live voice-to-text transcription saves your spoken conversation to Lesson Recap"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition ${
              voiceToTextEnabled && micOn
                ? 'bg-m3-primary-container-soft text-m3-on-primary-container border-m3-primary/30'
                : 'bg-m3-surface-container text-m3-on-surface-variant border-m3-outline-variant'
            }`}
          >
            <Mic className="w-3 h-3" aria-hidden="true" />
            Voice-to-Text: {voiceToTextEnabled ? (micOn ? `ON (${transcriptCount})` : 'Mic Muted') : 'OFF'}
          </button>

          <M3Button
            type="button"
            variant="outlined"
            tone="neutral"
            size="sm"
            title="Leave temporarily without closing the class — you can rejoin anytime from Classes"
            onClick={handleLeaveLesson}
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            Exit Session (Rejoinable)
          </M3Button>

          {isTeacher && (
            <M3Button
              type="button"
              tone="red"
              size="sm"
              title="Permanently close this live session for everyone"
              onClick={() => setConfirmEndAll(true)}
            >
              <PhoneOff className="w-3.5 h-3.5" aria-hidden="true" />
              End Session
            </M3Button>
          )}
        </div>
      </M3Card>

      {/* Live Voice-to-Text Caption Strip (saved automatically to Lesson Recap Transcript) */}
      {voiceToTextEnabled && liveCaptionText && (
        <div className="px-3.5 py-2 rounded-m3-lg bg-[#202124] text-white text-xs flex items-center justify-between gap-2 shadow-m3-1">
          <span className="truncate">
            <span className="inline-block px-1.5 py-0.5 rounded bg-m3-brand-blue/30 text-[#8AB4F8] font-bold mr-2 text-[10px]">
              VOICE-TO-TEXT
            </span>
            {liveCaptionText}
          </span>
          <button
            type="button"
            onClick={() => setLiveCaptionText('')}
            className="text-[11px] text-neutral-400 hover:text-white shrink-0"
          >
            Hide
          </button>
        </div>
      )}

      {/* Phone Tabs (Portrait & Landscape Adaptive) */}
      <div className="lg:hidden space-y-3">
        <div role="tablist" className="grid grid-cols-4 gap-1 p-1 rounded-full bg-white border border-m3-outline-variant shadow-m3-1 text-xs">
          {(
            [
              ['workspace', 'Workspace'],
              ['qa', `Q&A (${pendingQaCount})`],
              ['chat', 'Chat'],
              ['notes', isTeacher ? 'Homework' : 'Notes'],
            ] as const
          ).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={mobileView === tab}
              onClick={() => {
                setMobileView(tab);
                if (tab === 'qa') setSideTab('qa');
                if (tab === 'chat') setSideTab('chat');
                if (tab === 'notes') setSideTab(isTeacher ? 'homework' : 'notes');
              }}
              className={`py-2 px-1 rounded-full font-semibold transition truncate ${
                mobileView === tab ? 'bg-m3-primary text-white' : 'text-m3-on-surface-variant'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {mobileView === 'workspace' ? teachingWorkspace : sidePanel}
      </div>

      {/* Laptop & Tablet Resizable Split */}
      <div className="hidden lg:block">
        <ResizableSplit initialLeftPct={68} left={teachingWorkspace} right={sidePanel} />
      </div>

      {/* Shared Floatable Whiteboard Overlay / Minimized Bottom-Right Widget (Teacher & Student) */}
      <FloatingWhiteboard
        mode={whiteboardFloatMode}
        onModeChange={(nextMode) => {
          setWhiteboardFloatMode(nextMode);
          if (nextMode === 'docked') {
            setActiveMaterialMode('WHITEBOARD');
          }
        }}
        boards={boards}
        activeBoardId={activeBoardId}
        currentUserId={currentUserId}
        isTeacher={isTeacher}
        saveStatus={saveStatus}
        onSelectBoard={handleSelectBoard}
        onCreateBoard={handleCreateBoard}
        onRenameBoard={handleRenameBoard}
        onDeleteBoard={handleDeleteBoard}
        onChangeEditMode={handleChangeEditMode}
        onRequestControl={handleRequestControl}
        onDecideControl={handleDecideControl}
        onStrokesChange={handleStrokesChange}
        onClearBoard={handleClearBoard}
        onUndoClearBoard={handleUndoClearBoard}
        onSaveSnapshot={handleSaveSnapshot}
      />

      {/* Teacher Confirmation Modal for "End Session for Everyone" vs "Exit Session" */}
      {confirmEndAll && (
        <div role="dialog" aria-modal="true" aria-label="End session for everyone" className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-m3-xl shadow-m3-3 border border-m3-outline-variant max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-m3-on-surface">End session for everyone?</h3>
            <div className="text-xs text-m3-on-surface-variant leading-relaxed space-y-2">
              <p>
                <strong>End Session for Everyone</strong> immediately closes the live classroom for both you and {remoteName}, uploads your recording to S3, and marks the class as <strong>Session Ended</strong>.
              </p>
              <p>
                Need a quick break or want to rejoin later? Choose <strong>Exit Session (Rejoinable)</strong> instead — the class stays open as <strong>In Progress</strong> so you can rejoin anytime.
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <M3Button type="button" variant="outlined" tone="neutral" size="sm" onClick={() => setConfirmEndAll(false)}>
                Stay in Class
              </M3Button>
              <M3Button
                type="button"
                variant="tonal"
                tone="blue"
                size="sm"
                onClick={() => {
                  setConfirmEndAll(false);
                  handleLeaveLesson();
                }}
              >
                Exit Session (Rejoinable)
              </M3Button>
              <M3Button type="button" tone="red" size="sm" onClick={handleEndLessonForEveryone}>
                End Session for Everyone
              </M3Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
