import React from 'react';
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { formatMinorCurrency, formatTimeZoneLabel } from '@tutoring/shared';
import { M3_COLORS, M3_ELEVATION, M3_RADIUS, M3_SPACING } from '../theme/m3';

export type M3MobileTone = 'blue' | 'green' | 'yellow' | 'red' | 'neutral';

export function M3GoogleStripe() {
  return (
    <View style={styles.googleStripe} accessible={false}>
      <View style={{ flex: 1, backgroundColor: M3_COLORS.brandBlue }} />
      <View style={{ flex: 1, backgroundColor: M3_COLORS.brandRed }} />
      <View style={{ flex: 1, backgroundColor: M3_COLORS.brandYellow }} />
      <View style={{ flex: 1, backgroundColor: M3_COLORS.brandGreen }} />
    </View>
  );
}

export function M3Card({
  accent,
  style,
  children,
}: {
  accent?: 'blue' | 'green' | 'yellow' | 'red' | 'google';
  style?: ViewStyle;
  children: React.ReactNode;
}) {
  const accentColor =
    accent === 'blue'
      ? M3_COLORS.brandBlue
      : accent === 'green'
        ? M3_COLORS.brandGreen
        : accent === 'yellow'
          ? M3_COLORS.brandYellow
          : accent === 'red'
            ? M3_COLORS.brandRed
            : null;

  return (
    <View style={[styles.card, style]}>
      {accent === 'google' ? <M3GoogleStripe /> : accentColor ? <View style={[styles.accentBar, { backgroundColor: accentColor }]} /> : null}
      <View style={styles.cardBody}>{children}</View>
    </View>
  );
}

export function M3Chip({ tone = 'neutral', label }: { tone?: M3MobileTone; label: string }) {
  const map: Record<M3MobileTone, { bg: string; fg: string; border: string }> = {
    blue: { bg: M3_COLORS.primaryContainerSoft, fg: M3_COLORS.onPrimaryContainer, border: M3_COLORS.primaryContainer },
    green: { bg: M3_COLORS.secondaryContainerSoft, fg: M3_COLORS.onSecondaryContainer, border: M3_COLORS.secondaryContainer },
    yellow: { bg: M3_COLORS.tertiaryContainerSoft, fg: M3_COLORS.onTertiaryContainer, border: M3_COLORS.tertiaryContainer },
    red: { bg: M3_COLORS.errorContainerSoft, fg: M3_COLORS.onErrorContainer, border: M3_COLORS.errorContainer },
    neutral: { bg: M3_COLORS.surfaceContainer, fg: M3_COLORS.onSurfaceVariant, border: M3_COLORS.outlineVariant },
  };
  const c = map[tone];
  return (
    <View style={[styles.chip, { backgroundColor: c.bg, borderColor: c.border }]}>
      <Text allowFontScaling style={[styles.chipText, { color: c.fg }]}>
        {label}
      </Text>
    </View>
  );
}

