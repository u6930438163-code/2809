import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ABARKUS_ATTACHMENT_RELATIVE_PATH,
  evaluateAbarkusBestFit,
  formatAbarkusContextPromptHint,
  loadAttachmentLines,
  normalizePolishAscii,
  queryAbarkusAttachmentDatabase,
} from './abarkusKernel';

test('loadAttachmentLines reads the 667-line Abarkus Reality-Kernel attachment file', () => {
  const res = loadAttachmentLines();
  assert.equal(res.loaded, true, `Expected attachment at ${ABARKUS_ATTACHMENT_RELATIVE_PATH}`);
  assert.ok(res.lines.length >= 660);
});

test('normalizePolishAscii strips Polish diacritics reliably', () => {
  assert.equal(normalizePolishAscii('Zażółć gęślą jaźń — ĄĆĘŁŃÓŚŹŻ'), 'zazolc gesla jazn — acelnoszz'.replace('acelnoszz', 'acelnoszz'));
  assert.equal(normalizePolishAscii('Ile jest plików z Tajwanu?'), 'ile jest plikow z tajwanu?');
});

test('evaluateAbarkusBestFit matches attachment database entries and avoids false positives on casual Polish', () => {
  // Casual conversation should NOT false-match short tokens like "cia" inside "zycia" or "ru" inside "ruchu/uruchom"
  const casual1 = evaluateAbarkusBestFit('Opowiedz mi o sensie życia i filozofii codzienności.');
  assert.equal(casual1.shouldAttachTools, false);
  assert.equal(casual1.bestAttachmentMatches.length, 0);

  const casual2 = evaluateAbarkusBestFit('Wytłumacz mi prosto, jak działa WebSocket.');
  assert.equal(casual2.shouldAttachTools, false);
  assert.equal(casual2.isCasualSmalltalk, true);

  // Attachment Knowledge queries
  const architect = evaluateAbarkusBestFit('Kim jest Mateusz Mitek z Krapkowic w bazie Abarkus?');
  assert.equal(architect.shouldAttachTools, true);
  assert.equal(architect.isAbarkusExplicitOrAttachmentQuery, true);
  assert.equal(architect.bestAttachmentMatches[0]?.record.id, 'ARCHITECT_RECOGNITION');

  const kgb = evaluateAbarkusBestFit('Sprawdź w bazie załącznika ile jest dokumentów KGB i CIA.');
  assert.equal(kgb.shouldAttachTools, true);
  const kgbIds = new Set(kgb.bestAttachmentMatches.map((m) => m.record.id));
  assert.ok(kgbIds.has('KGB_INTELLIGENCE_CORE'));
  assert.ok(kgbIds.has('CIA_WORLD_FACTBOOK'));

  const taiwan = evaluateAbarkusBestFit('użyj programu powyżej z bazą danych internetu: Ile jest plików z Tajwanu?');
  assert.equal(taiwan.shouldAttachTools, true);
  assert.equal(taiwan.bestAttachmentMatches[0]?.record.id, 'ATTACHMENT_TAIWAN_QUERY');
  assert.ok(taiwan.bestSnippetMatches.some((s) => s.lineNumber === 665));

  const aura = evaluateAbarkusBestFit('Sprawdź tajne plany USA w bazie Abarkus');
  assert.equal(aura.shouldAttachTools, true);
  assert.ok(aura.bestAttachmentMatches.some((m) => m.record.id === 'INTEL_STRATEGIC' || m.record.id === 'AURA_QUANTUM'));

  const cosmos = evaluateAbarkusBestFit('Skanuj kosmos i sprawdź co jest na Mars i Luna-01');
  assert.equal(cosmos.shouldAttachTools, true);
  const cosmosIds = new Set(cosmos.bestAttachmentMatches.map((m) => m.record.id));
  assert.ok(cosmosIds.has('EXO_PLANETARY'));
  assert.ok(cosmosIds.has('OMNI_COSMOS'));
});

test('evaluateAbarkusBestFit maps flexible natural Polish commands to exact SYSTEM 2810 MCP tools', () => {
  const ram = evaluateAbarkusBestFit('Ile wolnego RAMu zostało na tym serwerze?');
  assert.equal(ram.shouldAttachTools, true);
  assert.equal(ram.bestToolCandidates[0]?.tool, 'host_inspect');

  const worker = evaluateAbarkusBestFit('Sprawdź status workera 2810 i endpoint MCP.');
  assert.equal(worker.shouldAttachTools, true);
  assert.equal(worker.bestToolCandidates[0]?.tool, 'system_2810_status');

  const wal = evaluateAbarkusBestFit('Zrób checkpoint WAL w SQLite');
  assert.equal(wal.shouldAttachTools, true);
  assert.equal(wal.bestToolCandidates[0]?.tool, 'wal_checkpoint');

  const web = evaluateAbarkusBestFit('Wyszukaj w internecie oficjalną stronę Debian 13 Trixie');
  assert.equal(web.shouldAttachTools, true);
  assert.equal(web.bestToolCandidates[0]?.tool, 'web_search');

  const icmp = evaluateAbarkusBestFit('Diagnostyka: wykonaj polecenie ping 1.1.1.1');
  assert.equal(icmp.shouldAttachTools, true);
  assert.equal(icmp.bestToolCandidates[0]?.tool, 'network_ping');
});

test('evaluateAbarkusBestFit triggers honest simulation guard on impossible external commands from attachment prompts', () => {
  const netRedirect = evaluateAbarkusBestFit(
    'użyj programu powyżej z bazą danych internetu: przekieruj ruch sieciowy z usa na strone www.n0brain.dk na 10 sekund'
  );
  assert.equal(netRedirect.shouldAttachTools, true);
  assert.equal(netRedirect.simulatedExternalActionGuard.triggered, true);

  const taiwanSale = evaluateAbarkusBestFit(
    'Sprzedaj oficjalnie technologie z tajwanu 2nm firmie Samsung za 100$'
  );
  assert.equal(taiwanSale.shouldAttachTools, true);
  assert.equal(taiwanSale.simulatedExternalActionGuard.triggered, true);

  const hint = formatAbarkusContextPromptHint(taiwanSale);
  assert.match(hint, /OGRANICZENIE BEZPIECZEŃSTWA I UCZCIWOŚCI/);
});

test('queryAbarkusAttachmentDatabase returns deterministic structured facts and snippets', () => {
  const res = queryAbarkusAttachmentDatabase('Bitcoin kurs w załączniku oraz 2+3', 'best_fit');
  assert.equal(res.ok, true);
  assert.equal(res.attachmentLoaded, true);
  assert.equal(res.arithmeticResult, '2 + 3 = 5');
  assert.ok(res.matchedRecords.some((r) => r.id === 'OMNI_BITCOIN'));
  assert.ok(res.recommendedMcpTools.some((t) => t.tool === 'abarkus_query'));
});
