import { Stack, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';
import { useService, observer } from '@rabjs/react';
import { AuthService } from '../../src/services/auth.service';
import { SocketService } from '../../src/services/socket.service';
import { ThemeService } from '../../src/services/theme.service';
import { DrawerProvider } from '../../src/components/drawer';

function MainLayoutInner() {
  const router = useRouter();
  const authService = useService(AuthService);
  const socketService = useService(SocketService);
  const themeService = useService(ThemeService);

  useEffect(() => {
    console.log(
      '[MainLayout] isLoading:',
      authService.isLoading,
      'isAuthenticated:',
      authService.isAuthenticated,
      'user:',
      !!authService.user
    );

    if (authService.isLoading) return;

    if (!authService.isAuthenticated) {
      router.replace('/(auth)/login');
      return;
    }

    if (authService.user) {
      authService.loadDeviceId().then((deviceId) => {
        console.log('[MainLayout] Calling connect with deviceId:', deviceId);
        const deviceType = Platform.OS === 'ios' ? 'ios' : 'android';
        socketService.connect(deviceId, 'Mobile Device', deviceType);
      });
    }

    return () => {
      socketService.disconnect();
    };
  }, [authService.isLoading, authService.isAuthenticated, authService.user]);

  if (authService.isLoading || !authService.isAuthenticated) {
    return (
      <View style={[styles.loading, { backgroundColor: themeService.colors.bgPrimary }]}>
        <ActivityIndicator size="large" color={themeService.colors.accent} />
      </View>
    );
  }

  return (
    <DrawerProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" options={{ animation: 'fade' }} />
        <Stack.Screen name="notes/index" options={{ animation: 'fade' }} />
        <Stack.Screen name="notes/[id]" />
        <Stack.Screen name="search" />
        <Stack.Screen name="downloads" />
        <Stack.Screen name="settings" />
      </Stack>
    </DrawerProvider>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
});

export default observer(MainLayoutInner);
