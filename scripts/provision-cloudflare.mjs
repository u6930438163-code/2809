#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ACCOUNT_ID = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const API_BASE = 'https://api.cloudflare.com/client/v4';
const TOKEN = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
const APPROVE_PAID = process.argv.includes('--approve-paid');

if (!ACCOUNT_ID || !TOKEN) {
  console.error('[2809 CF Provision] BŁĄD: Brak CLOUDFLARE_ACCOUNT_ID lub CLOUDFLARE_API_TOKEN w zmiennych środowiskowych.');
  console.error('Ustaw CLOUDFLARE_ACCOUNT_ID oraz CLOUDFLARE_API_TOKEN z uprawnieniami Workers Scripts:Edit, Workers KV:Edit, D1:Edit.');
  process.exit(1);
}

async function cfApi(route, init = {}) {
  const res = await fetch(`${API_BASE}${route}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok && Boolean(json?.success), json };
}

async function main() {
  console.log(`[2809 CF Provision] Weryfikacja tokenu dla konta ${ACCOUNT_ID}...`);
  const verify = await cfApi('/user/tokens/verify');
  if (!verify.ok) {
    console.error('[2809 CF Provision] Token odrzucony:', JSON.stringify(verify.json?.errors || verify.status));
    process.exit(1);
  }
  console.log('[2809 CF Provision] Token aktywny.');

  // 1. Workers KV (Free tier safe, dedicated to ship-2809)
  let kvId = (process.env.CLOUDFLARE_KV_NAMESPACE_ID || '').trim();
  const kvList = await cfApi(`/accounts/${ACCOUNT_ID}/storage/kv/namespaces?per_page=100`);
  if (!kvId && kvList.ok) {
    const existing = kvList.json.result.find((ns) => ns.title === 'ship-2809-kv');
    if (existing) kvId = existing.id;
  }
  if (!kvId) {
    const createdKv = await cfApi(`/accounts/${ACCOUNT_ID}/storage/kv/namespaces`, {
      method: 'POST',
      body: JSON.stringify({ title: 'ship-2809-kv' }),
    });
    if (!createdKv.ok) {
      console.error('[2809 CF Provision] Nie udało się utworzyć Workers KV:', JSON.stringify(createdKv.json?.errors));
      process.exit(1);
    }
    kvId = createdKv.json.result.id;
    console.log(`[2809 CF Provision] Utworzono Workers KV ship-2809-kv -> ${kvId}`);
  } else {
    console.log(`[2809 CF Provision] Wykorzystano istniejący Workers KV -> ${kvId}`);
  }

  // 2. D1 Database (Free tier safe, dedicated to ship-2809)
  let d1Id = (process.env.CLOUDFLARE_D1_DATABASE_ID || '').trim();
  const d1List = await cfApi(`/accounts/${ACCOUNT_ID}/d1/database?per_page=100`);
  if (!d1Id && d1List.ok) {
    const existingDb = d1List.json.result.find((db) => db.name === 'ship-2809-db');
    if (existingDb) d1Id = existingDb.uuid;
  }
  if (!d1Id) {
    const createdDb = await cfApi(`/accounts/${ACCOUNT_ID}/d1/database`, {
      method: 'POST',
      body: JSON.stringify({ name: 'ship-2809-db' }),
    });
    if (!createdDb.ok) {
      console.error('[2809 CF Provision] Nie udało się utworzyć bazy D1:', JSON.stringify(createdDb.json?.errors));
      process.exit(1);
    }
    d1Id = createdDb.json.result.uuid;
    console.log(`[2809 CF Provision] Utworzono D1 ship-2809-db -> ${d1Id}`);
  } else {
    console.log(`[2809 CF Provision] Wykorzystano istniejącą bazę D1 -> ${d1Id}`);
  }

  // 3. Patch wrangler.jsonc IDs cleanly for ship-2809-edge only
  const wranglerPath = path.join(process.cwd(), 'wrangler.jsonc');
  let wranglerText = fs.readFileSync(wranglerPath, 'utf8');
  wranglerText = wranglerText
    .replace(/"database_id":\s*"[0-9a-f-]+"/i, `"database_id": "${d1Id}"`)
    .replace(/"id":\s*"[0-9a-f]+"/i, `"id": "${kvId}"`);
  fs.writeFileSync(wranglerPath, wranglerText, 'utf8');
  console.log('[2809 CF Provision] Zaktualizowano wrangler.jsonc o rzeczywiste ID KV i D1.');

  // 4. Paid services guard (R2 / Queues / Workflows)
  if (!APPROVE_PAID) {
    console.log('[2809 CF Provision] POMINIĘTO R2, Queues i Workflows — usługi mogą wymagać płatnego planu lub aktywnego billingu. Przekaż --approve-paid po akceptacji warunków.');
  } else {
    const r2Check = await cfApi(`/accounts/${ACCOUNT_ID}/r2/buckets`, {
      method: 'POST',
      body: JSON.stringify({ name: (process.env.CLOUDFLARE_R2_BUCKET || '').trim() || 'ship-2809-files' }),
    });
    console.log(`[2809 CF Provision] R2 status: HTTP ${r2Check.status} (${r2Check.ok ? 'UTWORZONO' : 'WYMAGANY BILLING/UPRAWNIENIA'})`);
  }

  // 5. Apply D1 migrations
  console.log('[2809 CF Provision] Nakładanie migracji D1...');
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'ship-2809-db', '--remote'], {
    stdio: 'inherit',
  });

  console.log('[2809 CF Provision] Gotowe. Teraz ustaw sekrety BACKEND_AUTH_TOKEN oraz MCP_AUTH_TOKEN i uruchom: npm run cf:deploy');
}

main().catch((err) => {
  console.error('[2809 CF Provision] Krytyczny błąd:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
