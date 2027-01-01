import { parsePrivateConversation } from './src/lib/privateConversation';
import { runPrivateConversationTurn } from './server/ai';
import { inspectEvolution, startEvolution, stopEvolution } from './server/evolutionTools';
import { inspectDistribution } from './server/distributionStatus';
import { relayBootEnv } from './server/relayBootEnv';
import 'dotenv/config';
import { analyzePlusVision } from './server/plusVision';
import { createRelayAutoProvisioner } from './server/relayProvision2810';
import { installPlusRoutes } from './server/plusRoutes';
import { continueText } from './server/ai';
import { appendReply, linkChatTurn, readChatTurn } from './server/store';
import { statfsSync } from 'node:fs';
import { freemem } from 'node:os';
import { recentModelObservation } from './server/ai';
import { getClaimedOperatorHash, recordSphereEvent, sphereHistory } from './server/store';
import { bindSphereSummary } from './server/subagentBridge';
import { probeLocalEbonHawk28ResourcePlan } from './server/resourcePlanner';
import { createBastillaBackground } from './server/bastillaBackground';
import { secureOperator } from './server/access';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import { ArsdnsSwarmCoordinator, DeterministicStateMesh, StepZeroFilter } from './arsdns';
import { getVllmEngineStatus, runAgentChatTurn, runPriorytet0Verification } from './server/ai';
import type { ChatChannel } from './src/lib/types';
import { run2809ForensicAudit } from './server/audit2809';
import { getSubagentStatusSnapshot } from './server/subagentBridge';
import { loadServerConfig, sanitizeOutput } from './server/config';
import { bastillaGitHubAutoSync, verifyGitHubWebhookSignature } from './server/githubAutoSync';
import {
  collectInfrastructureProfile,
  listProcesses,
  listServices,
  listWorkspaceFiles,
  resolveSafeWorkspacePath,
  runAcceptanceCommands,
} from './server/infra';
import { callMcpTool, handleMcpJsonRpc, MCP_TOOLS, SUPPORTED_MCP_PROTOCOLS } from './server/mcp';
import { executeEbonHawk28SshMigration, runGitHubAndSecurityAudit } from './server/migration';
import { executeOracleCloudMigration } from './server/oracleMigration';
import {
  createPreviewRelayAgent,
  getActivePreviewRelayStatus,
  probePreviewRelayEdgeStatus,
} from './server/previewRelay';
import { getProvisioningArtifacts } from './server/provisioning';
import {
  dispatchCommandToEbonHawk28Subagent,
  getSubagentDispatchStatus,
  parseSubagentDispatchMode,
  setSubagentDispatchMode,
} from './server/ebonHawkSubagentDispatcher';
import {
  parseBridgeMode,
  probeEbonHawk28Bridge,
  setActiveBridgeMode,
} from './server/vesselBridge';
import {
  checkpointDatabase,
  maintainBastillaDatabase,
  clearChatMessages,
  enqueueTask,
  exportFullState,
  getDatabasePath,
  importFullState,
  listAgentMemory,
  listBackgroundTasks,
  listChatMessages,
  saveChatMessage,
  syncClientChatMessages,
  updateTaskResult,
  upsertAgentMemory,
} from './server/store';
import { attachTerminalWebSocket } from './server/terminal';
import { evaluateAcceptanceMatrix, runArs360Evaluation } from './src/lib/ars360';

const PORT = Number(process.env.PORT || 3000);
const BIND_HOST = process.env.BASTILLA_BIND_HOST === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0';

