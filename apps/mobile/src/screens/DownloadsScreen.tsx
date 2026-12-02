import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  canPlayOfflineRecordingLocally,
  downloadProtectedRecording,
  getAvailableStorageBytes,
  listOfflineDownloads,
  removeOfflineDownload,
  syncEntitlementsOnReconnect,
  type OfflineDownloadRecord,
} from '../services/offlineDrmManager';
import {
  M3Card,
  M3Chip,
  M3EmptyState,
  OfflineDownloadCard,
} from '../components/M3Components';
import { M3_COLORS, useResponsiveLayout } from '../theme/m3';

export function DownloadsScreen() {
  const { isTablet } = useResponsiveLayout();
  const [downloads, setDownloads] = useState<OfflineDownloadRecord[]>([]);
  const [freeMb, setFreeMb] = useState<number>(0);

  async function refresh() {
    await syncEntitlementsOnReconnect();
    const [list, free] = await Promise.all([listOfflineDownloads(), getAvailableStorageBytes()]);
    setDownloads(list);
    setFreeMb(Math.round(free / (1024 * 1024)));
  }

  useEffect(() => {
    refresh();
  }, []);

  async function handlePlayOffline(rec: OfflineDownloadRecord) {
    const check = await canPlayOfflineRecordingLocally(rec);
    if (!check.allowed) {
      Alert.alert(
        'Offline Playback Blocked',
        `Cannot play offline recording: ${check.reason}. Reconnect to renew license or verify entitlement.`
      );
      return;
    }
    Alert.alert(
      'Protected Offline Playback Ready',
      `Playing ${rec.subject} via ${rec.platform} DRM in app-private storage (valid offline until ${new Date(rec.expiresAt).toLocaleString()}). Export/share disabled.`
    );
  }

  async function handleRetryOrRenew(rec: OfflineDownloadRecord) {
    try {
      await downloadProtectedRecording({ bookingId: rec.bookingId, subject: rec.subject });
      await refresh();
    } catch (err: any) {
      Alert.alert('Retry Failed', err.message);
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <M3Card accent="blue">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <M3Chip tone="blue" label="Widevine & FairPlay Offline DRM" />
          <M3Chip tone="green" label={`${freeMb} MB Free`} />
        </View>
        <Text allowFontScaling style={styles.title}>Protected Offline Downloads</Text>
        <Text allowFontScaling style={styles.sub}>
          Encrypted recordings stored in app-private, backup-excluded storage. Bound to your account, app installation, and device. Export and share controls are disabled.
        </Text>
      </M3Card>

      {downloads.length === 0 ? (
        <M3EmptyState
          title="No offline downloads yet"
          description="Open any completed session Replay to download a protected offline copy for airplane-mode viewing."
        />
      ) : (
        <View style={[styles.grid, isTablet && styles.gridTwo]}>
          {downloads.map((d) => (
            <View key={d.bookingId} style={isTablet ? styles.colHalf : undefined}>
              <OfflineDownloadCard
                record={d}
                onPlay={() => handlePlayOffline(d)}
                onRenew={() => handleRetryOrRenew(d)}
                onRemove={async () => {
                  await removeOfflineDownload(d.bookingId);
                  await refresh();
                }}
              />
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: M3_COLORS.surface },
  content: { padding: 16, gap: 16, paddingBottom: 32 },
  title: { fontSize: 20, fontWeight: '800', color: M3_COLORS.onSurface, marginTop: 4 },
  sub: { fontSize: 12, color: M3_COLORS.onSurfaceVariant, lineHeight: 18 },
  grid: { gap: 14 },
  gridTwo: { flexDirection: 'row', flexWrap: 'wrap' },
  colHalf: { width: '48.5%' },
});
