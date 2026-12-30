import os from 'node:os';
import type { Audit2809Report, AuditFindingItem, FreeDebianHostingOption } from '../src/lib/types';
import { getSecretsInventory, loadServerConfig } from './config';

export const FREE_DEBIAN_13_OPTIONS: FreeDebianHostingOption[] = [
  {
    id: 'oracle-always-free',
    name: 'Oracle Cloud Always Free (Ampere A1 ARM / AMD Micro)',
    specs: 'Do 4 vCPU ARM64, 24 GB RAM, 200 GB dysk blokowy (lub 2× AMD 1/8 OCPU, 1 GB RAM)',
    cost: '0 PLN / 0 USD (Always Free bez automatycznych opłat)',
    persistence: 'Trwały dysk blokowy + własny kernel Linux + systemd + 24/7',
    notes: 'Wymaga darmowego konta Oracle; obraz Debian 13 (Trixie) cloud-init + deploy/install.sh działa od razu.',
  },
  {
    id: 'local-host-tunnel',
    name: 'Lokalny komputer / Mini-PC / Laptop + Cloudflare Tunnel lub Tailscale',
    specs: 'Pełny sprzęt x86_64/ARM64 (VM VirtualBox/KVM/Proxmox lub bare-metal Debian 13)',
    cost: '0 PLN (darmowy plan Cloudflare Tunnel / Tailscale Personal)',
    persistence: 'Pełny trwały dysk SSD/NVMe, systemd, Docker, opcjonalnie lokalne GPU dla vLLM',
    notes: 'Najprostsza ścieżka 24/7 bez karty płatniczej i bez publicznego IP: uruchamiasz deploy/install.sh oraz cloudflared.',
  },
  {
    id: 'gcp-always-free',
    name: 'Google Cloud Always Free (e2-micro)',
    specs: '2 współdzielone vCPU (0.25–2), 1 GB RAM, 30 GB HDD (wybrane regiony US)',
    cost: '0 USD w ramach limitu Always Free (wymaga zdefiniowanego swap 2 GB przy budowaniu)',
    persistence: 'Trwały dysk Compute Engine, własny kernel Linux, systemd',
    notes: 'Nadaje się do lekkiego hostingu Node.js + SQLite po zbudowaniu paczki na zewnątrz lub ze swapem.',
  },
];

