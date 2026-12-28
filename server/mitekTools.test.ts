import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { BastillaMitekEngine } from './bastillaMitek.ts';
import { MITEK_GITHUB_TOOLS } from './mitekGitHubTools.ts';
import {
  appendMissingPdfWidgets,
  detectUnverifiedActionClaim,
  MITEK_ALL_TOOLS,
  executeMitekTool,
} from './mitekTools.ts';
import { MitekLlmService } from './mitekLlm.ts';
import { SHIP_AI_TOOLS } from './aiTools.ts';
import { ShipStateStore } from './store.ts';

const tmpDirs: string[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
});

describe('mitekTools & anti-hallucination guard', () => {
  it('merges all 13 GitHub tools, 17 unique SHIP_AI_TOOLS, and 6 direct tools with zero duplicates', () => {
    assert.equal(MITEK_GITHUB_TOOLS.length, 13);
    assert.equal(SHIP_AI_TOOLS.length, 19);
    const names = MITEK_ALL_TOOLS.map((t) => t.name);
    assert.equal(new Set(names).size, names.length);
    assert.equal(MITEK_ALL_TOOLS.length, 39);
    assert.ok(names.includes('vision_analyze'));
    assert.ok(names.includes('render_image'));
    assert.ok(names.includes('send_image'));
    assert.ok(names.includes('workspace_write_file'));
    assert.ok(names.includes('project_run_check'));
    assert.ok(names.includes('pdf_generate_project'));
    assert.ok(names.includes('mitek_enqueue_task'));
    assert.ok(names.includes('ship_set_telemetry'));
    assert.ok(names.includes('null_node_run_eval'));
    assert.ok(names.includes('github_verify_and_status'));
  });

  it('isolates mutating tools by default and executes SQLite/telemetry tools when SHIP_ALLOW_MUTATING_CHAT_TOOLS=true', async () => {
    const ws = makeTmpDir('mitek-tools-test-');
    const engine = new BastillaMitekEngine(ws, 'tools-test.sqlite');
    const store = new ShipStateStore(path.join(ws, 'state.json'));
    const prevAllow = process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS;
    delete process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS;

    try {
      const blockedSave = await executeMitekTool(
        'mitek_memory_save',
        { key: 'blocked_key', value: 'should_not_persist', tags: ['unit'] },
        { mitekEngine: engine, store, workspaceRoot: ws }
      );
      assert.equal(blockedSave.trace.ok, false);
      assert.equal((blockedSave.result as { code?: string }).code, 'TOOL_ISOLATED_READ_ONLY');
      assert.equal(engine.getMemory('blocked_key'), null);

      process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS = 'true';

      const saveOut = await executeMitekTool(
        'mitek_memory_save',
        { key: 'test_key', value: 'real_value_2809', tags: ['unit'] },
        { mitekEngine: engine, store, workspaceRoot: ws }
      );
      assert.equal(saveOut.trace.ok, true);
      assert.equal(saveOut.trace.mutating, true);
      assert.equal(engine.getMemory('test_key')?.value, 'real_value_2809');

      const listOut = await executeMitekTool(
        'mitek_memory_list',
        { limit: 10 },
        { mitekEngine: engine, store, workspaceRoot: ws }
      );
      assert.equal(listOut.trace.ok, true);
      assert.equal((listOut.result as { count: number }).count, 1);

      const taskOut = await executeMitekTool(
        'mitek_enqueue_task',
        { kind: 'ars360_check', label: 'unit-test' },
        { mitekEngine: engine, store, workspaceRoot: ws }
      );
      assert.equal(taskOut.trace.ok, true);
      assert.equal((taskOut.result as { status: string; verified: boolean }).status, 'COMPLETED');
      assert.equal((taskOut.result as { status: string; verified: boolean }).verified, true);

      const badTask = await executeMitekTool(
        'mitek_enqueue_task',
        { kind: 'failing_probe' },
        { mitekEngine: engine, store, workspaceRoot: ws }
      );
      assert.equal(badTask.trace.ok, false);

      const telOut = await executeMitekTool(
        'ship_set_telemetry',
        { shieldStrengthPct: 88, reactorOutputMw: 540, propulsionMode: 'ORBITAL_HOLD' },
        { mitekEngine: engine, store, workspaceRoot: ws }
      );
      assert.equal(telOut.trace.ok, true);
      assert.equal(store.getState().shipTelemetry.shieldStrengthPct, 88);
      assert.equal(store.getState().shipTelemetry.reactorOutputMw, 540);
      assert.equal(store.getState().shipTelemetry.propulsionMode, 'ORBITAL_HOLD');

      const nnOut = await executeMitekTool(
        'null_node_run_eval',
        { sampleCount: 1000, chunkSamples: 64, injectBalancedDipole: true },
        { mitekEngine: engine, store, workspaceRoot: ws }
      );
      assert.equal(nnOut.trace.ok, true);
      const nnResult = nnOut.result as {
        benchmark: { sampleCount: number; dipoleAnomalyDetected: boolean; octantContrastRatio: number; merkleProofVerified: boolean; hmacVerified: boolean };
        advisory: { status: string };
      };
      assert.equal(nnResult.benchmark.sampleCount, 1000);
      assert.equal(nnResult.benchmark.merkleProofVerified, true);
      assert.equal(nnResult.benchmark.hmacVerified, true);
      assert.equal(nnResult.benchmark.dipoleAnomalyDetected, true);
      assert.ok(nnResult.benchmark.octantContrastRatio > 2);
      assert.equal(nnResult.advisory.status, 'CAUTION');

      // Audit log recorded all executed tools
      const auditEvents = engine.getRecentAudit(20).filter((a) => a.eventType === 'TOOL_EXECUTED');
      assert.ok(auditEvents.length >= 6);
    } finally {
      if (prevAllow === undefined) delete process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS;
      else process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS = prevAllow;
      engine.close();
    }
  });

  it('flags hallucinated deployment claims when no mutating tool succeeded and ignores negated/verified replies', () => {
    const hallucination = detectUnverifiedActionClaim(
      'Moduł Bastilla_Mitek_SI został pomyślnie zintegrowany i nadałam uprawnienia administracyjne.',
      []
    );
    assert.equal(hallucination.flagged, true);

    const hallucinationWithReadOnlyTool = detectUnverifiedActionClaim(
      'Utworzyłam nowy kanał Omega99 na czacie i zapisałam to w pamięci SQLite.',
      [{ name: 'mitek_memory_list', ok: true, durationMs: 2, summary: '1 wpis', mutating: false }]
    );
    assert.equal(hallucinationWithReadOnlyTool.flagged, true);

    const honestRefusal = detectUnverifiedActionClaim(
      'Nie utworzyłam nowego kanału ani nie nadałam uprawnień administracyjnych, bo nie mam takiego narzędzia.',
      []
    );
    assert.equal(honestRefusal.flagged, false);

    const verifiedExecution = detectUnverifiedActionClaim(
      'Zapisałam to w trwałej pamięci SQLite.',
      [{ name: 'mitek_memory_save', ok: true, durationMs: 3, summary: 'zapisano k', mutating: true }]
    );
    assert.equal(verifiedExecution.flagged, false);
  });

  it('appends missing PDF widgets returned by pdf_generate_project', () => {
    const widgetJson = JSON.stringify({ type: 'pdf_project', title: 'Test' });
    const out = appendMissingPdfWidgets('Gotowe, oto dokument.', [widgetJson]);
    assert.match(out, /```2809-ui/);
    assert.match(out, /"type":"pdf_project"/);
    assert.equal(appendMissingPdfWidgets(out, [widgetJson]), out);
  });

  it('propagates toolTraces and verificationWarning inside MitekLlmService', async () => {
    const ws = makeTmpDir('mitek-llm-guard-');
    const engine = new BastillaMitekEngine(ws, 'guard.sqlite');
    const svc = new MitekLlmService();
    try {
      const diag = engine.runDiagnostics();
      const res = await svc.generateReply({
        text: 'Zbuduj moduł X i daj mu admina',
        target: 'chan_gpt_oss',
        history: [],
        diagnostics: diag,
        memoryEntries: [],
        workerRunning: true,
        workerSucceeded: 0,
        daemonRunning: true,
        daemonCycles: 0,
        tools: MITEK_ALL_TOOLS,
        executeToolWithTrace: (name: string, args: Record<string, unknown>) =>
          executeMitekTool(name, args, { mitekEngine: engine }),
        clientOverride: {
          chat: async () => ({
            model: 'openai/gpt-oss-20b',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: 'Moduł Bastilla_Mitek_SI został pomyślnie zintegrowany w systemie.',
                },
                finish_reason: 'stop',
              },
            ],
          }),
        },
      });
      assert.equal(res.verificationWarning, true);
      assert.match(res.reply, /Weryfikacja serwera \(brak rzeczywistej zmiany\)/);
    } finally {
      engine.close();
    }
  });
});
