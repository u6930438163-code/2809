import type { ExecutionDetail } from '../src/lib/types';
import { loadServerConfig, sanitizeOutput, type ServerConfig } from './config';
import { callRemoteVesselMcpTool, getCachedBridgeStatus, probeEbonHawk28Bridge } from './vesselBridge';

export type SubagentDispatchMode = 'auto_ship_first' | 'ship_strict' | 'local_only';

export type SubagentDispatchRoute =
  | 'EBON_HAWK_28_DIRECT_AGENT'
  | 'EBON_HAWK_28_HYBRID_MCP_SI_ASK'
  | 'EBON_HAWK_28_VLLM_EXCLUSIVE'
  | 'LOCAL_SANDBOX_FALLBACK'
  | 'BLOCKED_SHIP_REQUIRED';

export interface SubagentDispatchStatus {
  mode: SubagentDispatchMode;
  activeRoute: SubagentDispatchRoute;
  shipSubagentConnected: boolean;
  targetHost: string;
  channels: {
    directAgentConfigured: boolean;
    directAgentEndpoint: string | null;
    hybridMcpConfigured: boolean;
    vllmConfigured: boolean;
  };
  lastDispatchedRoute: SubagentDispatchRoute | null;
  lastDispatchedAt: string | null;
  lastLatencyMs: number | null;
  note: string;
}

export interface SubagentDispatchResult {
  handled: boolean;
  route: SubagentDispatchRoute;
  reply?: string;
  provider?: string;
  modelId?: string;
  latencyMs?: number;
  fallbackActive?: boolean;
  executionDetails?: ExecutionDetail[];
  error?: string;
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata',
  '169.254.170.2',
]);

let runtimeDispatchMode: SubagentDispatchMode = 'auto_ship_first';
let lastDispatchedRoute: SubagentDispatchRoute | null = null;
let lastDispatchedAt: string | null = null;
let lastLatencyMs: number | null = null;

export function parseSubagentDispatchMode(raw: unknown): SubagentDispatchMode {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'ship_strict' || v === 'strict' || v === 'ship_only') return 'ship_strict';
  if (v === 'local_only' || v === 'local') return 'local_only';
  return 'auto_ship_first';
}

export function getSubagentDispatchMode(): SubagentDispatchMode {
  return runtimeDispatchMode;
}

export function setSubagentDispatchMode(mode: SubagentDispatchMode): SubagentDispatchMode {
  runtimeDispatchMode = parseSubagentDispatchMode(mode);
  return runtimeDispatchMode;
}

export function resetSubagentDispatchStateForTest(): void {
  runtimeDispatchMode = 'auto_ship_first';
  lastDispatchedRoute = null;
  lastDispatchedAt = null;
  lastLatencyMs = null;
}

/**
 * Normalizes server-configured EBON_HAWK_28_AGENT_URL to its chat/command endpoint.
 * Rejects non-HTTP(S) schemes and cloud metadata hosts.
 */
export function resolveDirectSubagentEndpoint(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (BLOCKED_METADATA_HOSTS.has(parsed.hostname.toLowerCase())) return null;

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath || cleanPath === '/') {
    return `${parsed.origin}/api/chat`;
  }
  if (cleanPath.endsWith('/api/chat') || cleanPath.endsWith('/chat') || cleanPath.endsWith('/command')) {
    return `${parsed.origin}${cleanPath}`;
  }
  return `${parsed.origin}${cleanPath}/api/chat`;
}

