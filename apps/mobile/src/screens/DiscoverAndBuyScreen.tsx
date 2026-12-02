import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatTimeZoneLabel } from '@tutoring/shared';
import { mobileApiFetch } from '../services/api';
import {
  M3Card,
  M3Chip,
  M3EmptyState,
  TeacherProfileCard,
  TutoringPackageCard,
} from '../components/M3Components';
import { M3_COLORS, M3_RADIUS, useResponsiveLayout } from '../theme/m3';

export function DiscoverAndBuyScreen() {
  const { isTablet } = useResponsiveLayout();
  const [teachers, setTeachers] = useState<any[]>([]);
  const [packages, setPackages] = useState<any[]>([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    Promise.all([
      mobileApiFetch('/api/v1/public/teachers'),
      mobileApiFetch('/api/v1/packages'),
    ])
      .then(([t, p]) => {
        setTeachers(t.teachers ?? []);
        setPackages(p.packages ?? []);
      })
      .catch(() => {});
  }, []);

  async function startPackageCheckout(pkg: any) {
    try {
      const res = await mobileApiFetch('/api/v1/payments/checkout', {
        method: 'POST',
        json: { packageId: pkg.id },
      });
      Alert.alert(
        'Checkout Initiated',
        `Order ${res.orderId.slice(0, 8)} created via ${res.provider}. Live 1-on-1 tutoring packages use verified external checkout per Apple 3.1.3(d) & Google Play real-time 1-to-1 guidance (docs/STORE_COMPLIANCE_AND_INTEGRATIONS.md).`
      );
    } catch (err: any) {
      Alert.alert('Checkout Error', err.message);
    }
  }

  const filteredTeachers = teachers.filter((t) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return `${t.full_name} ${t.headline} ${(t.subjects_json ?? []).join(' ')}`.toLowerCase().includes(q);
  });

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <M3Card accent="google">
        <View style={{ alignSelf: 'flex-start' }}>
          <M3Chip tone="blue" label="Vetted Educators & Prepaid Hours" />
        </View>
        <Text allowFontScaling style={styles.heroTitle}>Discover Vetted Teachers</Text>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search subject, teacher, or curriculum..."
          placeholderTextColor={M3_COLORS.outline}
          accessibilityLabel="Search teachers"
          style={styles.searchInput}
        />
      </M3Card>

      {filteredTeachers.length === 0 ? (
        <M3EmptyState
          title="No matching teachers"
          description="Try clearing your search to browse all vetted active educators."
        />
      ) : (
        <View style={[styles.grid, isTablet && styles.gridTwo]}>
          {filteredTeachers.map((t, idx) => (
            <View key={t.id} style={isTablet ? styles.colHalf : undefined}>
              <TeacherProfileCard
                teacher={t}
                index={idx}
                onSelect={() =>
                  Alert.alert(
                    t.full_name,
                    `Approved for ${(t.subjects_json ?? []).join(', ')} (${formatTimeZoneLabel(t.iana_time_zone)}). Open Classes or Laptop Web to book a specific slot.`
                  )
                }
              />
            </View>
          ))}
        </View>
      )}

      <Text allowFontScaling style={styles.sectionTitle}>Prepaid Tutoring Packages</Text>
      <View style={styles.policyCard}>
        <Text allowFontScaling style={styles.policyNote}>
          Apple App Store Guideline 3.1.3(d) &amp; Google Play real-time 1-to-1 tutoring rules apply; recorded lesson replays are complimentary archives of attended 1-on-1 sessions.
        </Text>
      </View>

      <View style={[styles.grid, isTablet && styles.gridTwo]}>
        {packages.map((p, idx) => (
          <View key={p.id} style={isTablet ? styles.colHalf : undefined}>
            <TutoringPackageCard pkg={p} index={idx} onBuy={() => startPackageCheckout(p)} />
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: M3_COLORS.surface },
  content: { padding: 16, gap: 16, paddingBottom: 32 },
  heroTitle: { fontSize: 22, fontWeight: '800', color: M3_COLORS.onSurface, marginTop: 4 },
  searchInput: {
    marginTop: 6,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    backgroundColor: M3_COLORS.surfaceContainerLow,
    borderRadius: M3_RADIUS.full,
    paddingHorizontal: 16,
    paddingVertical: 11,
    fontSize: 14,
    color: M3_COLORS.onSurface,
  },
  sectionTitle: { fontSize: 18, fontWeight: '800', color: M3_COLORS.onSurface, marginTop: 4 },
  policyCard: {
    backgroundColor: M3_COLORS.primaryContainerSoft,
    borderRadius: M3_RADIUS.lg,
    borderWidth: 1,
    borderColor: M3_COLORS.primaryContainer,
    padding: 12,
  },
  policyNote: { fontSize: 12, color: M3_COLORS.onPrimaryContainer, lineHeight: 17 },
  grid: { gap: 14 },
  gridTwo: { flexDirection: 'row', flexWrap: 'wrap' },
  colHalf: { width: '48.5%' },
});