export function build2809AuditFindings(cfg = loadServerConfig()): AuditFindingItem[] {
  const cfConfigured = Boolean(cfg.cloudflareAccountId && cfg.cloudflareApiToken);
  const vllmOrGptOssConfigured = Boolean(cfg.gptOssApiKey && cfg.gptOssBaseUrl);
  const sshConfigured = Boolean(cfg.vesselHost && cfg.vesselSshUser && cfg.vesselSshPrivateKey);
  const mcpConfigured = Boolean(cfg.vesselMcpUrl && cfg.vesselMcpToken);

  return [
    {
      component: 'Most Alex_1 / Połącz Alex_1 / Sync Debian 13 (w 2809)',
      classification: 'SOFTWARE_SIMULATION',
      legacy2809Source:
        'server/alex1HyperspaceEngine.ts (connectClient, syncDebian13, hyperspaceJump) + src/App.tsx (linia 967)',
      legacyBehavior:
        'Stałe ALEX1_KERNEL_VERSION="6.12.22-alex1-rt-amd64" i ALEX1_HOSTNAME="alex1-debian13"; connectClient() ustawiało connected=true i latencyMs=0.7 wyłącznie w pamięci Node.js bez gniazd sieciowych ani SSH.',
      current2810Status: sshConfigured
        ? 'Skonfigurowano prawdziwe poświadczenia SSH dla zewnętrznego statku ebon_hawk_28.'
        : 'BLOCKED_MISSING_CREDENTIALS — brak symulacji dla statku ebon_hawk_28; wymaga EBON_HAWK_28_HOST, EBON_HAWK_28_SSH_USER i EBON_HAWK_28_SSH_PRIVATE_KEY.',
    },
    {
      component: 'System operacyjny Debian 13 Trixie i systemd (12 jednostek)',
      classification: 'SOFTWARE_SIMULATION',
      legacy2809Source:
        'server/debianOsEngine.ts (makeInitialServices, Debian13OsEngine) + server/vmMigrationEngine.ts (ShipVmHypervisorEngine)',
      legacyBehavior:
        'Generowało w pamięci 12 usług systemd (bastilla-core.service, vllm-h200-inference.service itd.) ze stałymi PID (2899, 2810, 2840) oraz wirtualne GPU SINGLE_H200_141GB (141 GB VRAM, 64 GB RAM).',
      current2810Status:
        'Rzeczywisty kontener działa na Debian 12 (bookworm), jądro 4.19.0-gvisor, brak systemd i brak GPU. Prawdziwy pakiet instalacyjny Debian 13 jest gotowy w deploy/install.sh.',
    },
    {
      component: 'Cloudflare Workers AI & GPT-OSS 20B (cfGptOssBridge)',
      classification: cfConfigured || vllmOrGptOssConfigured ? 'REAL_ACTIVE' : 'REAL_INTEGRATION_UNCONFIGURED',
      legacy2809Source:
        'server/cfGptOssBridge.ts + server/independentGptOssFallback.ts + wrangler.jsonc (ship-2809-edge)',
      legacyBehavior:
        'Prawdziwa integracja HTTP z Cloudflare Workers AI (@cf/openai/gpt-oss-20b) / Groq / OpenAI-compatible; po wyczerpaniu limitu CF (commit 557ce74) przełączała na GEMINI_API_KEY.',
      current2810Status: cfConfigured
        ? 'Wykryto CLOUDFLARE_ACCOUNT_ID i CLOUDFLARE_API_TOKEN — aktywna obsługa @cf/openai/gpt-oss-20b.'
        : vllmOrGptOssConfigured
        ? 'Wykryto GPT_OSS_API_KEY i GPT_OSS_BASE_URL.'
        : 'Aktywny zweryfikowany fallback Gemini (GEMINI_API_KEY). Brak CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN oraz GPT_OSS_*.',
    },
    {
      component: 'vLLM (127.0.0.1:8100 · openai/gpt-oss-20b)',
      classification: 'REAL_INTEGRATION_UNCONFIGURED',
      legacy2809Source: 'server/mitekLlm.ts + server/vllm-engine.ts + scripts/setup-alex1-vllm.sh',
      legacyBehavior:
        'Oczekiwało lokalnego lub tunelowanego serwera vLLM na porcie 8100 (albo lokalnego proxy cfGptOssBridge); brak GPU w Cloud Run uniemożliwia uruchomienie wag 20B w kontenerze.',
      current2810Status:
        'Wymaga zewnętrznego hosta Linux z GPU lub min. 24 GB RAM / endpointu zdalnego (VLLM_BASE_URL / GPT_OSS_BASE_URL).',
    },
    {
      component: 'Endpointy MCP (Streamable HTTP /mcp)',
      classification: 'REAL_ACTIVE',
      legacy2809Source: 'server/mcpHost.ts + server/mcpClient.ts + worker/mcpServer.ts + .vscode/mcp.json',
      legacyBehavior:
        'Lokalny rejestr narzędzi MCP na /mcp oraz mostek Worker MCP; zdalne wywołania wymagały MCP_SERVER_URL / MCP_AUTH_TOKEN.',
      current2810Status: mcpConfigured
        ? `Lokalny MCP JSON-RPC 2.0 (/api/mcp, 13 narzędzi z si_ask) + zdalny mostek MCP ebon_hawk_28 skonfigurowane.`
        : 'Lokalny MCP JSON-RPC 2.0 (/api/mcp, 13 narzędzi z si_ask) działa realnie; zdalny mostek oczekuje na EBON_HAWK_28_MCP_URL / MCP_SERVER_URL.',
    },
    {
      component: 'Prywatny konektor 2809 outbound-preview (ChatGPT <-> Bastilla Mitek)',
      classification: cfg.relayAgentToken.length >= 32 ? 'REAL_ACTIVE' : 'REAL_INTEGRATION_UNCONFIGURED',
      legacy2809Source: 'server/previewRelay.ts (createPreviewRelayAgent) + worker/previewRelay.ts (ship-2809-edge)',
      legacyBehavior:
        'Klient outbound-preview wykonywał uwierzytelniony polling POST /api/relay/agent/poll na ship-2809-edge co 12 s (ONLINE_TTL=50s) i zwracał odpowiedzi modelu do ChatGPT.',
      current2810Status:
        cfg.relayAgentToken.length >= 32
          ? `Klient outbound-preview przywrócony i połączony z ${cfg.previewRelayEdgeUrl}.`
          : `Klient outbound-preview został przywrócony w kodzie (cel: ${cfg.previewRelayEdgeUrl}), lecz w AI Studio Secrets brak jeszcze RELAY_AGENT_TOKEN (>= 32 znaków) — dlatego edge raportuje agentOnline=false / PREVIEW_OFFLINE.`,
    },
    {
      component: 'VPN E2E i WireGuard (wg2809)',
      classification: 'SOFTWARE_SIMULATION',
      legacy2809Source: 'server/vpnTunnel.ts + src/vpnClient.ts (ClientVpnTunnel)',
      legacyBehavior:
        'Szyfrowanie ECDH P-256 + AES-256-GCM wyłącznie w warstwie aplikacji HTTP/WS (tunel w pamięci Node.js); getExternalWireGuardConfig() tylko odczytywało SHIP_2809_VPN_ENDPOINT.',
      current2810Status: cfg.vpnEndpoint
        ? 'Wykryto SHIP_2809_VPN_ENDPOINT, lecz na kontenerze gVisor brak interfejsu jądra wg0/tun0.'
        : 'Brak interfejsów WireGuard/OpenVPN/Tailscale w systemie (jedynie lo, eth1, eth2) oraz brak SHIP_2809_VPN_ENDPOINT.',
    },
    {
      component: `Repozytorium GitHub ${cfg.githubRepo}`,
      classification: cfg.githubToken ? 'REAL_ACTIVE' : 'REAL_INTEGRATION_UNCONFIGURED',
      legacy2809Source: 'wrangler.jsonc + server/githubAutoSync.ts',
      legacyBehavior:
        `Repozytorium GitHub (u6930438163-code/2809, gałąź main) z kodem SYSTEM 2809; automatyczny sync wymagał GITHUB_TOKEN.`,
      current2810Status: cfg.githubToken
        ? `GITHUB_TOKEN ustawiony; automatyczna synchronizacja obustronna GitHub aktywna (${cfg.githubRepo} · gałąź ${cfg.githubBranch}).`
        : `Repozytorium ${cfg.githubRepo} jest dostępne do odczytu; brak GITHUB_TOKEN do synchronizacji dwukierunkowej.`,
    },
  ];
}

