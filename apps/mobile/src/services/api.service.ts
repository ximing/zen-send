import { Service } from '@rabjs/react';
import { AuthService } from './auth.service';

interface ApiResponse<T> {
  success: boolean;
  data: T;
  statusCode: number;
}

export class ApiService extends Service {
  private get authService(): AuthService {
    return this.resolve(AuthService);
  }

  private get baseUrl(): string {
    return this.authService.serverUrlWithProtocol;
  }

  private isRefreshing = false;
  private refreshPromise: Promise<void> | null = null;
  private readonly REQUEST_TIMEOUT_MS = 15000;

  private async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    console.log('[API] Request:', options.method || 'GET', url);
    console.log('[API] BaseUrl:', this.baseUrl);

    const makeRequest = async (): Promise<Response> => {
      const authHeaders = this.authService.getAuthHeaders();
      const controller = new AbortController();
      const externalSignal = options.signal;
      let timedOut = false;

      const onExternalAbort = () => controller.abort();
      if (externalSignal) {
        if (externalSignal.aborted) {
          controller.abort();
        } else {
          externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }

      const timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, this.REQUEST_TIMEOUT_MS);

      try {
        return await fetch(url, {
          ...options,
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders,
            ...options.headers,
          },
        });
      } catch (err) {
        if (timedOut) {
          throw new Error('Request timed out');
        }
        throw err;
      } finally {
        clearTimeout(timeoutId);
        externalSignal?.removeEventListener('abort', onExternalAbort);
      }
    };

    let response = await makeRequest();

    // Handle 401 with token refresh (avoid infinite loops)
    if (response.status === 401 && !this.isRefreshing && !path.includes('/auth/refresh')) {
      this.isRefreshing = true;
      this.refreshPromise = this.authService.doRefreshToken().finally(() => {
        this.refreshPromise = null;
      });
      try {
        await this.refreshPromise;
        response = await makeRequest();
      } catch {
        this.authService.handleUnauthorized();
        throw new Error('Unauthorized');
      } finally {
        this.isRefreshing = false;
      }
    }

    // If another request is already refreshing tokens, wait for it and retry
    if (
      response.status === 401 &&
      this.isRefreshing &&
      this.refreshPromise &&
      !path.includes('/auth/refresh')
    ) {
      try {
        await this.refreshPromise;
        response = await makeRequest();
      } catch {
        throw new Error('Unauthorized');
      }
    }

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Request failed' }));
      throw new Error(error.error || `HTTP ${response.status}`);
    }

    const result: ApiResponse<T> = await response.json();
    console.log(
      '[API] Response:',
      options.method || 'GET',
      url,
      'status:',
      response.status,
      'success:',
      result.success
    );

    if (!result.success) {
      const errorMessage = typeof result.data === 'string' ? result.data : 'Request failed';
      throw new Error(errorMessage);
    }

    return result.data;
  }

  async get<T>(path: string, init?: { signal?: AbortSignal }): Promise<T> {
    return this.request<T>(path, { method: 'GET', signal: init?.signal });
  }

  async post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, {
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async delete<T>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'DELETE' });
  }

  async patch<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, {
      method: 'PATCH',
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async uploadPresignedUrl(
    presignedUrl: string,
    fileUri: string,
    contentType: string
  ): Promise<void> {
    const response = await fetch(presignedUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
      },
      body: {
        uri: fileUri,
        type: contentType,
        name: 'avatar',
      } as any,
    });
    if (!response.ok) {
      throw new Error(`Upload failed: HTTP ${response.status}`);
    }
  }

  async cancelUpload(sessionId: string): Promise<void> {
    await this.delete(`/api/transfers/${sessionId}`);
  }

  async deleteTransfer(sessionId: string): Promise<void> {
    await this.delete(`/api/transfers/${sessionId}`);
  }

  async getTransferDownloadUrl(transferId: string): Promise<string> {
    return this.get<{ downloadUrl: string }>(`/api/transfers/${transferId}/download`).then(
      (res) => res.downloadUrl
    );
  }

  async getTransferFile(transferId: string): Promise<Blob> {
    const downloadUrl = await this.getTransferDownloadUrl(transferId);
    const response = await fetch(downloadUrl);
    if (!response.ok) throw new Error('Failed to download file');
    return response.blob();
  }

  async getTransferExternalLink(transferId: string): Promise<{ url: string; expiresAt: number }> {
    return this.get<{ url: string; expiresAt: number }>(
      `/api/transfers/${transferId}/external-link`
    );
  }
}
