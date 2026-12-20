import { Service } from '@rabjs/react';
import { AuthService } from '../../services/auth.service';
import { getApiBaseUrl } from '../../lib/env';
import { oidcErrorText, sanitizeClientReturnTo } from '../../lib/oidc-error-text';

export class LoginService extends Service {
  email = '';
  password = '';
  isLoading = false;
  error: string | null = null;
  oidcEnabled = false;
  oidcError: string | null = null;
  isExchangingOidc = false;

  get authService() {
    return this.resolve(AuthService);
  }

  async loadOidc(): Promise<void> {
    try {
      const status = await this.authService.getOidcStatus();
      this.oidcEnabled = status.enabled;
    } catch {
      this.oidcEnabled = false;
    }
  }

  noteOidcError(code: string | null): void {
    this.oidcError = oidcErrorText(code);
  }

  startOidc(returnTo = '/'): void {
    const safe = sanitizeClientReturnTo(returnTo);
    const baseUrl = getApiBaseUrl();
    window.location.assign(`${baseUrl}/api/auth/oidc/start?return=${encodeURIComponent(safe)}`);
  }

  async completeOidcLogin(code: string): Promise<boolean> {
    this.isExchangingOidc = true;
    this.oidcError = null;
    this.error = null;
    try {
      await this.authService.exchangeOidcCode(code);
      return true;
    } catch {
      this.oidcError = oidcErrorText('OIDC_STATE');
      return false;
    } finally {
      this.isExchangingOidc = false;
    }
  }

  async login(): Promise<boolean> {
    if (!this.email || !this.password) {
      this.error = 'Please fill in all fields';
      return false;
    }

    this.isLoading = true;
    this.error = null;
    this.oidcError = null;

    try {
      await this.authService.login({
        email: this.email,
        password: this.password,
      });
      return true;
    } catch (e) {
      this.error = e instanceof Error ? e.message : 'Login failed';
      return false;
    } finally {
      this.isLoading = false;
    }
  }
}
