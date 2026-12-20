import { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useService, observer } from '@rabjs/react';
import { AuthService, OidcCancelledError } from '../../src/services/auth.service';
import { ThemeService } from '../../src/services/theme.service';
import QrScanner from '../../src/components/qr-scanner';

WebBrowser.maybeCompleteAuthSession();

function LoginScreen() {
  const router = useRouter();
  const authService = useService(AuthService);
  const themeService = useService(ThemeService);
  const colors = themeService.colors;

  const [serverUrl, setServerUrl] = useState(authService.serverUrl);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isOidcLoading, setIsOidcLoading] = useState(false);
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showQrScanner, setShowQrScanner] = useState(false);

  useEffect(() => {
    setServerUrl(authService.serverUrl);
  }, [authService.serverUrl]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      void authService.getOidcStatus(serverUrl).then((res) => {
        if (active) setOidcEnabled(res.enabled);
      });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [authService, serverUrl]);

  const handleQrScan = async ({
    tokens,
    serverUrl: scannedServerUrl,
  }: {
    tokens: { accessToken: string; refreshToken: string; user: { id: string; email: string } };
    serverUrl: string;
  }) => {
    setShowQrScanner(false);
    setIsLoading(true);
    setError(null);
    try {
      await authService.saveServerUrl(scannedServerUrl);
      await authService.setTokens(tokens);
      router.replace('/(main)');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'QR login failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleLogin = async () => {
    if (!email || !password) {
      setError('Please fill in all fields');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      await authService.login({ email, password }, serverUrl);
      router.replace('/(main)');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleOidcLogin = async () => {
    setIsOidcLoading(true);
    setError(null);
    try {
      await authService.loginWithOidc(serverUrl);
      router.replace('/(main)');
    } catch (err) {
      if (!(err instanceof OidcCancelledError)) {
        setError(err instanceof Error ? err.message : '统一账号登录失败');
      }
    } finally {
      setIsOidcLoading(false);
    }
  };

  const busy = isLoading || isOidcLoading;

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.bgPrimary }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <View style={styles.content}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>Zen Send</Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>Sign in to continue</Text>

        {error && (
          <View style={[styles.errorContainer, { backgroundColor: colors.accentSoft }]}>
            <Text style={[styles.errorText, { color: colors.accent }]}>{error}</Text>
          </View>
        )}

        <View style={styles.form}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>Server URL</Text>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: colors.bgSurface,
                color: colors.textPrimary,
                borderColor: colors.borderDefault,
              },
            ]}
            value={serverUrl}
            onChangeText={setServerUrl}
            placeholder="https://zs.aimo.plus"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
          />

          <Text style={[styles.label, { color: colors.textSecondary }]}>Email</Text>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: colors.bgSurface,
                color: colors.textPrimary,
                borderColor: colors.borderDefault,
              },
            ]}
            value={email}
            onChangeText={setEmail}
            placeholder="your@email.com"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
          />

          <Text style={[styles.label, { color: colors.textSecondary }]}>Password</Text>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: colors.bgSurface,
                color: colors.textPrimary,
                borderColor: colors.borderDefault,
              },
            ]}
            value={password}
            onChangeText={setPassword}
            placeholder="Enter password"
            placeholderTextColor={colors.textMuted}
            secureTextEntry
          />

          <TouchableOpacity
            style={[
              styles.button,
              { backgroundColor: colors.accent },
              busy && styles.buttonDisabled,
            ]}
            onPress={handleLogin}
            disabled={busy}
          >
            {isLoading ? (
              <ActivityIndicator color={colors.bgSurface} />
            ) : (
              <Text style={[styles.buttonText, { color: colors.bgSurface }]}>Sign In</Text>
            )}
          </TouchableOpacity>

          {oidcEnabled && (
            <View style={[styles.oidcSection, { borderTopColor: colors.borderSubtle }]}>
              <TouchableOpacity
                style={[
                  styles.oidcButton,
                  {
                    backgroundColor: colors.bgSurface,
                    borderColor: colors.borderDefault,
                  },
                  busy && styles.buttonDisabled,
                ]}
                onPress={handleOidcLogin}
                disabled={busy}
              >
                {isOidcLoading ? (
                  <ActivityIndicator color={colors.textPrimary} />
                ) : (
                  <Text style={[styles.oidcButtonText, { color: colors.textPrimary }]}>
                    使用统一账号登录
                  </Text>
                )}
              </TouchableOpacity>
              <Text style={[styles.oidcHint, { color: colors.textMuted }]}>
                通过系统浏览器登录，同邮箱账号将自动关联
              </Text>
            </View>
          )}

          <TouchableOpacity
            style={styles.qrButton}
            onPress={() => setShowQrScanner(true)}
            disabled={busy}
          >
            <Text style={[styles.qrButtonText, { color: colors.accent }]}>SCAN QR CODE</Text>
          </TouchableOpacity>
        </View>
      </View>

      <QrScanner
        visible={showQrScanner}
        onClose={() => setShowQrScanner(false)}
        onScan={handleQrScan}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  title: {
    fontSize: 32,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 32,
  },
  errorContainer: {
    padding: 12,
    borderRadius: 8,
    marginBottom: 16,
  },
  errorText: {
    fontSize: 13,
    textAlign: 'center',
  },
  form: {
    gap: 4,
  },
  label: {
    fontSize: 12,
    marginBottom: 4,
    marginLeft: 4,
  },
  input: {
    height: 48,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 16,
    fontSize: 14,
    marginBottom: 12,
  },
  button: {
    height: 48,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  buttonText: {
    fontSize: 14,
    fontWeight: '500',
  },
  oidcSection: {
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: 1,
  },
  oidcButton: {
    height: 48,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  oidcButtonText: {
    fontSize: 14,
    fontWeight: '500',
  },
  oidcHint: {
    fontSize: 12,
    textAlign: 'center',
    marginTop: 8,
  },
  qrButton: {
    height: 48,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 12,
  },
  qrButtonText: {
    fontSize: 14,
    fontWeight: '500',
  },
});

export default observer(LoginScreen);
