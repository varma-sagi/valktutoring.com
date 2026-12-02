import React, { useEffect, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatTimeZoneLabel } from '@tutoring/shared';
import { mobileApiFetch } from '../services/api';
import { M3Button, M3Card, M3Chip, M3EmptyState } from '../components/M3Components';
import { M3_COLORS, M3_RADIUS } from '../theme/m3';

export function AssignmentsScreen({ user }: { user: any }) {
  const [assignments, setAssignments] = useState<any[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [feedbacks, setFeedbacks] = useState<Record<string, string>>({});
  const [refreshing, setRefreshing] = useState(false);

  const isGuardian = user?.role === 'GUARDIAN';
  const isTeacher = user?.role === 'TEACHER';
  const viewerTz = user?.ianaTimeZone ?? 'America/Toronto';

  async function load() {
    setRefreshing(true);
    try {
      const res = await mobileApiFetch(`/api/v1/assignments?viewerTimeZone=${encodeURIComponent(viewerTz)}`);
      const list = res.assignments ?? [];
      setAssignments(list);
      if (user?.role === 'STUDENT') {
        const next: Record<string, string> = {};
        for (const a of list) {
          if (a.draft?.response_text) next[a.id] = a.draft.response_text;
        }
        setDrafts((prev) => ({ ...next, ...prev }));
      }
    } catch {
      // ignore offline
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function saveDraft(assignmentId: string) {
    try {
      await mobileApiFetch(`/api/v1/assignments/${assignmentId}/draft`, {
        method: 'PUT',
        json: { responseText: drafts[assignmentId] ?? '', attachments: [] },
      });
      Alert.alert('Private Draft Saved', 'Your draft is strictly private until you submit.');
      await load();
    } catch (err: any) {
      Alert.alert('Draft Error', err.message);
    }
  }

  async function submitWork(assignmentId: string) {
    try {
      const res = await mobileApiFetch(`/api/v1/assignments/${assignmentId}/submit`, {
        method: 'POST',
        json: { responseText: drafts[assignmentId] ?? '', attachments: [] },
      });
      Alert.alert('Submitted', `Submitted version v${res.submission.version}. Your teacher has been notified.`);
      setDrafts((prev) => ({ ...prev, [assignmentId]: '' }));
      await load();
    } catch (err: any) {
      Alert.alert('Submit Error', err.message);
    }
  }

  async function reviewWork(assignmentId: string, outcome: 'REVIEWED' | 'NEEDS_REVISION') {
    const fb = feedbacks[assignmentId]?.trim();
    if (!fb || fb.length < 2) {
      Alert.alert('Feedback Required', 'Enter written feedback first.');
      return;
    }
    try {
      await mobileApiFetch(`/api/v1/assignments/${assignmentId}/review`, {
        method: 'POST',
        json: { outcome, feedback: fb },
      });
      Alert.alert('Updated', outcome === 'REVIEWED' ? 'Marked Reviewed.' : 'Returned for revision.');
      setFeedbacks((prev) => ({ ...prev, [assignmentId]: '' }));
      await load();
    } catch (err: any) {
      Alert.alert('Review Error', err.message);
    }
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} tintColor={M3_COLORS.primary} />}
    >
      <M3Card accent="google">
        <M3Chip tone={isGuardian ? 'green' : 'blue'} label={isGuardian ? 'Guardian Read-Only Homework View' : isTeacher ? 'Teacher Review Queue' : 'My Homework'} />
        <Text allowFontScaling style={styles.title}>Assignments &amp; Feedback</Text>
        <Text allowFontScaling style={styles.sub}>
          Due dates shown in {formatTimeZoneLabel(viewerTz)}.
          {isGuardian ? ' Student drafts remain private until submitted.' : ''}
        </Text>
      </M3Card>

      {assignments.length === 0 ? (
        <M3EmptyState
          title="No homework assignments yet"
          description="Homework assigned during or after live lessons will appear here."
        />
      ) : (
        assignments.map((a) => (
          <M3Card
            key={a.id}
            accent={a.status === 'REVIEWED' ? 'green' : a.status === 'NEEDS_REVISION' ? 'red' : a.status === 'SUBMITTED' ? 'yellow' : 'blue'}
          >
            <View style={styles.rowBetween}>
              <Text allowFontScaling style={styles.cardTitle}>{a.title}</Text>
              <View style={{ flexDirection: 'row', gap: 4 }}>
                <M3Chip
                  tone={a.status === 'REVIEWED' ? 'green' : a.status === 'NEEDS_REVISION' ? 'red' : a.status === 'SUBMITTED' ? 'yellow' : 'blue'}
                  label={a.status}
                />
                {a.isOverdue && <M3Chip tone="red" label="Overdue" />}
              </View>
            </View>
            <Text allowFontScaling style={styles.meta}>{a.instructions}</Text>
            <Text allowFontScaling style={styles.dueText}>
              Due: {a.dueDisplay?.fullLabel ?? a.dueAtUtc}
            </Text>

            {(a.submissions ?? []).map((s: any) => (
              <View key={s.id} style={styles.subBox}>
                <Text style={styles.subTitle}>
                  Submission v{s.version} · {new Date(s.submitted_at).toLocaleString()}
                </Text>
                {s.response_text ? <Text style={styles.meta}>{s.response_text}</Text> : null}
                {s.teacher_feedback ? (
                  <Text style={styles.feedbackText}>Teacher Feedback: {s.teacher_feedback}</Text>
                ) : null}
              </View>
            ))}

            {!isGuardian && !isTeacher && (a.status === 'ASSIGNED' || a.status === 'NEEDS_REVISION' || a.allowResubmission) && (
              <View style={{ gap: 8, marginTop: 6 }}>
                <TextInput
                  multiline
                  value={drafts[a.id] ?? ''}
                  onChangeText={(t) => setDrafts({ ...drafts, [a.id]: t })}
                  placeholder="Write your homework answer (private draft until submitted)..."
                  style={styles.input}
                />
                <View style={styles.actionRow}>
                  <M3Button label="Save Private Draft" variant="outlined" tone="neutral" compact onPress={() => saveDraft(a.id)} />
                  <M3Button label="Submit Homework" tone="green" compact onPress={() => submitWork(a.id)} />
                </View>
              </View>
            )}

            {isTeacher && (a.submissions ?? []).length > 0 && (
              <View style={{ gap: 8, marginTop: 6 }}>
                <TextInput
                  multiline
                  value={feedbacks[a.id] ?? ''}
                  onChangeText={(t) => setFeedbacks({ ...feedbacks, [a.id]: t })}
                  placeholder="Write teacher feedback..."
                  style={styles.input}
                />
                <View style={styles.actionRow}>
                  <M3Button label="Approve (Reviewed)" tone="green" compact onPress={() => reviewWork(a.id, 'REVIEWED')} />
                  <M3Button label="Return for Revision" tone="red" variant="tonal" compact onPress={() => reviewWork(a.id, 'NEEDS_REVISION')} />
                </View>
              </View>
            )}
          </M3Card>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: M3_COLORS.surface },
  content: { padding: 16, gap: 14, paddingBottom: 32 },
  title: { fontSize: 20, fontWeight: '800', color: M3_COLORS.onSurface, marginTop: 4 },
  sub: { fontSize: 12, color: M3_COLORS.onSurfaceVariant },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  cardTitle: { fontSize: 15, fontWeight: '700', color: M3_COLORS.onSurface, flexShrink: 1 },
  meta: { fontSize: 13, color: M3_COLORS.onSurfaceVariant, lineHeight: 18 },
  dueText: { fontSize: 12, fontWeight: '700', color: M3_COLORS.primary },
  subBox: {
    backgroundColor: M3_COLORS.surfaceContainerLow,
    borderRadius: M3_RADIUS.md,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    padding: 10,
    gap: 4,
    marginTop: 4,
  },
  subTitle: { fontSize: 11, fontWeight: '700', color: M3_COLORS.onSurface },
  feedbackText: { fontSize: 12, fontWeight: '600', color: M3_COLORS.secondary, marginTop: 2 },
  input: {
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    backgroundColor: M3_COLORS.surfaceContainerLow,
    borderRadius: M3_RADIUS.md,
    padding: 10,
    minHeight: 64,
    fontSize: 13,
    color: M3_COLORS.onSurface,
  },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