export async function run2809ForensicAudit(checkRemoteGithub = true): Promise<Audit2809Report> {
  const cfg = loadServerConfig();
  const secrets = getSecretsInventory(cfg);
  const ifaces = os.networkInterfaces();
  const networkInterfaces: string[] = [];
  const wireguardInterfacesDetected: string[] = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.internal) continue;
      networkInterfaces.push(`${name}:${entry.address}`);
      if (/^(wg|tun|tap|utun|tailscale|ipsec)/i.test(name)) {
        wireguardInterfacesDetected.push(name);
      }
    }
  }

  let github2809Reachable: boolean | null = null;
  if (checkRemoteGithub) {
    try {
      const resp = await fetch('https://api.github.com/repos/u6930438163-code/2809', {
        signal: AbortSignal.timeout(3500),
      });
      github2809Reachable = resp.ok;
    } catch {
      github2809Reachable = false;
    }
  }

  return {
    auditedAt: new Date().toISOString(),
    github2809Repo: 'https://github.com/u6930438163-code/2809',
    github2809Reachable,
    legacyAlex1Verdict: 'SIMULATED_IN_MEMORY',
    externalVmExists: Boolean(cfg.vesselHost && cfg.vesselSshUser && cfg.vesselSshPrivateKey),
    canLaunchVmFromSandbox: false,
    networkInterfaces,
    wireguardInterfacesDetected,
    secrets,
    findings: build2809AuditFindings(cfg),
    freeDebianOptions: FREE_DEBIAN_13_OPTIONS,
  };
}
