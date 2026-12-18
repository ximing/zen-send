import { Service } from '@rabjs/react';
import { AuthService } from '../../services/auth.service';
import { ApiService } from '../../services/api.service';
import { SocketService } from '../../services/socket.service';
import { mergeRefreshedTransfers, upsertTransferSession } from './transfer-state';
import type { TransferSession } from '@zen-send/shared';

export type TransferFilter = 'all' | 'file' | 'text';
export type TimeFilter = 'all' | 'today' | 'week' | 'month';

export interface UploadingFile {
  id: string;
  name: string;
  size: number;
  type?: string;
  progress: number;
  status: 'pending' | 'uploading' | 'completed' | 'failed' | 'cancelled';
  sessionId?: string;
  error?: string;
  speed?: number;
  eta?: number;
  startTime?: number;
  uploadedBytes?: number;
}

export class HomeService extends Service {
  transfers: TransferSession[] = [];
  filter: TransferFilter = 'all';
  timeFilter: TimeFilter = 'all';
  searchQuery = '';
  isLoading = false;
  isLoadingOlder = false;
  error: string | null = null;
  uploadingFiles: UploadingFile[] = [];
  previewTransfer: TransferSession | null = null;
  deleteConfirmId: string | null = null;
  hasMore = true;
  localSendVersion = 0;
  incomingVersion = 0;
  private transfersRequestSeq = 0;
  private _fileData = new Map<
    string,
    { name: string; size: number; type?: string; data?: ArrayBuffer }
  >();

  get authService() {
    return this.resolve(AuthService);
  }

  get apiService() {
    return this.resolve(ApiService);
  }

  get socketService() {
    return this.resolve(SocketService);
  }

  get filteredTransfers() {
    let filtered = this.transfers;

    if (this.filter !== 'all') {
      filtered = filtered.filter((t) => t.items?.some((item) => item.type === this.filter));
    }

    if (this.timeFilter !== 'all') {
      const startOfTodaySec = Math.floor(new Date().setHours(0, 0, 0, 0) / 1000);
      const startOfWeekSec = startOfTodaySec - 7 * 24 * 60 * 60;
      const startOfMonthSec = startOfTodaySec - 30 * 24 * 60 * 60;

      filtered = filtered.filter((t) => {
        if (this.timeFilter === 'today') return t.createdAt >= startOfTodaySec;
        if (this.timeFilter === 'week') return t.createdAt >= startOfWeekSec;
        if (this.timeFilter === 'month') return t.createdAt >= startOfMonthSec;
        return true;
      });
    }

    if (this.searchQuery.trim()) {
      const query = this.searchQuery.toLowerCase();
      filtered = filtered.filter((t) => {
        const name = (t.originalFileName || '').toLowerCase();
        const textContent =
          t.items?.find((item) => item.type === 'text')?.content?.toLowerCase() || '';
        return name.includes(query) || textContent.includes(query);
      });
    }

    return filtered;
  }

  setSearchQuery(query: string) {
    this.searchQuery = query;
  }

  setTypeFilter(filter: TransferFilter) {
    this.filter = filter;
  }

  setTimeFilter(filter: TimeFilter) {
    this.timeFilter = filter;
  }

  setPreviewTransfer(transfer: TransferSession | null) {
    this.previewTransfer = transfer;
  }

  setDeleteConfirm(id: string | null) {
    this.deleteConfirmId = id;
  }

  markTransferComplete(sessionId: string) {
    const transfer = this.transfers.find((t) => t.id === sessionId);
    if (transfer) {
      transfer.status = 'completed';
      this.transfers = [...this.transfers];
    }
  }

  addTransfer(session: TransferSession): boolean {
    const { transfers, isNew } = upsertTransferSession(this.transfers, session);
    this.transfers = transfers;
    if (isNew) this.incomingVersion += 1;
    return isNew;
  }

  private getActiveUploadIds(): Set<string> {
    const ids = new Set<string>();
    for (const file of this.uploadingFiles) {
      if (file.status === 'pending' || file.status === 'uploading' || file.status === 'failed') {
        ids.add(file.id);
        if (file.sessionId) ids.add(file.sessionId);
      }
    }
    return ids;
  }

  private async fetchLatestTransfers(limit: number): Promise<{
    transfers: TransferSession[];
    hasMore: boolean;
  }> {
    return this.apiService.get<{
      transfers: TransferSession[];
      hasMore: boolean;
    }>(`/api/transfers?limit=${limit}`);
  }

