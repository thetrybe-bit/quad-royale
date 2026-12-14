import type { ClientMessage, ServerMessage } from '../../shared/types.js';
import type { MatchReplayItem, ReplaySummaryItem } from './storage.js';

export interface WsClientHooks {
  onOpen: () => void;
  onClose: () => void;
  onMessage: (msg: ServerMessage) => void;
  onSendUnavailable?: () => void;
}

/**
 * Pure WebSocket + HTTP JSON transport client for Protocol v2 communication and replay APIs.
 * Contains zero UI, DOM, or rendering dependencies.
 */
export class WsClient {
  private ws: WebSocket | null = null;
  private hooks: WsClientHooks;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private connected = false;
  private disposed = false;

  constructor(hooks: WsClientHooks) {
    this.hooks = hooks;
  }

  public isConnected(): boolean {
    return this.connected && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public getReconnectAttempts(): number {
    return this.reconnectAttempts;
  }

  public resetReconnectBackoff(): void {
    this.reconnectAttempts = 0;
  }

  public hasReconnectScheduled(): boolean {
    return this.reconnectTimer !== null;
  }

  public resolveHttpBase(serverHostInput: string): string {
    const rawHost = (serverHostInput || this.defaultHost()).trim();
    const pageProto =
      typeof globalThis.location !== 'undefined' && globalThis.location.protocol === 'https:'
        ? 'https:'
        : 'http:';
    if (/^https?:\/\//i.test(rawHost)) {
      return rawHost.replace(/\/+$/, '');
    }
    const cleanHost = rawHost.replace(/^wss?:\/\//i, '').replace(/\/ws$/i, '').replace(/\/+$/, '');
    return `${pageProto}//${cleanHost}`;
  }

  private defaultHost(): string {
    return typeof globalThis.location !== 'undefined' && globalThis.location.host
      ? globalThis.location.host
      : '127.0.0.1:3000';
  }

  public connect(serverHostInput: string): void {
    if (this.disposed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      try {
        prev.close();
      } catch {
        // Ignore stale close errors
      }
    }

    const rawHost = (serverHostInput || this.defaultHost()).trim();
    const proto =
      typeof globalThis.location !== 'undefined' && globalThis.location.protocol === 'https:'
        ? 'wss:'
        : 'ws:';
    const url = /^wss?:\/\//i.test(rawHost)
      ? rawHost.endsWith('/ws')
        ? rawHost
        : `${rawHost.replace(/\/+$/, '')}/ws`
      : `${proto}//${rawHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '')}/ws`;

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      if (this.disposed || this.ws !== ws) return;
      this.reconnectAttempts = 0;
      this.connected = true;
      this.hooks.onOpen();
    };

    ws.onmessage = (ev) => {
      if (this.disposed || this.ws !== ws) return;
      if (typeof ev.data !== 'string') return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof (parsed as { type?: unknown }).type !== 'string'
      ) {
        return;
      }
      this.hooks.onMessage(parsed as ServerMessage);
    };

    ws.onerror = () => {
      // Handled via onclose
    };

    ws.onclose = () => {
      if (this.disposed || this.ws !== ws) return;
      this.ws = null;
      this.connected = false;
      this.hooks.onClose();

      if (!this.reconnectTimer) {
        const delayMs = Math.min(10_000, Math.round(1000 * Math.pow(1.5, this.reconnectAttempts)));
        this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 8);
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.connect(serverHostInput);
        }, delayMs);
      }
    };
  }

  public send(msg: ClientMessage): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return true;
    }
    this.hooks.onSendUnavailable?.();
    return false;
  }

  public async fetchLanInfo(
    serverHostInput: string
  ): Promise<{ lanUrls: string[]; resolvedUrl: string; audioFiles: string[] }> {
    const fallbackOrigin =
      typeof globalThis.location !== 'undefined' && globalThis.location.origin
        ? globalThis.location.origin
        : this.resolveHttpBase(serverHostInput);
    try {
      const base = this.resolveHttpBase(serverHostInput);
      const res = await fetch(`${base}/api/info`);
      if (!res.ok) return { lanUrls: [], resolvedUrl: fallbackOrigin, audioFiles: [] };
      const data = (await res.json()) as {
        lanUrls?: string[];
        port?: number;
        audioFiles?: string[];
      };
      const lanUrls = Array.isArray(data.lanUrls) ? data.lanUrls : [];
      const resolvedUrl =
        lanUrls.length > 0 ? lanUrls[0] : `http://localhost:${data.port ?? 3000}`;
      const audioFiles = Array.isArray(data.audioFiles)
        ? data.audioFiles.filter((x): x is string => typeof x === 'string')
        : [];
      return { lanUrls, resolvedUrl, audioFiles };
    } catch {
      return { lanUrls: [], resolvedUrl: fallbackOrigin, audioFiles: [] };
    }
  }

  public async fetchReplays(serverHostInput: string): Promise<ReplaySummaryItem[]> {
    try {
      const base = this.resolveHttpBase(serverHostInput);
      const res = await fetch(`${base}/api/replays`, { cache: 'no-store' });
      if (!res.ok) return [];
      const payload = (await res.json()) as { replays?: ReplaySummaryItem[] };
      return Array.isArray(payload.replays) ? payload.replays : [];
    } catch {
      return [];
    }
  }

  public async fetchReplayById(serverHostInput: string, replayId: string): Promise<MatchReplayItem | null> {
    try {
      const base = this.resolveHttpBase(serverHostInput);
      const res = await fetch(`${base}/api/replays/${encodeURIComponent(replayId)}`, {
        cache: 'no-store'
      });
      if (!res.ok) return null;
      return (await res.json()) as MatchReplayItem;
    } catch {
      return null;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.connected = false;
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      try {
        sock.close();
      } catch {
        // Ignore close errors
      }
    }
  }
}
