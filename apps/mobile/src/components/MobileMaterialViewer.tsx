import React from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ParsedMaterialPreview } from '@tutoring/shared';
import { M3Button, M3Chip } from './M3Components';
import { M3_COLORS, M3_RADIUS } from '../theme/m3';

interface MobileMaterialViewerProps {
  material: {
    id: string;
    title: string;
    fileName: string;
    mimeType: string;
    materialKind?: string;
    externalUrl?: string | null;
    preview?: ParsedMaterialPreview | null;
    pageCount?: number;
  };
  currentPage: number;
  onSelectPage?: (page: number) => void;
}

export function MobileMaterialViewer({
  material,
  currentPage,
  onSelectPage,
}: MobileMaterialViewerProps) {
  const kind = material.materialKind || material.preview?.kind || 'PDF';
  const preview = material.preview;

  // 1. Live Website Presenter
  if (kind === 'WEBSITE' || material.externalUrl) {
    const targetUrl = material.externalUrl || preview?.externalUrl || material.fileName;
    return (
      <View style={styles.stageBox}>
        <View style={styles.rowBetween}>
          <M3Chip tone="green" label="Live Website" />
          <M3Chip tone="blue" label="Synced" />
        </View>
        <Text allowFontScaling style={styles.title}>{material.title}</Text>
        <Text allowFontScaling style={styles.urlBox} numberOfLines={2}>
          {targetUrl}
        </Text>
        <Text allowFontScaling style={styles.meta}>
          Tap below to open the shared website alongside your VALK classroom. (Desktop &amp; tablet browsers render websites embedded directly inline.)
        </Text>
        <View style={{ alignSelf: 'flex-start', marginTop: 4 }}>
          <M3Button
            label="Open Shared Website"
            tone="green"
            compact
            onPress={() => Linking.openURL(targetUrl).catch(() => {})}
          />
        </View>
      </View>
    );
  }

  // 2. PowerPoint Slide Stage (PPT / PPTX)
  if (kind === 'PPT' && preview?.slides && preview.slides.length > 0) {
    const idx = Math.max(0, Math.min(preview.slides.length - 1, currentPage - 1));
    const slide = preview.slides[idx];
    return (
      <View style={styles.stageBox}>
        <View style={styles.rowBetween}>
          <M3Chip tone="red" label={`PowerPoint · Slide ${slide.index} / ${preview.slides.length}`} />
        </View>
        <View style={styles.slideCanvas}>
          <Text allowFontScaling style={styles.slideTitle}>{slide.title}</Text>
          {slide.bullets.map((b, i) => (
            <Text key={i} allowFontScaling style={styles.bullet}>
              • {b}
            </Text>
          ))}
          {preview.note ? <Text style={styles.note}>{preview.note}</Text> : null}
        </View>
        {preview.slides.length > 1 && onSelectPage && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {preview.slides.map((s) => (
              <Pressable
                key={s.index}
                onPress={() => onSelectPage(s.index)}
                style={[styles.pill, s.index === slide.index && styles.pillActive]}
              >
                <Text style={[styles.pillText, s.index === slide.index && { color: '#FFFFFF' }]}>
                  {s.index}. {s.title.slice(0, 18)}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </View>
    );
  }

  // 3. Word Document Viewer (DOC / DOCX)
  if (kind === 'WORD' && preview?.paragraphs) {
    const perPage = 18;
    const totalPages = Math.max(1, Math.ceil(preview.paragraphs.length / perPage));
    const safePage = Math.max(1, Math.min(totalPages, currentPage));
    const slice = preview.paragraphs.slice((safePage - 1) * perPage, safePage * perPage);
    return (
      <View style={styles.stageBox}>
        <M3Chip tone="blue" label={`Word Doc · Page ${safePage} / ${totalPages}`} />
        <ScrollView style={styles.docScroll} nestedScrollEnabled>
          {slice.map((p, i) => (
            <Text key={i} allowFontScaling style={[styles.docPara, i === 0 && safePage === 1 && styles.slideTitle]}>
              {p}
            </Text>
          ))}
          {preview.note ? <Text style={styles.note}>{preview.note}</Text> : null}
        </ScrollView>
      </View>
    );
  }

  // 4. Excel Spreadsheet Viewer (XLS / XLSX / CSV)
  if (kind === 'EXCEL' && preview?.sheets && preview.sheets.length > 0) {
    const idx = Math.max(0, Math.min(preview.sheets.length - 1, currentPage - 1));
    const sheet = preview.sheets[idx];
    const maxCols = Math.max(1, ...sheet.rows.map((r) => r.length));
    return (
      <View style={styles.stageBox}>
        <View style={styles.rowBetween}>
          <M3Chip tone="green" label={`Excel · ${sheet.name}`} />
          <M3Chip tone="neutral" label={`${sheet.rows.length} rows`} />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator>
          <View style={styles.tableWrap}>
            {sheet.rows.slice(0, 40).map((row, ri) => (
              <View key={ri} style={[styles.tableRow, ri === 0 && styles.tableHeaderRow]}>
                {Array.from({ length: maxCols }).map((_, ci) => (
                  <Text
                    key={ci}
                    numberOfLines={2}
                    style={[styles.tableCell, ri === 0 && styles.tableHeaderCell]}
                  >
                    {row[ci] ?? ''}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
        {preview.sheets.length > 1 && onSelectPage && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {preview.sheets.map((sh, i) => (
              <Pressable
                key={sh.name}
                onPress={() => onSelectPage(i + 1)}
                style={[styles.pill, i === idx && styles.pillActive]}
              >
                <Text style={[styles.pillText, i === idx && { color: '#FFFFFF' }]}>{sh.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </View>
    );
  }

  // 5. PDF / Image Summary Stage
  return (
    <View style={styles.stageBox}>
      <M3Chip tone="blue" label={`${kind} · Page ${currentPage} / ${material.pageCount ?? 1}`} />
      <Text allowFontScaling style={styles.title}>{material.title}</Text>
      <Text allowFontScaling style={styles.meta}>
        {material.fileName} — synced privately inside your live classroom.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stageBox: {
    borderRadius: M3_RADIUS.lg,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    backgroundColor: '#FFFFFF',
    padding: 12,
    gap: 8,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  title: { fontSize: 15, fontWeight: '800', color: M3_COLORS.onSurface },
  urlBox: {
    fontSize: 12,
    color: M3_COLORS.primary,
    backgroundColor: M3_COLORS.surfaceContainerLow,
    padding: 8,
    borderRadius: M3_RADIUS.md,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
  },
  meta: { fontSize: 12, color: M3_COLORS.onSurfaceVariant, lineHeight: 17 },
  slideCanvas: {
    backgroundColor: M3_COLORS.surfaceContainerLow,
    borderRadius: M3_RADIUS.md,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    padding: 14,
    gap: 6,
    minHeight: 150,
  },
  slideTitle: { fontSize: 17, fontWeight: '800', color: M3_COLORS.onSurface, marginBottom: 4 },
  bullet: { fontSize: 13, color: M3_COLORS.onSurfaceVariant, lineHeight: 19 },
  docScroll: { maxHeight: 220, backgroundColor: M3_COLORS.surfaceContainerLow, borderRadius: M3_RADIUS.md, padding: 12 },
  docPara: { fontSize: 13, color: M3_COLORS.onSurface, lineHeight: 20, marginBottom: 8 },
  note: { fontSize: 11, color: M3_COLORS.tertiary, marginTop: 6 },
  tableWrap: { borderWidth: 1, borderColor: M3_COLORS.outlineVariant, borderRadius: 8, overflow: 'hidden' },
  tableRow: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: M3_COLORS.outlineVariant },
  tableHeaderRow: { backgroundColor: M3_COLORS.secondaryContainerSoft },
  tableCell: { width: 108, paddingHorizontal: 8, paddingVertical: 6, fontSize: 11, color: M3_COLORS.onSurface, borderRightWidth: 1, borderRightColor: M3_COLORS.outlineVariant },
  tableHeaderCell: { fontWeight: '800' },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: M3_RADIUS.full,
    backgroundColor: M3_COLORS.surfaceContainer,
  },
  pillActive: { backgroundColor: M3_COLORS.primary },
  pillText: { fontSize: 11, fontWeight: '700', color: M3_COLORS.onSurfaceVariant },
});
