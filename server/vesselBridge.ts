import http from 'node:http';
import { Client as SshClient } from 'ssh2';
import { loadServerConfig, sanitizeOutput, type ServerConfig } from './config';

export type VesselBridgeMode = 'hybrid' | 'ssh' | 'mcp';

export type VesselBridgeState =
  | 'HYBRID_DUAL_ACTIVE'
  | 'HYBRID_SSH_TUNNEL_MCP'
  | 'SSH_ONLY_ACTIVE'
  | 'MCP_ONLY_ACTIVE'
  | 'LOCAL_NATIVE_VM'
  | 'UNREACHABLE'
  | 'AWAITING_SECRETS';

export interface ResolvedMcpEndpoints {
  mcpEndpoint: string;
  healthEndpoint: string;
  origin: string;
}

export interface ChannelProbeResult {
  configured: boolean;
  connected: boolean;
  latencyMs: number | null;
  detail: string;
  endpoint: string | null;
  checkedAt: string;
}

export interface VesselBridgeStatus {
  targetHost: string;
  preferredMode: VesselBridgeMode;
  effectiveState: VesselBridgeState;
  allOperational: boolean;
  ssh: ChannelProbeResult & {
    host: string | null;
    port: number;
    user: string | null;
    remoteHostname: string | null;
    remoteKernel: string | null;
    systemdActive: boolean;
  };
  mcp: ChannelProbeResult & {
    transport: 'direct_http' | 'ssh_tunnel' | 'none';
    toolsCount: number;
    protocolVersion: string | null;
  };
  hybrid: {
    active: boolean;
    tunnelCapable: boolean;
    tunnelVerified: boolean;
    remoteMcpPort: number;
    routingPolicy: string;
    failoverPolicy: string;
  };
  missingMinimalSecrets: string[];
  optionalDirectMcpSecrets: string[];
  checkedAt: string;
}

let runtimeBridgeModeOverride: VesselBridgeMode | null = null;
let lastBridgeStatus: VesselBridgeStatus | null = null;

export function parseBridgeMode(raw: unknown): VesselBridgeMode {
  const normalized = String(raw || '').trim().toLowerCase();
  if (normalized === 'ssh') return 'ssh';
  if (normalized === 'mcp') return 'mcp';
  return 'hybrid';
}

export function getActiveBridgeMode(cfg: ServerConfig = loadServerConfig()): VesselBridgeMode {
  if (runtimeBridgeModeOverride) return runtimeBridgeModeOverride;
  return parseBridgeMode(cfg.vesselBridgeMode);
}

export function setActiveBridgeMode(mode: VesselBridgeMode): VesselBridgeMode {
  runtimeBridgeModeOverride = parseBridgeMode(mode);
  return runtimeBridgeModeOverride;
}

export function resetBridgeStateForTest(): void {
  runtimeBridgeModeOverride = null;
  lastBridgeStatus = null;
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata',
  '169.254.170.2',
]);

/**
 * Normalizes any EBON_HAWK_28_MCP_URL format into exact JSON-RPC and health endpoints.
 * Examples:
 * - https://ebon.example.com          -> https://ebon.example.com/api/mcp + /api/health
 * - http://10.0.0.28:3000/api/mcp     -> http://10.0.0.28:3000/api/mcp    + /api/health
 * - https://edge.workers.dev/mcp      -> https://edge.workers.dev/mcp     + /health
 */
export function resolveRemoteMcpEndpoint(rawUrl: string): ResolvedMcpEndpoints | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(hostname)) {
    return null;
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const origin = parsed.origin;

  if (!cleanPath || cleanPath === '/') {
    return {
      mcpEndpoint: `${origin}/api/mcp`,
      healthEndpoint: `${origin}/api/health`,
      origin,
    };
  }

  if (cleanPath.endsWith('/api/mcp')) {
    const basePrefix = cleanPath.slice(0, -'/api/mcp'.length);
    return {
      mcpEndpoint: `${origin}${cleanPath}`,
      healthEndpoint: `${origin}${basePrefix}/api/health`,
      origin,
    };
  }

  if (cleanPath.endsWith('/mcp')) {
    const basePrefix = cleanPath.slice(0, -'/mcp'.length);
    return {
      mcpEndpoint: `${origin}${cleanPath}`,
      healthEndpoint: `${origin}${basePrefix}/health`,
      origin,
    };
  }

  return {
    mcpEndpoint: `${origin}${cleanPath}/api/mcp`,
    healthEndpoint: `${origin}${cleanPath}/api/health`,
    origin,
  };
}

