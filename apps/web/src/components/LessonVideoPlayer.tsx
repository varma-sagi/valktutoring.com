'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cloud,
  Info,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Subtitles,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { API_BASE_URL, apiFetch, getStoredToken } from '@/lib/api';
import { M3Button, M3Card } from '@/components/m3/M3Primitives';

export interface VideoTimelineMarker {
  id: string;
  sec: number;
  label: string;
  kind: 'transcript' | 'qa' | 'note';
}

export interface TranscriptCue {
  id: string;
  start_sec: number;
  end_sec: number;
  speaker_label: string;
  text: string;
}

interface LessonVideoPlayerProps {
  bookingId: string;
  recording: {
    status: string;
    durationSec?: number | null;
    mimeType?: string | null;
    sizeBytes?: number | null;
    storageProvider?: string | null;
    hasStoredMedia?: boolean;
    streamingUrl?: string | null;
    streamingExpiresAt?: string | null;
    captureCoverageNote?: string | null;
  };
  transcript: TranscriptCue[];
  markers: VideoTimelineMarker[];
  currentSec: number;
  seekRequest?: { sec: number; nonce: number } | null;
  onTimeUpdate: (sec: number) => void;
  canUploadRecording?: boolean;
  onRecordingUploaded?: () => Promise<void> | void;
}

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function LessonVideoPlayer({
  bookingId,
  recording,
  transcript,
  markers,
  currentSec,
  seekRequest,
  onTimeUpdate,
  canUploadRecording = false,
  onRecordingUploaded,
}: LessonVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [streamUrl, setStreamUrl] = useState<string | null>(recording.streamingUrl ?? null);
  const [expiresAt, setExpiresAt] = useState<string | null>(recording.streamingExpiresAt ?? null);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [duration, setDuration] = useState<number>(recording.durationSec || 0);
  const [bufferedSec, setBufferedSec] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [showCaptions, setShowCaptions] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mediaLoadError, setMediaLoadError] = useState<string | null>(null);
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [hoverPct, setHoverPct] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  useEffect(() => {
    setStreamUrl(recording.streamingUrl ?? null);
    setExpiresAt(recording.streamingExpiresAt ?? null);
    setMediaLoadError(null);
    if (recording.durationSec && recording.durationSec > 0) {
      setDuration(recording.durationSec);
    }
  }, [recording.streamingUrl, recording.streamingExpiresAt, recording.durationSec]);

  const effectiveDuration = useMemo(() => {
    if (Number.isFinite(duration) && duration > 0) return duration;
    const maxTranscript = transcript.reduce((m, t) => Math.max(m, Number(t.end_sec || 0)), 0);
    return maxTranscript > 0 ? maxTranscript : 600;
  }, [duration, transcript]);

  // Active synchronized caption cue
  const activeCue = useMemo(() => {
    if (!showCaptions || transcript.length === 0) return null;
    return (
      transcript.find((t) => currentSec >= Number(t.start_sec) && currentSec <= Number(t.end_sec) + 0.5) ?? null
    );
  }, [showCaptions, transcript, currentSec]);

  const seekTo = useCallback(
    (targetSec: number, autoPlay = false) => {
      const clamped = Math.max(0, Math.min(effectiveDuration, targetSec));
      onTimeUpdate(clamped);
      const vid = videoRef.current;
      if (vid && !mediaLoadError && streamUrl) {
        try {
          vid.currentTime = clamped;
          if (autoPlay && vid.paused) {
            vid.play().catch(() => {});
          }
        } catch {
          // ignore if metadata not yet loaded
        }
      }
    },
    [effectiveDuration, mediaLoadError, onTimeUpdate, streamUrl]
  );

  // React to external seek requests (Transcript / Q&A / Private Note click)
  useEffect(() => {
    if (!seekRequest) return;
    seekTo(seekRequest.sec, true);
  }, [seekRequest, seekTo]);

  // Auto-refresh short-lived S3 pre-signed URL before it expires
  const refreshStreamUrl = useCallback(async () => {
    try {
      const vid = videoRef.current;
      const resumeAt = vid?.currentTime ?? currentSec;
      const wasPlaying = Boolean(vid && !vid.paused);
      const fresh = await apiFetch<{ streamingUrl: string; streamingExpiresAt: string }>(
        `/api/v1/sessions/${bookingId}/recording/stream-url`
      );
      setStreamUrl(fresh.streamingUrl);
      setExpiresAt(fresh.streamingExpiresAt);
      setMediaLoadError(null);
      if (vid) {
        const onReady = () => {
          vid.currentTime = resumeAt;
          if (wasPlaying) vid.play().catch(() => {});
          vid.removeEventListener('loadedmetadata', onReady);
        };
        vid.addEventListener('loadedmetadata', onReady);
      }
    } catch {
      // ignore
    }
  }, [bookingId, currentSec]);

  useEffect(() => {
    if (!expiresAt || !streamUrl) return;
    const msUntilRefresh = Date.parse(expiresAt) - Date.now() - 60_000;
    if (msUntilRefresh <= 0) return;
    const timer = setTimeout(() => {
      refreshStreamUrl();
    }, msUntilRefresh);
    return () => clearTimeout(timer);
  }, [expiresAt, streamUrl, refreshStreamUrl]);

  const togglePlay = useCallback(() => {
    const vid = videoRef.current;
    if (!vid || !streamUrl || mediaLoadError) return;
    if (vid.paused) {
      vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [streamUrl, mediaLoadError]);

  const toggleMute = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    const next = !muted;
    vid.muted = next;
    setMuted(next);
  }, [muted]);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  const togglePiP = useCallback(async () => {
    const vid = videoRef.current;
    if (!vid || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await vid.requestPictureInPicture();
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Keyboard shortcuts when player is focused
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
      e.preventDefault();
      seekTo(currentSec - 10);
    } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
      e.preventDefault();
      seekTo(currentSec + 10);
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      toggleMute();
    } else if (e.key.toLowerCase() === 'f') {
      e.preventDefault();
      toggleFullscreen();
    }
  };

  async function handleUploadFile(file: File | null) {
    if (!file) return;
    setUploading(true);
    setUploadStatus('Requesting private S3 upload URL...');
    try {
      const mimeType =
        file.type && file.type.startsWith('video/')
          ? file.type.split(';')[0]
          : file.name.toLowerCase().endsWith('.mp4')
            ? 'video/mp4'
            : 'video/webm';

      // Extract duration locally if browser can read metadata
      let detectedDuration = 0;
      try {
        const tmpUrl = URL.createObjectURL(file);
        detectedDuration = await new Promise<number>((resolve) => {
          const v = document.createElement('video');
          v.preload = 'metadata';
          v.onloadedmetadata = () => {
            const d = Number.isFinite(v.duration) ? Math.round(v.duration) : 0;
            URL.revokeObjectURL(tmpUrl);
            resolve(d);
          };
          v.onerror = () => {
            URL.revokeObjectURL(tmpUrl);
            resolve(0);
          };
          v.src = tmpUrl;
        });
      } catch {
        detectedDuration = 0;
      }

      const init = await apiFetch<{
        directToS3: boolean;
        uploadUrl: string;
        storageKey: string | null;
        headers: Record<string, string>;
        mimeType: string;
      }>(`/api/v1/sessions/${bookingId}/recording/upload-url`, {
        method: 'POST',
        json: { fileName: file.name, mimeType },
      });

      if (init.directToS3 && init.storageKey) {
        setUploadStatus(`Uploading ${formatBytes(file.size)} directly to private S3 bucket...`);
        const putRes = await fetch(init.uploadUrl, {
          method: 'PUT',
          headers: init.headers,
          body: file,
        });
        if (!putRes.ok) {
          throw new Error(`Direct S3 upload failed (${putRes.status})`);
        }
        setUploadStatus('Finalizing playback link...');
        await apiFetch(`/api/v1/sessions/${bookingId}/recording/complete`, {
          method: 'POST',
          json: {
            storageKey: init.storageKey,
            mimeType: init.mimeType,
            sizeBytes: file.size,
            durationSec: detectedDuration || undefined,
          },
        });
      } else {
        setUploadStatus(`Uploading ${formatBytes(file.size)} to private recording store...`);
        const token = getStoredToken();
        const url = `${API_BASE_URL}${init.uploadUrl}&durationSec=${detectedDuration}`;
        const upRes = await fetch(url, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': init.mimeType,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: file,
        });
        if (!upRes.ok) {
          const err = await upRes.json().catch(() => ({}));
          throw new Error(err.message ?? `Upload failed (${upRes.status})`);
        }
      }

      setUploadStatus('Recording saved & ready for playback!');
      setMediaLoadError(null);
      await onRecordingUploaded?.();
    } catch (err: any) {
      setUploadStatus(`Upload error: ${err.message}`);
    } finally {
      setUploading(false);
    }
  }

  const progressPct = effectiveDuration > 0 ? Math.min(100, (currentSec / effectiveDuration) * 100) : 0;
  const bufferedPct = effectiveDuration > 0 ? Math.min(100, (bufferedSec / effectiveDuration) * 100) : 0;
  const isS3 = recording.storageProvider === 'AWS_S3_PRIVATE';
  const hasRealVideo = Boolean(streamUrl && !mediaLoadError);

  return (
    <M3Card variant="elevated" className="bg-[#18191c] border-none text-white p-4 sm:p-5 space-y-3.5">
      {/* Top Status & Storage Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-m3-brand-green/20 text-[#81C995] font-semibold">
            <Lock className="w-3 h-3" aria-hidden="true" />
            {isS3 ? 'Private S3 Stream' : 'Private Authenticated Stream'}
          </span>
          {recording.sizeBytes ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 text-neutral-200 font-medium">
              <Cloud className="w-3 h-3 text-m3-brand-blue" aria-hidden="true" />
              {formatBytes(recording.sizeBytes)} · {(recording.mimeType ?? 'video/webm').replace('video/', '').toUpperCase()}
            </span>
          ) : null}
          {expiresAt && hasRealVideo && (
            <span className="text-neutral-400">
              Signed link auto-refreshes · exp {new Date(expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </div>

        {canUploadRecording && (
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/webm,video/ogg"
              className="hidden"
              onChange={(e) => {
                handleUploadFile(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
            />
            <M3Button
              type="button"
              variant="outlined"
              tone="blue"
              size="sm"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="!border-white/25 !text-white hover:!bg-white/10"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              {uploading ? 'Uploading...' : hasRealVideo ? 'Replace Video' : 'Upload Recording (S3)'}
            </M3Button>
          </div>
        )}
      </div>

      {uploadStatus && (
        <div className="rounded-xl bg-m3-brand-blue/20 border border-m3-brand-blue/40 px-3 py-2 text-xs text-blue-100">
          {uploadStatus}
        </div>
      )}

      {/* Video Stage Container */}
      <div
        ref={containerRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        aria-label="Lesson recording video player"
        className="relative rounded-2xl overflow-hidden bg-black border border-white/10 focus:outline-none focus:ring-2 focus:ring-m3-brand-blue group"
      >
        <div className="relative aspect-video w-full bg-[#111214] flex items-center justify-center">
          {streamUrl && !mediaLoadError ? (
            <>
              <video
                ref={videoRef}
                key={streamUrl}
                src={streamUrl}
                playsInline
                preload="metadata"
                controlsList="nodownload"
                crossOrigin="anonymous"
                onClick={togglePlay}
                onLoadedMetadata={(e) => {
                  const vid = e.currentTarget;
                  if (Number.isFinite(vid.duration) && vid.duration > 0) {
                    setDuration(vid.duration);
                  }
                  vid.playbackRate = playbackRate;
                  vid.volume = volume;
                  vid.muted = muted;
                }}
                onTimeUpdate={(e) => {
                  const vid = e.currentTarget;
                  onTimeUpdate(vid.currentTime);
                  if (vid.buffered.length > 0) {
                    setBufferedSec(vid.buffered.end(vid.buffered.length - 1));
                  }
                }}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
                onWaiting={() => setBuffering(true)}
                onCanPlay={() => setBuffering(false)}
                onError={() => {
                  setPlaying(false);
                  setBuffering(false);
                  setMediaLoadError(
                    'No playable video stream is attached to this archived session yet. New live classes automatically record and save to S3, or a Teacher/Admin can upload an MP4/WebM recording above.'
                  );
                }}
                className="w-full h-full object-contain bg-black cursor-pointer"
              />

              {/* Center Play Overlay when paused */}
              {!playing && !buffering && (
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label="Play lesson recording"
                  className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-m3-brand-blue/90 hover:bg-m3-brand-blue text-white flex items-center justify-center shadow-2xl transition transform hover:scale-105"
                >
                  <Play className="w-7 h-7 ml-1" aria-hidden="true" />
                </button>
              )}

              {/* Buffering Indicator */}
              {buffering && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/40 pointer-events-none">
                  <div className="w-10 h-10 rounded-full border-4 border-white/25 border-t-m3-brand-blue animate-spin" />
                </div>
              )}

              {/* Live Synchronized Caption Overlay */}
              {activeCue && (
                <div className="absolute bottom-3 left-4 right-4 flex justify-center pointer-events-none">
                  <div className="max-w-2xl rounded-lg bg-black/80 backdrop-blur-sm px-3.5 py-1.5 text-center text-xs sm:text-sm text-white shadow-lg border border-white/10">
                    <span className="font-bold text-[#8AB4F8] mr-1.5">{activeCue.speaker_label}:</span>
                    <span>{activeCue.text}</span>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-col items-center justify-center text-center p-6 max-w-md space-y-2.5">
              <div className="text-3xl font-mono font-bold text-white">{formatSec(currentSec)}</div>
              <div className="text-xs font-semibold text-amber-300">
                {recording.status === 'READY' || recording.status === 'PARTIAL'
                  ? mediaLoadError ?? 'Preparing recording stream...'
                  : `Recording status: ${recording.status}`}
              </div>
              <p className="text-[11px] text-neutral-300 leading-relaxed">
                {mediaLoadError
                  ? 'You can still scrub the timeline below to jump through synchronized Transcript segments, Q&A, Saved Whiteboards, and Private Notes.'
                  : 'Live classes automatically capture and save session recordings to S3 when the lesson ends.'}
              </p>
            </div>
          )}
        </div>

        {/* Custom Interactive Scrubber + Controls Bar */}
        <div className="bg-[#202124] px-3.5 pt-2.5 pb-3 space-y-2.5 border-t border-white/10">
          {/* Interactive Timeline with Buffered Progress + Color-Coded Markers */}
          <div
            className="relative h-6 flex items-center cursor-pointer select-none"
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              setHoverPct(pct * 100);
              setHoverSec(pct * effectiveDuration);
            }}
            onMouseLeave={() => setHoverSec(null)}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              seekTo(pct * effectiveDuration);
            }}
          >
            {hoverSec !== null && (
              <div
                style={{ left: `${Math.max(4, Math.min(96, hoverPct))}%` }}
                className="absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded bg-black text-[10px] font-mono text-white border border-white/20 pointer-events-none whitespace-nowrap z-20"
              >
                {formatSec(hoverSec)}
              </div>
            )}

            {/* Track background */}
            <div className="relative w-full h-1.5 rounded-full bg-white/20 overflow-visible">
              {/* Buffered track */}
              <div
                style={{ width: `${bufferedPct}%` }}
                className="absolute left-0 top-0 bottom-0 rounded-full bg-white/35"
              />
              {/* Played progress */}
              <div
                style={{ width: `${progressPct}%` }}
                className="absolute left-0 top-0 bottom-0 rounded-full bg-m3-brand-blue"
              />
              {/* Timeline markers (Transcript=blue, QA=amber, Note=green) */}
              {markers.map((m) => {
                if (m.sec < 0 || m.sec > effectiveDuration) return null;
                const leftPct = (m.sec / effectiveDuration) * 100;
                const dotColor =
                  m.kind === 'note'
                    ? 'bg-emerald-400'
                    : m.kind === 'qa'
                      ? 'bg-amber-400'
                      : 'bg-sky-300';
                return (
                  <button
                    key={m.id}
                    type="button"
                    title={`${formatSec(m.sec)} · ${m.label}`}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      seekTo(m.sec, true);
                    }}
                    style={{ left: `${leftPct}%` }}
                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full ${dotColor} ring-2 ring-[#202124] hover:scale-150 transition z-10`}
                  />
                );
              })}
              {/* Scrubber thumb */}
              <div
                style={{ left: `${progressPct}%` }}
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white shadow ring-2 ring-m3-brand-blue pointer-events-none z-10"
              />
            </div>
          </div>

          {/* Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={togglePlay}
                disabled={!hasRealVideo}
                aria-label={playing ? 'Pause' : 'Play'}
                className="p-2 rounded-full bg-m3-brand-blue hover:bg-blue-500 disabled:opacity-40 text-white transition"
              >
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
              </button>
              <button
                type="button"
                onClick={() => seekTo(currentSec - 10)}
                title="Rewind 10s (←)"
                className="p-1.5 rounded-full hover:bg-white/10 text-neutral-200 transition inline-flex items-center gap-0.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="text-[10px] font-mono">10s</span>
              </button>
              <button
                type="button"
                onClick={() => seekTo(currentSec + 10)}
                title="Forward 10s (→)"
                className="p-1.5 rounded-full hover:bg-white/10 text-neutral-200 transition inline-flex items-center gap-0.5"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span className="text-[10px] font-mono">10s</span>
              </button>

              <span className="font-mono text-[11px] text-neutral-200 pl-1">
                {formatSec(currentSec)} <span className="text-neutral-500">/</span> {formatSec(effectiveDuration)}
              </span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              {/* Volume */}
              <div className="hidden sm:flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? 'Unmute' : 'Mute'}
                  className="p-1.5 rounded-full hover:bg-white/10 text-neutral-200 transition"
                >
                  {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setVolume(v);
                    setMuted(v === 0);
                    if (videoRef.current) {
                      videoRef.current.volume = v;
                      videoRef.current.muted = v === 0;
                    }
                  }}
                  aria-label="Volume"
                  className="w-16 accent-m3-brand-blue"
                />
              </div>

              {/* Speed Selector */}
              <select
                aria-label="Playback speed"
                value={playbackRate}
                onChange={(e) => {
                  const rate = Number(e.target.value);
                  setPlaybackRate(rate);
                  if (videoRef.current) videoRef.current.playbackRate = rate;
                }}
                className="rounded-full bg-white/10 hover:bg-white/15 text-white border border-white/15 px-2.5 py-1 text-[11px] font-semibold"
              >
                {PLAYBACK_RATES.map((r) => (
                  <option key={r} value={r} className="bg-[#202124] text-white">
                    {r}x
                  </option>
                ))}
              </select>

              {/* Captions toggle */}
              {transcript.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowCaptions((v) => !v)}
                  title="Toggle synchronized transcript captions"
                  className={`p-1.5 rounded-full transition ${
                    showCaptions ? 'bg-m3-brand-blue/30 text-[#8AB4F8]' : 'hover:bg-white/10 text-neutral-400'
                  }`}
                >
                  <Subtitles className="w-4 h-4" />
                </button>
              )}

              {/* Picture in Picture */}
              {hasRealVideo && (
                <button
                  type="button"
                  onClick={togglePiP}
                  title="Picture-in-Picture"
                  className="p-1.5 rounded-full hover:bg-white/10 text-neutral-200 transition"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>
              )}

              {/* Fullscreen */}
              <button
                type="button"
                onClick={toggleFullscreen}
                title="Fullscreen (F)"
                className="p-1.5 rounded-full hover:bg-white/10 text-neutral-200 transition"
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Marker Legend */}
          {markers.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 text-[10px] text-neutral-400 pt-0.5">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-sky-300" /> Transcript
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-amber-400" /> Q&amp;A
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-emerald-400" /> Private Notes
              </span>
              <span className="ml-auto hidden sm:inline">Shortcuts: Space (Play), ←/→ (±10s), M (Mute), F (Fullscreen)</span>
            </div>
          )}
        </div>
      </div>

      {recording.captureCoverageNote && (
        <div className="flex items-start gap-2 rounded-xl bg-white/10 px-3.5 py-2.5 text-[11px] text-neutral-200 leading-relaxed">
          <Info className="w-4 h-4 text-m3-brand-blue shrink-0 mt-0.5" aria-hidden="true" />
          <span>{recording.captureCoverageNote}</span>
        </div>
      )}
    </M3Card>
  );
}
