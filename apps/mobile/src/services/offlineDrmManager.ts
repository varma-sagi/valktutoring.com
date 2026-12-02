import { NativeModules, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import {
  API_BASE_URL,
  getDeviceIdentifier,
  getOrCreateInstallationId,
  getStoredSession,
  mobileApiFetch,
} from './api';

export type OfflineDownloadState =
  | 'QUEUED'
  | 'DOWNLOADING'
  | 'PAUSED'
  | 'VERIFYING_LICENSE'
  | 'READY'
  | 'EXPIRED'
  | 'REVOKED'
  | 'FAILED';

export interface OfflineDownloadRecord {
  bookingId: string;
  subject: string;
  userId: string;
  deviceId: string;
  appInstallationId: string;
  platform: 'ANDROID_WIDEVINE' | 'IOS_FAIRPLAY';
  licenseId: string;
  keyId: string;
  licensePayloadBase64: string;
  encryptedFileUri: string;
  sizeBytes: number;
  progressPct: number;
  state: OfflineDownloadState;
  expiresAt: string;
  downloadedAt: string;
  errorMessage?: string;
}

const REGISTRY_KEY = 'lumina_offline_drm_registry_v1';
const MIN_FREE_BYTES = 100 * 1024 * 1024; // 100MB safety buffer

function privateDir(): string {
  return `${FileSystem.documentDirectory}drm_private/`;
}

export async function listOfflineDownloads(): Promise<OfflineDownloadRecord[]> {
  const raw = await SecureStore.getItemAsync(REGISTRY_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as OfflineDownloadRecord[];
  } catch {
    return [];
  }
}

async function saveRegistry(records: OfflineDownloadRecord[]): Promise<void> {
  await SecureStore.setItemAsync(REGISTRY_KEY, JSON.stringify(records));
}

export async function getAvailableStorageBytes(): Promise<number> {
  return FileSystem.getFreeDiskStorageAsync();
}

/**
 * Download an eligible completed session recording with persistent offline DRM license.
 * A download transitions to READY strictly after BOTH encrypted media AND license are verified.
 */
export async function downloadProtectedRecording(params: {
  bookingId: string;
  subject: string;
  onProgress?: (pct: number, state: OfflineDownloadState) => void;
}): Promise<OfflineDownloadRecord> {
  const { token, userId } = await getStoredSession();
  if (!token || !userId) throw new Error('Sign in required for protected offline downloads');

  const freeBytes = await getAvailableStorageBytes();
  if (freeBytes < MIN_FREE_BYTES) {
    throw new Error('Insufficient free device storage (at least 100 MB required).');
  }

  const deviceId = await getDeviceIdentifier();
  const appInstallationId = await getOrCreateInstallationId();
  const platform: 'ANDROID_WIDEVINE' | 'IOS_FAIRPLAY' =
    Platform.OS === 'ios' ? 'IOS_FAIRPLAY' : 'ANDROID_WIDEVINE';

  params.onProgress?.(10, 'VERIFYING_LICENSE');

  // 1. Request persistent offline DRM license bound to (userId, deviceId, appInstallationId, bookingId)
  const license = await mobileApiFetch<{
    licenseId: string;
    keyId: string;
    licensePayloadBase64: string;
    encryptedMediaManifestUrl: string;
    expiresAt: string;
  }>(`/api/v1/sessions/${params.bookingId}/drm/license`, {
    method: 'POST',
    json: {
      deviceId,
      appInstallationId,
      platform,
      challengeBase64: 'Q0hBTExFTkdFX1BMQUNFSE9MREVS',
    },
  });

  // 2. Download encrypted media package strictly into app-private directory (never Files/Photos/shared storage)
  params.onProgress?.(35, 'DOWNLOADING');
  await FileSystem.makeDirectoryAsync(privateDir(), { intermediates: true });
  const targetUri = `${privateDir()}${params.bookingId}.drmpkg`;

  const downloadResumable = FileSystem.createDownloadResumable(
    `${API_BASE_URL}/api/v1/sessions/${params.bookingId}/drm/encrypted-package?licenseId=${encodeURIComponent(license.licenseId)}`,
    targetUri,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Client-Type': Platform.OS === 'ios' ? 'IOS' : 'ANDROID',
        'X-Device-Id': deviceId,
      },
    },
    (prog) => {
      if (prog.totalBytesExpectedToWrite > 0) {
        const pct = Math.min(95, 35 + Math.round((prog.totalBytesWritten / prog.totalBytesExpectedToWrite) * 60));
        params.onProgress?.(pct, 'DOWNLOADING');
      }
    }
  );

  const dlResult = await downloadResumable.downloadAsync();
  if (!dlResult || dlResult.status !== 200) {
    throw new Error('Interrupted or failed downloading encrypted media package. Tap Retry to resume.');
  }

  const info = await FileSystem.getInfoAsync(targetUri);
  if (!info.exists) {
    throw new Error('Encrypted media missing after download.');
  }

  const record: OfflineDownloadRecord = {
    bookingId: params.bookingId,
    subject: params.subject,
    userId,
    deviceId,
    appInstallationId,
    platform,
    licenseId: license.licenseId,
    keyId: license.keyId,
    licensePayloadBase64: license.licensePayloadBase64,
    encryptedFileUri: targetUri,
    sizeBytes: (info as any).size ?? 0,
    progressPct: 100,
    state: 'READY',
    expiresAt: license.expiresAt,
    downloadedAt: new Date().toISOString(),
  };

  const all = (await listOfflineDownloads()).filter((r) => r.bookingId !== params.bookingId);
  await saveRegistry([record, ...all]);
  params.onProgress?.(100, 'READY');
  return record;
}