/**
 * Pure deterministic classifier for SSH + MCP + Hybrid bridge state.
 */
export function evaluateHybridBridgeState(input: {
  preferredMode: VesselBridgeMode;
  sshConfigured: boolean;
  sshConnected: boolean;
  directMcpConfigured: boolean;
  directMcpConnected: boolean;
  tunnelMcpConnected: boolean;
  localNativeVm?: boolean;
}): {
  effectiveState: VesselBridgeState;
  allOperational: boolean;
  mcpTransport: 'direct_http' | 'ssh_tunnel' | 'none';
  hybridActive: boolean;
} {
  if (input.localNativeVm && !input.sshConfigured && !input.directMcpConfigured) {
    return {
      effectiveState: 'LOCAL_NATIVE_VM',
      allOperational: true,
      mcpTransport: 'direct_http',
      hybridActive: true,
    };
  }

  const anyConfigured = input.sshConfigured || input.directMcpConfigured;
  if (!anyConfigured) {
    return {
      effectiveState: 'AWAITING_SECRETS',
      allOperational: false,
      mcpTransport: 'none',
      hybridActive: false,
    };
  }

  if (input.preferredMode === 'ssh') {
    if (input.sshConnected) {
      return {
        effectiveState: 'SSH_ONLY_ACTIVE',
        allOperational: true,
        mcpTransport: 'none',
        hybridActive: false,
      };
    }
    return {
      effectiveState: input.sshConfigured ? 'UNREACHABLE' : 'AWAITING_SECRETS',
      allOperational: false,
      mcpTransport: 'none',
      hybridActive: false,
    };
  }

  if (input.preferredMode === 'mcp') {
    if (input.directMcpConnected) {
      return {
        effectiveState: 'MCP_ONLY_ACTIVE',
        allOperational: true,
        mcpTransport: 'direct_http',
        hybridActive: false,
      };
    }
    return {
      effectiveState: input.directMcpConfigured ? 'UNREACHABLE' : 'AWAITING_SECRETS',
      allOperational: false,
      mcpTransport: 'none',
      hybridActive: false,
    };
  }

  // Hybrid mode (default): Dual Active (SSH + Direct MCP) or SSH-Tunneled MCP over port 22
  if (input.sshConnected && input.directMcpConnected) {
    return {
      effectiveState: 'HYBRID_DUAL_ACTIVE',
      allOperational: true,
      mcpTransport: 'direct_http',
      hybridActive: true,
    };
  }

  if (input.sshConnected && input.tunnelMcpConnected) {
    return {
      effectiveState: 'HYBRID_SSH_TUNNEL_MCP',
      allOperational: true,
      mcpTransport: 'ssh_tunnel',
      hybridActive: true,
    };
  }

  if (input.sshConnected) {
    return {
      effectiveState: 'SSH_ONLY_ACTIVE',
      allOperational: true,
      mcpTransport: 'none',
      hybridActive: false,
    };
  }

  if (input.directMcpConnected) {
    return {
      effectiveState: 'MCP_ONLY_ACTIVE',
      allOperational: true,
      mcpTransport: 'direct_http',
      hybridActive: false,
    };
  }

  return {
    effectiveState: 'UNREACHABLE',
    allOperational: false,
    mcpTransport: 'none',
    hybridActive: false,
  };
}

/**
 * Sends a single JSON-RPC 2.0 POST directly over an encrypted SSH2 forwardOut TCP tunnel
 * to 127.0.0.1:<remotePort>/api/mcp on ebon_hawk_28 (zero public ports beyond SSH needed).
 */
