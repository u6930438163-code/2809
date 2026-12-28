import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { executeShipAiTool, SHIP_AI_TOOLS } from './aiTools.ts';
import { BastillaAiStudioSubagent, scrubSecretsFromText, type WorkspaceMutationEvent } from './bastillaSubagent.ts';
import { ensureLocalVmEnvFiles, parseEnvContent } from './envLoader.ts';
import { detectUnverifiedActionClaim } from './mitekActionGuard.ts';
import { collectOnboardComputerTelemetry, processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import { VpnEndToEndGateway } from './vpnTunnel.ts';

test('Bastilla_OS AI Studio Subagent exposes 18 authorized tools and safe workspace search/write/patch/rollback', async () => {
  assert.equal(SHIP_AI_TOOLS.length, 19);
  const toolNames = new Set(SHIP_AI_TOOLS.map((t) => t.name));
  for (const requiredTool of [
    'workspace_list_files',
    'workspace_read_file',
    'workspace_search_code',
    'workspace_write_file',
    'workspace_patch_file',
    'workspace_rollback_change',
    'project_run_check',
    'ship2809_dispatch_command',
    'db_search_knowledge',
    'db_save_knowledge',
    'db_unified_status',
    'db_sync_all_stores',
    'internet_web_search',
    'internet_fetch_url',
  ]) {
    assert.ok(toolNames.has(requiredTool), `Missing tool: ${requiredTool}`);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-subagent-'));
  try {
    fs.writeFileSync(path.join(tmp, '.env'), 'GEMINI_API_KEY=secret_value_123456\n');
    fs.writeFileSync(path.join(tmp, 'metadata.json'), '{"name":"immutable"}\n');
    fs.writeFileSync(path.join(tmp, 'package.json'), '{"name":"bastilla-test-proj","scripts":{"test":"echo ok"}}\n');
    fs.mkdirSync(path.join(tmp, 'src'));
    fs.writeFileSync(path.join(tmp, 'src', 'orbiter.ts'), 'export const SHIP_COMMANDER = "Bastilla_OS";\n');

    const sub = new BastillaAiStudioSubagent(tmp);

    // 1. Search finds code in src/ but never scans .env
    const searchHit = sub.searchCode('Bastilla_OS');
    assert.equal(searchHit.ok, true);
    assert.equal(searchHit.matches.length, 1);
    assert.equal(searchHit.matches[0].file, 'src/orbiter.ts');
    assert.equal(searchHit.matches[0].line, 1);

    const searchSecret = sub.searchCode('secret_value_123456');
    assert.equal(searchSecret.ok, true);
    assert.equal(searchSecret.matches.length, 0);

    // 2. Write blocks sensitive/forbidden targets
    assert.equal(sub.writeFile('.env', 'HACK=1').ok, false);
    assert.equal(sub.writeFile('metadata.json', '{}').ok, false);
    assert.equal(sub.writeFile('../escape.ts', 'x').ok, false);
    assert.equal(sub.writeFile('src/malware.exe', 'MZ').ok, false);

    // 3. Write creates new safe file and captures rollback snapshot
    const created = sub.writeFile('src/newModule.ts', 'export const VERSION = 1;\n');
    assert.equal(created.ok, true);
    assert.equal(created.existedBefore, false);
    assert.ok(created.changeId);
    assert.equal(fs.readFileSync(path.join(tmp, 'src', 'newModule.ts'), 'utf8'), 'export const VERSION = 1;\n');

    // 4. Patch updates existing file cleanly and rolls back accurately
    const patched = sub.patchFile('src/newModule.ts', 'VERSION = 1', 'VERSION = 2');
    assert.equal(patched.ok, true);
    assert.equal(patched.replacements, 1);
    assert.ok(patched.changeId);
    assert.equal(fs.readFileSync(path.join(tmp, 'src', 'newModule.ts'), 'utf8'), 'export const VERSION = 2;\n');

    const rbPatch = sub.rollbackChange(patched.changeId);
    assert.equal(rbPatch.ok, true);
    assert.equal(rbPatch.action, 'restored');
    assert.equal(fs.readFileSync(path.join(tmp, 'src', 'newModule.ts'), 'utf8'), 'export const VERSION = 1;\n');

    // 5. Rolling back creation deletes the newly created file
    const rbCreate = sub.rollbackChange(created.changeId);
    assert.equal(rbCreate.ok, true);
    assert.equal(rbCreate.action, 'deleted');
    assert.equal(fs.existsSync(path.join(tmp, 'src', 'newModule.ts')), false);

    // 6. Status check works without shell injection and rejects unknown checks via tool dispatcher
    const statusCheck = await sub.runProjectCheck('status');
    assert.equal(statusCheck.ok, true);
    assert.match(statusCheck.output, /bastilla-test-proj/);

    const badCheck = (await executeShipAiTool('project_run_check', { check: 'rm -rf /' }, { workspaceRoot: tmp })) as {
      ok: boolean;
    };
    assert.equal(badCheck.ok, false);

    // 7. Secret scrubbing strips env secrets
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'AIzaTestSecretKey987654321';
    try {
      const scrubbed = scrubSecretsFromText('Error with key AIzaTestSecretKey987654321 leaked');
      assert.equal(scrubbed.includes('AIzaTestSecretKey987654321'), false);
      assert.ok(scrubbed.includes('[REDACTED]'));
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }

    // 8. Telemetry tracks processed commands & snapshots
    const tel = sub.getTelemetry();
    assert.equal(tel.connected, true);
    assert.equal(tel.agentId, 'BASTILLA-OS-AISTUDIO-SUBAGENT');
    assert.ok(tel.commandsProcessed >= 6);
    assert.ok(tel.recentExecutions.length > 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Bastilla_OS Subagent live chat commands & Ship 2809 tool dispatch work end-to-end over VPN', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-subagent-chat-'));
  try {
    const store = new ShipStateStore(tmp);
    const gateway = new VpnEndToEndGateway();

    const comp = collectOnboardComputerTelemetry(store);
    assert.equal(comp.subagentState?.connected, true);
    assert.equal(comp.subagentState?.agentId, 'BASTILLA-OS-AISTUDIO-SUBAGENT');
    assert.equal(comp.subagentState?.toolsCount, 19);

    // 1. Deterministic subagent status command
    const statusTurn = await processEncryptedShipTurn({
      text: 'subagent status',
      target: 'chan_gpt_oss',
      vpnSeq: 1,
      tunnel: gateway.getPublicState(),
      store,
    });
    assert.equal(statusTurn.messagesAppended.length, 2);
    assert.equal(statusTurn.messagesAppended[1].senderName, 'Bastilla Mitek · GPT-OSS 20B');
    assert.match(statusTurn.messagesAppended[1].content, /Subagent Bastilla_OS/);
    assert.match(statusTurn.messagesAppended[1].content, /```2809-ui/);

    // 2. Deterministic subagent code search command
    const searchTurn = await processEncryptedShipTurn({
      text: 'subagent szukaj BastillaAiStudioSubagent',
      target: 'chan_gpt_oss',
      vpnSeq: 2,
      tunnel: gateway.getPublicState(),
      store,
    });
    assert.match(searchTurn.messagesAppended[1].content, /bastillaSubagent\.ts/);

    // 3. Ship 2809 direct command tool execution (explicit opt-in for mutating tool)
    const prevAllowMutating = process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS;
    process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS = 'true';
    try {
      const shipDispatch = (await executeShipAiTool('ship2809_dispatch_command', { action: 'omega_drill' })) as {
        ok: boolean;
        drill: { status: string; state: string };
        recovery: { status: string; state: string };
      };
      assert.equal(shipDispatch.ok, true);
      assert.equal(shipDispatch.drill.status, 'OMEGA_OVERRIDE_ENGAGED');
      assert.equal(shipDispatch.recovery.status, 'SYSTEM_STABLE_NOMINAL');
    } finally {
      if (prevAllowMutating === undefined) delete process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS;
      else process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS = prevAllowMutating;
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('UI mutation sync events, persistent data/.vault-key recovery, UI claim guard, and synchronizuj system command', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-sync-'));
  const prevVaultKey = process.env.SHIP_2809_VAULT_KEY;
  const prevVaultEpoch = process.env.SHIP_2809_VAULT_EPOCH;
  try {
    fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'server'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'src', 'theme.css'), 'body { color: #fff; }\n');

    // 1. Subagent emits ui_sync mutation events and increments uiRevision only for frontend files
    const sub = new BastillaAiStudioSubagent(tmp);
    const events: WorkspaceMutationEvent[] = [];
    const unsub = sub.onFileMutated((evt) => events.push(evt));

    const p1 = sub.patchFile('src/theme.css', '#fff', '#22d3ee');
    assert.equal(p1.ok, true);
    assert.equal(events.length, 1);
    assert.equal(events[0].isUiFile, true);
    assert.equal(events[0].revision, 1);
    assert.equal(sub.getUiSyncState().lastChangedPath, 'src/theme.css');

    const w2 = sub.writeFile('server/note.ts', 'export const x = 1;\n');
    assert.equal(w2.ok, true);
    assert.equal(events.length, 2);
    assert.equal(events[1].isUiFile, false);
    assert.equal(sub.getUiSyncState().revision, 1);

    const rb = sub.rollbackChange(p1.changeId!);
    assert.equal(rb.ok, true);
    assert.equal(events.length, 3);
    assert.equal(events[2].action, 'rollback');
    assert.equal(sub.getUiSyncState().revision, 2);
    unsub();

    // 2. Persistent data/.vault-key recovers SHIP_2809_VAULT_KEY even when .env is deleted
    delete process.env.SHIP_2809_VAULT_KEY;
    delete process.env.SHIP_2809_VAULT_EPOCH;
    const firstBoot = ensureLocalVmEnvFiles(tmp);
    const firstKey = parseEnvContent(fs.readFileSync(firstBoot.envPath, 'utf8')).SHIP_2809_VAULT_KEY;
    assert.ok(firstKey && firstKey.length >= 16);
    assert.equal(fs.existsSync(path.join(tmp, 'data', '.vault-key')), true);

    fs.unlinkSync(firstBoot.envPath);
    delete process.env.SHIP_2809_VAULT_KEY;
    const secondBoot = ensureLocalVmEnvFiles(tmp);
    const recoveredKey = parseEnvContent(fs.readFileSync(secondBoot.envPath, 'utf8')).SHIP_2809_VAULT_KEY;
    assert.equal(recoveredKey, firstKey, 'SHIP_2809_VAULT_KEY must survive .env loss via data/.vault-key');

    // 3. Unverified UI deployment claim is flagged when no mutating tool ran
    const uiClaim = detectUnverifiedActionClaim('Wdrożyłem nowy wygląd interfejsu w aplikacji.', []);
    assert.equal(uiClaim.flagged, true);

    // 4. Deterministic "synchronizuj system" command syncs all stores and reports workspace state
    const store = new ShipStateStore(tmp);
    const gateway = new VpnEndToEndGateway();
    const syncTurn = await processEncryptedShipTurn({
      text: 'synchronizuj system',
      target: 'chan_gpt_oss',
      vpnSeq: 1,
      tunnel: gateway.getPublicState(),
      store,
      useLlm: false,
    });
    assert.equal(syncTurn.messagesAppended.length, 2);
    assert.match(syncTurn.messagesAppended[1].content, /Synchronizacja systemu Bastilla_OS Orbital Core zakończona/);
    assert.match(syncTurn.messagesAppended[1].content, /ZSYNCHRONIZOWANE/);
    assert.match(syncTurn.messagesAppended[1].content, /rewizja UI/);
  } finally {
    if (prevVaultKey === undefined) delete process.env.SHIP_2809_VAULT_KEY;
    else process.env.SHIP_2809_VAULT_KEY = prevVaultKey;
    if (prevVaultEpoch === undefined) delete process.env.SHIP_2809_VAULT_EPOCH;
    else process.env.SHIP_2809_VAULT_EPOCH = prevVaultEpoch;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