  private applyFetchedTransfers(fetched: TransferSession[], hasMore: boolean) {
    const hadTransfers = this.transfers.length > 0;
    this.transfers = mergeRefreshedTransfers(
      this.transfers,
      fetched,
      this.getActiveUploadIds(),
      hasMore
    );
    if (!hadTransfers || this.transfers.length <= fetched.length) {
      this.hasMore = hasMore;
    }
  }

  async loadTransfers(limit = 50) {
    const seq = ++this.transfersRequestSeq;
    this.isLoading = true;
    this.error = null;
    try {
      const result = await this.fetchLatestTransfers(limit);
      if (seq !== this.transfersRequestSeq) return;
      this.applyFetchedTransfers(result.transfers || [], result.hasMore);
    } catch (e) {
      if (seq !== this.transfersRequestSeq) return;
      this.error = e instanceof Error ? e.message : 'Failed to load transfers';
    } finally {
      if (seq === this.transfersRequestSeq) this.isLoading = false;
    }
  }

  async refreshTransfers(limit = 50) {
    const seq = ++this.transfersRequestSeq;
    try {
      const result = await this.fetchLatestTransfers(limit);
      if (seq !== this.transfersRequestSeq) return;
      this.applyFetchedTransfers(result.transfers || [], result.hasMore);
    } catch {
      // Silent background refresh should not disrupt the current view.
    } finally {
      if (seq === this.transfersRequestSeq) this.isLoading = false;
    }
  }

  async loadOlderTransfers(limit = 50) {
    if (this.isLoadingOlder || !this.hasMore || this.transfers.length === 0) return;
    this.isLoadingOlder = true;
    try {
      const first = this.transfers[0];
      const result = await this.apiService.get<{
        transfers: TransferSession[];
        hasMore: boolean;
      }>(`/api/transfers?limit=${limit}&beforeCreatedAt=${first.createdAt}&beforeId=${first.id}`);
      const older = result.transfers || [];
      const existingIds = new Set(this.transfers.map((t) => t.id));
      const newTransfers = older.filter((t) => !existingIds.has(t.id));
      this.transfers = [...newTransfers, ...this.transfers];
      this.hasMore = result.hasMore;
    } catch (e) {
      this.error = e instanceof Error ? e.message : 'Failed to load older transfers';
    } finally {
      this.isLoadingOlder = false;
    }
  }