export async function sendMcpJsonRpcViaSshTunnel(
  payload: Record<string, unknown>,
  cfg: ServerConfig = loadServerConfig(),
  timeoutMs = 7000
): Promise<{ ok: boolean; statusCode: number; json: Record<string, unknown> | null; error?: string; latencyMs: number }> {
  const started = Date.now();
  if (!cfg.vesselHost || !cfg.vesselSshUser || !cfg.vesselSshPrivateKey) {
    return {
      ok: false,
      statusCode: 0,
      json: null,
      error: 'Brak poświadczeń SSH dla tunelu MCP.',
      latencyMs: Date.now() - started,
    };
  }

  const remotePort = cfg.vesselMcpRemotePort || 3000;
  const authToken = cfg.vesselMcpToken || cfg.mcpWriteToken || cfg.mcpAuthToken || '';
  const bodyStr = JSON.stringify(payload);

  return new Promise((resolve) => {
    const conn = new SshClient();
    let settled = false;
    const finish = (res: { ok: boolean; statusCode: number; json: Record<string, unknown> | null; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        conn.end();
      } catch {
        // Ignore close errors
      }
      resolve({ ...res, latencyMs: Date.now() - started });
    };

    const timer = setTimeout(() => {
      finish({ ok: false, statusCode: 0, json: null, error: `Timeout tunelu SSH→MCP (${timeoutMs}ms)` });
    }, timeoutMs);

    conn
      .on('ready', () => {
        conn.forwardOut('127.0.0.1', 0, '127.0.0.1', remotePort, (err, stream) => {
          if (err) {
            finish({ ok: false, statusCode: 0, json: null, error: sanitizeOutput(err.message, cfg) });
            return;
          }

          const headers: Record<string, string | number> = {
            Host: `127.0.0.1:${remotePort}`,
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(bodyStr, 'utf8'),
            Connection: 'close',
          };
          if (authToken) {
            headers.Authorization = `Bearer ${authToken}`;
          }

          const req = http.request(
            {
              method: 'POST',
              path: '/api/mcp',
              headers,
              createConnection: () => stream as unknown as ReturnType<typeof http.request>['socket'] & NodeJS.ReadWriteStream,
            } as http.RequestOptions,
            (res) => {
              let raw = '';
              res.setEncoding('utf8');
              res.on('data', (chunk) => {
                raw += chunk;
              });
              res.on('end', () => {
                const statusCode = res.statusCode || 0;
                try {
                  const parsed = JSON.parse(raw) as Record<string, unknown>;
                  finish({
                    ok: statusCode >= 200 && statusCode < 300 && !parsed.error,
                    statusCode,
                    json: parsed,
                    error: parsed.error ? JSON.stringify(parsed.error) : undefined,
                  });
                } catch {
                  finish({
                    ok: false,
                    statusCode,
                    json: null,
                    error: sanitizeOutput(raw.slice(0, 240) || `HTTP ${statusCode}`, cfg),
                  });
                }
              });
            }
          );

          req.on('error', (reqErr) => {
            finish({ ok: false, statusCode: 0, json: null, error: sanitizeOutput(reqErr.message, cfg) });
          });

          req.write(bodyStr);
          req.end();
        });
      })
      .on('error', (err) => {
        finish({ ok: false, statusCode: 0, json: null, error: sanitizeOutput(err.message, cfg) });
      })
      .connect({
        host: cfg.vesselHost,
        port: cfg.vesselSshPort,
        username: cfg.vesselSshUser,
        privateKey: cfg.vesselSshPrivateKey,
        readyTimeout: timeoutMs,
      });
  });
}

/**
 * Probes direct HTTP/HTTPS MCP server via real JSON-RPC 2.0 `initialize` + `tools/list`.
 */
