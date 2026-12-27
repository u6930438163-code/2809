import { createPreviewRelayAgent } from './server/previewRelay.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { loadDotEnvFile, ensureLocalVmEnvFiles, persistVllmConfigToEnv } from './server/envLoader.ts';
import { shipVmEncryption } from './server/vmEncryptionEngine.ts';
import {
  ShipAttachmentVault,
  type ResolvedChatAttachment,
} from './server/attachmentProcessor.ts';
import { bastillaMitekEngine } from './server/bastillaMitek.ts';
import { bastillaMitekWorker } from './server/bastilla-mitek-worker.ts';
import { bastillaSphericalDaemon } from './server/bastilla-spherical-daemon.ts';
import { bastillaGitHubAutoSync } from './server/githubAutoSync.ts';
import { shipAutonomyEngine } from './server/autonomy-engine.ts';
import { gptOssMissionControl } from './server/gptOssMissionControl.ts';
import { shipCloudflareBridge } from './server/cloudflareBridge.ts';
import { startGlobalLocalCfHost } from './server/localCfWorkerHost.ts';
import { shipDebianOs } from './server/debianOsEngine.ts';
import {
  buildRootReportFromGptOssResult,
  parseGptOssCommandDirective,
} from './server/gptOssCommandRouter.ts';
import { shipVmHypervisor } from './server/vmMigrationEngine.ts';
import { shipBastillaSubagent } from './server/bastillaSubagent.ts';
import { shipBastillaKnowledgeDb } from './server/bastillaKnowledgeDb.ts';
import { shipBastillaWebEngine } from './server/bastillaWebEngine.ts';
import { shipGeminiChatEngine } from './server/geminiChatEngine.ts';
import { probeGemini } from './server/providerRouter.ts';
import { mountMcpHost } from './server/mcpHost.ts';
import { McpToolRegistry } from './server/mcpTools.ts';
import {
  MitekLlmError,
  mitekLlmService,
  resolveConfiguredVllmModel,
  resolveLocalVllmBaseUrl,
} from './server/mitekLlm.ts';
import { executeMitekTool, MITEK_ALL_TOOLS } from './server/mitekTools.ts';
import {
  createSecurityHeadersMiddleware,
  getClientIp,
  getUpgradeClientIp,
  resolveTrustProxy,
  SlidingWindowRateLimiter,
} from './server/security.ts';
import {
  collectOnboardComputerTelemetry,
  processAutonomousPulse,
  processEncryptedShipTurn,
  readNullNodeSourceCode,
  readSphericalEngineSourceCode,
} from './server/shipComputer.ts';
import { shipSphericalEngine } from './server/sphericalEngine.ts';
import {
  maskPublicComputerTelemetry,
  matchServerHoneypot,
  shipDefenseSystem,
} from './server/stealthDefense.ts';
import { ShipStateStore } from './server/store.ts';
import type {
  ChatTarget,
  CloakMode,
  DecryptedVpnAction,
  ShipMessage,
  VpnDecryptedResponsePayload,
  VpnEncryptedPacket,
} from './server/types.ts';
import {
  isNonVpnConnectionAttempt,
  isTrustedOrigin,
  VpnEndToEndGateway,
  VpnPolicyError,
} from './server/vpnTunnel.ts';
import {
  computeShip2809ControlAdvisory,
  runSphericalNullNodeBenchmark,
} from './src/core/spherical-null-node.ts';

const WORKSPACE_ROOT = process.cwd();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST?.trim() || '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';
const MAX_WS_CLIENTS = 64;

const VALID_TARGETS: readonly ChatTarget[] = [
  'ship_2809',
  'onboard_computer',
  'bridge',
  'chan_8ball',
  'chan_aethelgard',
  'chan_kaelen',
  'chan_lyra',
  'chan_global_omega',
];

