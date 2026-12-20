import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useService } from '@rabjs/react';
import { AuthService } from '../../src/services/auth.service';
import { ThemeService } from '../../src/services/theme.service';

WebBrowser.maybeCompleteAuthSession();

export default function OidcCallbackFallbackScreen() {
  const router = useRouter();
  const authService = useService(AuthService);
  const themeService = useService(ThemeService);

  useEffect(() => {
    const timer = setTimeout(() => {
      router.replace(authService.isAuthenticated ? '/(main)' : '/(auth)/login');
    }, 500);
    return () => clearTimeout(timer);
  }, [authService.isAuthenticated, router]);

  return (
    <View style={[styles.container, { backgroundColor: themeService.colors.bgPrimary }]}>
      <ActivityIndicator size="large" color={themeService.colors.accent} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