  async sendFiles(files: { name: string; size: number; type?: string; data?: ArrayBuffer }[]) {
    if (files.length === 0) return;

    if (this.filter === 'text') {
      this.filter = 'all';
    }
    this.localSendVersion += 1;

    for (const file of files) {
      const uploadId = `upload-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const uploadingFile: UploadingFile = {
        id: uploadId,
        name: file.name,
        size: file.size,
        type: file.type,
        progress: 0,
        status: 'pending',
      };
      this.uploadingFiles = [...this.uploadingFiles, uploadingFile];
      this._fileData.set(uploadId, {
        name: file.name,
        size: file.size,
        type: file.type,
        data: file.data,
      });

      const tempSession: TransferSession = {
        id: uploadId,
        userId: this.authService.user?.id || '',
        sourceDeviceId: 'web-device',
        targetDeviceId: null,
        status: 'pending',
        s3Bucket: '',
        s3Key: '',
        originalFileName: file.name,
        totalSize: file.size,
        chunkCount: 0,
        receivedChunks: 0,
        contentType: file.type || 'application/octet-stream',
        ttlExpiresAt: 0,
        createdAt: Math.floor(Date.now() / 1000),
        items: [
          {
            id: `temp-item-${uploadId}`,
            sessionId: uploadId,
            type: 'file',
            name: file.name,
            mimeType: file.type || 'application/octet-stream',
            size: file.size,
            content: undefined,
            thumbnailKey: undefined,
            storageType: 's3',
            createdAt: Math.floor(Date.now() / 1000),
          },
        ],
      };
      this.transfers = [...this.transfers, tempSession];

      this.executeUpload(uploadId, file);
    }
  }

  private async executeUpload(
    uploadId: string,
    file: { name: string; size: number; type?: string; data?: ArrayBuffer }
  ) {
    const TEXT_INLINE_MAX_SIZE = 10 * 1024;
    const CHUNK_SIZE = 5 * 1024 * 1024;
    const startTime = Date.now();
    const speedSamples: number[] = [];
    let lastUpdateTime = startTime;
    let lastUploadedBytes = 0;

    this.updateUploadStatus(uploadId, { startTime, uploadedBytes: 0 });

    const updateSpeedAndEta = (uploadedBytes: number) => {
      const now = Date.now();
      const elapsed = (now - lastUpdateTime) / 1000;
      const bytesDelta = uploadedBytes - lastUploadedBytes;

      if (elapsed >= 0.5 && bytesDelta > 0) {
        const currentSpeed = bytesDelta / elapsed;
        speedSamples.push(currentSpeed);
        if (speedSamples.length > 5) speedSamples.shift();

        const avgSpeed = speedSamples.reduce((a, b) => a + b, 0) / speedSamples.length;
        const remainingBytes = file.size - uploadedBytes;
        const eta = avgSpeed > 0 ? remainingBytes / avgSpeed : 0;

        this.updateUploadStatus(uploadId, { speed: avgSpeed, eta, uploadedBytes });
        lastUpdateTime = now;
        lastUploadedBytes = uploadedBytes;
      }
    };

    try {
      this.updateUploadStatus(uploadId, { status: 'uploading' });

      const sourceDeviceId = 'web-device';

      const isTextFile =
        file.type?.startsWith('text/') ||
        file.name.endsWith('.txt') ||
        file.name.endsWith('.md') ||
        file.name.endsWith('.json');

      if (isTextFile && file.data && file.size <= TEXT_INLINE_MAX_SIZE) {
        const content = new TextDecoder().decode(file.data);
        const { sessionId } = await this.apiService.post<{ sessionId: string }>(
          '/api/transfers/init',
          {
            sourceDeviceId,
            type: 'text',
            fileName: file.name,
            contentType: file.type || 'text/plain',
            totalSize: file.size,
            content,
          }
        );

        this.updateUploadStatus(uploadId, {
          status: 'completed',
          progress: 100,
          sessionId,
          speed: 0,
          eta: 0,
          uploadedBytes: file.size,
        });
        if (!this.socketService.isConnected) {
          void this.refreshTransfers();
        }
      } else {
        const chunkCount = Math.ceil(file.size / CHUNK_SIZE);
        const { sessionId, presignedUrls } = await this.apiService.post<{
          sessionId: string;
          presignedUrls: string[];
        }>('/api/transfers/init', {
          sourceDeviceId,
          type: 'file',
          fileName: file.name,
          contentType: file.type || 'application/octet-stream',
          totalSize: file.size,
          chunkCount,
        });

        this.updateUploadStatus(uploadId, { sessionId });

        const totalChunks = presignedUrls.length;
        let completedChunks = 0;

        await Promise.all(
          presignedUrls.map(async (url: string, index: number) => {
            const start = index * CHUNK_SIZE;
            const end = Math.min(start + CHUNK_SIZE, file.size);
            const chunk = file.data?.slice(start, end);

            if (!chunk) return;

            const etag = await this.uploadChunkToS3(url, chunk);

            await this.apiService.post(`/api/transfers/${sessionId}/chunks`, {
              chunkIndex: index,
              etag,
            });

            completedChunks++;
            const progress = Math.round((completedChunks / totalChunks) * 100);
            const uploadedBytes = Math.min(completedChunks * CHUNK_SIZE, file.size);
            this.updateUploadStatus(uploadId, { progress, uploadedBytes });
            updateSpeedAndEta(uploadedBytes);
          })
        );

        await this.apiService.post(`/api/transfers/${sessionId}/complete`);

        this.updateUploadStatus(uploadId, {
          status: 'completed',
          progress: 100,
          sessionId,
          speed: 0,
          eta: 0,
          uploadedBytes: file.size,
        });
        if (!this.socketService.isConnected) {
          void this.refreshTransfers();
        }
      }
    } catch (error) {
      this.updateUploadStatus(uploadId, {
        status: 'failed',
        error: error instanceof Error ? error.message : 'Upload failed',
      });
    }
  }

  private async uploadChunkToS3(url: string, chunk: ArrayBuffer): Promise<string> {
    const response = await fetch(url, {
      method: 'PUT',
      body: chunk,
      headers: { 'Content-Type': 'application/octet-stream' },
    });
    if (!response.ok) throw new Error(`Chunk upload failed: ${response.status}`);
    return response.headers.get('ETag') || '';
  }

  private updateUploadStatus(uploadId: string, updates: Partial<UploadingFile>) {
    const prev = this.uploadingFiles.find((f) => f.id === uploadId);
    const effectiveSessionId = updates.sessionId ?? prev?.sessionId;
    this.uploadingFiles = this.uploadingFiles.map((f) =>
      f.id === uploadId ? { ...f, ...updates } : f
    );

    if (updates.sessionId) {
      const hasServerSession = this.transfers.some(
        (t) => t.id === updates.sessionId && t.id !== uploadId && t.id !== prev?.sessionId
      );
      if (hasServerSession) {
        // Socket `transfer:new` arrived before the HTTP response; drop the temporary placeholder.
        this.transfers = this.transfers.filter(
          (t) => t.id !== uploadId && t.id !== prev?.sessionId
        );
      } else {
        this.transfers = this.transfers.map((t) =>
          t.id === uploadId || t.id === prev?.sessionId ? { ...t, id: updates.sessionId! } : t
        );
      }
    }

    if (updates.status === 'completed' && effectiveSessionId) {
      this.transfers = this.transfers.map((t) =>
        t.id === effectiveSessionId ? { ...t, status: 'completed' } : t
      );
      setTimeout(() => this.removeUpload(uploadId), 2000);
    }
  }

  private removeTransferForUpload(uploadId: string, sessionId?: string) {
    this.transfers = this.transfers.filter((t) => t.id !== uploadId && t.id !== sessionId);
  }

  async cancelUpload(uploadId: string) {
    const file = this.uploadingFiles.find((f) => f.id === uploadId);
    if (file?.sessionId) {
      try {
        await this.apiService.deleteTransfer(file.sessionId);
      } catch {
        // still drop the list item
      }
    }
    this.updateUploadStatus(uploadId, { status: 'cancelled' });
    this.removeTransferForUpload(uploadId, file?.sessionId);
    setTimeout(() => this.removeUpload(uploadId), 3000);
  }

  async discardFailedUpload(uploadId: string) {
    const file = this.uploadingFiles.find((f) => f.id === uploadId);
    if (file?.sessionId) {
      try {
        await this.apiService.deleteTransfer(file.sessionId);
      } catch {
        // ignore cleanup errors
      }
    }
    this.removeTransferForUpload(uploadId, file?.sessionId);
    this.removeUpload(uploadId);
  }

  removeUpload(uploadId: string) {
    this.uploadingFiles = this.uploadingFiles.filter((f) => f.id !== uploadId);
    this._fileData.delete(uploadId);
  }

  async retryUpload(uploadId: string) {
    const fileData = this._fileData.get(uploadId);
    if (!fileData) return;

    const existing = this.uploadingFiles.find((f) => f.id === uploadId);
    if (existing?.sessionId) {
      try {
        await this.apiService.deleteTransfer(existing.sessionId);
      } catch {
        // ignore cleanup of the previous failed session
      }
    }

    this.transfers = this.transfers.map((t) =>
      t.id === uploadId || t.id === existing?.sessionId
        ? { ...t, id: uploadId, status: 'pending' }
        : t
    );

    this.updateUploadStatus(uploadId, {
      status: 'pending',
      progress: 0,
      error: undefined,
      speed: 0,
      eta: 0,
      uploadedBytes: 0,
      sessionId: undefined,
    });

    this.executeUpload(uploadId, fileData);
  }

  async sendText(content: string) {
    const sourceDeviceId = 'web-device';
    const totalSize = new TextEncoder().encode(content).length;
    try {
      if (this.filter === 'file') {
        this.filter = 'all';
      }
      const result = await this.apiService.post<{ sessionId?: string }>('/api/transfers/init', {
        sourceDeviceId,
        type: 'text',
        fileName: 'text.txt',
        contentType: 'text/plain',
        totalSize,
        content,
      });
      this.localSendVersion += 1;

      // Insert optimistically if the socket event hasn't delivered the session yet;
      // when `transfer:new` arrives, `addTransfer` replaces it by `sessionId` with zero duplicates.
      const sessionId = result?.sessionId;
      if (sessionId && !this.transfers.some((t) => t.id === sessionId)) {
        const now = Math.floor(Date.now() / 1000);
        this.addTransfer({
          id: sessionId,
          userId: this.authService.user?.id || '',
          sourceDeviceId,
          targetDeviceId: null,
          status: 'completed',
          s3Bucket: '',
          s3Key: '',
          originalFileName: 'text.txt',
          totalSize,
          chunkCount: 0,
          receivedChunks: 0,
          contentType: 'text/plain',
          ttlExpiresAt: 0,
          createdAt: now,
          items: [
            {
              id: `optimistic-text-${sessionId}`,
              sessionId,
              type: 'text',
              name: 'text.txt',
              mimeType: 'text/plain',
              size: totalSize,
              content,
              thumbnailKey: undefined,
              storageType: 'db',
              createdAt: now,
            },
          ],
        });
      } else if (!sessionId) {
        void this.refreshTransfers();
      }
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : 'Failed to send text');
    }
  }
}
