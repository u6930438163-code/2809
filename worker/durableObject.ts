import { PreviewRelayCoordinator } from './previewRelay';
import type { CfDurableObjectState, CfWebSocket, ShipWorkerEnv } from './types';

export interface CoordinatorStateSnapshot {
  coordinatorId: string;
  activeSessions: number;
  connectedWebSockets: number;
  lastHeartbeatAt: string;
  lastAgentFocus: string;
  totalEventsBroadcasted: number;
}

export class ShipAgentCoordinatorDO {
  private readonly state: CfDurableObjectState;
  private readonly env: ShipWorkerEnv;
  private readonly previewRelay: PreviewRelayCoordinator;
  private readonly rateHits = new Map<string, number[]>();

  constructor(state: CfDurableObjectState, env: ShipWorkerEnv) {
    this.state = state;
    this.env = env;
    this.previewRelay = new PreviewRelayCoordinator(state.storage);
  }

  private async loadSnapshot(): Promise<CoordinatorStateSnapshot> {
    const stored = await this.state.storage.get<CoordinatorStateSnapshot>('coordinator_snapshot');
    const sockets = this.state.getWebSockets ? this.state.getWebSockets() : [];
    return (
      stored ?? {
        coordinatorId: this.state.id.toString(),
        activeSessions: 0,
        connectedWebSockets: sockets.length,
        lastHeartbeatAt: new Date().toISOString(),
        lastAgentFocus: `ship-2809-edge (${this.env.CLOUDFLARE_WORKER_NAME || 'ship-2809-edge'})`,
        totalEventsBroadcasted: 0,
      }
    );
  }

  public async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/do/relay/')) return this.previewRelay.fetch(request);

    // WebSocket upgrade path
    if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      const PairCtor = (globalThis as unknown as {
        WebSocketPair?: new () => { 0: WebSocket; 1: CfWebSocket };
      }).WebSocketPair;

      if (!PairCtor || typeof this.state.acceptWebSocket !== 'function') {
        return Response.json(
          {
            ok: false,
            code: 'WS_PAIR_UNAVAILABLE',
            error: 'Środowisko wykonawcze nie udostępnia Cloudflare WebSocketPair.',
          },
          { status: 501 }
        );
      }

      const pair = new PairCtor();
      const client = pair[0];
      const server = pair[1];
      this.state.acceptWebSocket(server, ['ship-2809']);

      const snap = await this.loadSnapshot();
      snap.connectedWebSockets = this.state.getWebSockets ? this.state.getWebSockets().length : snap.connectedWebSockets + 1;
      snap.lastHeartbeatAt = new Date().toISOString();
      await this.state.storage.put('coordinator_snapshot', snap);

      server.send(
        JSON.stringify({
          type: 'cf_do_connected',
          ts: snap.lastHeartbeatAt,
          coordinatorId: snap.coordinatorId,
          connectedWebSockets: snap.connectedWebSockets,
        })
      );

      return new Response(null, { status: 101, webSocket: client } as ResponseInit & { webSocket: WebSocket });
    }

    if (url.pathname === '/do/rate-limit' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        key?: string;
        windowMs?: number;
        maxRequests?: number;
      };
      const key = String(body.key || 'global').slice(0, 120);
      const windowMs = Math.max(1000, Math.min(300_000, Number(body.windowMs || 60_000)));
      const maxRequests = Math.max(1, Math.min(1000, Number(body.maxRequests || 120)));
      const now = Date.now();
      const cutoff = now - windowMs;
      const existing = this.rateHits.get(key) || [];
      const recent = existing.filter((t) => t > cutoff);

      if (recent.length >= maxRequests) {
        this.rateHits.set(key, recent);
        const oldest = recent[0] ?? now;
        const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
        return Response.json({ ok: true, allowed: false, remaining: 0, retryAfterSeconds });
      }

      recent.push(now);
      if (!this.rateHits.has(key) && this.rateHits.size >= 1024) {
        const first = this.rateHits.keys().next().value;
        if (first !== undefined) this.rateHits.delete(first);
      }
      this.rateHits.set(key, recent);
      return Response.json({
        ok: true,
        allowed: true,
        remaining: Math.max(0, maxRequests - recent.length),
        retryAfterSeconds: 0,
      });
    }

    if (url.pathname === '/do/state' && request.method === 'GET') {
      const snap = await this.loadSnapshot();
      return Response.json({ ok: true, state: snap });
    }

    if (url.pathname === '/do/state' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Partial<CoordinatorStateSnapshot>;
      const snap = await this.loadSnapshot();
      const updated: CoordinatorStateSnapshot = {
        ...snap,
        activeSessions:
          typeof body.activeSessions === 'number' ? Math.max(0, body.activeSessions) : snap.activeSessions,
        lastAgentFocus:
          typeof body.lastAgentFocus === 'string' && body.lastAgentFocus.trim()
            ? body.lastAgentFocus.trim().slice(0, 240)
            : snap.lastAgentFocus,
        lastHeartbeatAt: new Date().toISOString(),
      };
      await this.state.storage.put('coordinator_snapshot', updated);
      return Response.json({ ok: true, state: updated });
    }

    if (url.pathname === '/do/broadcast' && request.method === 'POST') {
      const payload = await request.json().catch(() => ({}));
      const sockets = this.state.getWebSockets ? this.state.getWebSockets() : [];
      const encoded = JSON.stringify({
        type: 'cf_broadcast',
        ts: new Date().toISOString(),
        payload,
      });
      let delivered = 0;
      for (const ws of sockets) {
        try {
          ws.send(encoded);
          delivered += 1;
        } catch {
          // ignore closed socket
        }
      }
      const snap = await this.loadSnapshot();
      snap.connectedWebSockets = sockets.length;
      snap.totalEventsBroadcasted += delivered;
      snap.lastHeartbeatAt = new Date().toISOString();
      await this.state.storage.put('coordinator_snapshot', snap);
      return Response.json({ ok: true, delivered, connectedWebSockets: sockets.length });
    }

    return Response.json({ ok: false, error: 'Nieznana ścieżka Durable Object.' }, { status: 404 });
  }

  public async alarm(): Promise<void> {
    await this.previewRelay.alarm();
  }

  public async webSocketMessage(ws: CfWebSocket, message: string | ArrayBuffer): Promise<void> {
    const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
    try {
      const parsed = JSON.parse(raw) as { type?: string; ts?: number };
      if (parsed.type === 'ping') {
        ws.send(
          JSON.stringify({
            type: 'pong',
            clientTs: parsed.ts ?? null,
            serverTs: new Date().toISOString(),
          })
        );
        return;
      }
      ws.send(
        JSON.stringify({
          type: 'ack',
          receivedType: parsed.type || 'message',
          ts: new Date().toISOString(),
        })
      );
    } catch {
      ws.send(
        JSON.stringify({
          type: 'error',
          code: 'INVALID_WS_JSON',
          error: 'Oczekiwano poprawnego komunikatu JSON.',
        })
      );
    }
  }

  public async webSocketClose(_ws: CfWebSocket): Promise<void> {
    const snap = await this.loadSnapshot();
    const sockets = this.state.getWebSockets ? this.state.getWebSockets() : [];
    snap.connectedWebSockets = Math.max(0, sockets.length - 1);
    snap.lastHeartbeatAt = new Date().toISOString();
    await this.state.storage.put('coordinator_snapshot', snap);
  }
}
