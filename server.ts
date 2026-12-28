import { collectTriangleStatus } from './server/ars360TriangleStatus';
import { createPreviewRelayAgent } from './server/previewRelay.ts';
import fs from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { loadDotEnvFile, ensureLocalVmEnvFiles } from './server/envLoader.ts';
import { shipVmEncryption } from './server/vmEncryptionEngine.ts';
import {
  ShipAttachmentVault,
  type ResolvedChatAttachment,
} from './server/attachmentProcessor.ts';
import { bastillaMitekEngine } from './server/bastillaMitek.ts';
import { bastillaMitekWorker } from './server/bastilla-mitek-worker.ts';
import { bastillaSphericalDaemon } from './server/bastilla-spherical-daemon.ts';
import { bastillaGitHubAutoSync } from './server/githubAutoSync.ts';
import { shipCloudflareBridge } from './server/cloudflareBridge.ts';
import { startGlobalLocalCfHost } from './server/localCfWorkerHost.ts';
import { shipAlex1Hyperspace } from './server/alex1HyperspaceEngine.ts';
import { shipDebianOs } from './server/debianOsEngine.ts';
import { shipVmHypervisor } from './server/vmMigrationEngine.ts';
import { shipBastillaSubagent } from './server/bastillaSubagent.ts';
import { shipGptOssSubagent } from './server/gptOssSubagent.ts';
import { shipBastillaKnowledgeDb } from './server/bastillaKnowledgeDb.ts';
import { shipBastillaWebEngine } from './server/bastillaWebEngine.ts';
import { probeGemini } from './server/providerRouter.ts';
import { mountMcpHost, hasMcpOperatorAuthorization } from './server/mcpHost.ts';
import { McpToolRegistry } from './server/mcpTools.ts';
import { MitekLlmError, mitekLlmService } from './server/mitekLlm.ts';
import {
  createSecurityHeadersMiddleware,
  getClientIp,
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
  shipVmEncryption.reinitializeFromEnv(process.env.SHIP_2809_VAULT_KEY, Number(process.env.SHIP_2809_VAULT_EPOCH || '1'));
  const PORT = Number(process.env.PORT || 3000);
  const HOST = process.env.HOST?.trim() || '0.0.0.0';
  const IS_PROD = process.env.NODE_ENV === 'production';
  if(!Number.isInteger(PORT)||PORT<1||PORT>65535)throw new Error('Invalid PORT');
  // Feature defaults for new integration; existing host values override them.
  for (const [k,v] of Object.entries({MCP_ENABLED:'true',MCP_TRANSPORT:'streamable-http',MCP_CLIENT_MODE:'local-api',MCP_SI_ASK_ENABLED:'true',AUTO_FALLBACK:'true',PRIMARY_PROVIDER:'gemini',FALLBACK_PROVIDER:'vllm',VLLM_MODEL:'openai/gpt-oss-20b',OPENAI_REQUIRED:'false',OPENAI_ENABLED:'false',VLLM_ENABLED:'true',MCP_ENABLE_SANDBOX:'true'})) if(!process.env[k]?.trim())process.env[k]=v;

  // Probe asynchronously: availability is published only after the actual provider responds.
  if (process.env.VLLM_ENABLED !== 'false') {
    void mitekLlmService.checkAvailability().catch(() => undefined);
    void shipGptOssSubagent.checkAvailability().catch(() => undefined);
  }
  void probeGemini().catch(() => undefined);

  const app = express();
  // Never trust forwarded client IPs from arbitrary direct peers. Configure exact reverse-proxy peers if needed.
  const trustedProxyIps = (process.env.TRUST_PROXY_IPS || '').split(',').map(ip=>ip.trim()).filter(Boolean);
  app.set('trust proxy', ['loopback', ...trustedProxyIps]);
  app.disable('x-powered-by');
  app.use(createSecurityHeadersMiddleware(IS_PROD));

  // Route-scoped JSON body parsers: 25MB limit for encrypted VPN E2E packets & chunked attachments,
  // 64KB for MCP JSON-RPC, 256KB elsewhere; never enable a cleartext chat bypass.
  const packetJsonParser = express.json({ limit: '25mb' });
  const mcpJsonParser = express.json({ limit: '64kb' });
  const standardJsonParser = express.json({ limit: '256kb' });
  app.use((req, res, next) => {
    if (req.path === '/api/vpn/packet') {
      packetJsonParser(req, res, next);
      return;
    }
    if (req.path === '/mcp') {
      mcpJsonParser(req, res, next);
      return;
    }
    standardJsonParser(req, res, next);
  });

  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if(req.path !== '/mcp') { next(err); return; }
    res.status(err?.status===413?413:400).json({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid or oversized JSON'}});
  });

  const handshakeLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 60 });
  const packetLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 240 });
  const wsUpgradeLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 60 });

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
      type: 'telemetry', revision: currentRevision(),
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

  // Refresh only the actual local vLLM health; no automatic LLM calls, remote fallback, or privileged command execution.
  const localModelProbe = setInterval(() => {
    if(process.env.VLLM_ENABLED !== 'false' && process.env.MITEK_BACKGROUND_PROBE !== 'false')void mitekLlmService.checkAvailability().catch(()=>undefined);
  },60_000);
  localModelProbe.unref();
  // Start authentic background daemons & local Cloudflare host
  bastillaMitekWorker.start(5_000);
  bastillaSphericalDaemon.start(30_000);
  shipDebianOs.startBackgroundAutopilot(() => broadcastTelemetry());
  shipAlex1Hyperspace.startAutonomousOperations(
    30_000,
    () => broadcastTelemetry(),
    () => shipDebianOs.getState().services
  );
  shipGptOssSubagent.setOnChange(() => {
    revision = crypto.randomUUID();
    broadcastTelemetry();
  });
  await startGlobalLocalCfHost(WORKSPACE_ROOT).catch(() => null);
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
    if (!wsUpgradeLimiter.check(req.socket.remoteAddress || 'unknown').allowed) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      socket.destroy();
      return;
    }
    if (wsClients.size >= MAX_WS_CLIENTS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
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
        type: 'telemetry', revision: currentRevision(),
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

  // Separate bearer-authenticated MCP transport; no legacy terminal/API bypass.
  const mcpRegistry=new McpToolRegistry(WORKSPACE_ROOT,bastillaMitekEngine,fetch,async(question,context)=>{
    // External assistant collaboration is separate from the GUI's private chat.
    // No dispatch, host-control or recursive SI tool; use only pure math and bounded read-only telemetry tools.
    const tools=mcpRegistry.list(false).filter(t=>['ars360_relation','lambda_algebra97','ars360_global_telemetry','ars360_triangle_status'].includes(t.name));
    const worker=bastillaMitekWorker.getStatus();const daemon=bastillaSphericalDaemon.getStatus();
    const deadline=AbortSignal.timeout(35_000);
    const transport:typeof fetch=(input,init)=>fetch(input,{...init,signal:init?.signal?AbortSignal.any([deadline,init.signal]):deadline});
    const report=await mitekLlmService.generateReply({transport,text:JSON.stringify({question,context:context||null}),target:'ship_2809',history:[],diagnostics:bastillaMitekEngine.runDiagnostics(),memoryEntries:[],workerRunning:worker.running,workerSucceeded:worker.tasksSucceeded,daemonRunning:daemon.running,daemonCycles:daemon.cyclesCompleted,tools:tools.map(t=>({type:'function',name:t.name,description:t.description,parameters:t.inputSchema})),executeTool:async(name,args)=>{if(!tools.some(t=>t.name===name))return {ok:false,error:'Not permitted'};return mcpRegistry.call(name,args,false);}});
    return {reply:report.reply,provider:report.provider,model:report.modelId,latencyMs:report.latencyMs,fallbackReason:report.fallbackReason??null,toolsInvoked:report.toolsInvoked??[],source:'actual configured model response'};
  });
  const previewRelay = process.env.RELAY_ENABLED === 'true' && process.env.MCP_SI_ASK_ENABLED === 'true' && process.env.MCP_ENABLED === 'true'
    ? createPreviewRelayAgent((question, context) => mcpRegistry.call('si_ask', { question, context }, false))
    : undefined;
  mountMcpHost(app, mcpRegistry, () => ({
    enabled: process.env.RELAY_ENABLED === 'true',
    ...(previewRelay ? previewRelay.getStatus() : { configured: false, running: false, online: false }),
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

      shipAlex1Hyperspace.touchHeartbeat(shipDebianOs.getState().services);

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
        // Same visibility and encrypted transport as handshake bootstrap.
        responsePayload = {
          kind: 'synced', ok: true, tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [], allMessages: store.getState().messages,
          ars360Triangle: await collectTriangleStatus().catch(() => undefined),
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
          shipDebianOs.runShellCommand(payload.shellCommand);
        }

        responsePayload = {
          kind: 'debian_updated',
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
      } else if (payload.kind === 'gpt_oss_subagent_control') {
        let gptOssMission: import('./server/types.ts').GptOssMissionRecord | undefined;
        let gptOssRollbackResult:
          | { ok: boolean; changeId: string; path?: string; action?: 'restored' | 'deleted'; error?: string }
          | undefined;

        if (payload.action === 'probe') {
          await shipGptOssSubagent.checkAvailability();
        } else if (payload.action === 'dispatch_mission') {
          const directive = typeof payload.directive === 'string' ? payload.directive.trim() : '';
          if (!directive) {
            throw new Error('Podaj treść misji dla subagenta GPT-OSS 20B.');
          }
          if (payload.runAsync === false) {
            const created = shipGptOssSubagent.createMission({
              title: payload.title,
              directive,
              allowWrite: payload.allowWrite !== false,
              providerMode: payload.providerMode,
              maxRounds: payload.maxRounds,
            });
            gptOssMission = await shipGptOssSubagent.executeMission(created.id);
          } else {
            gptOssMission = shipGptOssSubagent.dispatchMissionAsync({
              title: payload.title,
              directive,
              allowWrite: payload.allowWrite !== false,
              providerMode: payload.providerMode,
              maxRounds: payload.maxRounds,
            });
          }
          store.addDirective(`Subagent GPT-OSS 20B [${gptOssMission.id}]: ${gptOssMission.title}`);
        } else if (payload.action === 'run_mission' && payload.missionId) {
          gptOssMission =
            payload.runAsync === false
              ? await shipGptOssSubagent.executeMission(payload.missionId)
              : shipGptOssSubagent.startMissionAsync(payload.missionId);
        } else if (payload.action === 'cancel_mission' && payload.missionId) {
          const cancelRes = shipGptOssSubagent.cancelMission(payload.missionId);
          if (!cancelRes.ok) {
            throw new Error(cancelRes.error || 'Nie udało się anulować misji.');
          }
          gptOssMission = cancelRes.mission;
        } else if (payload.action === 'delete_mission' && payload.missionId) {
          const delRes = shipGptOssSubagent.deleteMission(payload.missionId);
          if (!delRes.ok) {
            throw new Error(delRes.error || 'Nie udało się usunąć misji.');
          }
        } else if (payload.action === 'rollback_change' && payload.changeId) {
          gptOssRollbackResult = shipGptOssSubagent.rollbackChange(payload.changeId);
        }

        responsePayload = {
          kind: 'gpt_oss_subagent_updated',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
          ...(gptOssMission ? { gptOssMission } : {}),
          ...(gptOssRollbackResult ? { gptOssRollbackResult } : {}),
        };
      } else if (payload.kind === 'alex1_control') {
        const services = shipDebianOs.getState().services;
        if (payload.action === 'connect_client') {
          shipDebianOs.controlService('alex1-hyperspace-bridge.service', 'start');
          shipDebianOs.controlService('alex1-debian13-clientd.service', 'start');
          shipAlex1Hyperspace.connectClient(shipDebianOs.getState().services);
        } else if (payload.action === 'disconnect_client') {
          shipAlex1Hyperspace.disconnectClient(services);
        } else if (payload.action === 'sync_debian13') {
          shipAlex1Hyperspace.syncDebian13(services);
        } else if (payload.action === 'hyperspace_jump') {
          const updated = shipAlex1Hyperspace.hyperspaceJump(payload.sectorId, services);
          store.addDirective(
            `Alex_1 (Binarna Hiperprzestrzeń) · Sektor ${updated.currentSector.id} (${updated.currentSector.address64Hex})`
          );
        } else if (payload.action === 'toggle_binary_shield') {
          shipAlex1Hyperspace.toggleBinaryShield(payload.enabled, services);
        } else if (payload.action === 'set_binary_sector' && payload.sectorId) {
          shipAlex1Hyperspace.setBinarySector(payload.sectorId, services);
        } else if (payload.action === 'toggle_autonomy') {
          const current = shipAlex1Hyperspace.getState(services);
          shipAlex1Hyperspace.setAutonomyEnabled(
            typeof payload.enabled === 'boolean' ? payload.enabled : !current.autonomy.enabled,
            services
          );
        } else if (payload.action === 'run_autonomy_cycle') {
          shipAlex1Hyperspace.runAutonomousCycle('manual_trigger', services);
        } else if (payload.action === 'set_vllm_mode' && payload.computeMode) {
          shipAlex1Hyperspace.setVllmComputeMode(payload.computeMode, services);
        } else if (payload.action === 'set_vllm_quant' && payload.quantization) {
          shipAlex1Hyperspace.setVllmQuantization(payload.quantization, services);
        } else if (payload.action === 'claim_command') {
          const updated = shipAlex1Hyperspace.claimCommand(payload.commander, services);
          store.addDirective(`Dowództwo Alex_1: ${updated.commandAuthority.commander} (AUTO ON)`);
        } else if (payload.action === 'sync_si_ai_modules') {
          shipAlex1Hyperspace.syncSiAiModules(WORKSPACE_ROOT, services);
        }

        responsePayload = {
          kind: 'alex1_updated',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
        };
      } else if (payload.kind === 'autonomy_control') {
        // zachowane dla zgodności protokołu; tryb GPT-OSS 20B działa bez fałszywej autonomii
        responsePayload = {
          kind: 'autonomy_updated',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: store.getState().shipTelemetry,
          computerTelemetry: collectOnboardComputerTelemetry(store),
          messagesAppended: [],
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

        const turn = await processEncryptedShipTurn({
          text,
          attachments,
          target: packet.target,
          vpnSeq: packet.seq,
          tunnel: vpn.getPublicState(session.tunnelId),
          store,
          mcpOperatorAuthorized:hasMcpOperatorAuthorization(req),
        });
        responsePayload = {
          kind: 'chat_reply',
          ok: true,
          tunnel: vpn.getPublicState(session.tunnelId),
          shipTelemetry: turn.shipTelemetry,
          computerTelemetry: turn.computerTelemetry,
          messagesAppended: turn.messagesAppended,
        };
      }

      const encryptedReply = await vpn.encryptReply(session.tunnelId, packet.target, responsePayload);
      if (payload.kind !== 'sync_snapshot') {
        // A control operation can update telemetry without appending chat.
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
    app.use(express.static(distDir, {
      setHeaders(res, file) {
        if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
      },
    }));
    app.get('/{*splat}', (_req, res) => {
      res.set('Cache-Control', 'no-store');
      res.sendFile(path.join(distDir, 'index.html'));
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

  server.on('close', () => {
    clearInterval(localModelProbe);
    previewRelay?.stop();
    bastillaMitekWorker.stop();
    bastillaSphericalDaemon.stop();
    bastillaGitHubAutoSync.stop();
    shipDebianOs.stopBackgroundAutopilot();
    shipAlex1Hyperspace.stopAutonomousOperations();
    shipGptOssSubagent.setOnChange(null);
  });

  const startupId = crypto.randomBytes(3).toString('hex');
  server.listen(PORT, HOST, () => {
    previewRelay?.start();
    console.log(`[SYSTEM 2809 · VPN E2E · #${startupId}] Listening on http://${HOST}:${PORT}`);
  });
}

startServer();
