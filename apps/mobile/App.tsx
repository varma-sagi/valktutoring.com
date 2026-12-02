import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, DefaultTheme, type LinkingOptions } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import * as Linking from 'expo-linking';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { getStoredSession, mobileApiFetch } from './src/services/api';
import { syncEntitlementsOnReconnect } from './src/services/offlineDrmManager';
import { LoginScreen } from './src/screens/LoginScreen';
import { ClassesScreen } from './src/screens/ClassesScreen';
import { AssignmentsScreen } from './src/screens/AssignmentsScreen';
import { DiscoverAndBuyScreen } from './src/screens/DiscoverAndBuyScreen';
import { LiveClassroomScreen } from './src/screens/LiveClassroomScreen';
import { ReplayAndNotesScreen } from './src/screens/ReplayAndNotesScreen';
import { DownloadsScreen } from './src/screens/DownloadsScreen';
import { M3GoogleStripe, M3NavRail } from './src/components/M3Components';
import { M3_COLORS, useResponsiveLayout } from './src/theme/m3';

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

const M3NavigationTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: M3_COLORS.primary,
    background: M3_COLORS.surface,
    card: '#FFFFFF',
    text: M3_COLORS.onSurface,
    border: M3_COLORS.outlineVariant,
    notification: M3_COLORS.brandRed,
  },
};

const linking: LinkingOptions<any> = {
  prefixes: [Linking.createURL('/'), 'valk://', 'https://app.valklearning.example'],
  config: {
    screens: {
      HomeTabs: '',
      LiveClassroom: 'classroom/:bookingId',
      ReplayAndNotes: 'replay/:bookingId',
    },
  },
};

function AdaptiveHome({
  navigation,
  user,
  onSignedOut,
}: {
  navigation: any;
  user: any;
  onSignedOut: () => void;
}) {
  const { useNavRail } = useResponsiveLayout();
  const [railTab, setRailTab] = useState<'Classes' | 'Homework' | 'Discover' | 'Downloads'>('Classes');

  if (useNavRail) {
    return (
      <View style={{ flex: 1, backgroundColor: M3_COLORS.surface }}>
        <M3GoogleStripe />
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <M3NavRail activeTab={railTab} onSelect={setRailTab} />
          <View style={{ flex: 1 }}>
            {railTab === 'Classes' && (
              <ClassesScreen navigation={navigation} user={user} onSignedOut={onSignedOut} />
            )}
            {railTab === 'Homework' && <AssignmentsScreen user={user} />}
            {railTab === 'Discover' && <DiscoverAndBuyScreen />}
            {railTab === 'Downloads' && <DownloadsScreen />}
          </View>
        </View>
      </View>
    );
  }

  return (
    <Tabs.Navigator
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: '#FFFFFF' },
        headerTintColor: M3_COLORS.onSurface,
        tabBarActiveTintColor: M3_COLORS.primary,
        tabBarInactiveTintColor: M3_COLORS.onSurfaceVariant,
        tabBarStyle: {
          backgroundColor: '#FFFFFF',
          borderTopColor: M3_COLORS.outlineVariant,
          height: 64,
          paddingBottom: 8,
          paddingTop: 6,
        },
        tabBarLabelStyle: { fontSize: 12, fontWeight: '700' },
      }}
    >
      <Tabs.Screen name="Classes" options={{ title: 'Classes' }}>
        {(props) => <ClassesScreen {...props} user={user} onSignedOut={onSignedOut} />}
      </Tabs.Screen>
      <Tabs.Screen name="Homework" options={{ title: 'Homework' }}>
        {() => <AssignmentsScreen user={user} />}
      </Tabs.Screen>
      <Tabs.Screen name="Discover" component={DiscoverAndBuyScreen} options={{ title: 'Discover' }} />
      <Tabs.Screen name="Downloads" component={DownloadsScreen} options={{ title: 'Offline' }} />
    </Tabs.Navigator>
  );
}

export default function App() {
  const [user, setUser] = useState<any | null>(null);
  const [booted, setBooted] = useState(false);

  useEffect(() => {
    Notifications.requestPermissionsAsync().catch(() => {});
    (async () => {
      const { token } = await getStoredSession();
      if (token) {
        try {
          const me = await mobileApiFetch('/api/v1/auth/me');
          setUser(me.user);
          await syncEntitlementsOnReconnect();
        } catch {
          // Offline mode fallback
        }
      }
      setBooted(true);
    })();
  }, []);

  if (!booted) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {!user ? (
        <LoginScreen onSignedIn={setUser} />
      ) : (
        <NavigationContainer linking={linking} theme={M3NavigationTheme}>
          <Stack.Navigator
            screenOptions={{
              headerStyle: { backgroundColor: '#FFFFFF' },
              headerTintColor: M3_COLORS.onSurface,
              headerTitleStyle: { fontWeight: '700' },
            }}
          >
            <Stack.Screen name="HomeTabs" options={{ headerShown: false }}>
              {(props) => <AdaptiveHome {...props} user={user} onSignedOut={() => setUser(null)} />}
            </Stack.Screen>
            <Stack.Screen name="LiveClassroom" component={LiveClassroomScreen} options={{ title: 'Live Classroom' }} />
            <Stack.Screen name="ReplayAndNotes" component={ReplayAndNotesScreen} options={{ title: 'Lesson Recap & Notes' }} />
          </Stack.Navigator>
        </NavigationContainer>
      )}
    </SafeAreaProvider>
  );
}
