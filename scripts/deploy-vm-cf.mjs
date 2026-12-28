#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ensureLocalVmEnvFiles, loadDotEnvFile } from '../server/envLoader.ts';
import { LocalCfWorkerHost } from '../server/localCfWorkerHost.ts';
import { ShipCloudflareBridge } from '../server/cloudflareBridge.ts';

const WORKSPACE_ROOT = process.cwd();

async function main() {
  console.log('[Ship 2809 · CF VM Deploy] 1/5 Konfiguracja zmiennych (.env + .dev.vars, chmod 0600)...');
  loadDotEnvFile(WORKSPACE_ROOT);
  const envRes = ensureLocalVmEnvFiles(WORKSPACE_ROOT);
  console.log(
    `[Ship 2809 · CF VM Deploy] Sekrety aplikacyjne: wygenerowano=[${envRes.generatedKeys.join(', ') || 'brak'}], zachowano=[${envRes.preservedKeys.join(', ') || 'brak'}]`
  );

  console.log('[Ship 2809 · CF VM Deploy] 2/5 Budowanie zasobów statycznych (vite build -> dist/)...');
  execFileSync('npm', ['run', 'build'], { stdio: 'inherit', cwd: WORKSPACE_ROOT });

  console.log('[Ship 2809 · CF VM Deploy] 3/5 Kompilacja bundle Workera (wrangler deploy --dry-run)...');
  execFileSync(
    'npx',
    ['--yes', 'wrangler', 'deploy', '--dry-run', '--outdir=.wrangler/dist-worker'],
    { stdio: 'inherit', cwd: WORKSPACE_ROOT }
  );

  const bundlePath = path.join(WORKSPACE_ROOT, '.wrangler', 'dist-worker', 'index.js');
  const bundleSizeKb = fs.existsSync(bundlePath) ? (fs.statSync(bundlePath).size / 1024).toFixed(2) : '0';
  console.log(`[Ship 2809 · CF VM Deploy] Bundle Workera zbudowany: .wrangler/dist-worker/index.js (${bundleSizeKb} KiB).`);

  console.log('[Ship 2809 · CF VM Deploy] 4/5 Inicjalizacja i weryfikacja lokalnego Worker + SQLite D1 + KV + DO + MCP + Cron...');
  const host = new LocalCfWorkerHost({ workspaceRoot: WORKSPACE_ROOT, port: 0 });
  const started = await host.start({ enableCronTimer: false });
  try {
    const bridge = new ShipCloudflareBridge();
    const healthRes = await fetch(`${started.url}/api/cf/health`);
    const healthJson = await healthRes.json();
    const mcpRes = await bridge.invokeMcpTool(
      'ship_diagnostics',
      {},
      { mcpUrlOverride: `${started.url}/mcp`, allowLocalDevLoopback: true }
    );
    const metrics = host.getMetrics();
    console.log(
      `[Ship 2809 · CF VM Deploy] Local Edge Health=${healthRes.status} (kv=${healthJson?.bindings?.kv}, d1=${healthJson?.bindings?.d1}, do=${healthJson?.bindings?.durableObject}, r2=${healthJson?.bindings?.r2}, queue=${healthJson?.bindings?.queue})`
    );
    console.log(
      `[Ship 2809 · CF VM Deploy] Local MCP ship_diagnostics=${mcpRes.ok ? 'OK' : 'FAIL'} | D1 events=${metrics.d1Stats.system_events}, mcp_audit=${metrics.d1Stats.mcp_audit_log} | KV keys=${metrics.kvKeysCount}`
    );
  } finally {
    await host.close();
  }

  console.log('[Ship 2809 · CF VM Deploy] 5/5 Weryfikacja chmury Cloudflare & płatnych subskrypcji...');
  const hasCfToken = Boolean((process.env.CLOUDFLARE_API_TOKEN || '').trim());
  if (hasCfToken) {
    console.log('[Ship 2809 · CF VM Deploy] Wykryto CLOUDFLARE_API_TOKEN — uruchamianie provision-cloudflare.mjs oraz wrangler deploy...');
    execFileSync('node', ['scripts/provision-cloudflare.mjs'], { stdio: 'inherit', cwd: WORKSPACE_ROOT });
    execFileSync('npx', ['--yes', 'wrangler', 'deploy'], { stdio: 'inherit', cwd: WORKSPACE_ROOT });
  } else {
    console.log('[Ship 2809 · CF VM Deploy] WDROŻENIE LOKALNE NA VM ZAKOŃCZONE SUKCESEM.');
    console.log('[Ship 2809 · CF VM Deploy] ZABLOKOWANE ZDALNE AKCJE W CHMURZE:');
    console.log(`  - Zdalny deploy KV/D1/Worker (${process.env.CLOUDFLARE_ACCOUNT_ID ? 'konto skonfigurowane' : 'brak CLOUDFLARE_ACCOUNT_ID'}): brak CLOUDFLARE_API_TOKEN.`);
    console.log('  - Zakup usług płatnych (R2 Storage / Workers Paid $5/mo dla Queues i Workflows): wymaga akceptacji billingu w dash.cloudflare.com.');
  }
}

main().catch((err) => {
  console.error('[Ship 2809 · CF VM Deploy] BŁĄD:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
