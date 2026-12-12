import { Service } from '@rabjs/react';
import { io, Socket } from 'socket.io-client';
import { getSocketUrl, getApiBaseUrl } from '../lib/env';
import { AuthService } from './auth.service';
import type { Device } from '@zen-send/shared';

type DeviceListListener = (devices: Device[]) => void;
type TransferNewListener = (session: unknown) => void;
type TransferProgressListener = (data: { sessionId: string; progress: number }) => void;
type TransferCompleteListener = (data: { sessionId: string }) => void;
type ConnectListener = () => void;

export class SocketService extends Service {
  readonly instanceId: string = crypto.randomUUID();
  private readonly _instanceTime: string = new Date().toLocaleTimeString();
  private _socket: Socket | null = null;
  private _shareToken?: string;
  isConnected = false;

  private deviceListListeners = new Set<DeviceListListener>();
  private transferNewListeners = new Set<TransferNewListener>();
  private transferProgressListeners = new Set<TransferProgressListener>();
  private transferCompleteListeners = new Set<TransferCompleteListener>();
  private connectListeners = new Set<ConnectListener>();

  get socket(): Socket | null {
    return this._socket;
  }

  get authService() {
    return this.resolve(AuthService);
  }

  connect(shareToken?: string) {
    if (this._socket && this._shareToken === shareToken) {
      if (!this._socket.connected) {
        this._socket.connect();
      }
      return;
    }

    if (this._socket) {
      this._socket.disconnect();
      this._socket = null;
    }

    this._shareToken = shareToken;

    const apiBaseUrl = getApiBaseUrl();
    const socketUrl = getSocketUrl();
    console.log('[Socket] API base URL:', apiBaseUrl);
    console.log('[Socket] Window location origin:', window.location.origin);
    console.log('[Socket] Connecting to:', socketUrl);
    console.log('[Socket] Auth token exists:', !!this.authService.accessToken);

    this._socket = io(socketUrl, {
      transports: ['websocket'],
      autoConnect: true,
      auth: (cb) => {
        cb(shareToken ? { shareToken } : { token: this.authService.accessToken });
      },
    });

    this._socket.on('connect', () => {
      console.log('[Socket] Connected, socket ID:', this._socket?.id);
      this.isConnected = true;
      this.registerDevice();
      for (const listener of this.connectListeners) {
        listener();
      }
    });

    this._socket.on('connect_error', (error) => {
      console.log('[Socket] Connect error:', error.message);
    });

    this._socket.on('disconnect', (reason) => {
      console.log('[Socket] Disconnected:', reason);
      this.isConnected = false;
    });

    this._socket.on('device:list', (data: { devices: Device[] }) => {
      for (const listener of this.deviceListListeners) {
        listener(data.devices);
      }
    });

    this._socket.on('transfer:new', (payload: unknown) => {
      for (const listener of this.transferNewListeners) {
        listener(payload);
      }
    });

    this._socket.on('transfer:progress', (data: { sessionId: string; progress: number }) => {
      for (const listener of this.transferProgressListeners) {
        listener(data);
      }
    });

    this._socket.on('transfer:complete', (data: { sessionId: string }) => {
      for (const listener of this.transferCompleteListeners) {
        listener(data);
      }
    });
  }

  disconnect() {
    this._socket?.disconnect();
    this._socket = null;
    this._shareToken = undefined;
    this.isConnected = false;
  }

  registerDevice() {
    if (!this._socket?.connected) return;
    this._socket.emit('device:register', {
      deviceId: this.getDeviceId(),
      deviceName: this.getDeviceName(),
      deviceType: this.getDeviceType(),
    });
  }

  private getDeviceId(): string {
    return 'web-' + this.instanceId;
  }

  private getDeviceName(): string {
    return `Web (${this._instanceTime})`;
  }

  private getDeviceType(): string {
    return 'web';
  }

  sendHeartbeat() {
    if (!this._socket?.connected) return;
    this._socket.emit('device:heartbeat');
  }

  onConnect(callback: ConnectListener) {
    this.connectListeners.add(callback);
  }

  offConnect(callback: ConnectListener) {
    this.connectListeners.delete(callback);
  }

  onDeviceList(callback: DeviceListListener) {
    this.deviceListListeners.add(callback);
  }

  offDeviceList(callback: DeviceListListener) {
    this.deviceListListeners.delete(callback);
  }

  onTransferNew(callback: TransferNewListener) {
    this.transferNewListeners.add(callback);
  }

  onTransferProgress(callback: TransferProgressListener) {
    this.transferProgressListeners.add(callback);
  }

  onTransferComplete(callback: TransferCompleteListener) {
    this.transferCompleteListeners.add(callback);
  }

  offTransferNew(callback: TransferNewListener) {
    this.transferNewListeners.delete(callback);
  }

  offTransferProgress(callback: TransferProgressListener) {
    this.transferProgressListeners.delete(callback);
  }

  offTransferComplete(callback: TransferCompleteListener) {
    this.transferCompleteListeners.delete(callback);
  }

  emitTransferComplete(sessionId: string) {
    this._socket?.emit('transfer:complete', { sessionId });
  }

  notifyTransfer(targetDeviceId: string | null, sessionId: string): void {
    if (!this._socket?.connected) return;
    if (targetDeviceId === null) {
      this._socket.emit('transfer:notify', { sessionId });
    } else {
      this._socket.emit('transfer:notify', { targetDeviceId, sessionId });
    }
  }

  removeAllListeners() {
    this.deviceListListeners.clear();
    this.transferNewListeners.clear();
    this.transferProgressListeners.clear();
    this.transferCompleteListeners.clear();
    this.connectListeners.clear();
  }
}