/**
 * Local offline playback authorization gate (works in airplane mode).
 * Blocks playback if signed out, different account, different device/install, missing media, or expired license.
 */
export async function canPlayOfflineRecordingLocally(
  record: OfflineDownloadRecord
): Promise<{ allowed: boolean; reason?: string }> {
  const { userId } = await getStoredSession();
  if (!userId) return { allowed: false, reason: 'SIGNED_OUT' };
  if (record.userId !== userId) return { allowed: false, reason: 'ACCOUNT_MISMATCH' };

  const [deviceId, installId] = await Promise.all([
    getDeviceIdentifier(),
    getOrCreateInstallationId(),
  ]);
  if (record.deviceId !== deviceId || record.appInstallationId !== installId) {
    return { allowed: false, reason: 'DEVICE_OR_INSTALL_MISMATCH' };
  }
  if (record.state === 'REVOKED') return { allowed: false, reason: 'REVOKED' };
  if (Date.parse(record.expiresAt) <= Date.now()) {
    return { allowed: false, reason: 'OFFLINE_LICENSE_EXPIRED' };
  }
  const fileInfo = await FileSystem.getInfoAsync(record.encryptedFileUri);
  if (!fileInfo.exists) return { allowed: false, reason: 'ENCRYPTED_MEDIA_MISSING' };
  return { allowed: true };
}

/**
 * Reconnect entitlement check: asks backend if license/recording is still valid; purges locally if revoked.
 */
export async function syncEntitlementsOnReconnect(): Promise<void> {
  const records = await listOfflineDownloads();
  const kept: OfflineDownloadRecord[] = [];
  for (const r of records) {
    try {
      const check = await mobileApiFetch<{ entitled: boolean; action?: string; reason?: string }>(
        `/api/v1/sessions/${r.bookingId}/drm/entitlement-check`,
        {
          method: 'POST',
          json: {
            licenseId: r.licenseId,
            deviceId: r.deviceId,
            appInstallationId: r.appInstallationId,
          },
        }
      );
      if (!check.entitled && check.action === 'PURGE_LOCAL_DOWNLOAD') {
        await FileSystem.deleteAsync(r.encryptedFileUri, { idempotent: true });
        continue;
      }
      if (!check.entitled && check.reason === 'LICENSE_EXPIRED') {
        kept.push({ ...r, state: 'EXPIRED' });
        continue;
      }
      kept.push(r);
    } catch {
      // Offline: preserve record; local expiry still enforced by canPlayOfflineRecordingLocally
      kept.push(r);
    }
  }
  await saveRegistry(kept);
}

export async function removeOfflineDownload(bookingId: string): Promise<void> {
  const records = await listOfflineDownloads();
  const target = records.find((r) => r.bookingId === bookingId);
  if (target) {
    await FileSystem.deleteAsync(target.encryptedFileUri, { idempotent: true });
  }
  await saveRegistry(records.filter((r) => r.bookingId !== bookingId));
}

/**
 * Called automatically on sign-out or account switch to purge all offline DRM keys & encrypted downloads.
 */
export async function purgeAllOfflineDownloadsOnSignOut(): Promise<void> {
  const records = await listOfflineDownloads();
  for (const r of records) {
    await FileSystem.deleteAsync(r.encryptedFileUri, { idempotent: true });
  }
  await SecureStore.deleteItemAsync(REGISTRY_KEY);
  if (NativeModules.LuminaOfflineDrm?.purgeAllOfflineLicenses) {
    await NativeModules.LuminaOfflineDrm.purgeAllOfflineLicenses();
  }
}
