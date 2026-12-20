// Stub service - will be replaced in Task 3
import { Service } from '@rabjs/react';
import { ApiService } from './api.service';
import { getApiBaseUrl } from '../lib/env';
import type {
  LoginRequest,
  RegisterRequest,
  OidcAccountResponse,
  OidcBindStartResponse,
  OidcStatusResponse,
} from '@zen-send/dto';
import type { AuthTokens } from '@zen-send/shared';

const TOKEN_KEY = 'zen_send_tokens';

export class AuthService extends Service {
  accessToken: string | null = null;
  refreshToken: string | null = null;
  user: { id: string; email: string; nickname?: string; avatarUrl?: string } | null = null;

  constructor() {
    super();
    this.loadTokens();
  }

  get isAuthenticated() {
    return !!this.accessToken;
  }

  private loadTokens() {
    try {
      const stored = localStorage.getItem(TOKEN_KEY);
      if (stored) {
        const tokens: AuthTokens = JSON.parse(stored);
        this.accessToken = tokens.accessToken;
        this.refreshToken = tokens.refreshToken;
        this.user = tokens.user;
      }
    } catch {
      localStorage.removeItem(TOKEN_KEY);
    }
  }

  private saveTokens(tokens: AuthTokens) {
    localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens));
    this.accessToken = tokens.accessToken;
    this.refreshToken = tokens.refreshToken;
    this.user = tokens.user;
  }

  get apiService() {
    return this.resolve(ApiService);
  }

  async login(request: LoginRequest): Promise<void> {
    const tokens = await this.apiService.post<AuthTokens>('/api/auth/login', request);
    this.saveTokens(tokens);
  }

  async register(request: RegisterRequest): Promise<void> {
    const tokens = await this.apiService.post<AuthTokens>('/api/auth/register', request);
    this.saveTokens(tokens);
  }

  async getOidcStatus(): Promise<OidcStatusResponse> {
    const baseUrl = getApiBaseUrl();
    const response = await fetch(`${baseUrl}/api/auth/oidc/status`, {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (!response.ok) {
      return { enabled: false };
    }
    const data = (await response.json()) as { enabled?: boolean };
    return { enabled: Boolean(data.enabled) };
  }

  async exchangeOidcCode(code: string): Promise<void> {
    const tokens = await this.apiService.post<AuthTokens>('/api/auth/oidc/exchange', { code });
    this.saveTokens(tokens);
  }

  async getOidcAccount(): Promise<OidcAccountResponse> {
    return this.apiService.get<OidcAccountResponse>('/api/auth/oidc/account');
  }

  async startOidcBind(): Promise<string> {
    const result = await this.apiService.post<OidcBindStartResponse>('/api/auth/oidc/bind/start');
    return result.authorizeUrl;
  }

  async logout(): Promise<void> {
    try {
      if (this.refreshToken) {
        await this.apiService.post('/api/auth/logout', { refreshToken: this.refreshToken });
      }
    } finally {
      localStorage.removeItem(TOKEN_KEY);
      this.accessToken = null;
      this.refreshToken = null;
      this.user = null;
    }
  }

  async doRefreshToken(): Promise<void> {
    if (!this.refreshToken) {
      throw new Error('No refresh token');
    }
    const tokens = await this.apiService.post<AuthTokens>('/api/auth/refresh', {
      refreshToken: this.refreshToken,
    });
    this.saveTokens(tokens);
  }

  getAuthHeaders(): Record<string, string> {
    if (!this.accessToken) return {};
    return { Authorization: `Bearer ${this.accessToken}` };
  }
}
