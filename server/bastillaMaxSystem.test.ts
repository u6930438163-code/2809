import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { executeShipAiTool } from './aiTools.ts';
import { BastillaKnowledgeDatabase } from './bastillaKnowledgeDb.ts';
import {
  BastillaWebEngine,
  extractPlainTextFromHtml,
  isPrivateOrReservedIp,
  validatePublicHttpsUrl,
} from './bastillaWebEngine.ts';
import { collectOnboardComputerTelemetry, processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import { VpnEndToEndGateway } from './vpnTunnel.ts';

test('BastillaKnowledgeDatabase persists SQLite WAL records safely and blocks SQL injection', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-kdb-'));
  try {
    const db1 = new BastillaKnowledgeDatabase(tmp);
    const initialTel = db1.getUnifiedTelemetry();
    assert.equal(initialTel.status, 'UNIFIED_SQLITE_ONLINE');
    assert.ok(initialTel.knowledgeEntriesCount >= 5);

    const saved = db1.saveKnowledge({
      title: 'Orbitalny Wektor 2809',
      content: 'Inklinacja 51.6 deg, apogeum 422 km, perygeum 418 km.',
      topic: 'orbita_2809',
      category: 'telemetry',
      sourceType: 'operator',
      tags: ['orbita', 'leo'],
    });
    assert.ok(saved.id.startsWith('kb-'));

    // SQL injection attempt must never drop table or alter rows
    const injectionHits = db1.searchKnowledge("'; DROP TABLE knowledge_entries; --");
    assert.equal(injectionHits.length, 0);

    const validHits = db1.searchKnowledge('apogeum 422');
    assert.equal(validHits.length, 1);
    assert.equal(validHits[0].id, saved.id);

    // Cache & mission log round-trip
    const cached = db1.saveCachedResearch({
      query: 'Statek 2809 Test',
      provider: 'UnitTest HTTPS',
      summary: 'Podsumowanie badawcze.',
      sources: [{ title: 'Źródło 1', url: 'https://example.org/doc', provider: 'UnitTest' }],
      ttlMinutes: 15,
    });
    assert.equal(cached.fromCache, false);
    const hit = db1.getCachedResearch('  statek 2809 test ');
    assert.ok(hit);
    assert.equal(hit.fromCache, true);
    assert.equal(hit.hits, 2);

    const missionId = db1.logMission('Zbudować system MAX', 'ACTIVE', ['db_sync_all_stores'], 'OK');
    assert.ok(missionId.startsWith('msn-'));

    db1.close();

    // Re-open database to prove disk persistence across restarts
    const db2 = new BastillaKnowledgeDatabase(tmp);
    const reloaded = db2.searchKnowledge('Orbitalny Wektor 2809');
    assert.equal(reloaded.length, 1);
    assert.equal(reloaded[0].content, 'Inklinacja 51.6 deg, apogeum 422 km, perygeum 418 km.');
    const tel2 = db2.getUnifiedTelemetry();
    assert.ok(tel2.knowledgeEntriesCount >= 6);
    assert.equal(tel2.webCacheEntriesCount, 1);
    assert.equal(tel2.missionsLoggedCount, 1);
    db2.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('BastillaWebEngine SSRF guard blocks private/loopback/metadata IPs, non-HTTPS schemes, and unsafe redirects', async () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.28.9.1'), true);
  assert.equal(isPrivateOrReservedIp('172.16.0.5'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.10'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('fc00::1'), true);
  assert.equal(isPrivateOrReservedIp('fe80::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);

  const blockedUrls = [
    'http://example.com',
    'file:///etc/passwd',
    'https://localhost/secret',
    'https://127.0.0.1/admin',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.1/internal',
    'https://user:pass@example.com/',
    'https://example.com:8443/custom-port',
    'https://metadata.google.internal/computeMetadata/v1/',
  ];
  for (const u of blockedUrls) {
    const res = await validatePublicHttpsUrl(u, { skipDnsForTests: true });
    assert.equal(res.ok, false, `Expected SSRF guard to block ${u}`);
  }

  // DNS rebinding / private DNS resolution check
  const dnsPrivate = await validatePublicHttpsUrl('https://evil-internal.example', {
    dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }],
  });
  assert.equal(dnsPrivate.ok, false);

  const dnsPublic = await validatePublicHttpsUrl('https://pl.wikipedia.org/wiki/ISS', {
    dnsLookup: async () => [{ address: '185.15.59.224', family: 4 }],
  });
  assert.equal(dnsPublic.ok, true);

  // Redirect to private IP must be blocked
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-web-ssrf-'));
  try {
    const db = new BastillaKnowledgeDatabase(tmp);
    const web = new BastillaWebEngine(db);
    const mockRedirectFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://127.0.0.1/steal' },
      });
    const fetchRes = await web.fetchPublicWebPage('https://public.example/start', {
      fetchImpl: mockRedirectFetch,
      skipDnsForTests: true,
    });
    assert.equal(fetchRes.ok, false);
    assert.ok(web.getTelemetry().ssrfBlockedCount >= 1);
    db.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('BastillaWebEngine searches live public APIs, extracts HTML, caches in SQLite, and saves knowledge', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-web-live-'));
  try {
    const db = new BastillaKnowledgeDatabase(tmp);
    const web = new BastillaWebEngine(db);

    const parsed = extractPlainTextFromHtml(
      '<html><head><title>Orbita LEO</title><script>alert(1)</script></head><body><h1>Statek 2809</h1><p>Wysokość 420 km.</p></body></html>'
    );
    assert.equal(parsed.title, 'Orbita LEO');
    assert.match(parsed.text, /Statek 2809/);
    assert.equal(parsed.text.includes('alert(1)'), false);

    let fetchCalls = 0;
    const mockFetch: typeof fetch = async (input) => {
      fetchCalls += 1;
      const u = String(input);
      if (u.includes('pl.wikipedia.org')) {
        return new Response(
          JSON.stringify({
            query: {
              search: [
                {
                  title: 'Międzynarodowa Stacja Kosmiczna',
                  snippet: 'Stacja orbitalna na niskiej orbicie okołoziemskiej (LEO, ok. 408 km).',
                },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (u.includes('en.wikipedia.org')) {
        return new Response(JSON.stringify({ query: { search: [] } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (u.includes('api.duckduckgo.com')) {
        return new Response(
          JSON.stringify({
            Heading: 'ISS',
            AbstractText: 'The International Space Station is a modular space station in low Earth orbit.',
            AbstractURL: 'https://en.wikipedia.org/wiki/International_Space_Station',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('<html><head><title>Docs</title></head><body><p>Hello Bastilla</p></body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    };

    const first = await web.searchInternetLive('Międzynarodowa Stacja Kosmiczna', {
      fetchImpl: mockFetch,
      skipDnsForTests: true,
      skipGeminiGrounding: true,
      saveToKnowledge: true,
    });
    assert.equal(first.ok, true);
    assert.ok(first.record);
    assert.equal(first.record.fromCache, false);
    assert.ok(first.record.sources.length >= 2);
    assert.ok(first.savedKnowledgeId);
    const callsAfterFirst = fetchCalls;

    // Second identical search hits SQLite cache with zero extra HTTP fetches
    const second = await web.searchInternetLive('Międzynarodowa Stacja Kosmiczna', {
      fetchImpl: mockFetch,
      skipDnsForTests: true,
      skipGeminiGrounding: true,
    });
    assert.equal(second.ok, true);
    assert.equal(second.record?.fromCache, true);
    assert.equal(fetchCalls, callsAfterFirst);

    // Direct HTML fetch
    const page = await web.fetchPublicWebPage('https://docs.example.org/guide', {
      fetchImpl: mockFetch,
      skipDnsForTests: true,
      saveToKnowledge: true,
    });
    assert.equal(page.ok, true);
    assert.equal(page.title, 'Docs');
    assert.match(page.excerpt || '', /Hello Bastilla/);
    assert.ok(page.savedKnowledgeId);

    db.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Bastilla_OS MAX chat commands (bastilla max, baza zapisz/szukaj/status) & AI tools work end-to-end over VPN', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-max-turn-'));
  try {
    const store = new ShipStateStore(tmp);
    const gateway = new VpnEndToEndGateway();

    const comp = collectOnboardComputerTelemetry(store);
    assert.equal(comp.knowledgeDbState?.status, 'UNIFIED_SQLITE_ONLINE');
    assert.equal(comp.internetState?.status, 'LIVE_INTERNET_READY');

    // 1. bastilla max dashboard
    const maxTurn = await processEncryptedShipTurn({
      text: 'bastilla max',
      target: 'chan_gpt_oss',
      vpnSeq: 1,
      tunnel: gateway.getPublicState(),
      store,
    });
    assert.match(maxTurn.messagesAppended[1].content, /Bastilla_OS MAX/);
    assert.match(maxTurn.messagesAppended[1].content, /```2809-ui/);

    // 2. baza zapisz & baza szukaj
    const saveTurn = await processEncryptedShipTurn({
      text: 'baza zapisz TestMAX = Reaktor 2809 pracuje na 640 MW',
      target: 'chan_gpt_oss',
      vpnSeq: 2,
      tunnel: gateway.getPublicState(),
      store,
    });
    assert.match(saveTurn.messagesAppended[1].content, /Zapisano trwały wpis/);

    const searchTurn = await processEncryptedShipTurn({
      text: 'baza szukaj TestMAX',
      target: 'chan_gpt_oss',
      vpnSeq: 3,
      tunnel: gateway.getPublicState(),
      store,
    });
    assert.match(searchTurn.messagesAppended[1].content, /640 MW/);

    // 3. Tool dispatch for db_unified_status & SSRF blocked internet_fetch_url
    const dbTool = (await executeShipAiTool('db_unified_status', {})) as { ok: boolean; databases: { status: string } };
    assert.equal(dbTool.ok, true);
    assert.equal(dbTool.databases.status, 'UNIFIED_SQLITE_ONLINE');

    const blockedTool = (await executeShipAiTool('internet_fetch_url', { url: 'https://127.0.0.1/secret' })) as {
      ok: boolean;
    };
    assert.equal(blockedTool.ok, false);
  } finally {
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const prodDbPath = path.join(process.cwd(), 'data', 'bastilla-knowledge.sqlite');
      if (fs.existsSync(prodDbPath)) {
        const db = new DatabaseSync(prodDbPath);
        db.prepare("DELETE FROM knowledge_entries WHERE lower(topic) = 'testmax' OR lower(title) = 'testmax'").run();
        db.close();
      }
    } catch {
      // Ignore cleanup errors if SQLite file is locked
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
