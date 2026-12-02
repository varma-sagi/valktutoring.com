import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as Application from 'expo-application';

export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL ??
  (Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000');

const TOKEN_KEY = 'lumina_mobile_token';
const USER_ID_KEY = 'lumina_mobile_user_id';
const INSTALL_ID_KEY = 'lumina_app_install_id';

export async function getOrCreateInstallationId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(INSTALL_ID_KEY);
  if (existing) return existing;
  const generated = `${Platform.OS}-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  await SecureStore.setItemAsync(INSTALL_ID_KEY, generated);
  return generated;
}

export async function getDeviceIdentifier(): Promise<string> {
  if (Platform.OS === 'android') {
    return Application.getAndroidId() ?? (await getOrCreateInstallationId());
  }
  return (await Application.getIosIdForVendorAsync()) ?? (await getOrCreateInstallationId());
}

export async function getStoredSession(): Promise<{ token: string | null; userId: string | null }> {
  const [token, userId] = await Promise.all([
    SecureStore.getItemAsync(TOKEN_KEY),
    SecureStore.getItemAsync(USER_ID_KEY),
  ]);
  return { token, userId };
}

export async function saveSession(token: string, userId: string): Promise<{ accountSwitched: boolean }> {
  const prevUserId = await SecureStore.getItemAsync(USER_ID_KEY);
  const accountSwitched = Boolean(prevUserId && prevUserId !== userId);
  await Promise.all([
    SecureStore.setItemAsync(TOKEN_KEY, token),
    SecureStore.setItemAsync(USER_ID_KEY, userId),
  ]);
  return { accountSwitched };
}

export async function clearSession(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(TOKEN_KEY),
    SecureStore.deleteItemAsync(USER_ID_KEY),
  ]);
}

export async function mobileApiFetch<T = any>(
  path: string,
  opts: { method?: string; json?: unknown } = {}
): Promise<T> {
  const { token } = await getStoredSession();
  const deviceId = await getDeviceIdentifier();
  const headers: Record<string, string> = {
    'X-Client-Type': Platform.OS === 'ios' ? 'IOS' : 'ANDROID',
    'X-Device-Id': deviceId,
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  let body: string | undefined;
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: opts.method ?? 'GET',
    headers,
    body,
  });
  const text = await res.text();
  const parsed = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(parsed?.message ?? `Request failed (${res.status})`);
  }
  return parsed as T;
}