export async function probeRemoteMcpDirect(
  cfg: ServerConfig = loadServerConfig(),
  timeoutMs = 5000
): Promise<{
  configured: boolean;
  connected: boolean;
  latencyMs: number | null;
  detail: string;
  endpoint: string | null;
  toolsCount: number;
  protocolVersion: string | null;
}> {
  if (!cfg.vesselMcpUrl) {
    return {
      configured: false,
      connected: false,
      latencyMs: null,
      detail: 'Brak EBON_HAWK_28_MCP_URL w AI Studio Secrets (w trybie Hybryda MCP działa automatycznie przez tunel SSH).',
      endpoint: null,
      toolsCount: 0,
      protocolVersion: null,
    };
  }

  const endpoints = resolveRemoteMcpEndpoint(cfg.vesselMcpUrl);
  if (!endpoints) {
    return {
      configured: true,
      connected: false,
      latencyMs: null,
      detail: 'Nieprawidłowy lub zablokowany adres EBON_HAWK_28_MCP_URL (wymagany http:// lub https://).',
      endpoint: cfg.vesselMcpUrl,
      toolsCount: 0,
      protocolVersion: null,
    };
  }

  const started = Date.now();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cfg.vesselMcpToken) {
    headers.Authorization = `Bearer ${cfg.vesselMcpToken}`;
  }

  try {
    const initResp = await fetch(endpoints.mcpEndpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'bridge-probe-init',
        method: 'initialize',
        params: { clientInfo: { name: 'system-2810-hybrid-bridge', version: '2.8.10' } },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!initResp.ok) {
      return {
        configured: true,
        connected: false,
        latencyMs: Date.now() - started,
        detail: `Zdalny MCP odrzucił połączenie HTTP ${initResp.status} (${endpoints.mcpEndpoint}). Sprawdź EBON_HAWK_28_MCP_TOKEN / MCP_WRITE_TOKEN.`,
        endpoint: endpoints.mcpEndpoint,
        toolsCount: 0,
        protocolVersion: null,
      };
    }

    const initJson = (await initResp.json()) as {
      result?: { protocolVersion?: string; serverInfo?: { name?: string } };
      error?: { message?: string };
    };
    if (initJson.error) {
      return {
        configured: true,
        connected: false,
        latencyMs: Date.now() - started,
        detail: `Błąd JSON-RPC initialize: ${sanitizeOutput(initJson.error.message || 'unknown', cfg)}`,
        endpoint: endpoints.mcpEndpoint,
        toolsCount: 0,
        protocolVersion: null,
      };
    }

    let toolsCount = 0;
    try {
      const listResp = await fetch(endpoints.mcpEndpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: 'bridge-probe-tools', method: 'tools/list', params: {} }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (listResp.ok) {
        const listJson = (await listResp.json()) as { result?: { tools?: unknown[] } };
        if (Array.isArray(listJson.result?.tools)) {
          toolsCount = listJson.result.tools.length;
        }
      }
    } catch {
      // Optional tools/list enrichment
    }

    const latencyMs = Date.now() - started;
    const protocolVersion = initJson.result?.protocolVersion || '2024-11-05';
    return {
      configured: true,
      connected: true,
      latencyMs,
      detail: `Połączono bezpośrednio JSON-RPC 2.0 (${protocolVersion}, ${toolsCount} narzędzi) w ${latencyMs} ms.`,
      endpoint: endpoints.mcpEndpoint,
      toolsCount,
      protocolVersion,
    };
  } catch (err: unknown) {
    return {
      configured: true,
      connected: false,
      latencyMs: Date.now() - started,
      detail: `Zdalny MCP nieosiągalny (${sanitizeOutput(err instanceof Error ? err.message : 'network error', cfg)}).`,
      endpoint: endpoints.mcpEndpoint,
      toolsCount: 0,
      protocolVersion: null,
    };
  }
}

/**
 * Invokes a remote MCP tool on ebon_hawk_28 respecting active bridge mode:
 * - hybrid: tries Direct HTTPS/HTTP MCP first, automatically fails over to SSH-Tunneled MCP over port 22.
 * - mcp: uses Direct HTTPS/HTTP MCP only.
 * - ssh: skips remote HTTP MCP (uses SSH-tunneled MCP only if explicitly called, otherwise local/SSH).
 */