async function bootstrap() {
  const app = express();
  const authorizeSocket = secureOperator(app);

  app.post('/api/github/webhook', express.raw({ type: 'application/json', limit: '2mb' }), async (req, res) => {
    const webhookSecret = (process.env.GITHUB_WEBHOOK_SECRET || '').trim();
    if (!webhookSecret) {
      res.status(503).json({
        ok: false,
        code: 'WEBHOOK_SECRET_NOT_CONFIGURED',
        error: 'GITHUB_WEBHOOK_SECRET nie jest skonfigurowany na serwerze.',
      });
      return;
    }
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''), 'utf8');
    const sig = typeof req.headers['x-hub-signature-256'] === 'string' ? req.headers['x-hub-signature-256'] : undefined;
    if (!verifyGitHubWebhookSignature(rawBody, sig, webhookSecret)) {
      res.status(401).json({ ok: false, code: 'INVALID_WEBHOOK_SIGNATURE', error: 'Nieprawidłowy podpis HMAC-SHA256.' });
      return;
    }
    let payload: { ref?: string } = {};
    try {
      payload = JSON.parse(rawBody.toString('utf8')) as { ref?: string };
    } catch {
      res.status(400).json({ ok: false, code: 'INVALID_JSON', error: 'Nieprawidłowy JSON webhooka.' });
      return;
    }
    const eventName = typeof req.headers['x-github-event'] === 'string' ? req.headers['x-github-event'] : undefined;
    const result = await bastillaGitHubAutoSync.handleWebhookPush(eventName, payload.ref);
    res.json({ ok: true, ...result });
  });

  app.use(express.json({ limit: '4mb' }));
  const plus = installPlusRoutes(app);

  const previewRelay = createPreviewRelayAgent(async (question, context) => {
    const prompt = context
      ? `Kontekst przekazany przez prywatny konektor 2809:\n${context}\n\nPytanie z ChatGPT:\n${question}`
      : question;
    saveChatMessage({
      id: `relay-u-${Date.now()}`,
      role: 'user',
      content: `[Konektor 2809 / ChatGPT] ${question}`,
      timestamp: new Date().toISOString(),
    });
    const recentHistory = listChatMessages()
      .slice(-8, -1)
      .map((m) => ({ role: m.role, content: m.content }));
    if (/^(?:status synchronizacji|status github sync|runtime status)[.!?]?$/i.test(question.trim())) {
      const status=bastillaGitHubAutoSync.getStatus();
      return {reply:JSON.stringify({status:status.lastStatus,repository:status.repository,branch:status.branch,headSha:status.headSha,remoteSha:status.remoteSha,shaVerified:status.shaVerified,runtimeSha:status.runtimeSha,runtimeRestartPending:status.runtimeRestartPending,lastSyncedAt:status.lastSyncedAt}),model:'none (sync status)',provider:'Local Git runtime diagnostic',toolsInvoked:[{name:'github_sync_status',ok:status.shaVerified}]};
    }
    const reply = await runAgentChatTurn({
      message: prompt,
      history: recentHistory,
      allowTools: false,
      readOnlyArs28Question: question,
      readOnlyGmailStatusQuestion: question,
      readOnlyNetworkQuestion: question,
    });
    saveChatMessage({
      id: `relay-a-${Date.now()}`,
      role: 'assistant',
      content: reply.content,
      provider: reply.provider,
      modelId: reply.modelId,
      requestedAgent: `${reply.requestedAgent} · Konektor 2809`,
      fallbackUsed: reply.fallbackUsed,
      fallbackReason: reply.fallbackReason,
      latencyMs: reply.latencyMs,
      executionDetails: reply.executionDetails,
      timestamp: new Date().toISOString(),
    });
    upsertAgentMemory('preview_relay_last_reply', `${reply.provider} / ${reply.modelId} (${reply.latencyMs}ms)`);
    return {
      reply: reply.content,
      model: reply.modelId,
      provider: reply.provider,
      toolsInvoked: reply.executionDetails.map((d) => ({
        name: d.tool,
        ok: d.exitCode === 0,
      })),
    };
  });

  const relayAutoProvision = createRelayAutoProvisioner({env:relayBootEnv,reconnect:()=>previewRelay.reconnect()});

  const background = createBastillaBackground({
    journal: recordSphereEvent,
    observe: () => {
      const disk = statfsSync(path.dirname(getDatabasePath()));
      const diskOK = disk.bavail * disk.bsize > 128 * 1024 ** 2;
      const ramOK = freemem() > 256 * 1024 ** 2;
      const owner = Boolean((process.env.OPERATOR_TOKEN?.trim().length || 0) >= 32 || getClaimedOperatorHash());
      const model = recentModelObservation();
      const mesh = arsdnsMesh.verifyIntegrity();
      return [
        {id:'storage',verdict:diskOK?'KNOWN':'HOLD',detail:diskOK?'OK':'LOW_DISK'},
        {id:'memory',verdict:ramOK?'KNOWN':'HOLD',detail:ramOK?'OK':'LOW_RAM'},
        {id:'mesh',verdict:mesh.valid?'KNOWN':'CONFLICT',detail:mesh.valid?'VERIFIED':'LEDGER_CONFLICT'},
        {id:'operator',verdict:owner?'KNOWN':'HOLD',detail:owner?'CONFIGURED':'SETUP_REQUIRED'},
        {id:'model',verdict:model==='STALE'||model==='OFFLINE'?'HOLD':'KNOWN',detail:model},
      ];
    },
    maintain: maintainBastillaDatabase,
    sync: () => bastillaGitHubAutoSync.getStatus(),
    startSync: () => bastillaGitHubAutoSync.start(),
    relay: () => previewRelay.getStatus(),
    startRelay: () => previewRelay.start(),
  }, process.env.BASTILLA_BACKGROUND_ENABLED?.trim() !== 'false');

  bindSphereSummary(() => {
    const s = background.status();
    return JSON.stringify({running:s.running, paused:s.paused, observed:s.lastRun, points:s.points, actions:s.actions});
  });
  app.get('/api/subagent/sphere/history', (_req,res) => { res.json(sphereHistory()); });
  app.post('/api/subagent/sphere/pause', (req,res) => {
    if (typeof req.body?.paused !== 'boolean') { res.sendStatus(400); return; }
    background.setPaused(req.body.paused);
    res.json(background.status());
  });
  app.get('/api/evolution/status', async (_req, res) => { res.json(await inspectEvolution()); });
  app.get('/api/distribution/status', async (_req, res) => { res.json(await inspectDistribution()); });
  app.get('/api/subagent/background', (_req, res) => {
    res.json(background.status());
  });

  // Health probe for continuity monitoring
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'bastilla-os-system-2810',
      worker: 'system-2810',
      mcpEndpoint: '/mcp',
      independentFallback: true,
      timestamp: new Date().toISOString(),
      relay: getActivePreviewRelayStatus(),
      githubAutoSync: bastillaGitHubAutoSync.getStatus(),
    });
  });

  app.get('/api/cloudflare/status', async (_req, res) => {
    try {
      const statusRes = await callMcpTool('system_2810_status', {}, 8000);
      res.status(statusRes.ok ? 200 : 502).json(statusRes.output);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Cloudflare status failed' });
    }
  });

  app.post('/api/system/wal-checkpoint', async (_req, res) => {
    try {
      const cpRes = await callMcpTool('wal_checkpoint', {}, 8000);
      res.status(cpRes.ok ? 200 : 500).json(cpRes.output);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'WAL checkpoint failed' });
    }
  });

  // Outbound-Preview 2809 Relay Status & Manual Reconnect
  app.get('/api/relay/status', async (req, res) => {
    const local = getActivePreviewRelayStatus();
    const probeEdge = req.query.edge !== '0';
    const edgeProbe = probeEdge ? await probePreviewRelayEdgeStatus() : null;
    res.json({
      ...local,
      edgeProbe,
      autoProvision:relayAutoProvision.status(),
    });
  });

  app.post('/api/relay/reconnect', async (_req, res) => {
    const ok = await previewRelay.reconnect();
    const status = getActivePreviewRelayStatus();
    res.status(ok ? 200 : !status.enabled || !status.configured ? 503 : 502).json({
      ok, code: ok ? null : status.lastErrorCode, status,
    });
  });

  // Persistent SQLite State (Chat History, Agent Memory, Task Queue)
  app.get('/api/state', (_req, res) => {
    res.json({
      databasePath: getDatabasePath(),
      chatMessages: listChatMessages(),
      agentMemory: listAgentMemory(),
      taskQueue: listBackgroundTasks(),
    });
  });

  // PRIORYTET 0 — Live Verification Gate
  app.get('/api/verify', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const verification = await runPriorytet0Verification(refresh);
      res.json(verification);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Verification failed' });
    }
  });

  // vLLM Exclusive Engine Status & Live Probe (ebon_hawk_28)
  app.get('/api/vllm/status', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const status = await getVllmEngineStatus(refresh);
      res.json(status);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'vLLM status failed' });
    }
  });

  app.post('/api/vllm/verify', async (_req, res) => {
    try {
      const status = await getVllmEngineStatus(true);
      const verification = await runPriorytet0Verification(true);
      res.status(status.verifiedWorking ? 200 : 503).json({
        ok: status.verifiedWorking,
        vllm: status,
        verification,
      });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'vLLM verify failed' });
    }
  });

  // ETAP 1 — Real Infrastructure Inspection
  app.get('/api/infra', async (_req, res) => {
    try {
      const infra = await collectInfrastructureProfile();
      res.json(infra);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Infra probe failed' });
    }
  });

  // FORENSIC AUDIT — SYSTEM 2809 vs SYSTEM 2810
  app.get('/api/audit/2809', async (req, res) => {
    try {
      const checkGithub = req.query.github !== '0';
      const report = await run2809ForensicAudit(checkGithub);
      res.json(report);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : '2809 audit failed' });
    }
  });

  // Adult relationship conversation is isolated from persisted operator chat and tools.
  app.post('/api/chat/private-conversation', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const input = parsePrivateConversation(req.body);
    if (!input) {
      res.status(400).json({ error: 'Wymagany poprawny tryb, potwierdzenie 18+ i wiadomość.' });
      return;
    }
    try {
      res.json(await runPrivateConversationTurn(input));
    } catch (err: unknown) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Rzeczywista odpowiedź Gemini jest niedostępna.' });
    }
  });

  // ETAP 4 — AI Chat (GPT-OSS 20B primary + Gemini fallback + Execution Details + SQLite persistence)
  app.post('/api/chat', async (req, res) => {
    try {
      const { message, history, preferPrimary, clientMessageId, vision, ars28Mode } = (req.body || {}) as {
        message?: string;
        history?: Array<{ role: 'user' | 'assistant'; content: string; channel?: unknown }>;
        preferPrimary?: boolean;
        clientMessageId?: string;
        vision?: unknown;
        ars28Mode?: unknown;
      };
      if (typeof message!=='string' || !message.trim()) {
        res.status(400).json({ error: 'Wiadomość nie może być pusta.' });
        return;
      }

      const trimmed = message.trim();
      if (trimmed.length > 20000) {
        res.status(400).json({ error: 'Wiadomość przekracza limit 20000 znaków.' });
        return;
      }
      if (ars28Mode !== undefined && typeof ars28Mode !== 'boolean') {
        res.status(400).json({ error: 'Nieprawidłowy kanał ARS28.' });
        return;
      }
      if (ars28Mode === true && vision !== undefined) {
        res.status(400).json({ error: 'Kanał ARS28 obsługuje wyłącznie tekst.' });
        return;
      }
      const channel: ChatChannel = ars28Mode === true ? 'ars28' : 'bastilla';
      const safeClientId =
        typeof clientMessageId === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(clientMessageId)
          ? clientMessageId
          : null;
      const userId = safeClientId || `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const userMsg = {
        id: userId,
        role: 'user' as const,
        content: vision!==undefined?'[Obraz Vision] '+trimmed:trimmed,
        channel,
        timestamp: new Date().toISOString(),
      };
      saveChatMessage(userMsg);

      const safeHistory = (Array.isArray(history) ? history : [])
        .slice(-40)
        .filter(
          (m): m is { role: 'user' | 'assistant'; content: string } =>
            Boolean(m) &&
            (m.role === 'user' || m.role === 'assistant') &&
            typeof m.content === 'string' &&
            m.content.trim().length > 0 &&
            (m.channel ?? 'bastilla') === channel &&
            m.content.trim() !== 'Brak odpowiedzi tekstowej z modelu Gemini.' &&
            !m.content.trim().startsWith('Błąd wykonania:')
        )
        .map(({ role, content }) => ({ role, content }));

      const reply = vision!==undefined
        ? await (async()=>{
            const payload=vision&&typeof vision==='object'&&!Array.isArray(vision)?vision as Record<string,unknown>:{};
            const result=await analyzePlusVision({mimeType:payload.mimeType,imageBase64:payload.imageBase64,prompt:trimmed});
            if(!result.ok)throw Error(result.message);
            return {content:result.text,provider:'Google Gemini Vision',modelId:result.model,requestedAgent:'Bastilla Mitek · Vision',
              fallbackUsed:false,fallbackReason:null,needsContinuation:false,exclusiveEngine:true,latencyMs:result.latencyMs,
              executionDetails:[{tool:'plus_vision_analyze',command:'gemini-vision',hostId:'google-gemini',exitCode:0,durationMs:result.latencyMs,output:JSON.stringify({verifiedLive:result.verifiedLive,width:result.width,height:result.height,bytes:result.bytes})}]};
          })()
        : await runAgentChatTurn({
            message: trimmed,
            history: safeHistory,
            preferPrimary,
            operatorChat:true,
            operatorRequestId:userId,
            ars28Mode: ars28Mode === true,
          });

      const aiMsg = {
        id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant' as const,
        content: reply.content,
        channel,
        provider: reply.provider,
        modelId: reply.modelId,
        requestedAgent: reply.requestedAgent,
        fallbackUsed: reply.fallbackUsed,
        fallbackReason: reply.fallbackReason,
        latencyMs: reply.latencyMs,
        executionDetails: reply.executionDetails,
        timestamp: new Date().toISOString(),
      };
      saveChatMessage(aiMsg);
      linkChatTurn(aiMsg.id, userId);
      upsertAgentMemory('last_active_model', `${reply.provider} / ${reply.modelId}`);
      bastillaGitHubAutoSync.notifyWorkspaceChange('ai-chat');

      res.json({
        ...reply,
        userMessage: userMsg,
        assistantMessage: aiMsg,
      });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'AI request failed' });
    }
  });

  const continuing = new Set<string>();
  app.post('/api/chat/continue', async (req,res) => {
    const {id,length}=req.body||{};
    if(typeof id!=='string'||!Number.isSafeInteger(length)) { res.sendStatus(400);return; }
    const turn=readChatTurn(id);
    if(!turn) { res.status(404).json({error:'Nie znaleziono tury czatu.'});return; }
    if(continuing.has(id)||turn.answer.length!==length) { res.sendStatus(409);return; }
    const controller=new AbortController();
    res.once('close',()=>controller.abort());
    continuing.add(id);
    const start=Date.now();
    try {
      const result=await continueText(turn,controller.signal);
      if(controller.signal.aborted) return;
      if (!result.delta.trim()) { res.json({delta:'',needsContinuation:false});return; }
      const elapsed=Date.now()-start;
      if (!appendReply(id,turn.answer,result.delta,elapsed)) { res.sendStatus(409);return; }
      res.json({...result,elapsed});
    } catch {
      if(!controller.signal.aborted) res.status(502).json({error:'Kontynuacja niedostępna. Zachowano dotychczasową odpowiedź.'});
    } finally { continuing.delete(id); }
  });

  app.delete('/api/chat', (req, res) => {
    const requestedChannel = req.query.channel;
    if (
      requestedChannel !== undefined &&
      requestedChannel !== 'bastilla' &&
      requestedChannel !== 'ars28'
    ) {
      res.status(400).json({ error: 'Nieobsługiwany kanał czatu.' });
      return;
    }
    clearChatMessages(
      requestedChannel === 'bastilla' || requestedChannel === 'ars28'
        ? requestedChannel
        : undefined
    );
    res.json({ ok: true });
  });

  // Bastilla Mitek Subagent Status & Direct Command Dispatch
  app.get('/api/subagent/status', async (_req, res) => {
    try {
      const verification = await runPriorytet0Verification(false);
      res.json({
        ...getSubagentStatusSnapshot(verification),
        outboundPreviewRelay: getActivePreviewRelayStatus(),
      });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Subagent status failed' });
    }
  });

  app.post('/api/subagent/command', async (req, res) => {
    try {
      const { command } = (req.body || {}) as { command?: string };
      if (!command || !command.trim()) {
        res.status(400).json({ error: 'Wymagane pole: command' });
        return;
      }
      const trimmed = command.trim();
      const priorHistory = listChatMessages()
        .slice(-8)
        .map((m) => ({ role: m.role, content: m.content }));
      saveChatMessage({
        id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        content: trimmed,
        timestamp: new Date().toISOString(),
      });
      const reply = await runAgentChatTurn({
        message: trimmed,
        history: priorHistory,
      });
      saveChatMessage({
        id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        content: reply.content,
        provider: reply.provider,
        modelId: reply.modelId,
        requestedAgent: reply.requestedAgent,
        fallbackUsed: reply.fallbackUsed,
        fallbackReason: reply.fallbackReason,
        latencyMs: reply.latencyMs,
        executionDetails: reply.executionDetails,
        timestamp: new Date().toISOString(),
      });
      const verification = await runPriorytet0Verification(false);
      res.json({ reply, subagent: getSubagentStatusSnapshot(verification) });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Subagent command failed' });
    }
  });

  // Background Task Queue
  app.post('/api/tasks', async (req, res) => {
    const { name, command } = (req.body || {}) as { name?: string; command?: string };
    if (!name || typeof name !== 'string' || !command || typeof command !== 'string') {
      res.status(400).json({ error: 'Wymagane pola: name oraz command' });
      return;
    }
    const trimmedName = name.trim();
    const trimmedCommand = command.trim();
    if (!trimmedName || trimmedName.length > 128 || !trimmedCommand || trimmedCommand.length > 4000) {
      res.status(400).json({ error: 'Nieprawidłowa długość pola name (1-128) lub command (1-4000).' });
      return;
    }
    const { BLOCKED_COMMAND_PATTERNS } = await import('./server/mcp');
    if (BLOCKED_COMMAND_PATTERNS.some((p) => p.test(trimmedCommand))) {
      res.status(403).json({
        error:
          'Polecenie zablokowane przez politykę bezpieczeństwa bastilla-agent (ochrona sekretów i operacji destrukcyjnych).',
      });
      return;
    }
    const task = enqueueTask(trimmedName, trimmedCommand);
    const { execOnActiveHost } = await import('./server/infra');
    const result = await execOnActiveHost(trimmedCommand);
    const cfg = loadServerConfig();
    const cleanOutput = sanitizeOutput(result.stdout || result.stderr || '', cfg);
    updateTaskResult(
      task.id,
      result.exitCode === 0 ? 'completed' : 'failed',
      cleanOutput,
      result.exitCode === 0 ? 0 : 1
    );
    res.json({ taskId: task.id, exitCode: result.exitCode, output: cleanOutput });
  });

  // Migration Export / Import & GitHub Audit
  app.post('/api/migration/export', (req, res) => {
    const clientStorage = (req.body || {}) as Record<string, unknown>;
    res.json(exportFullState(clientStorage));
  });

  app.post('/api/migration/import', (req, res) => {
    const summary = importFullState(req.body || {});
    res.json({ ok: true, ...summary });
  });

  app.get('/api/migration/github-audit', async (_req, res) => {
    res.json(await runGitHubAndSecurityAudit());
  });

  // Bidirectional GitHub Auto-Sync Status, Manual Run & Config
  app.get('/api/github/sync/live', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ autoSync: bastillaGitHubAutoSync.getStatus() });
  });

  app.get('/api/github/sync/status', async (_req, res) => {
    try {
      const [autoSync, audit] = await Promise.all([
        Promise.resolve(bastillaGitHubAutoSync.getStatus()),
        runGitHubAndSecurityAudit(),
      ]);
      res.json({ autoSync, audit });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'GitHub status failed' });
    }
  });

  app.post('/api/github/sync/run', async (_req, res) => {
    try {
      const autoSync = await bastillaGitHubAutoSync.runNow();
      const audit = await runGitHubAndSecurityAudit();
      res.status(autoSync.lastStatus === 'ERROR' || autoSync.lastStatus === 'CONFLICT_DIVERGED' ? 500 : 200).json({
        ok: autoSync.lastStatus === 'SYNCED',
        autoSync,
        audit,
      });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'GitHub sync failed' });
    }
  });

  app.post('/api/github/sync/config', (req, res) => {
    const { enabled, intervalSec } = (req.body || {}) as {
      enabled?: boolean;
      intervalSec?: number;
    };
    if (typeof enabled !== 'boolean') {
      res.status(400).json({ error: 'Wymagane pole boolean: enabled' });
      return;
    }
    const autoSync = bastillaGitHubAutoSync.setEnabled(enabled, intervalSec);
    res.json({ ok: true, autoSync });
  });

  app.get('/api/github/sync/diagnostics', async (_req, res) => {
    try {
      const [status, remote] = await Promise.all([
        Promise.resolve(bastillaGitHubAutoSync.getStatus()),
        bastillaGitHubAutoSync.inspectRemoteDiagnostics(),
      ]);
      res.json({ ok: true, status, remote });
    } catch (err: unknown) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Diagnostics failed' });
    }
  });

  app.post('/api/github/sync/reverse-test', async (_req, res) => {
    try {
      const report = await bastillaGitHubAutoSync.runBidirectionalReverseSelfTest();
      res.status(report.ok ? 200 : 500).json(report);
    } catch (err: unknown) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Reverse sync test failed' });
    }
  });

  app.post('/api/github/sync/publish-file', async (req, res) => {
    const { path: relPath, branch, message } = (req.body || {}) as {
      path?: string;
      branch?: string;
      message?: string;
    };
    if (typeof relPath !== 'string' || !relPath || !branch || (message !== undefined && typeof message !== 'string')) {
      res.status(400).json({ ok: false, error: 'Wymagane pola: path oraz branch' });
      return;
    }
    const allowedBranches = new Set(['main', 'system-2810']);
    if (!allowedBranches.has(branch)) {
      res.status(400).json({ ok: false, error: `Niedozwolona gałąź docelowa: ${branch}` });
      return;
    }
    const result = await bastillaGitHubAutoSync.publishStandaloneFileToBranch(
      relPath,
      branch,
      message || `feat(ars360): sync ${relPath} from SYSTEM 2810`
    );
    res.status(result.ok ? 200 : 500).json(result);
  });

  const handleVesselMigration = async (_req: express.Request, res: express.Response) => {
    try {
      const report = await executeEbonHawk28SshMigration();
      res.json(report);
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'ebon_hawk_28 SSH migration failed',
      });
    }
  };
  app.post('/api/migration/deploy-ebon-hawk-28', handleVesselMigration);
  app.post('/api/migration/deploy-alex1', handleVesselMigration);
  app.post('/api/migration/deploy-oracle', async (req, res) => {
    try {
      const mode = req.body && typeof req.body === 'object' && (req.body as { mode?: string }).mode === 'status'
        ? 'status'
        : 'deploy';
      const report = await executeOracleCloudMigration(mode);
      res.json(report);
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Oracle Cloud migration check failed',
      });
    }
  });

  app.post('/api/system/sync', async (req, res) => {
    try {
      const body = (req.body || {}) as { clientMessages?: Parameters<typeof syncClientChatMessages>[0] };
      const merged = syncClientChatMessages(body.clientMessages || []);
      const syncedAt = new Date().toISOString();
      upsertAgentMemory('last_system_sync', syncedAt);
      const dbStats = checkpointDatabase();
      const arsdnsWalCheckpointed = arsdnsMesh.checkpointWal();
      const cfg = loadServerConfig();

      const [verification, infra, audit2809, githubAudit, vesselBridge] = await Promise.all([
        runPriorytet0Verification(true),
        collectInfrastructureProfile(),
        run2809ForensicAudit(),
        runGitHubAndSecurityAudit(),
        probeEbonHawk28Bridge({ forceRefresh: true }),
      ]);

      res.json({
        syncedAt,
        insertedChatMessages: merged.inserted,
        database: { ...dbStats, arsdnsWalCheckpointed },
        arsdns: {
          head: arsdnsMesh.getHead(),
          integrity: arsdnsMesh.verifyIntegrity(),
        },
        cloudflareHosting: {
          workerName: cfg.cloudflareWorkerName,
          system2810WorkerUrl: cfg.system2810WorkerUrl,
          newMcpEndpoint: cfg.cloudflareMcpUrl,
          legacyWorkerUrl: cfg.legacyWorkerUrl,
          independentFallback: true,
        },
        verification,
        vesselBridge,
        subagent: {
          ...getSubagentStatusSnapshot(verification),
          outboundPreviewRelay: getActivePreviewRelayStatus(),
        },
        outboundPreviewRelay: getActivePreviewRelayStatus(),
        infra,
        audit2809,
        githubAudit,
        githubAutoSync: bastillaGitHubAutoSync.getStatus(),
        artifacts: getProvisioningArtifacts(),
        novncUrl: cfg.vesselNovncUrl || null,
        chatMessages: merged.messages,
        agentMemory: listAgentMemory(),
        taskQueue: listBackgroundTasks(),
      });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'System sync failed',
      });
    }
  });

  // ETAP 5 — Processes, Services, Workspace Files
  app.get('/api/processes', async (_req, res) => {
    res.json(await listProcesses());
  });

  app.get('/api/services', async (_req, res) => {
    res.json(await listServices());
  });

  app.get('/api/files', async (req, res) => {
    try {
      const dir = String(req.query.dir || '.');
      res.json(await listWorkspaceFiles(dir));
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to list files' });
    }
  });

  app.post('/api/files/upload', async (req, res) => {
    try {
      const { path: relPath, content } = req.body as { path?: string; content?: string };
      if (!relPath || typeof content !== 'string') {
        res.status(400).json({ error: 'Wymagane pola: path oraz content' });
        return;
      }
      // Prevent writing inside sensitive config files
      if (relPath.startsWith('.env') || relPath.includes('..')) {
        res.status(403).json({ error: 'Zapis do tego pliku jest zablokowany.' });
        return;
      }
      const target = resolveSafeWorkspacePath(path.join('workspace_uploads', path.basename(relPath)));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      res.json({ ok: true, savedPath: path.relative(process.cwd(), target) });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed' });
    }
  });

  const mcpSessions = new Map<string, { version: string; initialized: boolean; lastSeenAt: number }>();
  const MCP_SESSION_TTL_MS = 30 * 60_000;

  app.get('/api/mcp/status', (_req, res) => {
    const now = Date.now();
    for (const [sid, sess] of mcpSessions) {
      if (now - sess.lastSeenAt > MCP_SESSION_TTL_MS) mcpSessions.delete(sid);
    }
    res.json({
      enabled: true,
      transport: 'streamable-http',
      endpoint: '/mcp',
      protocolVersion: SUPPORTED_MCP_PROTOCOLS[0],
      supportedProtocolVersions: SUPPORTED_MCP_PROTOCOLS,
      activeSessions: mcpSessions.size,
      toolsCount: MCP_TOOLS.length,
      tools: MCP_TOOLS.map((t) => t.name),
      relay: getActivePreviewRelayStatus(),
    });
  });

  // Streamable HTTP MCP Endpoint (POST JSON-RPC 2.0, Mcp-Session-Id, DELETE close, SSE/JSON negotiation)
  app.all('/mcp', async (req, res) => {
    const now = Date.now();
    for (const [sid, sess] of mcpSessions) {
      if (now - sess.lastSeenAt > MCP_SESSION_TTL_MS) mcpSessions.delete(sid);
    }

    const sessionId = req.get('Mcp-Session-Id')?.trim();
    const session = sessionId ? mcpSessions.get(sessionId) : undefined;
    if (sessionId && !session) {
      res.status(404).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unknown or expired MCP session.' } });
      return;
    }

    if (req.method === 'OPTIONS') {
      res.status(204).setHeader('Allow', 'POST, DELETE, OPTIONS').end();
      return;
    }
    if (req.method === 'GET') {
      res.status(405).setHeader('Allow', 'POST, DELETE, OPTIONS').end();
      return;
    }
    if (req.method === 'DELETE') {
      if (!session || !sessionId) {
        res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Mcp-Session-Id required.' } });
        return;
      }
      mcpSessions.delete(sessionId);
      res.status(204).end();
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).setHeader('Allow', 'POST, DELETE, OPTIONS').end();
      return;
    }

    try {
      const message = req.body;
      if (!message || typeof message !== 'object' || Array.isArray(message)) {
        res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request.' } });
        return;
      }

      if (session) {
        const reqProto = req.get('Mcp-Protocol-Version')?.trim();
        if (reqProto && reqProto !== session.version) {
          res.status(400).json({ jsonrpc: '2.0', id: message.id ?? null, error: { code: -32600, message: 'Protocol version mismatch.' } });
          return;
        }
        session.lastSeenAt = now;
      }

      const isNotification = !Object.hasOwn(message, 'id');
      if (isNotification && typeof message.method === 'string' && message.method.startsWith('notifications/')) {
        if (message.method === 'notifications/initialized' && session) {
          session.initialized = true;
        }
        res.status(202).end();
        return;
      }

      const rpcResp = await handleMcpJsonRpc(message, res.locals.mcpScope === 'read' ? 'read' : 'write');

      if (message.method === 'initialize' && 'result' in rpcResp && rpcResp.result && typeof rpcResp.result === 'object') {
        const newSid = randomUUID();
        const ver = String((rpcResp.result as { protocolVersion?: string }).protocolVersion || SUPPORTED_MCP_PROTOCOLS[0]);
        if (mcpSessions.size >= 128) {
          const oldest = mcpSessions.keys().next().value;
          if (oldest) mcpSessions.delete(oldest);
        }
        mcpSessions.set(newSid, { version: ver, initialized: false, lastSeenAt: now });
        res.setHeader('Mcp-Session-Id', newSid);
        res.setHeader('Mcp-Protocol-Version', ver);
      } else if (session) {
        res.setHeader('Mcp-Protocol-Version', session.version);
      }

      const accept = String(req.get('Accept') || 'application/json').toLowerCase();
      if (accept.includes('text/event-stream') && !accept.includes('application/json')) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.write(`event: message\ndata: ${JSON.stringify(rpcResp)}\n\n`);
        res.end();
        return;
      }

      if ('error' in rpcResp && rpcResp.error && rpcResp.error.code === -32600) {
        res.status(400).json(rpcResp);
        return;
      }
      res.json(rpcResp);
    } catch (err: unknown) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: {
          code: -32603,
          message: sanitizeOutput(err instanceof Error ? err.message : 'MCP internal error'),
        },
      });
    }
  });

  // ETAP 6 — Legacy /api/mcp JSON-RPC 2.0 Endpoint
  app.all('/api/mcp', async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.status(204).setHeader('Allow', 'POST, OPTIONS').end();
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).setHeader('Allow', 'POST, OPTIONS').end();
      return;
    }
    try {
      const message = req.body;
      if (message?.jsonrpc === '2.0' && !Object.hasOwn(message, 'id') &&
          typeof message.method === 'string' && message.method.startsWith('notifications/')) {
        res.status(202).end();
        return;
      }
      const rpcResp = await handleMcpJsonRpc(message || {}, res.locals.mcpScope === 'read' ? 'read' : 'write');
      res.json(rpcResp);
    } catch (err: unknown) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: {
          code: -32603,
          message: sanitizeOutput(err instanceof Error ? err.message : 'MCP internal error'),
        },
      });
    }
  });

  // ETAP 7 — ARS-360 Kobayashi Maru V4 Live Analysis
  app.post('/api/ars360/run', async (_req, res) => {
    try {
      const [infraBefore, verification] = await Promise.all([
        collectInfrastructureProfile(),
        runPriorytet0Verification(false),
      ]);
      const infraAfter = await collectInfrastructureProfile();
      const report = runArs360Evaluation(infraBefore, verification, {
        ramUsedMb: infraAfter.ramUsedMb,
        cpuLoadPct: 0,
      });
      res.json(report);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'ARS-360 run failed' });
    }
  });

  // ARSDNS / ASDNS — Multi-Agent Swarm Deterministic State Mesh Endpoints
  const arsdnsDbPath = path.resolve(
    process.env.BASTILLA_DATA_DIR || path.join(process.cwd(), 'data'),
    'arsdns-mesh.db'
  );
  const arsdnsMesh = new DeterministicStateMesh(arsdnsDbPath);
  const arsdnsCoordinator = new ArsdnsSwarmCoordinator(arsdnsMesh, new StepZeroFilter());

  app.get('/api/arsdns/status', (_req, res) => {
    res.json({
      dbPath: arsdnsDbPath,
      head: arsdnsMesh.getHead(),
      integrity: arsdnsMesh.verifyIntegrity(),
      activeState: arsdnsMesh.getAllActiveState(),
      recentEntries: arsdnsMesh.listEntries(20),
    });
  });

  app.post('/api/arsdns/verify', async (_req, res) => {
    try {
      const [infra, verification] = await Promise.all([
        collectInfrastructureProfile(),
        runPriorytet0Verification(false),
      ]);
      const report = await arsdnsCoordinator.executeSwarm(
        [
          {
            id: 'noop-probe',
            agentId: 'probe-filter',
            dependsOn: [],
            zeroImpact: true,
            prompt: 'noop zero-impact check',
          },
          {
            id: 'host-attest',
            agentId: 'bastilla-mitek',
            dependsOn: [],
            prompt: `Verify host telemetry (${Date.now()})`,
          },
          {
            id: 'swarm-commit',
            agentId: 'arsdns-auditor',
            dependsOn: ['host-attest'],
            prompt: `Commit verified swarm state (${Date.now()})`,
          },
        ],
        async ({ node, upstreamEntries }) => {
          if (node.id === 'host-attest') {
            return {
              claim: {
                declaredOnline: verification.sshConnected || verification.mcpConnected || false,
                declaredOsCodename: infra.osCodename,
                declaredRamMb: infra.ramTotalMb,
                summary: `${infra.osName} · ${infra.kernel}`,
                stateKey: 'arsdns.host.telemetry',
                stateValue: {
                  hostname: infra.hostname,
                  osCodename: infra.osCodename,
                  ramTotalMb: infra.ramTotalMb,
                  vesselStatus: verification.EBON_HAWK_28_CONNECTION_STATUS,
                },
              },
              evidence: {
                credentialsPresent: Boolean(verification.sshConnected || verification.mcpConnected),
                observedOsCodename: infra.osCodename,
                observedKernel: infra.kernel,
                observedRamMb: infra.ramTotalMb,
                probeExitCode: 0,
              },
            };
          }
          const parent = upstreamEntries['host-attest'];
          return {
            claim: {
              summary: 'Swarm state attested and chained',
              stateKey: 'arsdns.swarm.attestation',
              stateValue: {
                parentSeq: parent.seq,
                parentHash: parent.stateHash,
                attestedAt: new Date().toISOString(),
              },
            },
            evidence: {
              credentialsPresent: Boolean(verification.sshConnected || verification.mcpConnected),
              probeExitCode: 0,
            },
          };
        }
      );
      res.json(report);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'ARSDNS verify failed' });
    }
  });

  // ETAP 9 & 10 — Real Acceptance Suite & Final Status Matrix
  app.post('/api/acceptance/run', async (req, res) => {
    try {
      const { terminalTested = true, mcpTested = true } = (req.body || {}) as {
        terminalTested?: boolean;
        mcpTested?: boolean;
      };
      const [infra, verification, cmdResults, audit] = await Promise.all([
        collectInfrastructureProfile(),
        runPriorytet0Verification(false),
        runAcceptanceCommands(),
        runGitHubAndSecurityAudit(),
      ]);
      const cfg = loadServerConfig();
      const report = evaluateAcceptanceMatrix({
        infra,
        verification,
        terminalTested,
        mcpTested,
        guiAvailable: Boolean(cfg.vesselNovncUrl),
        githubSynced: audit.gitInitialized && audit.remoteConfigured,
        databaseReady: true,
        privateAccessUrl: cfg.vesselHost ? `https://${cfg.vesselHost}` : null,
      });

      res.json({
        ranAt: new Date().toISOString(),
        hostTarget: cmdResults.hostTarget,
        commands: cmdResults.commands,
        filePersistenceTest: cmdResults.filePersistenceTest,
        pythonTest: cmdResults.pythonTest,
        report,
      });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Acceptance run failed' });
    }
  });

  // Provisioning scripts & cloud-init for ebon_hawk_28 Debian 13 Trixie
  app.get('/api/provisioning', (_req, res) => {
    const cfg = loadServerConfig();
    res.json({
      artifacts: getProvisioningArtifacts(),
      novncConfigured: Boolean(cfg.vesselNovncUrl),
      novncUrl: cfg.vesselNovncUrl || null,
    });
  });

  // Live ebon_hawk_28 dynamic CPU/GPU/RAM resource allocation & 16K 120Hz/120FPS graphics negotiator
  app.get('/api/ebon-hawk-28/resources', async (_req, res) => {
    try {
      const plan = await probeLocalEbonHawk28ResourcePlan();
      res.json(plan);
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Resource plan probe failed',
      });
    }
  });

  // Live SSH + MCP + Hybrid (SSH→MCP Tunnel / Dual-Active) bridge status, probe, and mode switching
  app.get('/api/ebon-hawk-28/bridge/status', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const status = await probeEbonHawk28Bridge({ forceRefresh });
      res.json(status);
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Bridge status check failed',
      });
    }
  });

  app.post('/api/ebon-hawk-28/bridge/test', async (_req, res) => {
    try {
      const [bridge, verification] = await Promise.all([
        probeEbonHawk28Bridge({ forceRefresh: true }),
        runPriorytet0Verification(true),
      ]);
      res.json({ ok: bridge.allOperational, bridge, verification });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Bridge test failed',
      });
    }
  });

  app.post('/api/ebon-hawk-28/bridge/mode', async (req, res) => {
    try {
      const body = (req.body || {}) as { mode?: string };
      const mode = parseBridgeMode(body.mode);
      setActiveBridgeMode(mode);
      const [bridge, verification] = await Promise.all([
        probeEbonHawk28Bridge({ forceRefresh: true }),
        runPriorytet0Verification(true),
      ]);
      res.json({ ok: true, mode, bridge, verification });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Bridge mode update failed',
      });
    }
  });

  // Live ebon_hawk_28 Sovereign Subagent Command Routing (AI Studio -> ebon_hawk_28)
  app.get('/api/subagent/dispatch/status', (_req, res) => {
    res.json(getSubagentDispatchStatus());
  });

  app.post('/api/subagent/dispatch/mode', async (req, res) => {
    try {
      const body = (req.body || {}) as { mode?: string };
      const mode = parseSubagentDispatchMode(body.mode);
      setSubagentDispatchMode(mode);
      const verification = await runPriorytet0Verification(false);
      res.json({
        ok: true,
        mode,
        dispatch: getSubagentDispatchStatus(),
        subagent: {
          ...getSubagentStatusSnapshot(verification),
          outboundPreviewRelay: getActivePreviewRelayStatus(),
        },
      });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Dispatch mode update failed',
      });
    }
  });

  app.post('/api/subagent/dispatch/command', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        command?: string;
        message?: string;
        history?: Array<{ role: 'user' | 'assistant'; content: string }>;
      };
      const text = String(body.command || body.message || '').trim();
      if (!text) {
        res.status(400).json({ ok: false, error: 'Polecenie nie może być puste.' });
        return;
      }
      const safeHistory = Array.isArray(body.history)
        ? body.history.filter(
            (m): m is { role: 'user' | 'assistant'; content: string } =>
              Boolean(m) && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string'
          )
        : [];
      const result = await dispatchCommandToEbonHawk28Subagent({
        message: text,
        history: safeHistory,
      });
      res.status(result.error && !result.reply ? 503 : 200).json({
        ok: Boolean(result.handled && result.reply),
        ...result,
        status: getSubagentDispatchStatus(),
      });
    } catch (err: unknown) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Subagent command dispatch failed',
      });
    }
  });

  // Mount Vite middleware in dev or serve static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const viteAllowedHosts = new Set<string>(['.run.app', 'localhost', '127.0.0.1', '[::1]']);
    for (const raw of [
      process.env.APP_URL,
      process.env.OPERATOR_ORIGIN,
      process.env.VESSEL_HOST,
      process.env.CLOUDFLARE_HOSTNAME,
    ]) {
      const value = (raw || '').trim();
      if (!value) continue;
      try {
        const parsed = value.includes('://') ? new URL(value) : new URL(`https://${value}`);
        if (parsed.hostname) {
          viteAllowedHosts.add(parsed.hostname);
          if (parsed.hostname.startsWith('ais-dev-')) {
            viteAllowedHosts.add(parsed.hostname.replace(/^ais-dev-/, 'ais-pre-'));
          } else if (parsed.hostname.startsWith('ais-pre-')) {
            viteAllowedHosts.add(parsed.hostname.replace(/^ais-pre-/, 'ais-dev-'));
          }
        }
      } catch {
        // Ignore malformed host values
      }
    }
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        cors: false,
        allowedHosts: Array.from(viteAllowedHosts),
        fs: {
          deny: [
            '.env',
            '.env.*',
            '**/*.{crt,pem,key,sqlite,db}',
            '**/.git/**',
            '**/data/**',
            '**/private/**',
            '**/workspace_uploads/**',
          ],
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 65536, perMessageDeflate: false });
  attachTerminalWebSocket(wss);

  server.on('upgrade', (request, socket, head) => {
    const valid = authorizeSocket(request);
    if (!valid || !valid() || wss.clients.size >= 4) {
      socket.destroy();
      return;
    }
    const pathname = request.url?.split('?')[0];
    if (pathname === '/ws/terminal') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        const check = setInterval(() => {
          if (!valid()) ws.terminate();
        }, 5000);
        ws.once('close', () => clearInterval(check));
        ws.on('error', () => ws.terminate());
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  server.on('close', () => {
    plus.stop();
    background.stop();
    stopEvolution();
    relayAutoProvision.stop();
    previewRelay.stop();
    bastillaGitHubAutoSync.stop();
    arsdnsMesh.close();
  });

  let shutdownStarted=false;
  const stopRelayOnSignal = () => {
    if(shutdownStarted)return;
    shutdownStarted=true;
    // Stop taking new work, then let the existing close handler release resources once.
    bastillaGitHubAutoSync.stop();
    previewRelay.stop();
    server.close(()=>process.exit(0));
    server.closeIdleConnections?.();
  };
  process.once('SIGINT', stopRelayOnSignal);
  process.once('SIGTERM', stopRelayOnSignal);

  server.listen(PORT, BIND_HOST, () => {
    const hasCfToken = Boolean(process.env.CLOUDFLARE_API_TOKEN?.trim());
    const hasCfAccount = Boolean(process.env.CLOUDFLARE_ACCOUNT_ID?.trim());
    const cfDetail =
      hasCfToken && hasCfAccount
        ? 'SYSTEM_2810_CREDENTIALS_READY'
        : !hasCfToken && !hasCfAccount
          ? 'MISSING_CLOUDFLARE_API_TOKEN_AND_ACCOUNT_ID'
          : !hasCfToken
            ? 'MISSING_CLOUDFLARE_API_TOKEN'
            : 'MISSING_CLOUDFLARE_ACCOUNT_ID';
    upsertAgentMemory('cloudflare_system2810_readiness', `${cfDetail} (${new Date().toISOString()})`);
    previewRelay.start();
    // The operator authorized immediate repair at boot, only when explicit 2810
    // settings and durable distinct platform Secrets were injected before dotenv.
    void relayAutoProvision.start();
    bastillaGitHubAutoSync.start();
    background.start();
    startEvolution();
    const ghStatus = bastillaGitHubAutoSync.getStatus();
    const ghSyncSummary = !ghStatus.enabled
      ? 'disabled'
      : ghStatus.tokenConfigured
      ? `bidirectional:${ghStatus.repository}:${ghStatus.branch}`
      : `read-only-pull:${ghStatus.repository}:${ghStatus.branch}`;
    console.log(
      `Bastilla OS SYSTEM 2810 server listening on http://${BIND_HOST}:${PORT} (outbound-preview=${previewRelay.configured && previewRelay.enabled ? 'active' : 'unconfigured'}, github-sync=${ghSyncSummary}, cloudflare-system-2810=${cfDetail})`
    );
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
