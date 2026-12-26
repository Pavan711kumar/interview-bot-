/**
 * Resilient WebSocket client for authenticated real-time interview streaming.
 */

export type WsEventPayload = Record<string, unknown> & { type: string };

export interface WsClientCallbacks {
  onOpen?: () => void;
  onClose?: (event: CloseEvent) => void;
  onError?: (err: Event) => void;
  onEvent?: (payload: WsEventPayload) => void;
}

export class InterviewWsClient {
  private ws: WebSocket | null = null;
  private url: string;
  private callbacks: WsClientCallbacks;
  private intentionalClose = false;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;
  private reconnectTimer: number | null = null;

  constructor(url: string, callbacks: WsClientCallbacks) {
    this.url = url;
    this.callbacks = callbacks;
  }

  public connect(): void {
    this.intentionalClose = false;
    this.openSocket();
  }

  private openSocket(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';

    ws.onopen = () => {
      this.reconnectAttempts = 0;
      this.callbacks.onOpen?.();
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const parsed = JSON.parse(ev.data) as WsEventPayload;
        this.callbacks.onEvent?.(parsed);
      } catch {
        // ignore malformed json
      }
    };

    ws.onerror = (ev) => {
      this.callbacks.onError?.(ev);
    };

    ws.onclose = (ev) => {
      this.callbacks.onClose?.(ev);
      if (!this.intentionalClose && ev.code !== 4401 && this.reconnectAttempts < this.maxReconnectAttempts) {
        const delay = Math.min(8000, 1000 * Math.pow(1.6, this.reconnectAttempts));
        this.reconnectAttempts += 1;
        this.reconnectTimer = window.setTimeout(() => this.openSocket(), delay);
      }
    };

    this.ws = ws;
  }

  public isOpen(): boolean {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  public sendBinary(buffer: ArrayBuffer): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    // Basic backpressure protection: drop frame if bufferedAmount > 512KB
    if (this.ws.bufferedAmount > 512 * 1024) return;
    this.ws.send(buffer);
  }

  public sendJson(payload: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(payload));
  }

  public close(): void {
    this.intentionalClose = true;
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