export function getSubagentDispatchStatus(cfg: ServerConfig = loadServerConfig()): SubagentDispatchStatus {
  const mode = getSubagentDispatchMode();
  const directAgentEndpoint = resolveDirectSubagentEndpoint(cfg.vesselAgentUrl);
  const directAgentConfigured = Boolean(directAgentEndpoint && cfg.vesselAgentToken);
  const sshConfigured = Boolean(cfg.vesselHost && cfg.vesselSshUser && cfg.vesselSshPrivateKey);
  const directMcpConfigured = Boolean(cfg.vesselMcpUrl && cfg.vesselMcpToken);
  const hybridMcpConfigured = directMcpConfigured || sshConfigured;
  const vllmConfigured = Boolean(cfg.gptOssBaseUrl);

  const cachedBridge = getCachedBridgeStatus();
  const bridgeConnected = Boolean(cachedBridge?.allOperational);
  const shipSubagentConnected = directAgentConfigured || bridgeConnected || vllmConfigured;

  let activeRoute: SubagentDispatchRoute = 'LOCAL_SANDBOX_FALLBACK';
  let note =
    'Polecenia z AI Studio mają ustawiony priorytet na statek ebon_hawk_28; dopóki sekrety statku nie są wpisane w AI Studio Secrets, wykonuje je lokalny fallback.';

  if (mode === 'local_only') {
    activeRoute = 'LOCAL_SANDBOX_FALLBACK';
    note = 'Wymuszono przetwarzanie lokalne w sandboxie AI Studio (tryb local_only).';
  } else if (directAgentConfigured) {
    activeRoute = 'EBON_HAWK_28_DIRECT_AGENT';
    note = `Polecenia z AI Studio są przekazywane bezpośrednio do suwerennego subagenta na ebon_hawk_28 (${directAgentEndpoint}).`;
  } else if (hybridMcpConfigured) {
    activeRoute = 'EBON_HAWK_28_HYBRID_MCP_SI_ASK';
    note =
      'Polecenia z AI Studio są kierowane na statek ebon_hawk_28 przez Hybrydę SSH+MCP (narzędzie JSON-RPC 2.0 si_ask / tunel SSH).';
  } else if (vllmConfigured) {
    activeRoute = 'EBON_HAWK_28_VLLM_EXCLUSIVE';
    note = `Polecenia z AI Studio są przetwarzane przez wyłączny silnik vLLM na ebon_hawk_28 (${cfg.gptOssBaseUrl}).`;
  } else if (mode === 'ship_strict') {
    activeRoute = 'BLOCKED_SHIP_REQUIRED';
    note =
      'Tryb Tylko Statek ebon_hawk_28 (ship_strict) jest aktywny: dodaj EBON_HAWK_28_HOST/SSH lub EBON_HAWK_28_AGENT_URL/TOKEN albo EBON_HAWK_28_MCP_URL/TOKEN w AI Studio Secrets.';
  }

  return {
    mode,
    activeRoute,
    shipSubagentConnected,
    targetHost: cfg.vesselHost || 'ebon_hawk_28',
    channels: {
      directAgentConfigured,
      directAgentEndpoint,
      hybridMcpConfigured,
      vllmConfigured,
    },
    lastDispatchedRoute,
    lastDispatchedAt,
    lastLatencyMs,
    note,
  };
}

function recordDispatchTelemetry(route: SubagentDispatchRoute, latencyMs: number): void {
  lastDispatchedRoute = route;
  lastDispatchedAt = new Date().toISOString();
  lastLatencyMs = latencyMs;
}

/**
 * Attempts to execute an AI Studio operator command directly on the ebon_hawk_28 ship subagent:
 * 1) Direct Sovereign Subagent HTTP endpoint (EBON_HAWK_28_AGENT_URL + EBON_HAWK_28_AGENT_TOKEN)
 * 2) Hybrid SSH+MCP JSON-RPC 2.0 `si_ask` call (Direct MCP or SSH forwardOut tunnel -> 127.0.0.1:3000/api/mcp)
 */
