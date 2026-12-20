import {
  View,
  StyleSheet,
  Platform,
  TouchableOpacity,
  Text,
  KeyboardAvoidingView,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useEffect, useState, useCallback } from 'react';
import WebView, { type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import { useService, observer } from '@rabjs/react';
import { Ionicons } from '@expo/vector-icons';
import { AuthService } from '../../../src/services/auth.service';
import { ThemeService } from '../../../src/services/theme.service';

function NoteEditorScreenInner() {
  const { id, q, start, end } = useLocalSearchParams<{
    id: string;
    q?: string;
    start?: string;
    end?: string;
  }>();
  const router = useRouter();
  const authService = useService(AuthService);
  const themeService = useService(ThemeService);
  const colors = themeService.colors;
  const webViewRef = useRef<WebView>(null);
  const prevTokenRef = useRef(authService.accessToken);
  const navigatingBackRef = useRef(false);
  const [webReady, setWebReady] = useState(false);
  const [webError, setWebError] = useState(false);

  // Reload WebView if token refreshes
  useEffect(() => {
    if (prevTokenRef.current !== authService.accessToken) {
      prevTokenRef.current = authService.accessToken;
      webViewRef.current?.reload();
    }
  }, [authService.accessToken]);

  const handleBack = useCallback(() => {
    if (navigatingBackRef.current) return;
    navigatingBackRef.current = true;
    router.back();
  }, [router]);

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const data = JSON.parse(event.nativeEvent.data) as { type?: string };
        if (data.type === 'back') {
          handleBack();
        } else if (data.type === 'ready') {
          setWebReady(true);
          setWebError(false);
        }
      } catch {
        // Ignore non-JSON messages
      }
    },
    [handleBack]
  );

  // Fallback for older web deployments where the toolbar back button navigates to #/notes
  const handleNavigationStateChange = useCallback(
    (navState: WebViewNavigation) => {
      const url = navState.url || '';
      if (url.includes('#/notes') && !url.includes('#/notes/embed/')) {
        handleBack();
      }
    },
    [handleBack]
  );

  const displayName = encodeURIComponent(
    authService.user?.nickname ?? authService.user?.email ?? 'Mobile User'
  );
  const userId = authService.user?.id ?? '';
  const token = authService.accessToken ?? '';

  // In production the web app is served from the same server.
  // In dev, point serverUrl to the web dev server (port 5274) or build web first.
  const query = typeof q === 'string' ? q : '';
  const matchStart = typeof start === 'string' ? start : '';
  const matchEnd = typeof end === 'string' ? end : '';
  let embedUrl = `${authService.serverUrlWithProtocol}/#/notes/embed/${id}?access_token=${encodeURIComponent(token)}&user_id=${encodeURIComponent(userId)}&user_name=${displayName}&theme=${themeService.mode}`;
  if (query) {
    embedUrl += `&q=${encodeURIComponent(query)}`;
    if (matchStart && matchEnd) {
      embedUrl += `&start=${encodeURIComponent(matchStart)}&end=${encodeURIComponent(matchEnd)}`;
    }
  }

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.bgSurface }]}
      edges={['top', 'left', 'right', 'bottom']}
    >
      <KeyboardAvoidingView
        style={[styles.flex, { backgroundColor: colors.bgPrimary }]}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <WebView
          ref={webViewRef}
          source={{ uri: embedUrl }}
          style={[styles.flex, { backgroundColor: colors.bgPrimary }]}
          allowsInlineMediaPlayback
          keyboardDisplayRequiresUserAction={false}
          scrollEnabled={false}
          contentInsetAdjustmentBehavior="never"
          onMessage={handleMessage}
          onNavigationStateChange={handleNavigationStateChange}
          onLoadEnd={() => setWebReady(true)}
          onError={() => {
            setWebError(true);
            setWebReady(true);
          }}
        />

        {(!webReady || webError) && (
          <View style={[styles.fallbackOverlay, { backgroundColor: colors.bgPrimary }]}>
            <View
              style={[
                styles.fallbackHeader,
                { backgroundColor: colors.bgSurface, borderBottomColor: colors.borderSubtle },
              ]}
            >
              <TouchableOpacity onPress={handleBack} style={styles.backButton}>
                <Ionicons name="chevron-back" size={24} color={colors.textPrimary} />
              </TouchableOpacity>
              <Text style={[styles.fallbackTitle, { color: colors.textSecondary }]}>
                {webError ? '加载失败' : '加载中...'}
              </Text>
            </View>
            <View style={styles.fallbackBody}>
              {webError ? (
                <>
                  <Text style={[styles.errorText, { color: colors.textSecondary }]}>
                    无法加载笔记编辑器
                  </Text>
                  <TouchableOpacity
                    style={[styles.retryButton, { backgroundColor: colors.accent }]}
                    onPress={() => {
                      setWebError(false);
                      setWebReady(false);
                      webViewRef.current?.reload();
                    }}
                  >
                    <Text style={styles.retryButtonText}>重试</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <ActivityIndicator size="large" color={colors.accent} />
              )}
            </View>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  fallbackOverlay: {
    ...StyleSheet.absoluteFillObject,
  },
  fallbackHeader: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backButton: { padding: 4, marginRight: 8 },
  fallbackTitle: { fontSize: 14 },
  fallbackBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  errorText: { fontSize: 14 },
  retryButton: {
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderRadius: 18,
  },
  retryButtonText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
});

export default observer(NoteEditorScreenInner);
