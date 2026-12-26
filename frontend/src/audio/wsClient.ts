/**
 * Resilient WebSocket client for authenticated real-time interview streaming.
 * Sends owner access token (when auth is required) in the first JSON frame after open
 * so long-lived tokens never appear in URL query strings or HTTP access logs.
 */

export type WsEventPayload = Record<string, unknown> & { type: string };

export interface WsClientCallbacks {
  onOpen?: () => void;
  onClose?: (event: CloseEvent) => void;
  onError?: (err: Event) => void;
  onEvent?: (payload: WsEventPayload) => void;
  onUnauthorized?: () => void;
}

export interface WsAuthOptions {
  accessToken?: string | null;
  authRequired?: boolean;
}

export class InterviewWsClient {
  private ws: WebSocket | null = null;
  private url: string;
  private accessToken: string | null;
  private authRequired: boolean;
  private callbacks: WsClientCallbacks;
  private intentionalClose = false;
  private authenticated = false;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;
  private reconnectTimer: number | null = null;

  constructor(url: string, callbacks: WsClientCallbacks, authOptions?: WsAuthOptions) {
    this.url = url;
    this.callbacks = callbacks;
    this.accessToken = authOptions?.accessToken || null;
    this.authRequired = Boolean(authOptions?.authRequired ?? this.accessToken);
  }

  public connect(): void {
    this.intentionalClose = false;
    this.openSocket();
  }

  private openSocket(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.authenticated = !this.authRequired;
    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';

    ws.onopen = () => {
      this.reconnectAttempts = 0;
      if (this.authRequired) {
        if (!this.accessToken) {
          this.callbacks.onUnauthorized?.();
          ws.close(4401, 'Authentication required');
          return;
        }
        ws.send(JSON.stringify({ type: 'auth', access_token: this.accessToken }));
      }
      // onOpen fires once server confirms session via { type: 'connected' }
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const parsed = JSON.parse(ev.data) as WsEventPayload;
        if (parsed.type === 'connected') {
          this.authenticated = true;
          this.callbacks.onOpen?.();
        }
        this.callbacks.onEvent?.(parsed);
      } catch {
        // ignore malformed json
      }
    };

    ws.onerror = (ev) => {
      this.callbacks.onError?.(ev);
    };

    ws.onclose = (ev) => {
      this.authenticated = false;
      this.callbacks.onClose?.(ev);
      if (ev.code === 4401) {
        this.callbacks.onUnauthorized?.();
        return;
      }
      if (
        !this.intentionalClose &&
        ev.code !== 4403 &&
        ev.code !== 4503 &&
        this.reconnectAttempts < this.maxReconnectAttempts
      ) {
        const delay = Math.min(8000, 1000 * Math.pow(1.6, this.reconnectAttempts));
        this.reconnectAttempts += 1;
        this.reconnectTimer = window.setTimeout(() => this.openSocket(), delay);
      }
    };

    this.ws = ws;
  }

  public isOpen(): boolean {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN && this.authenticated;
  }

  public sendBinary(buffer: ArrayBuffer): void {
    if (!this.isOpen() || !this.ws) return;
    // Basic backpressure protection: drop frame if bufferedAmount > 512KB
    if (this.ws.bufferedAmount > 512 * 1024) return;
    this.ws.send(buffer);
  }

  public sendJson(payload: Record<string, unknown>): void {
    if (!this.isOpen() || !this.ws) return;
    this.ws.send(JSON.stringify(payload));
  }

  public close(): void {
    this.intentionalClose = true;
    this.authenticated = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client closed');
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
