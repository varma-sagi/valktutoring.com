import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { mobileApiFetch, saveSession } from '../services/api';
import { purgeAllOfflineDownloadsOnSignOut, syncEntitlementsOnReconnect } from '../services/offlineDrmManager';
import { M3Button, M3Card, M3Chip } from '../components/M3Components';
import { M3_COLORS, M3_RADIUS } from '../theme/m3';

interface LoginScreenProps {
  onSignedIn: (user: any) => void;
}

export function LoginScreen({ onSignedIn }: LoginScreenProps) {
  const [email, setEmail] = useState('student.arjun@lumina.test');
  const [password, setPassword] = useState('Password123!');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleLogin() {
    setLoading(true);
    setError(null);
    try {
      const res = await mobileApiFetch('/api/v1/auth/login', {
        method: 'POST',
        json: { email, password },
      });
      const { accountSwitched } = await saveSession(res.token, res.user.id);
      if (accountSwitched) {
        await purgeAllOfflineDownloadsOnSignOut();
      } else {
        await syncEntitlementsOnReconnect();
      }
      onSignedIn(res.user);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.cardWrap}>
            <M3Card accent="google">
              <View style={{ alignSelf: 'flex-start' }}>
                <M3Chip tone="blue" label="Single Unified Account" />
              </View>
              <Text allowFontScaling style={styles.brand} accessibilityLabel="VALK">
                <Text style={{ color: M3_COLORS.brandBlue }}>V</Text>
                <Text style={{ color: M3_COLORS.brandRed }}>A</Text>
                <Text style={{ color: M3_COLORS.brandYellow }}>L</Text>
                <Text style={{ color: M3_COLORS.brandGreen }}>K</Text>
              </Text>
              <Text allowFontScaling style={styles.tagline}>Value-Added Learning for Kids</Text>
              <Text allowFontScaling style={styles.subtitle}>
                Sign in with your account to access upcoming 1-on-1 sessions, live classrooms, searchable replays, private notes, and protected offline downloads.
              </Text>
              {error && (
                <View style={styles.errorBox}>
                  <Text allowFontScaling style={styles.errorText}>{error}</Text>
                </View>
              )}
              <TextInput
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                keyboardType="email-address"
                placeholder="Email"
                placeholderTextColor={M3_COLORS.outline}
                accessibilityLabel="Email address"
                style={styles.input}
              />
              <TextInput
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                placeholder="Password"
                placeholderTextColor={M3_COLORS.outline}
                accessibilityLabel="Password"
                style={styles.input}
              />
              <M3Button
                label={loading ? 'Signing in...' : 'Sign In'}
                tone="blue"
                disabled={loading}
                onPress={handleLogin}
              />
            </M3Card>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: M3_COLORS.surface },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  cardWrap: { maxWidth: 460, width: '100%', alignSelf: 'center' },
  brand: { fontSize: 30, fontWeight: '800', color: M3_COLORS.onSurface, marginTop: 6, letterSpacing: -0.5 },
  tagline: { fontSize: 13, fontWeight: '700', color: M3_COLORS.primary, marginBottom: 6 },
  subtitle: { fontSize: 13, color: M3_COLORS.onSurfaceVariant, marginBottom: 14, lineHeight: 19 },
  errorBox: {
    backgroundColor: M3_COLORS.errorContainerSoft,
    borderColor: M3_COLORS.errorContainer,
    borderWidth: 1,
    padding: 12,
    borderRadius: M3_RADIUS.md,
    marginBottom: 8,
  },
  errorText: { color: M3_COLORS.onErrorContainer, fontSize: 12, fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    backgroundColor: M3_COLORS.surfaceContainerLow,
    borderRadius: M3_RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 10,
    fontSize: 14,
    color: M3_COLORS.onSurface,
  },
});
