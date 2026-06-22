import { WebSocket } from 'ws';
import { randomUUID } from 'crypto';
import { IncomingMessage, ServerResponse } from 'http';
import { config } from './config';
import type { TunnelEntry, PendingRequest, ResponseMessage, RequestMessage } from './types';

// Headers that must never be forwarded (RFC 7230 §6.1)
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'te',
  'trailer', 'upgrade', 'proxy-authenticate', 'proxy-authorization',
  'proxy-connection',
]);

export class TunnelManager {
  private readonly tunnels  = new Map<string, TunnelEntry>();
  private readonly pending  = new Map<string, PendingRequest>();

  // ─── Tunnel lifecycle ───────────────────────────────────────────────────────

  register(subdomain: string, ws: WebSocket, ip: string): void {
    const entry: TunnelEntry = {
      ws,
      subdomain,
      ip,
      connectedAt: new Date(),
      requestCount: 0,
      missedPings: 0,
    };

    // Heartbeat: ping every interval; if 2 consecutive pings go unanswered, kill tunnel
    entry.heartbeatTimer = setInterval(() => {
      if (entry.missedPings >= 2) {
        console.log(`[HEARTBEAT] ${subdomain} unresponsive — terminating`);
        ws.terminate();
        this.remove(subdomain);
        return;
      }
      entry.missedPings++;
      try { ws.ping(); } catch { this.remove(subdomain); }
    }, config.HEARTBEAT_INTERVAL_MS);

    this.tunnels.set(subdomain, entry);
  }

  onPong(subdomain: string): void {
    const entry = this.tunnels.get(subdomain);
    if (entry) entry.missedPings = 0;
  }

  remove(subdomain: string): void {
    const entry = this.tunnels.get(subdomain);
    if (!entry) return;

    clearInterval(entry.heartbeatTimer);
    this.tunnels.delete(subdomain);

    // Reject any in-flight requests that were waiting on this tunnel
    for (const [id, p] of this.pending.entries()) {
      if (p.subdomain === subdomain) {
        clearTimeout(p.timer);
        this.writeError(p.res, 502, 'Tunnel disconnected');
        this.pending.delete(id);
      }
    }
  }

  get(subdomain: string): TunnelEntry | undefined {
    return this.tunnels.get(subdomain);
  }

  has(subdomain: string): boolean {
    return this.tunnels.has(subdomain);
  }

  get size(): number {
    return this.tunnels.size;
  }

  // ─── Request forwarding ─────────────────────────────────────────────────────

  forward(entry: TunnelEntry, req: IncomingMessage, res: ServerResponse): void {
    const id = randomUUID();
    const chunks: Buffer[] = [];
    let bodyBytes = 0;
    let aborted = false;

    req.on('data', (chunk: Buffer) => {
      if (aborted) return;
      bodyBytes += chunk.length;
      if (bodyBytes > config.MAX_BODY_SIZE_BYTES) {
        aborted = true;
        req.destroy();
        this.writeError(res, 413, 'Request entity too large');
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;

      const headers = this.stripHopByHop(req.headers as Record<string, string | string[]>);
      delete headers['host']; // CLI sets the correct local host

      const body = Buffer.concat(chunks).toString('base64');

      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          this.writeError(res, 504, 'Gateway Timeout — local server did not respond in time');
        }
      }, config.REQUEST_TIMEOUT_MS);

      this.pending.set(id, { res, timer, subdomain: entry.subdomain });
      entry.requestCount++;

      const msg: RequestMessage = {
        type: 'request',
        id,
        method: req.method ?? 'GET',
        path: req.url ?? '/',
        headers,
        body,
      };

      try {
        entry.ws.send(JSON.stringify(msg));
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        this.writeError(res, 502, 'Failed to forward request to tunnel');
      }
    });

    req.on('error', () => this.writeError(res, 500, 'Upstream read error'));
  }

  // ─── Response handling ──────────────────────────────────────────────────────

  handleResponse(msg: ResponseMessage): void {
    const pending = this.pending.get(msg.id);
    if (!pending) return; // timed out or duplicate

    clearTimeout(pending.timer);
    this.pending.delete(msg.id);

    const headers = this.stripHopByHop(msg.headers ?? {});

    try {
      pending.res.writeHead(msg.status ?? 200, headers);
      pending.res.end(msg.body ? Buffer.from(msg.body, 'base64') : undefined);
    } catch (err) {
      console.error(`[TM] Failed writing response for ${msg.id}: ${(err as Error).message}`);
    }
  }

  // ─── Stats ──────────────────────────────────────────────────────────────────

  getStats() {
    return {
      activeTunnels: this.tunnels.size,
      pendingRequests: this.pending.size,
      tunnels: [...this.tunnels.values()].map(({ subdomain, ip, connectedAt, requestCount }) => ({
        subdomain, ip, connectedAt, requestCount,
      })),
    };
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  private stripHopByHop(headers: Record<string, string | string[]>): Record<string, string | string[]> {
    const result: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(headers)) {
      if (!HOP_BY_HOP.has(k.toLowerCase())) result[k] = v;
    }
    return result;
  }

  private writeError(res: ServerResponse, status: number, message: string): void {
    try {
      if (!res.headersSent) {
        res.writeHead(status, { 'Content-Type': 'text/plain' });
        res.end(message);
      }
    } catch { /* client disconnected */ }
  }
}
