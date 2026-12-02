import React, { useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { formatTimeZoneLabel } from '@tutoring/shared';
import { clearSession, mobileApiFetch } from '../services/api';
import { purgeAllOfflineDownloadsOnSignOut } from '../services/offlineDrmManager';
import {
  M3Button,
  M3Card,
  M3Chip,
  M3EmptyState,
  UpcomingLessonCard,
} from '../components/M3Components';
import { M3_COLORS, M3_RADIUS, useResponsiveLayout } from '../theme/m3';

export function ClassesScreen({ navigation, user, onSignedOut }: any) {
  const { isTablet } = useResponsiveLayout();
  const [viewerTz, setViewerTz] = useState(user?.ianaTimeZone ?? 'America/Toronto');
  const [balance, setBalance] = useState<any>(null);
  const [bookings, setBookings] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  async function load(tz = viewerTz) {
    setRefreshing(true);
    try {
      const [bRes, balRes] = await Promise.all([
        mobileApiFetch(`/api/v1/bookings?viewerTimeZone=${encodeURIComponent(tz)}`),
        user.role !== 'TEACHER'
          ? mobileApiFetch('/api/v1/ledger/balance')
          : Promise.resolve({ balance: null }),
      ]);
      setBookings(bRes.bookings ?? []);
      setBalance(balRes.balance);
    } catch {
      // Offline mode: user can still navigate to Offline Downloads
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    load();
  }, [viewerTz]);

  async function handleSignOut() {
    try {
      await mobileApiFetch('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    await purgeAllOfflineDownloadsOnSignOut();
    await clearSession();
    onSignedOut();
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load()} tintColor={M3_COLORS.primary} />}
    >
      {/* Expressive M3 Welcome Header Card */}
      <M3Card accent="google">
        <View style={styles.headerRow}>
          <View style={{ flex: 1, gap: 4 }}>
            <View style={{ alignSelf: 'flex-start' }}>
              <M3Chip tone="blue" label={`${user.role} Dashboard`} />
            </View>
            <Text allowFontScaling style={styles.heading}>Hello, {user.fullName}</Text>
            <Text allowFontScaling style={styles.sub}>Display Zone: {formatTimeZoneLabel(viewerTz)}</Text>
          </View>
          <M3Button label="Sign Out" variant="outlined" tone="neutral" compact onPress={handleSignOut} />
        </View>

        <View style={styles.tzBar}>
          {['America/Toronto', 'America/Chicago', 'America/Los_Angeles', 'Asia/Kolkata', 'Europe/London', 'UTC'].map((z) => (
            <Pressable
              key={z}
              onPress={() => setViewerTz(z)}
              accessibilityRole="button"
              style={[styles.tzPill, viewerTz === z && styles.tzPillActive]}
            >
              <Text allowFontScaling style={[styles.tzText, viewerTz === z && { color: '#FFFFFF' }]}>
                {formatTimeZoneLabel(z)}
              </Text>
            </Pressable>
          ))}
        </View>
      </M3Card>

      {/* Expressive Color-Coded Tonal Balance Row */}
      {balance && (
        <View style={[styles.grid, isTablet && styles.gridThree]}>
          <View style={isTablet ? styles.colThird : undefined}>
            <M3Card accent="green">
              <Text allowFontScaling style={styles.kpiLabel}>Available Hours</Text>
              <Text allowFontScaling style={[styles.kpiVal, { color: M3_COLORS.secondary }]}>
                {balance.availableHoursDisplay}
              </Text>
              <Text allowFontScaling style={styles.kpiSub}>{balance.availableMinutes} exact minutes</Text>
            </M3Card>
          </View>
          <View style={isTablet ? styles.colThird : undefined}>
            <M3Card accent="yellow">
              <Text allowFontScaling style={styles.kpiLabel}>Reserved</Text>
              <Text allowFontScaling style={[styles.kpiVal, { color: M3_COLORS.tertiary }]}>
                {balance.reservedHoursDisplay}
              </Text>
              <Text allowFontScaling style={styles.kpiSub}>{balance.reservedMinutes} min held</Text>
            </M3Card>
          </View>
          <View style={isTablet ? styles.colThird : undefined}>
            <M3Card accent="blue">
              <Text allowFontScaling style={styles.kpiLabel}>Completed</Text>
              <Text allowFontScaling style={[styles.kpiVal, { color: M3_COLORS.primary }]}>
                {balance.usedHoursDisplay}
              </Text>
              <Text allowFontScaling style={styles.kpiSub}>{balance.usedMinutes} min used</Text>
            </M3Card>
          </View>
        </View>
      )}

      <Text allowFontScaling style={styles.sectionTitle}>My 1-on-1 Sessions ({bookings.length})</Text>

      {bookings.length === 0 ? (
        <M3EmptyState
          title="No upcoming sessions"
          description="Open Discover to browse vetted teachers and buy tutoring hours."
        />
      ) : (
        <View style={[styles.grid, isTablet && styles.gridTwo]}>
          {bookings.map((b) => (
            <View key={b.id} style={isTablet ? styles.colHalf : undefined}>
              <UpcomingLessonCard
                booking={b}
                roleView={user.role === 'GUARDIAN' ? 'GUARDIAN' : user.role === 'TEACHER' ? 'TEACHER' : 'LEARNER'}
                onJoin={
                  user.role === 'GUARDIAN'
                    ? undefined
                    : () => navigation.navigate('LiveClassroom', { bookingId: b.id, subject: b.subject })
                }
                onConfirmAttendance={
                  user.role === 'TEACHER'
                    ? async () => {
                        try {
                          await mobileApiFetch(`/api/v1/bookings/${b.id}/teacher-confirm`, {
                            method: 'POST',
                            json: { status: 'CONFIRMED' },
                          });
                          await load();
                        } catch {
                          // ignore offline
                        }
                      }
                    : undefined
                }
                onReplay={() => navigation.navigate('ReplayAndNotes', { bookingId: b.id, subject: b.subject })}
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
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  heading: { fontSize: 22, fontWeight: '800', color: M3_COLORS.onSurface },
  sub: { fontSize: 12, color: M3_COLORS.onSurfaceVariant },
  tzBar: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 8 },
  tzPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: M3_RADIUS.full,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    backgroundColor: M3_COLORS.surfaceContainerLow,
  },
  tzPillActive: { backgroundColor: M3_COLORS.primary, borderColor: M3_COLORS.primary },
  tzText: { fontSize: 12, fontWeight: '700', color: M3_COLORS.onSurface },
  sectionTitle: { fontSize: 18, fontWeight: '800', color: M3_COLORS.onSurface },
  kpiLabel: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase', color: M3_COLORS.onSurfaceVariant },
  kpiVal: { fontSize: 26, fontWeight: '800', marginTop: 2 },
  kpiSub: { fontSize: 11, color: M3_COLORS.outline },
  grid: { gap: 14 },
  gridTwo: { flexDirection: 'row', flexWrap: 'wrap' },
  gridThree: { flexDirection: 'row', flexWrap: 'wrap' },
  colHalf: { width: '48.5%' },
  colThird: { width: '31.8%' },
});