async function startServer() {
  loadDotEnvFile(WORKSPACE_ROOT);
  ensureLocalVmEnvFiles(WORKSPACE_ROOT);
  shipVmEncryption.reinitializeFromEnv(
    process.env.SHIP_2809_VAULT_KEY,
    Number(process.env.SHIP_2809_VAULT_EPOCH || '1')
  );

  for (const [k, v] of Object.entries({
    MCP_ENABLED: 'true',
    MCP_TRANSPORT: 'streamable-http',
    MCP_CLIENT_MODE: 'local-api',
    MCP_SI_ASK_ENABLED: 'true',
    AUTO_FALLBACK: 'true',
    PRIMARY_PROVIDER: 'gemini',
    FALLBACK_PROVIDER: 'vllm',
    VLLM_ENABLED: 'true',
  })) {
    if (!process.env[k]?.trim()) process.env[k] = v;
  }

  // Non-blocking startup probe so port 3000 binds immediately without triggering preview 502 warmup
  void mitekLlmService.checkAvailability().catch(() => undefined);
  void probeGemini().catch(() => undefined);

  const app = express();
  app.set('trust proxy', resolveTrustProxy(process.env.TRUST_PROXY));
  app.disable('x-powered-by');
  app.use(createSecurityHeadersMiddleware(IS_PROD));

  // Route-scoped JSON body parsers: 25MB for encrypted VPN E2E packets & chunked attachments,
  // 64KB for /mcp JSON-RPC, and 256KB everywhere else to prevent memory exhaustion.
  const packetJsonParser = express.json({ limit: '25mb' });
  const mcpJsonParser = express.json({ limit: '64kb' });
  const standardJsonParser = express.json({ limit: '256kb' });
  app.use((req, res, next) => {
    if (req.path === '/api/vpn/packet' || req.path === '/api/chat') {
      packetJsonParser(req, res, next);
      return;
    }
    if (req.path === '/mcp') {
      mcpJsonParser(req, res, next);
      return;
    }
    standardJsonParser(req, res, next);
  });

  app.use((err: { status?: number }, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path !== '/mcp') {
      next(err);
      return;
    }
    res.status(err?.status === 413 ? 413 : 400).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Invalid or oversized JSON' },
    });
  });

  const handshakeLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 60 });
  const packetLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 240 });
  const wsUpgradeLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 30 });

  const store = new ShipStateStore(WORKSPACE_ROOT);
  const attachmentVault = new ShipAttachmentVault(WORKSPACE_ROOT);
  const vpn = new VpnEndToEndGateway({
    initialBlockedAttempts: store.getState().blockedAttemptsTotal,
    onAudit: (entry) => {
      store.appendAudit(entry);
    },
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const wsClients = new Set<WebSocket>();

  // The store replaces its message array on append and clear. Never put history on /ws.
  let history = store.getState().messages;
  let revision = crypto.randomUUID();
  function currentRevision() {
    const next = store.getState().messages;
    if (history !== next) {
      history = next;
      revision = crypto.randomUUID();
    }
    return revision;
  }

  function broadcastTelemetry() {
    const payload = JSON.stringify({
      type: 'telemetry',
      revision: currentRevision(),
      tunnel: vpn.getPublicState(),
      shipTelemetry: store.getState().shipTelemetry,
      computerTelemetry: collectOnboardComputerTelemetry(store),
      auditLog: store.getState().vpnAuditLog.slice(0, 30),
    });
    for (const client of wsClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }

  function broadcastUiSync(evt: {
    revision: number;
    relPath: string;
    changeId: string;
    action: string;
    ts: string;
  }) {
    const payload = JSON.stringify({
      type: 'ui_sync',
      revision: evt.revision,
      path: evt.relPath,
      changeId: evt.changeId,
      action: evt.action,
      ts: evt.ts,
    });
    for (const client of wsClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }

  // Start authentic background daemons & local Cloudflare host (non-blocking for instant preview)
  bastillaMitekWorker.start(5_000);
  bastillaSphericalDaemon.start(30_000);
  shipDebianOs.startBackgroundAutopilot(() => broadcastTelemetry());
  void startGlobalLocalCfHost(WORKSPACE_ROOT).catch(() => null);
  void shipCloudflareBridge.probeEcosystem().catch(() => undefined);

  const autoSyncEnabled =
    process.env.GITHUB_AUTO_SYNC === 'true' ||
    (process.env.GITHUB_AUTO_SYNC !== 'false' && Boolean(process.env.GITHUB_TOKEN?.trim()));
  if (autoSyncEnabled) {
    bastillaGitHubAutoSync.start();
  }

  server.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath !== '/ws') {
      socket.destroy();
      return;
    }
    if (wsClients.size >= MAX_WS_CLIENTS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }
    const upgradeIp = getUpgradeClientIp(req.headers, req.socket.remoteAddress);
    if (!wsUpgradeLimiter.check(upgradeIp).allowed) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      socket.destroy();
      return;
    }
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const host = typeof req.headers.host === 'string' ? req.headers.host : undefined;
    const fwdHost = typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : undefined;
    if (!isTrustedOrigin(origin, host, fwdHost)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    wsClients.add(ws);
    ws.send(
      JSON.stringify({
        type: 'telemetry',
        revision: currentRevision(),
        tunnel: vpn.getPublicState(),
        shipTelemetry: store.getState().shipTelemetry,
        computerTelemetry: collectOnboardComputerTelemetry(store),
        auditLog: store.getState().vpnAuditLog.slice(0, 30),
      })
    );
    ws.on('close', () => wsClients.delete(ws));
    ws.on('error', () => wsClients.delete(ws));
  });

  // Stealth robots.txt — disallow all web crawlers & indexers
  app.get('/robots.txt', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send('User-agent: *\nDisallow: /\n');
  });

  // Real HTTP Honeypot Trap Network — catches scanners probing sensitive paths & auto-quarantines external intruders
  app.use((req, res, next) => {
    const trap = matchServerHoneypot(req.path);
    if (!trap) {
      next();
      return;
    }

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const host = typeof req.headers.host === 'string' ? req.headers.host : undefined;
    const fwdHost =
      typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : undefined;
    const rawSelfTestHeader =
      typeof req.headers['x-honeypot-selftest'] === 'string' ? req.headers['x-honeypot-selftest'] : undefined;
    const isAuthorizedSelfTest =
      isTrustedOrigin(origin, host, fwdHost) && shipDefenseSystem.verifySelfTestToken(rawSelfTestHeader);

    const event = shipDefenseSystem.recordServerHoneypotHit({
      trap,
      path: req.path,
      method: req.method,
      rawIp: getClientIp(req),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : 'unknown',
      isSelfTest: isAuthorizedSelfTest,
    });

    vpn.recordBlockedAttempt(
      `Honeypot ${trap.id} przechwycił żądanie ${req.method} ${req.path} (${event.actionTaken}).`,
      req.path
    );
    broadcastTelemetry();

    res.setHeader('Content-Type', trap.decoyContentType);
    res.setHeader('Cache-Control', 'no-store');
    res.status(trap.decoyStatus).send(trap.decoyBody);
  });

  // Strict VPN-only security, honeypot quarantine & origin enforcement middleware
  app.use('/api', (req, res, next) => {
    const quarantine = shipDefenseSystem.isQuarantined(getClientIp(req));
    if (quarantine.blocked) {
      res.setHeader('Retry-After', String(quarantine.retryAfterSeconds));
      res.status(403).json({
        ok: false,
        code: 'QUARANTINED_BY_HONEYPOT',
        error: 'Dostęp zablokowany przez aktywną kwarantannę honeypotów Statku 2809.',
      });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      const host = typeof req.headers.host === 'string' ? req.headers.host : undefined;
      const fwdHost =
        typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : undefined;
      if (!isTrustedOrigin(origin, host, fwdHost)) {
        res.status(403).json({ ok: false, error: 'Niedozwolone źródło żądania (Origin).', code: 'UNTRUSTED_ORIGIN' });
        return;
      }
    }

    // Direct mode endpoints do not require VPN tunnel
    const p = req.path.toLowerCase();
    if (
      p === '/chat' ||
      p.startsWith('/chat/') ||
      p === '/api/chat' ||
      p.startsWith('/api/chat/') ||
      p === '/telemetry' ||
      p === '/api/telemetry' ||
      p === '/health' ||
      p === '/api/health' ||
      p === '/vpn/status' ||
      p === '/api/vpn/status' ||
      p === '/factory-reset' ||
      p === '/api/factory-reset'
    ) {
      next();
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const nonVpnCheck = isNonVpnConnectionAttempt({
      path: req.path,
      transport: body.transport ?? req.headers['x-vpn-transport'],
      bypassVpn: body.bypassVpn ?? req.query.bypassVpn,
      cleartext: body.cleartext ?? req.query.cleartext,
      mode: body.mode ?? req.query.mode,
    });

    if (nonVpnCheck.blocked) {
      vpn.recordBlockedAttempt(nonVpnCheck.reason, req.path);
      broadcastTelemetry();
      res.status(403).json({
        ok: false,
        code: 'VPN_E2E_REQUIRED',
        error: nonVpnCheck.reason,
      });
      return;
    }

    next();
  });

  // Separate bearer-authenticated MCP transport & outbound preview relay wired to untouched Gemini/vLLM engines.
  const mcpRegistry = new McpToolRegistry(WORKSPACE_ROOT, bastillaMitekEngine, fetch, async (question, context) => {
    const tools = mcpRegistry.list(false).filter((t) => ['ars360_relation', 'lambda_algebra97'].includes(t.name));
    const worker = bastillaMitekWorker.getStatus();
    const daemon = bastillaSphericalDaemon.getStatus();
    const deadline = AbortSignal.timeout(35_000);
    const transport: typeof fetch = (input, init) =>
      fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline });
    const sharedReq = {
      transport,
      text: JSON.stringify({ question, context: context || null }),
      target: 'ship_2809',
      history: [],
      diagnostics: bastillaMitekEngine.runDiagnostics(),
      memoryEntries: [],
      workerRunning: worker.running,
      workerSucceeded: worker.tasksSucceeded,
      daemonRunning: daemon.running,
      daemonCycles: daemon.cyclesCompleted,
      tools: tools.map((t) => ({
        type: 'function' as const,
        name: t.name,
        description: t.description,
        parameters: t.inputSchema,
      })),
      executeTool: async (name: string, args: Record<string, unknown>) => {
        if (!tools.some((t) => t.name === name)) return { ok: false, error: 'Not permitted' };
        return mcpRegistry.call(name, args, false);
      },
    };
    const engineMode = shipGeminiChatEngine.getChatEngineMode();
    const vllmReady = mitekLlmService.getStatus().status === 'READY';
    const useGeminiFirst = engineMode === 'GEMINI_VLLM_HYBRID' && shipGeminiChatEngine.isConfigured() && !vllmReady;
    if (useGeminiFirst) {
      const report = await shipGeminiChatEngine.generateReply(sharedReq);
      return {
        reply: report.reply,
        provider: 'gemini',
        model: report.modelId,
        latencyMs: report.latencyMs,
        fallbackReason: null,
        toolsInvoked: report.toolsInvoked ?? [],
        source: 'actual configured model response',
      };
    }
    try {
      const report = await mitekLlmService.generateReply(sharedReq);
      return {
        reply: report.reply,
        provider: 'vllm',
        model: report.modelId,
        latencyMs: report.latencyMs,
        fallbackReason: null,
        toolsInvoked: report.toolsInvoked ?? [],
        source: 'actual configured model response',
      };
    } catch (vllmErr) {
      if (engineMode === 'GEMINI_VLLM_HYBRID' && shipGeminiChatEngine.isConfigured()) {
        const report = await shipGeminiChatEngine.generateReply(sharedReq);
        return {
          reply: report.reply,
          provider: 'gemini',
          model: report.modelId,
          latencyMs: report.latencyMs,
          fallbackReason: vllmErr instanceof Error ? vllmErr.message : 'vLLM unavailable',
          toolsInvoked: report.toolsInvoked ?? [],
          source: 'actual configured model response',
        };
      }
      throw vllmErr;
    }
  });
  const previewRelay =
    process.env.RELAY_ENABLED === 'true' &&
    process.env.MCP_SI_ASK_ENABLED === 'true' &&
    process.env.MCP_ENABLED === 'true'
      ? createPreviewRelayAgent((question, context) => mcpRegistry.call('si_ask', { question, context }, false))
      : undefined;
  mountMcpHost(app, mcpRegistry, () => ({
    enabled: process.env.RELAY_ENABLED === 'true',
    ...(previewRelay
      ? previewRelay.getStatus()
      : { configured: false, running: false, online: false }),
  }));

  // Minimal stealth health endpoint
  app.get('/api/health', (_req, res) => {
    const cloaked = shipDefenseSystem.getCloakMode() !== 'STANDARD';
    res.json(
      cloaked
        ? { ok: true, status: 'operational', onlyVpnAllowed: true }
        : {
            ok: true,
            version: '2.0.0',
            system: 'SYSTEM 2809 · Bastilla Mitek · GPT-OSS 20B (vLLM 2809) · VPN E2E',
            onlyVpnAllowed: true,
          }
    );
  });

  // Public status endpoint NEVER leaks private chat messages and masks host metadata when stealth cloaking is active
  app.get('/api/vpn/status', async (_req, res) => {
    if (_req.query.revision === '1') {
      res.set('Cache-Control', 'no-store').json({ revision: currentRevision() });
      return;
    }
    if (mitekLlmService.getStatus().status === 'UNVERIFIED') {
      await mitekLlmService.checkAvailability().catch(() => undefined);
    }
    const rawComp = collectOnboardComputerTelemetry(store);
    res.json({
      ok: true,
      tunnel: vpn.getPublicState(),
      shipTelemetry: store.getState().shipTelemetry,
      computerTelemetry: maskPublicComputerTelemetry(rawComp, shipDefenseSystem.getCloakMode()),
    });
  });

  app.post('/api/vpn/handshake', async (req, res) => {
    const limit = handshakeLimiter.check(getClientIp(req));
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: `Zbyt wiele prób zestawienia tunelu VPN. Spróbuj ponownie za ${limit.retryAfterSeconds} s.`,
      });
      return;
    }

    try {
      const transport = req.body?.transport;
      if (transport !== 'vpn-e2e') {
        const entry = vpn.recordBlockedAttempt('Handshake odrzucony: wymagany transport vpn-e2e.');
        broadcastTelemetry();
        res.status(403).json({
          ok: false,
          code: 'VPN_E2E_REQUIRED',
          error: 'Połączenie dozwolone wyłącznie przez tunel VPN End-to-End (vpn-e2e).',
          auditEntry: entry,
        });
        return;
      }

      await mitekLlmService.checkAvailability().catch(() => undefined);

      const clientPublicKeyB64 = String(req.body?.clientPublicKeyB64 || '');
      const handshake = await vpn.performHandshake(clientPublicKeyB64);

      const encryptedBootstrap = await vpn.encryptReply(handshake.tunnel.tunnelId, 'bridge', {
        messages: store.getState().messages,
        auditLog: store.getState().vpnAuditLog.slice(0, 40),
        honeypotSelfTestToken: shipDefenseSystem.getSelfTestToken(),
      });

      broadcastTelemetry();
      res.json({
        ok: true,
        tunnel: vpn.getPublicState(handshake.tunnel.tunnelId),
        serverPublicKeyB64: handshake.serverPublicKeyB64,
        shipTelemetry: store.getState().shipTelemetry,
        computerTelemetry: collectOnboardComputerTelemetry(store),
        encryptedBootstrap,
      });
    } catch (err) {
      broadcastTelemetry();
      if (err instanceof VpnPolicyError) {
        res.status(err.statusCode).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(400).json({
        ok: false,
        code: 'VPN_HANDSHAKE_ERROR',
        error: err instanceof Error ? err.message : 'Błąd zestawienia tunelu VPN E2E.',
      });
    }
  });

  app.post('/api/vpn/disconnect', (req, res) => {
    const transport = req.body?.transport;
    const tunnelId = typeof req.body?.tunnelId === 'string' ? req.body.tunnelId.trim() : '';
    if (transport !== 'vpn-e2e' || !tunnelId || !vpn.hasActiveTunnel(tunnelId)) {
      vpn.recordBlockedAttempt('Odrzucono rozłączenie tunelu: brak poprawnego identyfikatora aktywnej sesji vpn-e2e.');
      broadcastTelemetry();
      res.status(403).json({
        ok: false,
        code: 'VPN_DISCONNECT_UNAUTHORIZED',
        error: 'Wymagany aktywny identyfikator sesji tunelu VPN E2E.',
      });
      return;
    }

    const tunnel = vpn.disconnectTunnel(tunnelId);
    broadcastTelemetry();
    res.json({
      ok: true,
      tunnel,
    });
  });

  app.post('/api/vpn/packet', async (req, res) => {
    const limit = packetLimiter.check(getClientIp(req));
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: `Przekroczono limit pakietów VPN. Spróbuj ponownie za ${limit.retryAfterSeconds} s.`,
      });
      return;
    }

    try {
      const packet = req.body as VpnEncryptedPacket;
      if (!packet || !VALID_TARGETS.includes(packet.target)) {
        vpn.recordBlockedAttempt('Odrzucono pakiet VPN: nieznany cel komunikacji.');
        broadcastTelemetry();
        res.status(403).json({ ok: false, code: 'VPN_TARGET_INVALID', error: 'Nieprawidłowy cel tunelu VPN.' });
        return;
      }

      const { payload, session } = await vpn.decryptPacket<DecryptedVpnAction>(packet);

      let responsePayload: VpnDecryptedResponsePayload;
      if (payload.kind === 'sync_snapshot') {
        responsePayload = {
          kind: 'synced',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
          allMessages: store.getState().messages,
        };
      } else if (payload.kind === 'ping') {
        await mitekLlmService.checkAvailability().catch(() => undefined);
        const latencyMs = Math.max(0.1, Number((Date.now() - Number(payload.clientSentAtMs || Date.now())).toFixed(1)));
        responsePayload = {
          kind: 'pong',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
          latencyMs,
        };
      } else if (payload.kind === 'clear_chat') {
        const allMessages = store.clearMessages(payload.target);
        responsePayload = {
          kind: 'cleared',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
          allMessages,
        };
      } else if (payload.kind === 'sphere_eval') {
        const snapshot =
          payload.segmentsCount !== undefined ||
          payload.stepsPerSegment !== undefined ||
          payload.radius !== undefined ||
          payload.queryPoint !== undefined ||
          payload.missionTitle !== undefined
            ? shipSphericalEngine.executeEvaluation({
                segmentsCount: payload.segmentsCount,
                stepsPerSegment: payload.stepsPerSegment,
                radius: payload.radius,
                queryPoint: payload.queryPoint,
                missionTitle: payload.missionTitle,
              })
            : shipSphericalEngine.getSnapshot();

        responsePayload = {
          kind: 'sphere_result',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
          sphericalSnapshot: snapshot,
          ...(payload.includeSourceCode ? { sphericalSourceCode: readSphericalEngineSourceCode() } : {}),
        };
      } else if (payload.kind === 'null_node_eval') {
        const report = runSphericalNullNodeBenchmark(payload.sampleCount ?? 10_000, {
          chunkSamples: payload.chunkSamples ?? 128,
          injectDipoleAnomaly: payload.injectDipoleAnomaly,
          testTamper: payload.testTamper ?? true,
          testForgery: payload.testForgery ?? true,
        });
        const currentTelemetry = store.getState().shipTelemetry;
        const advisory = computeShip2809ControlAdvisory({
          hullIntegrityPct: currentTelemetry.hullIntegrityPct,
          shieldStrengthPct: currentTelemetry.shieldStrengthPct,
          reactorOutputMw: currentTelemetry.reactorOutputMw,
          propulsionMode: currentTelemetry.propulsionMode,
          nullBalanceResidual: report.equilibriumBalanced.centroidResidualNorm,
          asymmetricNoiseResidual: report.noiseAnalysis.uncanceledAsymmetricNoiseNorm,
          dipoleAnomalyDetected: report.octantAnalysis.dipoleAnomalyDetected,
          integrityVerified:
            report.losslessRoundTrip.bitExactVerified &&
            report.merkleIntegrity.proofVerified &&
            report.hmacAuth.roundTripVerified &&
            report.hmacAuth.forgeryRejected,
        });
        responsePayload = {
          kind: 'null_node_result',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
          nullNodeReport: report,
          nullNodeAdvisory: advisory,
          ...(payload.includeSourceCode ? { nullNodeSourceCode: readNullNodeSourceCode() } : {}),
        };
      } else if (payload.kind === 'defense_control') {
        const validCloakModes: CloakMode[] = ['PHANTOM_ZERO_TRACE', 'DEEP_STEALTH', 'STANDARD'];
        if (payload.action === 'set_cloak' && payload.cloakMode && validCloakModes.includes(payload.cloakMode)) {
          shipDefenseSystem.setCloakMode(payload.cloakMode);
        } else if (payload.action === 'configure_shield') {
          shipDefenseSystem.configureAntiSphereShield({
            enabled: payload.enabled,
            phaseInversionPct: payload.phaseInversionPct,
            decoyEchoesActive: payload.decoyEchoesActive,
            cloakMode:
              payload.cloakMode && validCloakModes.includes(payload.cloakMode)
                ? payload.cloakMode
                : undefined,
          });
        } else if (payload.action === 'orbital_drill') {
          shipDefenseSystem.triggerOrbitalHoneypotDrill(payload.nodeId);
        } else if (payload.action === 'clear_quarantine') {
          shipDefenseSystem.clearQuarantine();
        }

        responsePayload = {
          kind: 'defense_updated',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
        };
      } else if (payload.kind === 'vm_control') {
        if (payload.action === 'migrate_live') shipVmHypervisor.executeLiveMigration();
        else if (payload.action === 'set_policy' && payload.policy) shipVmHypervisor.setPolicy(payload.policy);
        else if (payload.action === 'assign_gpu') shipVmHypervisor.assignGpu(payload.gpuProfileId, payload.gpuAssigned ?? true);
        else if (payload.action === 'set_dynamic_allocation') shipVmHypervisor.setDynamicAllocation(Boolean(payload.dynamicAllocationEnabled));
        else if (payload.action === 'stress_burst') shipVmHypervisor.triggerStressBurst();
        else if (payload.action === 'set_bounds') {
          shipVmHypervisor.setBounds({
            vcpuMin: payload.vcpuMin,
            vcpuMax: payload.vcpuMax,
            ramMinGb: payload.ramMinGb,
            ramMaxGb: payload.ramMaxGb,
          });
        } else if (payload.action === 'rotate_keys') shipVmHypervisor.rotateEncryptionKeys();
        else if (payload.action === 'set_encryption_profile' && payload.encryptionProfileId) {
          shipVmHypervisor.setEncryptionProfile(payload.encryptionProfileId);
        } else if (payload.action === 'verify_encryption') shipVmHypervisor.runEncryptionSelfTest();

        responsePayload = {
          kind: 'vm_updated',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
        };
      } else if (payload.kind === 'debian_control') {
        if (payload.action === 'toggle_autopilot') shipDebianOs.setAutopilotEnabled(Boolean(payload.enabled));
        else if (payload.action === 'set_autopilot_policy' && payload.policyKey !== undefined) {
          shipDebianOs.setAutopilotPolicy(payload.policyKey, Boolean(payload.policyValue));
        } else if (payload.action === 'set_cycle_interval' && payload.cycleIntervalSec !== undefined) {
          shipDebianOs.setCycleInterval(payload.cycleIntervalSec);
        } else if (payload.action === 'run_autopilot_cycle') shipDebianOs.runAutonomousCycle('manual_trigger');
        else if (payload.action === 'service_action' && payload.unit && payload.serviceCommand) {
          shipDebianOs.controlService(payload.unit, payload.serviceCommand);
        } else if (payload.action === 'apt_upgrade') shipDebianOs.runAptSecurityUpgrade();
        else if (payload.action === 'run_shell' && typeof payload.shellCommand === 'string') {
          const directive = parseGptOssCommandDirective(payload.shellCommand, payload.commandMode ?? 'auto');
          if (directive.forceGptOss && directive.cleanedCommand) {
            try {
              const diag = bastillaMitekEngine.runDiagnostics();
              const workerStatus = bastillaMitekWorker.getStatus();
              const daemonStatus = bastillaSphericalDaemon.getStatus();
              const ghAutoStatus = bastillaGitHubAutoSync.getStatus();
              const res = await mitekLlmService.generateReply({
                text: directive.cleanedCommand,
                target: 'onboard_computer',
                history: store.getState().messages,
                shipTelemetry: store.getState().shipTelemetry,
                diagnostics: diag,
                memoryEntries: bastillaMitekEngine.listMemory(25),
                workerRunning: workerStatus.running,
                workerSucceeded: workerStatus.tasksSucceeded,
                daemonRunning: daemonStatus.running,
                daemonCycles: daemonStatus.cyclesCompleted,
                gitHubAutoSyncSummary: `${ghAutoStatus.running ? 'RUNNING' : 'STOPPED'} (enabled=${ghAutoStatus.enabled})`,
                commandMode: true,
                sourceSurface: 'root_console',
                tools: MITEK_ALL_TOOLS,
                executeToolWithTrace: (name, args) =>
                  executeMitekTool(name, args, {
                    mitekEngine: bastillaMitekEngine,
                    store,
                  }),
              });
              const report = buildRootReportFromGptOssResult({
                command: payload.shellCommand.trim(),
                reply: res.reply,
                modelId: res.modelId,
                latencyMs: res.latencyMs,
                toolTraces: res.toolTraces ?? [],
                cwd: shipDebianOs.getState().cwd,
              });
              shipDebianOs.recordAiReport(report);
              bastillaMitekEngine.logAudit(
                'gpt-oss-root',
                'AI_ROOT_COMMAND',
                true,
                `cmd=${directive.cleanedCommand.slice(0, 80)} tools=${res.toolTraces?.length ?? 0}`
              );
            } catch (aiErr) {
              const errMsg = aiErr instanceof Error ? aiErr.message : String(aiErr);
              const fallbackReport = buildRootReportFromGptOssResult({
                command: payload.shellCommand.trim(),
                reply: `Lokalny serwer vLLM (openai/gpt-oss-20b) jest obecnie niedostępny (${errMsg}). Uruchom „scripts/setup-gpt-oss.sh” na hoście z GPU albo wykonaj bezpośrednią komendę powłoki /root bez prefiksu /ai.`,
                modelId: mitekLlmService.getActiveModelId(),
                latencyMs: 1,
                toolTraces: [],
                cwd: shipDebianOs.getState().cwd,
              });
              shipDebianOs.recordAiReport(fallbackReport);
              bastillaMitekEngine.logAudit(
                'gpt-oss-root',
                'AI_ROOT_COMMAND_OFFLINE',
                false,
                `cmd=${directive.cleanedCommand.slice(0, 80)} err=${errMsg.slice(0, 120)}`
              );
            }
          } else {
            shipDebianOs.runShellCommand(payload.shellCommand);
          }
        }

        responsePayload = {
          kind: 'debian_updated',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
        };
      } else if (payload.kind === 'llm_control') {
        if (payload.action === 'configure') {
          const nextUrl = payload.baseUrl ? resolveLocalVllmBaseUrl(payload.baseUrl) : undefined;
          const nextModel = payload.modelId ? resolveConfiguredVllmModel(payload.modelId) : undefined;
          persistVllmConfigToEnv(WORKSPACE_ROOT, {
            ...(nextUrl ? { baseUrl: nextUrl } : {}),
            ...(nextModel ? { modelId: nextModel } : {}),
          });
          mitekLlmService.resetServedModelCache();
        }
        await mitekLlmService.checkAvailability();
        responsePayload = {
          kind: 'llm_updated',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
        };
      } else if (payload.kind === 'cf_control') {
        let cfToolResult: { ok: boolean; status: number; data: unknown; error?: string } | undefined;
        if (payload.action === 'probe') {
          await shipCloudflareBridge.probeEcosystem();
        } else if (payload.action === 'mcp_call') {
          const toolName = typeof payload.toolName === 'string' && payload.toolName.trim() ? payload.toolName.trim() : 'ship_status';
          cfToolResult = await shipCloudflareBridge.invokeMcpTool(toolName, payload.args || {});
        }
        responsePayload = {
          kind: 'cf_updated',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
          ...(cfToolResult ? { cfToolResult } : {}),
        };
      } else if (payload.kind === 'upload_chunk') {
        const uploadAck = await attachmentVault.receiveChunk({
          tunnelId: session.tunnelId,
          uploadId: payload.uploadId,
          chunkIndex: payload.chunkIndex,
          totalChunks: payload.totalChunks,
          name: payload.name,
          mimeType: payload.mimeType,
          sizeBytes: payload.sizeBytes,
          dataB64: payload.dataB64,
          previewDataUrl: payload.previewDataUrl,
        });
        responsePayload = {
          kind: 'upload_ack',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
          uploadAck,
        };
      } else if (payload.kind === 'subagent_control') {
        if (payload.action === 'run_check') {
          await shipBastillaSubagent.runProjectCheck(payload.check ?? 'typecheck');
        } else if (payload.action === 'rollback' && payload.changeId) {
          shipBastillaSubagent.rollbackChange(payload.changeId);
        } else if (payload.action === 'register_mission' && payload.directive) {
          shipBastillaSubagent.registerMission(payload.directive);
        } else if (payload.action === 'db_sync') {
          shipBastillaKnowledgeDb.syncAllDatabases(store);
        } else if (payload.action === 'web_probe' && payload.query) {
          await shipBastillaWebEngine.searchInternetLive(payload.query);
        }
        responsePayload = {
          kind: 'subagent_updated',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
        };
      } else if (payload.kind === 'autonomy_control') {
        shipAutonomyEngine.configure({
          ...(payload.mode ? { mode: payload.mode } : {}),
          ...(typeof payload.autonomousInitiativeEnabled === 'boolean'
            ? { autonomousInitiativeEnabled: payload.autonomousInitiativeEnabled }
            : {}),
          ...(typeof payload.spontaneousPulseIntervalSec === 'number'
            ? { spontaneousPulseIntervalSec: payload.spontaneousPulseIntervalSec }
            : {}),
        });
        if (typeof payload.autonomousInitiativeEnabled === 'boolean') {
          shipDebianOs.setAutopilotEnabled(payload.autonomousInitiativeEnabled);
        }
        responsePayload = {
          kind: 'autonomy_updated',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
        };
      } else if (payload.kind === 'mission_control') {
        let missionMessages: ShipMessage[] = [];
        if (payload.action === 'execute_full_mission') {
          await gptOssMissionControl.executeFullShip2809Mission({
            store,
            gpuProfileId: payload.gpuProfileId,
            hfWeightsRepo: payload.hfWeightsRepo,
            quantization: payload.vllmQuantization,
            baseUrl: payload.baseUrl,
          });
        } else if (payload.action === 'configure_vllm_abliterated') {
          await gptOssMissionControl.configureUncensoredVllm({
            hfWeightsRepo: payload.hfWeightsRepo,
            quantization: payload.vllmQuantization,
            baseUrl: payload.baseUrl,
          });
        } else if (payload.action === 'sync_spacetime') {
          await gptOssMissionControl.catchSpacetimeUpdates(store);
        } else if (payload.action === 'test_dialogue_with_self') {
          const testRes = await gptOssMissionControl.executeSelfDialogueMission(store);
          const summaryMsg: ShipMessage = {
            id: `msg-dialogue-report-${crypto.randomBytes(4).toString('hex')}`,
            target: 'ship_2809',
            role: 'ship',
            senderName: 'Bastilla Mitek',
            content: testRes.report,
            ts: new Date().toISOString(),
            vpnSeq: packet.seq,
            tunnelId: session.tunnelId,
            engine: testRes.usedLiveLlm
              ? `Bastilla Mitek · ${mitekLlmService.getActiveModelId()}`
              : 'Bastilla Mitek · deterministic',
          };
          store.appendMessage(summaryMsg);
          missionMessages = [...testRes.messagesAppended, summaryMsg];
        }
        responsePayload = {
          kind: 'mission_updated',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: missionMessages,
        };
      } else if (payload.kind === 'autonomous_pulse') {
        const pulse = await processAutonomousPulse({
          target: packet.target,
          vpnSeq: packet.seq,
          tunnel: vpn.getPublicState(session.tunnelId),
          store,
        });
        responsePayload = {
          kind: 'chat_reply',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: pulse.shipTelemetry,
          computerTelemetry: pulse.computerTelemetry,
          messagesAppended: pulse.messagesAppended,
        };
      } else {
        const rawText = payload.kind === 'command' ? payload.command : payload.text;
        const text = typeof rawText === 'string' ? rawText.trim() : '';
        const attachmentIds =
          payload.kind === 'chat' && Array.isArray(payload.attachmentIds) ? payload.attachmentIds : [];
        const attachments: ResolvedChatAttachment[] =
          attachmentIds.length > 0 ? attachmentVault.resolveAttachmentsForTunnel(session.tunnelId, attachmentIds) : [];

        if (!text && attachments.length === 0) {
          res.status(400).json({ ok: false, code: 'EMPTY_PAYLOAD', error: 'Pusta treść komunikatu.' });
          return;
        }

        const commandMode =
          payload.kind === 'command' || payload.kind === 'chat' ? payload.commandMode : undefined;
        const turn = await processEncryptedShipTurn({
          text,
          attachments,
          target: packet.target,
          vpnSeq: packet.seq,
          tunnel: vpn.getPublicState(session.tunnelId),
          store,
          commandMode,
          sourceSurface: packet.target === 'onboard_computer' ? 'computer' : 'chat',
        });
        responsePayload = {
          kind: 'chat_reply',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: turn.shipTelemetry,
          computerTelemetry: turn.computerTelemetry,
          messagesAppended: turn.messagesAppended,
          ...(turn.toolTraces ? { toolTraces: turn.toolTraces } : {}),
        };
      }

      const encryptedReply = await vpn.encryptReply(session.tunnelId, packet.target, responsePayload);
      if (payload.kind !== 'sync_snapshot') {
        if (payload.kind !== 'ping' && payload.kind !== 'upload_chunk') {
          revision = crypto.randomUUID();
        }
        broadcastTelemetry();
      }
      res.json({
        ok: true,
        packet: encryptedReply,
      });
    } catch (err) {
      broadcastTelemetry();
      if (err instanceof VpnPolicyError) {
        res.status(err.statusCode).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      if (err instanceof MitekLlmError) {
        res.status(err.statusCode).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(400).json({
        ok: false,
        code: 'VPN_PACKET_ERROR',
        error: err instanceof Error ? err.message : 'Błąd przetwarzania pakietu VPN E2E.',
      });
    }
  });

  app.post('/api/chat', async (req, res) => {
    try {
      const target: ChatTarget = (req.body?.target as ChatTarget) || 'ship_2809';
      if (!VALID_TARGETS.includes(target)) {
        res.status(400).json({ ok: false, error: 'Nieprawidłowy cel komunikacji.' });
        return;
      }

      const payload = req.body as DecryptedVpnAction;
      let responsePayload: VpnDecryptedResponsePayload;

      if (payload.kind === 'sync_snapshot') {
        responsePayload = {
          kind: 'synced',
          ok: true,
          tunnel: vpn.getPublicState(),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
          allMessages: store.getState().messages,
        };
      } else if (payload.kind === 'ping') {
        await mitekLlmService.checkAvailability().catch(() => undefined);
        const latencyMs = Math.max(0.1, Number((Date.now() - Number(payload.clientSentAtMs || Date.now())).toFixed(1)));
        responsePayload = {
          kind: 'pong',
          ok: true,
          tunnel: vpn.getPublicState(),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
          latencyMs,
        };
      } else if (payload.kind === 'clear_chat') {
        const allMessages = store.clearMessages(target);
        responsePayload = {
          kind: 'cleared',
          ok: true,
          tunnel: vpn.getPublicState(),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
          allMessages,
        };
      } else if (payload.kind === 'upload_chunk') {
        const uploadAck = await attachmentVault.receiveChunk({
          tunnelId: 'direct',
          uploadId: payload.uploadId,
          chunkIndex: payload.chunkIndex,
          totalChunks: payload.totalChunks,
          name: payload.name,
          mimeType: payload.mimeType,
          sizeBytes: payload.sizeBytes,
          dataB64: payload.dataB64,
          previewDataUrl: payload.previewDataUrl,
        });
        responsePayload = {
          kind: 'upload_ack',
          ok: true,
          tunnel: vpn.getPublicState(),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
          uploadAck,
        };
      } else if (payload.kind === 'autonomous_pulse') {
        const pulse = await processAutonomousPulse({
          target,
          vpnSeq: 0,
          tunnel: vpn.getPublicState(),
          store,
        });
        responsePayload = {
          kind: 'chat_reply',
          ok: true,
          tunnel: vpn.getPublicState(),
          shipTelemetry: pulse.shipTelemetry,
          computerTelemetry: pulse.computerTelemetry,
          messagesAppended: pulse.messagesAppended,
        };
      } else {
        const rawText = payload.kind === 'command' ? payload.command : payload.kind === 'chat' ? payload.text : '';
        const text = typeof rawText === 'string' ? rawText.trim() : '';
        const attachmentIds =
          payload.kind === 'chat' && Array.isArray(payload.attachmentIds) ? payload.attachmentIds : [];
        const attachments: ResolvedChatAttachment[] =
          attachmentIds.length > 0 ? attachmentVault.resolveAttachmentsForTunnel('direct', attachmentIds) : [];

        if (!text && attachments.length === 0) {
          res.status(400).json({ ok: false, code: 'EMPTY_PAYLOAD', error: 'Pusta treść komunikatu.' });
          return;
        }

        const commandMode =
          payload.kind === 'command' || payload.kind === 'chat' ? payload.commandMode : undefined;
        const turn = await processEncryptedShipTurn({
          text,
          attachments,
          target,
          vpnSeq: 0,
          tunnel: vpn.getPublicState(),
          store,
          commandMode,
          sourceSurface: target === 'onboard_computer' ? 'computer' : 'chat',
        });
        responsePayload = {
          kind: 'chat_reply',
          ok: true,
          tunnel: vpn.getPublicState(),
          shipTelemetry: turn.shipTelemetry,
          computerTelemetry: turn.computerTelemetry,
          messagesAppended: turn.messagesAppended,
          ...(turn.toolTraces ? { toolTraces: turn.toolTraces } : {}),
        };
      }

      if (payload.kind !== 'sync_snapshot') {
        if (payload.kind !== 'ping' && payload.kind !== 'upload_chunk') {
          revision = crypto.randomUUID();
        }
        broadcastTelemetry();
      }
      res.json(responsePayload);
    } catch (err) {
      broadcastTelemetry();
      if (err instanceof VpnPolicyError) {
        res.status(err.statusCode).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      if (err instanceof MitekLlmError) {
        res.status(err.statusCode).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Błąd przetwarzania wiadomości.',
      });
    }
  });

  app.get('/api/chat/history', (_req, res) => {
    res.json({ ok: true, messages: store.getState().messages });
  });

  app.get('/api/telemetry', (_req, res) => {
    res.json({
      ok: true,
      shipTelemetry: store.getState().shipTelemetry,
      computerTelemetry: collectOnboardComputerTelemetry(store),
      tunnel: vpn.getPublicState(),
    });
  });

  app.post('/api/factory-reset', async (_req, res) => {
    try {
      const freshState = store.resetToFactory();
      try {
        shipBastillaKnowledgeDb.syncAllDatabases(store);
      } catch {
        // ignore
      }
      revision = crypto.randomUUID();
      broadcastTelemetry();
      res.json({
        ok: true,
        message: 'Przywrócono ustawienia fabryczne projektu Statek 2809.',
        tunnel: vpn.getPublicState(),
        shipTelemetry: freshState.shipTelemetry,
        computerTelemetry: collectOnboardComputerTelemetry(store),
        messages: freshState.messages,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Błąd przywracania ustawień fabrycznych.',
      });
    }
  });

  // Catch-all for any unapproved / cleartext / legacy /api routes
  app.use('/api', (req, res) => {
    const reason = `Zablokowano ścieżkę ${req.path} (HTTP 403): jedyną dozwoloną formą łączności jest szyfrowany tunel VPN E2E.`;
    vpn.recordBlockedAttempt(reason, req.path);
    broadcastTelemetry();
    res.status(403).json({
      ok: false,
      code: 'VPN_E2E_REQUIRED',
      error: reason,
    });
  });

  let viteServerRef: Awaited<ReturnType<typeof createViteServer>> | null = null;

  if (IS_PROD) {
    const distDir = path.join(WORKSPACE_ROOT, 'dist');
    const index = path.join(distDir, 'index.html');
    const onRelease = (stat: fs.Stats) => {
      if (!stat.size) return;
      for (const ws of wsClients) {
        if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"release"}');
      }
    };
    fs.watchFile(index, { persistent: false, interval: 1000 }, onRelease);
    server.once('close', () => fs.unwatchFile(index, onRelease));
    app.use(
      express.static(distDir, {
        setHeaders(res, file) {
          if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
        },
      })
    );
    app.get('/{*splat}', (_req, res) => {
      res.set('Cache-Control', 'no-store');
      res.sendFile(index);
    });
  } else {
    const enableHmr = process.env.ENABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr,
        ws: enableHmr ? undefined : false,
      },
      appType: 'spa',
    });
    viteServerRef = vite;
    if (!enableHmr) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result) return next();
          const patched = result.code.replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled */'
          );
          res.type('application/javascript').send(patched);
        } catch {
          next();
        }
      });
    }
    app.use(vite.middlewares);
  }

  const unsubscribeSubagentSync = shipBastillaSubagent.onFileMutated((evt) => {
    if (viteServerRef && evt.isUiFile) {
      const mods = viteServerRef.moduleGraph.getModulesByFile(evt.absPath);
      if (mods) {
        for (const mod of mods) {
          viteServerRef.moduleGraph.invalidateModule(mod);
        }
      }
    }
    if (evt.isUiFile) {
      broadcastUiSync(evt);
    }
    broadcastTelemetry();
  });

  server.on('close', () => {
    previewRelay?.stop();
    unsubscribeSubagentSync();
    bastillaMitekWorker.stop();
    bastillaSphericalDaemon.stop();
    bastillaGitHubAutoSync.stop();
    shipDebianOs.stopBackgroundAutopilot();
  });

  const startupId = crypto.randomBytes(3).toString('hex');
  server.listen(PORT, HOST, () => {
    previewRelay?.start();
    console.log(`[SYSTEM 2809 · VPN E2E · #${startupId}] Listening on http://${HOST}:${PORT}`);
  });
}

startServer();