export async function callRemoteVesselMcpTool(
  name: string,
  args: Record<string, unknown> = {},
  timeoutMs = 8000,
  cfg: ServerConfig = loadServerConfig()
): Promise<{
  ok: boolean;
  output: unknown;
  durationMs: number;
  hostId: string;
  exitCode: number;
  command: string;
  transport: 'direct_http' | 'ssh_tunnel';
} | null> {
  const mode = getActiveBridgeMode(cfg);
  const started = Date.now();
  const rpcPayload = {
    jsonrpc: '2.0',
    id: Date.now(),
    method: 'tools/call',
    params: { name, arguments: args },
  };

  // 1. Direct HTTP/HTTPS MCP (in hybrid or mcp mode)
  if ((mode === 'hybrid' || mode === 'mcp') && cfg.vesselMcpUrl && cfg.vesselMcpToken) {
    const endpoints = resolveRemoteMcpEndpoint(cfg.vesselMcpUrl);
    if (endpoints) {
      try {
        const resp = await fetch(endpoints.mcpEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.vesselMcpToken}`,
          },
          body: JSON.stringify(rpcPayload),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (resp.ok) {
          const json = (await resp.json()) as { result?: unknown; error?: unknown };
          return {
            ok: !json.error,
            output: json.result ?? json.error,
            durationMs: Date.now() - started,
            hostId: `ebon-hawk-28-mcp (${endpoints.origin})`,
            exitCode: json.error ? 1 : 0,
            command: `mcp:tools/call:${name}`,
            transport: 'direct_http',
          };
        }
      } catch {
        // Fall through to SSH tunnel failover in hybrid mode
      }
    }
  }

  // 2. Hybrid failover: encrypted SSH forwardOut tunnel -> 127.0.0.1:<remotePort>/api/mcp
  if (mode === 'hybrid' && cfg.vesselHost && cfg.vesselSshUser && cfg.vesselSshPrivateKey) {
    const tunRes = await sendMcpJsonRpcViaSshTunnel(rpcPayload, cfg, timeoutMs);
    if (tunRes.ok && tunRes.json) {
      return {
        ok: !tunRes.json.error,
        output: tunRes.json.result ?? tunRes.json.error,
        durationMs: tunRes.latencyMs,
        hostId: `ebon-hawk-28-hybrid-tunnel (ssh://${cfg.vesselHost}→127.0.0.1:${cfg.vesselMcpRemotePort})`,
        exitCode: tunRes.json.error ? 1 : 0,
        command: `hybrid-ssh-mcp:tools/call:${name}`,
        transport: 'ssh_tunnel',
      };
    }
  }

  return null;
}

async function probeSshChannel(
  cfg: ServerConfig,
  timeoutMs = 5000
): Promise<{
  configured: boolean;
  connected: boolean;
  latencyMs: number | null;
  detail: string;
  remoteHostname: string | null;
  remoteKernel: string | null;
  systemdActive: boolean;
}> {
  const configured = Boolean(cfg.vesselHost && cfg.vesselSshUser && cfg.vesselSshPrivateKey);
  if (!configured) {
    return {
      configured: false,
      connected: false,
      latencyMs: null,
      detail: 'Oczekuje na EBON_HAWK_28_HOST, EBON_HAWK_28_SSH_USER i EBON_HAWK_28_SSH_PRIVATE_KEY w AI Studio Secrets.',
      remoteHostname: null,
      remoteKernel: null,
      systemdActive: false,
    };
  }

  const started = Date.now();
  return new Promise((resolve) => {
    const conn = new SshClient();
    let settled = false;
    const finish = (res: {
      connected: boolean;
      detail: string;
      remoteHostname: string | null;
      remoteKernel: string | null;
      systemdActive: boolean;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        conn.end();
      } catch {
        // Ignore
      }
      resolve({
        configured: true,
        latencyMs: Date.now() - started,
        ...res,
      });
    };

    const timer = setTimeout(() => {
      finish({
        connected: false,
        detail: `Timeout handshake SSH (${timeoutMs} ms) do ${cfg.vesselHost}:${cfg.vesselSshPort}.`,
        remoteHostname: null,
        remoteKernel: null,
        systemdActive: false,
      });
    }, timeoutMs);

    conn
      .on('ready', () => {
        conn.exec('hostname && uname -srm && (ps -p 1 -o comm= 2>/dev/null || echo unknown)', (err, stream) => {
          if (err) {
            finish({
              connected: false,
              detail: sanitizeOutput(err.message, cfg),
              remoteHostname: null,
              remoteKernel: null,
              systemdActive: false,
            });
            return;
          }
          let out = '';
          stream.on('data', (chunk: Buffer) => {
            out += chunk.toString('utf8');
          });
          stream.on('close', (code: number | null) => {
            const lines = out
              .trim()
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean);
            const remoteHostname = lines[0] || cfg.vesselHost;
            const remoteKernel = lines[1] || null;
            const systemdActive = (lines[2] || '').toLowerCase() === 'systemd';
            const latencyMs = Date.now() - started;
            finish({
              connected: (code ?? 0) === 0,
              detail:
                (code ?? 0) === 0
                  ? `Połączono SSH (${cfg.vesselSshUser}@${cfg.vesselHost}:${cfg.vesselSshPort} · ${remoteHostname}) w ${latencyMs} ms.`
                  : `SSH zakończone kodem ${code}.`,
              remoteHostname,
              remoteKernel,
              systemdActive,
            });
          });
        });
      })
      .on('error', (err) => {
        finish({
          connected: false,
          detail: `Błąd SSH (${cfg.vesselHost}:${cfg.vesselSshPort}): ${sanitizeOutput(err.message, cfg)}`,
          remoteHostname: null,
          remoteKernel: null,
          systemdActive: false,
        });
      })
      .connect({
        host: cfg.vesselHost,
        port: cfg.vesselSshPort,
        username: cfg.vesselSshUser,
        privateKey: cfg.vesselSshPrivateKey,
        readyTimeout: timeoutMs,
      });
  });
}