export async function dispatchCommandToEbonHawk28Subagent(params: {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  cfg?: ServerConfig;
  timeoutMs?: number;
}): Promise<SubagentDispatchResult> {
  const cfg = params.cfg ?? loadServerConfig();
  const mode = getSubagentDispatchMode();
  const timeoutMs = params.timeoutMs ?? 25_000;

  if (mode === 'local_only') {
    return { handled: false, route: 'LOCAL_SANDBOX_FALLBACK' };
  }

  const started = Date.now();
  const attempts: string[] = [];

  // Route 1: Direct Sovereign Subagent endpoint on ebon_hawk_28
  const directEndpoint = resolveDirectSubagentEndpoint(cfg.vesselAgentUrl);
  if (directEndpoint && cfg.vesselAgentToken) {
    try {
      const resp = await fetch(directEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.vesselAgentToken}`,
          'X-Requested-With': 'Bastilla-UI',
        },
        body: JSON.stringify({
          message: params.message,
          history: params.history.slice(-10),
          source: 'ai-studio-system-2810',
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (resp.ok) {
        const data = (await resp.json()) as {
          reply?: string;
          answer?: string;
          text?: string;
          provider?: string;
          modelId?: string;
          executionDetails?: ExecutionDetail[];
        };
        const replyText = (data.reply || data.answer || data.text || '').trim();
        if (replyText) {
          const latencyMs = Date.now() - started;
          recordDispatchTelemetry('EBON_HAWK_28_DIRECT_AGENT', latencyMs);
          return {
            handled: true,
            route: 'EBON_HAWK_28_DIRECT_AGENT',
            reply: sanitizeOutput(replyText, cfg),
            provider: data.provider || `ebon_hawk_28 Sovereign Subagent (${cfg.vesselHost || 'remote'})`,
            modelId: data.modelId || 'ebon_hawk_28-subagent',
            latencyMs,
            fallbackActive: false,
            executionDetails: [
              ...(Array.isArray(data.executionDetails) ? data.executionDetails : []),
              {
                tool: 'ebon_hawk_28_direct_agent',
                command: `POST ${directEndpoint}`,
                durationMs: latencyMs,
                hostId: cfg.vesselHost || 'ebon_hawk_28',
                exitCode: 0,
                output: `Przetworzono polecenie bezpośrednio przez suwerennego subagenta na ebon_hawk_28 (${latencyMs} ms).`,
              },
            ],
          };
        }
        attempts.push('Direct Agent zwrócił pustą odpowiedź');
      } else {
        attempts.push(`Direct Agent HTTP ${resp.status}`);
      }
    } catch (err: unknown) {
      attempts.push(
        `Direct Agent niedostępny: ${sanitizeOutput(err instanceof Error ? err.message : 'network error', cfg)}`
      );
    }
  }

  // Route 2: Hybrid SSH + MCP JSON-RPC 2.0 `si_ask` on ebon_hawk_28
  const hasRemoteMcpOrSsh =
    Boolean(cfg.vesselMcpUrl && cfg.vesselMcpToken) ||
    Boolean(cfg.vesselHost && cfg.vesselSshUser && cfg.vesselSshPrivateKey);

  if (hasRemoteMcpOrSsh) {
    const contextSummary = params.history
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'Operator' : 'Bastilla Mitek'}: ${m.content.slice(0, 260)}`)
      .join('\n');

    const mcpRes = await callRemoteVesselMcpTool(
      'si_ask',
      {
        question: params.message,
        context: contextSummary || 'Polecenie z projektu AI Studio SYSTEM 2810 skierowane do subagenta ebon_hawk_28.',
      },
      timeoutMs,
      cfg
    );

    if (mcpRes && mcpRes.ok && mcpRes.output) {
      const outObj = mcpRes.output as {
        answer?: string;
        reply?: string;
        text?: string;
        provider?: string;
        modelId?: string;
        content?: Array<{ type?: string; text?: string }>;
      };

      let replyText = (outObj.answer || outObj.reply || outObj.text || '').trim();
      if (!replyText && Array.isArray(outObj.content)) {
        const joined = outObj.content
          .map((c) => (typeof c?.text === 'string' ? c.text : ''))
          .filter(Boolean)
          .join('\n');
        try {
          const inner = JSON.parse(joined) as { answer?: string; reply?: string; text?: string };
          replyText = (inner.answer || inner.reply || inner.text || joined).trim();
        } catch {
          replyText = joined.trim();
        }
      }

      if (replyText) {
        const latencyMs = Date.now() - started;
        recordDispatchTelemetry('EBON_HAWK_28_HYBRID_MCP_SI_ASK', latencyMs);
        return {
          handled: true,
          route: 'EBON_HAWK_28_HYBRID_MCP_SI_ASK',
          reply: sanitizeOutput(replyText, cfg),
          provider:
            outObj.provider ||
            `ebon_hawk_28 Subagent (${mcpRes.transport === 'ssh_tunnel' ? 'Hybryda SSH→MCP' : 'MCP Direct'})`,
          modelId: outObj.modelId || 'ebon_hawk_28-si_ask',
          latencyMs,
          fallbackActive: false,
          executionDetails: [
            {
              tool: 'ebon_hawk_28_hybrid_si_ask',
              command: mcpRes.command,
              durationMs: mcpRes.durationMs,
              hostId: mcpRes.hostId,
              exitCode: mcpRes.exitCode,
              output: `Przetworzono polecenie na ebon_hawk_28 przez ${mcpRes.transport} (${mcpRes.durationMs} ms).`,
            },
          ],
        };
      }
      attempts.push('Zdalny MCP si_ask zwrócił pustą odpowiedź');
    } else if (mcpRes) {
      attempts.push(`Zdalny MCP si_ask błąd (exit=${mcpRes.exitCode})`);
    } else {
      attempts.push('Kanał Hybryda SSH+MCP nie zwrócił odpowiedzi ze statku ebon_hawk_28');
    }
  }

  // Strict ship-only mode: never silently fall back to local Gemini sandbox
  if (mode === 'ship_strict' && !cfg.gptOssBaseUrl) {
    const bridge = await probeEbonHawk28Bridge({ forceRefresh: false, cfg });
    const missing = bridge.missingMinimalSecrets.length
      ? `Brakujące sekrety w AI Studio -> Settings -> Secrets: ${bridge.missingMinimalSecrets.join(', ')} (lub EBON_HAWK_28_AGENT_URL + EBON_HAWK_28_AGENT_TOKEN / EBON_HAWK_28_MCP_URL + EBON_HAWK_28_MCP_TOKEN).`
      : `Próby połączenia ze statkiem nie powiodły się: ${attempts.join('; ') || bridge.effectiveState}.`;
    return {
      handled: true,
      route: 'BLOCKED_SHIP_REQUIRED',
      error: `Tryb przetwarzania wyłącznie na statku ebon_hawk_28 (ship_strict) zablokował lokalny fallback. ${missing}`,
    };
  }

  return {
    handled: false,
    route: 'LOCAL_SANDBOX_FALLBACK',
    error: attempts.length > 0 ? attempts.join('; ') : undefined,
  };
}