export function M3Button({
  label,
  onPress,
  tone = 'blue',
  variant = 'filled',
  disabled = false,
  compact = false,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  tone?: M3MobileTone;
  variant?: 'filled' | 'tonal' | 'outlined';
  disabled?: boolean;
  compact?: boolean;
  accessibilityLabel?: string;
}) {
  const filledBg: Record<M3MobileTone, string> = {
    blue: M3_COLORS.primary,
    green: M3_COLORS.secondary,
    red: M3_COLORS.error,
    yellow: M3_COLORS.tertiaryContainer,
    neutral: M3_COLORS.onSurface,
  };
  const tonalBg: Record<M3MobileTone, string> = {
    blue: M3_COLORS.primaryContainerSoft,
    green: M3_COLORS.secondaryContainerSoft,
    red: M3_COLORS.errorContainerSoft,
    yellow: M3_COLORS.tertiaryContainerSoft,
    neutral: M3_COLORS.surfaceContainer,
  };
  const tonalFg: Record<M3MobileTone, string> = {
    blue: M3_COLORS.onPrimaryContainer,
    green: M3_COLORS.onSecondaryContainer,
    red: M3_COLORS.onErrorContainer,
    yellow: M3_COLORS.onTertiaryContainer,
    neutral: M3_COLORS.onSurface,
  };

  const bg = variant === 'filled' ? filledBg[tone] : variant === 'tonal' ? tonalBg[tone] : '#FFFFFF';
  const fg =
    variant === 'filled'
      ? tone === 'yellow'
        ? M3_COLORS.onTertiaryContainer
        : '#FFFFFF'
      : tonalFg[tone];

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      style={({ pressed }) => [
        styles.button,
        compact && styles.buttonCompact,
        {
          backgroundColor: bg,
          borderColor: variant === 'outlined' ? M3_COLORS.outlineVariant : 'transparent',
          borderWidth: variant === 'outlined' ? 1 : 0,
          opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
        },
      ]}
    >
      <Text allowFontScaling style={[styles.buttonText, compact && { fontSize: 12 }, { color: fg }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function M3EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <M3Card accent="blue">
      <Text allowFontScaling style={styles.emptyTitle}>{title}</Text>
      <Text allowFontScaling style={styles.emptyDesc}>{description}</Text>
    </M3Card>
  );
}

export function TeacherProfileCard({
  teacher,
  index = 0,
  onSelect,
}: {
  teacher: any;
  index?: number;
  onSelect?: () => void;
}) {
  const accents: Array<'blue' | 'green' | 'yellow' | 'red'> = ['blue', 'green', 'yellow', 'red'];
  const accent = accents[index % accents.length];
  return (
    <M3Card accent={accent}>
      <View style={styles.rowBetween}>
        <Text allowFontScaling style={styles.cardTitle} numberOfLines={1}>
          {teacher.full_name}
        </Text>
        <M3Chip tone="green" label="Vetted" />
      </View>
      <Text allowFontScaling style={styles.headline}>{teacher.headline}</Text>
      <Text allowFontScaling style={styles.meta} numberOfLines={2}>
        {teacher.bio}
      </Text>
      <View style={styles.chipRow}>
        {(teacher.subjects_json ?? []).map((s: string) => (
          <M3Chip key={s} tone="blue" label={s} />
        ))}
        <M3Chip tone="neutral" label={formatTimeZoneLabel(teacher.iana_time_zone)} />
      </View>
      {onSelect && (
        <View style={{ marginTop: 8 }}>
          <M3Button label="Book a Session" tone="blue" onPress={onSelect} compact />
        </View>
      )}
    </M3Card>
  );
}

export function TutoringPackageCard({
  pkg,
  index = 0,
  onBuy,
}: {
  pkg: any;
  index?: number;
  onBuy: () => void;
}) {
  const accents: Array<'blue' | 'green' | 'yellow'> = ['blue', 'green', 'yellow'];
  const accent = accents[index % accents.length];
  const hours = pkg.minutes_granted / 60;
  return (
    <M3Card accent={accent}>
      <View style={styles.rowBetween}>
        <Text allowFontScaling style={styles.cardTitle}>{pkg.name}</Text>
        <M3Chip tone={accent === 'green' ? 'green' : 'blue'} label={`${hours}h`} />
      </View>
      <Text allowFontScaling style={styles.meta}>{pkg.description}</Text>
      <Text allowFontScaling style={styles.price}>
        {formatMinorCurrency(pkg.price_minor, pkg.currency)}
      </Text>
      <Text allowFontScaling style={styles.subMeta}>
        {pkg.minutes_granted} exact minutes · Valid {pkg.expiry_days} days
      </Text>
      <View style={{ marginTop: 8 }}>
        <M3Button
          label={`Buy ${hours} Hours`}
          tone={accent === 'green' ? 'green' : 'blue'}
          onPress={onBuy}
        />
      </View>
    </M3Card>
  );
}

export function UpcomingLessonCard({
  booking,
  roleView = 'LEARNER',
  onJoin,
  onReplay,
  onConfirmAttendance,
}: {
  booking: any;
  roleView?: 'LEARNER' | 'TEACHER' | 'GUARDIAN';
  onJoin?: () => void;
  onReplay: () => void;
  onConfirmAttendance?: () => void;
}) {
  const isConfirmed = booking.status === 'CONFIRMED';
  const isCompleted = booking.status === 'COMPLETED';
  return (
    <M3Card accent={isConfirmed ? 'blue' : isCompleted ? 'green' : 'yellow'}>
      <View style={styles.rowBetween}>
        <Text allowFontScaling style={styles.cardTitle}>{booking.subject}</Text>
        <M3Chip tone={isConfirmed ? 'blue' : isCompleted ? 'green' : 'yellow'} label={booking.status} />
      </View>
      <Text allowFontScaling style={styles.meta}>
        {roleView === 'TEACHER' ? `Learner: ${booking.learner_name}` : `Teacher: ${booking.teacher_name}`}
      </Text>
      <Text allowFontScaling style={styles.timePill}>{booking.viewerDisplay?.fullLabel}</Text>
      <View style={styles.actionRow}>
        {isConfirmed && roleView !== 'GUARDIAN' && onJoin && (
          <M3Button label="Join Class" tone="blue" compact onPress={onJoin} />
        )}
        {isConfirmed && roleView === 'TEACHER' && onConfirmAttendance && booking.teacherConfirmationStatus !== 'CONFIRMED' && (
          <M3Button label="Confirm Attending" tone="green" variant="tonal" compact onPress={onConfirmAttendance} />
        )}
        <M3Button
          label={roleView === 'GUARDIAN' ? 'View Class Details' : 'Watch Replay'}
          tone="green"
          variant={isCompleted ? 'filled' : 'tonal'}
          compact
          onPress={onReplay}
        />
      </View>
    </M3Card>
  );
}

export function OfflineDownloadCard({
  record,
  onPlay,
  onRenew,
  onRemove,
}: {
  record: {
    subject: string;
    platform: string;
    state: string;
    progressPct: number;
    sizeBytes: number;
    expiresAt: string;
  };
  onPlay: () => void;
  onRenew: () => void;
  onRemove: () => void;
}) {
  const expired = Date.parse(record.expiresAt) <= Date.now();
  return (
    <M3Card accent={expired ? 'red' : 'green'}>
      <View style={styles.rowBetween}>
        <Text allowFontScaling style={styles.cardTitle}>{record.subject}</Text>
        <M3Chip tone={expired ? 'red' : 'green'} label={expired ? 'EXPIRED' : record.state} />
      </View>
      <Text allowFontScaling style={styles.meta}>
        DRM: {record.platform} · {Math.max(1, Math.round(record.sizeBytes / 1024))} KB
      </Text>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${Math.min(100, record.progressPct)}%` }]} />
      </View>
      <Text allowFontScaling style={styles.subMeta}>
        Offline license expires: {new Date(record.expiresAt).toLocaleString()}
      </Text>
      <View style={styles.actionRow}>
        <M3Button label="Play Offline" tone="blue" compact onPress={onPlay} />
        <M3Button label="Renew / Retry" tone="neutral" variant="outlined" compact onPress={onRenew} />
        <M3Button label="Remove" tone="red" variant="tonal" compact onPress={onRemove} />
      </View>
    </M3Card>
  );
}

export function M3NavRail({
  activeTab,
  onSelect,
}: {
  activeTab: 'Classes' | 'Homework' | 'Discover' | 'Downloads';
  onSelect: (tab: 'Classes' | 'Homework' | 'Discover' | 'Downloads') => void;
}) {
  const items: Array<{ key: 'Classes' | 'Homework' | 'Discover' | 'Downloads'; label: string; badge: string }> = [
    { key: 'Classes', label: 'Classes', badge: 'C' },
    { key: 'Homework', label: 'Homework', badge: 'H' },
    { key: 'Discover', label: 'Discover', badge: 'D' },
    { key: 'Downloads', label: 'Offline', badge: 'O' },
  ];
  return (
    <View style={styles.navRail} accessibilityRole="tablist">
      {items.map((item) => {
        const active = activeTab === item.key;
        return (
          <Pressable
            key={item.key}
            onPress={() => onSelect(item.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={styles.railItem}
          >
            <View style={[styles.railIndicator, active && styles.railIndicatorActive]}>
              <Text style={[styles.railIconText, active && { color: M3_COLORS.onPrimaryContainer }]}>
                {item.badge}
              </Text>
            </View>
            <Text allowFontScaling style={[styles.railLabel, active && styles.railLabelActive]}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  googleStripe: { height: 5, flexDirection: 'row', width: '100%' },
  accentBar: { height: 5, width: '100%' },
  card: {
    backgroundColor: M3_COLORS.surfaceContainerLowest,
    borderRadius: M3_RADIUS.xl,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    overflow: 'hidden',
    ...M3_ELEVATION.level1.native,
  },
  cardBody: { padding: M3_SPACING.lg, gap: 6 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: M3_COLORS.onSurface, flexShrink: 1 },
  headline: { fontSize: 13, fontWeight: '600', color: M3_COLORS.primary },
  meta: { fontSize: 13, color: M3_COLORS.onSurfaceVariant, lineHeight: 18 },
  subMeta: { fontSize: 11, color: M3_COLORS.outline },
  timePill: {
    fontSize: 12,
    fontWeight: '600',
    color: M3_COLORS.onSurface,
    backgroundColor: M3_COLORS.surfaceContainerLow,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: M3_RADIUS.md,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    marginTop: 2,
  },
  price: { fontSize: 22, fontWeight: '800', color: M3_COLORS.onSurface, marginTop: 2 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  chip: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: M3_RADIUS.full, borderWidth: 1 },
  chipText: { fontSize: 11, fontWeight: '700' },
  button: {
    minHeight: 44,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: M3_RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonCompact: { minHeight: 38, paddingHorizontal: 14, paddingVertical: 8 },
  buttonText: { fontSize: 14, fontWeight: '700' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: M3_COLORS.onSurface, textAlign: 'center' },
  emptyDesc: { fontSize: 13, color: M3_COLORS.onSurfaceVariant, textAlign: 'center', marginTop: 4 },
  progressTrack: { height: 6, borderRadius: 99, backgroundColor: M3_COLORS.surfaceContainerHigh, overflow: 'hidden', marginVertical: 4 },
  progressFill: { height: 6, backgroundColor: M3_COLORS.secondary, borderRadius: 99 },
  navRail: {
    width: 84,
    backgroundColor: '#FFFFFF',
    borderRightWidth: 1,
    borderRightColor: M3_COLORS.outlineVariant,
    paddingVertical: 16,
    alignItems: 'center',
    gap: 16,
  },
  railItem: { alignItems: 'center', gap: 4, width: '100%' },
  railIndicator: {
    width: 56,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  railIndicatorActive: { backgroundColor: M3_COLORS.primaryContainer },
  railIconText: { fontSize: 14, fontWeight: '800', color: M3_COLORS.onSurfaceVariant },
  railLabel: { fontSize: 11, fontWeight: '600', color: M3_COLORS.onSurfaceVariant },
  railLabelActive: { color: M3_COLORS.onSurface, fontWeight: '700' },
});
