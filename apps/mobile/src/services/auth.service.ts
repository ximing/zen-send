import { Service } from '@rabjs/react';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  LoginRequest,
  OidcAccountResponse,
  OidcStatusResponse,
  RegisterRequest,
} from '@zen-send/dto';
import type { AuthTokens } from '@zen-send/shared';
import { ApiService } from './api.service';
import {
  MOBILE_OIDC_REDIRECT_URI,
  createPkcePair,
  oidcErrorText,
  parseOidcCallbackUrl,
} from '../lib/oidc';

const TOKEN_KEY = 'zen_send_tokens';
const SERVER_URL_KEY = 'zen_send_server_url';
const DEVICE_ID_KEY = 'zen_send_device_id';
const DEFAULT_SERVER_URL = 'https://zs.aimo.plus';

export class OidcCancelledError extends Error {
  constructor() {
    super('已取消统一账号登录');
    this.name = 'OidcCancelledError';
  }
}

export class AuthService extends Service {
  accessToken: string | null = null;
  refreshToken: string | null = null;
  user: { id: string; email: string; nickname?: string; avatarUrl?: string } | null = null;
  serverUrl: string = DEFAULT_SERVER_URL;
  isLoading: boolean = true;

  constructor() {
    super();
    this.init();
  }

  get apiService() {
    return this.resolve(ApiService);
  }

  get serverUrlWithProtocol(): string {
    return this.serverUrl.trim().replace(/\/+$/, '');
  }

  private normalizeUrl(url: string): string {
    return url.trim().replace(/\/+$/, '');
  }

  private async init() {
    try {
      await Promise.all([this.loadTokens(), this.loadServerUrl()]);
    } finally {
      this.isLoading = false;
    }
  }

  private async loadServerUrl() {
    try {
      const stored = await AsyncStorage.getItem(SERVER_URL_KEY);
      if (stored) {
        this.serverUrl = this.normalizeUrl(stored);
      }
    } catch {
      // Use default
    }
  }

  async saveServerUrl(url: string): Promise<void> {
    const normalized = this.normalizeUrl(url);
    this.serverUrl = normalized;
    await AsyncStorage.setItem(SERVER_URL_KEY, normalized);
  }

  async loadDeviceId(): Promise<string> {
    try {
      const stored = await AsyncStorage.getItem(DEVICE_ID_KEY);
      if (stored && stored.startsWith('mobile-')) {
        return stored;
      }
    } catch {
      // Generate new ID on error
    }
    const newId = 'mobile-' + Math.random().toString(36).slice(2);
    await this.saveDeviceId(newId);
    return newId;
  }

  async saveDeviceId(deviceId: string): Promise<void> {
    await AsyncStorage.setItem(DEVICE_ID_KEY, deviceId);
  }

  get isAuthenticated() {
    return !!this.accessToken;
  }

  private async loadTokens() {
    try {
      const stored = await SecureStore.getItemAsync(TOKEN_KEY);
      if (stored) {
        const tokens: AuthTokens = JSON.parse(stored);
        this.accessToken = tokens.accessToken;
        this.refreshToken = tokens.refreshToken;
        this.user = tokens.user;
      }
    } catch {
      await SecureStore.deleteItemAsync(TOKEN_KEY);
    }
  }

  private async saveTokens(tokens: AuthTokens) {
    await SecureStore.setItemAsync(TOKEN_KEY, JSON.stringify(tokens));
    this.accessToken = tokens.accessToken;
    this.refreshToken = tokens.refreshToken;
    this.user = tokens.user;
  }

  // For QR code login - directly set tokens from scanned data
  async setTokens(tokens: AuthTokens): Promise<void> {
    await this.saveTokens(tokens);
  }