/**
 * Runs a full live diagnostic probe of SSH, direct MCP, and Hybrid SSH-tunneled MCP channels.
 */
export async function probeEbonHawk28Bridge(
  options: { forceRefresh?: boolean; localNativeVm?: boolean; cfg?: ServerConfig } = {}
): Promise<VesselBridgeStatus> {
  if (!options.forceRefresh && lastBridgeStatus) {
    const preferredMode = getActiveBridgeMode(options.cfg);
    if (lastBridgeStatus.preferredMode === preferredMode) {
      return lastBridgeStatus;
    }
  }

  const cfg = options.cfg ?? loadServerConfig();
  const preferredMode = getActiveBridgeMode(cfg);
  const checkedAt = new Date().toISOString();

  const [sshProbe, directMcpProbe] = await Promise.all([
    probeSshChannel(cfg, 4500),
    probeRemoteMcpDirect(cfg, 4500),
  ]);

  let tunnelMcpConnected = false;
  let tunnelLatencyMs: number | null = null;
  let tunnelToolsCount = 0;
  let tunnelProtocolVersion: string | null = null;
  let tunnelDetail = '';

  // In hybrid mode, if SSH is connected and direct MCP isn't active, verify encrypted SSH→MCP tunnel
  if (preferredMode === 'hybrid' && sshProbe.connected && !directMcpProbe.connected) {
    const tunInit = await sendMcpJsonRpcViaSshTunnel(
      {
        jsonrpc: '2.0',
        id: 'hybrid-tunnel-probe',
        method: 'initialize',
        params: { clientInfo: { name: 'system-2810-hybrid-tunnel', version: '2.8.10' } },
      },
      cfg,
      4500
    );
    tunnelMcpConnected = tunInit.ok;
    tunnelLatencyMs = tunInit.latencyMs;
    if (tunInit.ok && tunInit.json) {
      const resultObj = tunInit.json.result as { protocolVersion?: string } | undefined;
      tunnelProtocolVersion = resultObj?.protocolVersion || '2024-11-05';
      const tunTools = await sendMcpJsonRpcViaSshTunnel(
        { jsonrpc: '2.0', id: 'hybrid-tunnel-tools', method: 'tools/list', params: {} },
        cfg,
        4000
      );
      const toolsArr = (tunTools.json?.result as { tools?: unknown[] } | undefined)?.tools;
      tunnelToolsCount = Array.isArray(toolsArr) ? toolsArr.length : 0;
      tunnelDetail = `Tunel Hybryda SSH→MCP (127.0.0.1:${cfg.vesselMcpRemotePort}/api/mcp · ${tunnelToolsCount} narzędzi) aktywny w ${tunInit.latencyMs} ms.`;
    } else {
      tunnelDetail = `SSH połączone, lecz usługa MCP na 127.0.0.1:${cfg.vesselMcpRemotePort} nie odpowiedziała (${tunInit.error || 'brak odpowiedzi'}).`;
    }
  }

  const evalRes = evaluateHybridBridgeState({
    preferredMode,
    sshConfigured: sshProbe.configured,
    sshConnected: sshProbe.connected,
    directMcpConfigured: directMcpProbe.configured,
    directMcpConnected: directMcpProbe.connected,
    tunnelMcpConnected,
    localNativeVm: options.localNativeVm,
  });

  const missingMinimalSecrets: string[] = [];
  if (!cfg.vesselHost) missingMinimalSecrets.push('EBON_HAWK_28_HOST');
  if (!cfg.vesselSshUser) missingMinimalSecrets.push('EBON_HAWK_28_SSH_USER');
  if (!cfg.vesselSshPrivateKey) missingMinimalSecrets.push('EBON_HAWK_28_SSH_PRIVATE_KEY');

  const optionalDirectMcpSecrets: string[] = [];
  if (!cfg.vesselMcpUrl) optionalDirectMcpSecrets.push('EBON_HAWK_28_MCP_URL');
  if (!cfg.vesselMcpToken) optionalDirectMcpSecrets.push('EBON_HAWK_28_MCP_TOKEN');

  const mcpConnected = directMcpProbe.connected || tunnelMcpConnected;
  const mcpEndpoint = directMcpProbe.connected
    ? directMcpProbe.endpoint
    : tunnelMcpConnected
    ? `ssh://${cfg.vesselHost}:${cfg.vesselSshPort}→127.0.0.1:${cfg.vesselMcpRemotePort}/api/mcp`
    : directMcpProbe.endpoint;

  const status: VesselBridgeStatus = {
    targetHost: cfg.vesselHost || 'ebon_hawk_28',
    preferredMode,
    effectiveState: evalRes.effectiveState,
    allOperational: evalRes.allOperational,
    ssh: {
      configured: sshProbe.configured,
      connected: sshProbe.connected,
      latencyMs: sshProbe.latencyMs,
      detail: sshProbe.detail,
      endpoint: cfg.vesselHost ? `ssh://${cfg.vesselSshUser || 'bastilla-agent'}@${cfg.vesselHost}:${cfg.vesselSshPort}` : null,
      checkedAt,
      host: cfg.vesselHost || null,
      port: cfg.vesselSshPort,
      user: cfg.vesselSshUser || null,
      remoteHostname: sshProbe.remoteHostname,
      remoteKernel: sshProbe.remoteKernel,
      systemdActive: sshProbe.systemdActive,
    },
    mcp: {
      configured: directMcpProbe.configured || (preferredMode === 'hybrid' && sshProbe.configured),
      connected: mcpConnected,
      latencyMs: directMcpProbe.connected ? directMcpProbe.latencyMs : tunnelLatencyMs,
      detail: directMcpProbe.connected
        ? directMcpProbe.detail
        : tunnelDetail || directMcpProbe.detail,
      endpoint: mcpEndpoint,
      checkedAt,
      transport: evalRes.mcpTransport,
      toolsCount: directMcpProbe.connected ? directMcpProbe.toolsCount : tunnelToolsCount,
      protocolVersion: directMcpProbe.connected ? directMcpProbe.protocolVersion : tunnelProtocolVersion,
    },
    hybrid: {
      active: evalRes.hybridActive,
      tunnelCapable: sshProbe.configured,
      tunnelVerified: tunnelMcpConnected,
      remoteMcpPort: cfg.vesselMcpRemotePort,
      routingPolicy:
        evalRes.effectiveState === 'HYBRID_DUAL_ACTIVE'
          ? 'Dual-Active: narzędzia JSON-RPC MCP przez bezpośredni HTTPS/HTTP + operacje OS/SFTP/systemd przez SSH'
          : evalRes.effectiveState === 'HYBRID_SSH_TUNNEL_MCP'
          ? `Tunel SSH→MCP: pełny ruch MCP JSON-RPC 2.0 tunelowany przez szyfrowany port SSH 22 do 127.0.0.1:${cfg.vesselMcpRemotePort}`
          : preferredMode === 'hybrid'
          ? 'Gotowy na Dual-Active lub Tunel SSH→MCP (wystarczą 3 sekrety SSH lub pełny zestaw SSH + MCP)'
          : preferredMode === 'ssh'
          ? 'Wymuszony tryb tylko SSH (bezpośrednie wykonanie zdalne i SFTP)'
          : 'Wymuszony tryb tylko MCP (bezpośredni JSON-RPC 2.0)',
      failoverPolicy:
        'Automatyczny failover: niedostępny publiczny MCP → przełączenie na tunel SSH→MCP; awaria SSH → diagnostyka przez MCP tools/call.',
    },
    missingMinimalSecrets,
    optionalDirectMcpSecrets,
    checkedAt,
  };

  lastBridgeStatus = status;
  return status;
}

export function getCachedBridgeStatus(): VesselBridgeStatus | null {
  return lastBridgeStatus;
}
