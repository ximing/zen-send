// Stub service - will be replaced in Task 3
import { Service } from '@rabjs/react';
import { getApiBaseUrl } from '../lib/env';
import { AuthService } from './auth.service';

interface ApiResponse<T> {
  success: boolean;
  data: T;
  statusCode: number;
}

export class ApiService extends Service {
  private baseUrl: string = '';

  constructor() {
    super();
    this.baseUrl = getApiBaseUrl();
  }

  private get authService() {
    return this.resolve(AuthService);
  }

  private async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const authHeaders = this.authService.getAuthHeaders();
    const response = await fetch(url, {
      ...options,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
        ...options.headers,
      },
    });

    if (!response.ok) {
      if (response.status === 401 && !path.includes('/api/auth/')) {
        // Handle 401 on authenticated endpoints by redirecting to login
        localStorage.removeItem('zen_send_tokens');
        window.location.href = '/#/login';
        throw new Error('Unauthorized');
      }
      const error = await response.json().catch(() => ({ error: 'Request failed' }));
      throw new Error(error.message || error.error || `HTTP ${response.status}`);
    }

    const result: ApiResponse<T> = await response.json();

    if (!result.success) {
      // Server returns { success: false, data: "error message" } for business logic errors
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

  async uploadPresignedUrl(presignedUrl: string, file: File): Promise<void> {
    const response = await fetch(presignedUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': file.type,
      },
      body: file,
    });
    if (!response.ok) {
      throw new Error(`Upload failed: HTTP ${response.status}`);
    }
  }

  async cancelUpload(sessionId: string): Promise<void> {
    // 取消上传通过删除 session 实现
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