  async getOidcStatus(serverUrl?: string): Promise<OidcStatusResponse> {
    const base = this.normalizeUrl(serverUrl ?? this.serverUrl);
    if (!base.startsWith('http://') && !base.startsWith('https://')) {
      return { enabled: false };
    }
    try {
      const response = await fetch(`${base}/api/auth/oidc/status`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return { enabled: false };
      const data = (await response.json()) as { enabled?: boolean };
      return { enabled: Boolean(data.enabled) };
    } catch {
      return { enabled: false };
    }
  }

  async getOidcAccount(): Promise<OidcAccountResponse | null> {
    if (!this.accessToken) return null;
    try {
      return await this.apiService.get<OidcAccountResponse>('/api/auth/oidc/account');
    } catch {
      return null;
    }
  }

  async loginWithOidc(serverUrl: string): Promise<void> {
    const base = this.normalizeUrl(serverUrl);
    if (!base.startsWith('http://') && !base.startsWith('https://')) {
      throw new Error('请输入有效的服务器地址');
    }

    const { state, verifier, challenge } = await createPkcePair();
    const startUrl =
      `${base}/api/auth/oidc/start?client=mobile` +
      `&state=${encodeURIComponent(state)}` +
      `&challenge=${encodeURIComponent(challenge)}`;

    const result = await WebBrowser.openAuthSessionAsync(startUrl, MOBILE_OIDC_REDIRECT_URI);

    if (result.type === 'cancel' || result.type === 'dismiss') {
      throw new OidcCancelledError();
    }
    if (result.type !== 'success' || !result.url) {
      throw new Error(oidcErrorText(null));
    }

    const parsed = parseOidcCallbackUrl(result.url);
    if (!parsed.state || parsed.state !== state) {
      throw new Error(oidcErrorText('OIDC_STATE'));
    }
    if (parsed.error) {
      throw new Error(oidcErrorText(parsed.error));
    }
    if (!parsed.code) {
      throw new Error(oidcErrorText('OIDC_STATE'));
    }

    const response = await fetch(`${base}/api/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ code: parsed.code, verifier }),
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.message || err.error || oidcErrorText('OIDC_STATE'));
    }

    const payload = await response.json();
    if (!payload.success || !payload.data) {
      throw new Error(typeof payload.data === 'string' ? payload.data : oidcErrorText(null));
    }

    await this.saveServerUrl(base);
    await this.saveTokens(payload.data);
  }

  async login(request: LoginRequest, serverUrl: string): Promise<void> {
    const base = this.normalizeUrl(serverUrl);
    await this.saveServerUrl(base);
    const response = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Login failed' }));
      throw new Error(error.message || error.error || `HTTP ${response.status}`);
    }

    const result = await response.json();
    if (!result.success) {
      throw new Error(typeof result.data === 'string' ? result.data : 'Login failed');
    }

    await this.saveTokens(result.data);
  }

  async register(request: RegisterRequest): Promise<void> {
    const response = await fetch(`${this.serverUrlWithProtocol}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Registration failed' }));
      throw new Error(error.message || error.error || `HTTP ${response.status}`);
    }

    const result = await response.json();
    if (!result.success) {
      throw new Error(typeof result.data === 'string' ? result.data : 'Registration failed');
    }

    await this.saveTokens(result.data);
  }

  async logout(): Promise<void> {
    try {
      if (this.accessToken && this.refreshToken) {
        await fetch(`${this.serverUrlWithProtocol}/api/auth/logout`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.accessToken}`,
          },
          body: JSON.stringify({ refreshToken: this.refreshToken }),
        });
      }
    } finally {
      await SecureStore.deleteItemAsync(TOKEN_KEY);
      this.accessToken = null;
      this.refreshToken = null;
      this.user = null;
    }
  }

  async doRefreshToken(): Promise<void> {
    if (!this.refreshToken) {
      throw new Error('No refresh token');
    }
    const response = await fetch(`${this.serverUrlWithProtocol}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: this.refreshToken }),
    });

    if (!response.ok) {
      this.handleUnauthorized();
      throw new Error('Token refresh failed');
    }

    const result = await response.json();
    if (!result.success) {
      throw new Error('Token refresh failed');
    }

    await this.saveTokens(result.data);
  }

  handleUnauthorized(): void {
    this.accessToken = null;
    this.refreshToken = null;
    this.user = null;
    SecureStore.deleteItemAsync(TOKEN_KEY).catch(console.error);
  }

  getAuthHeaders(): Record<string, string> {
    if (!this.accessToken) return {};
    return { Authorization: `Bearer ${this.accessToken}` };
  }
}
