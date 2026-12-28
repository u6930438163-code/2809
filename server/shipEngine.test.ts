import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { collectOnboardComputerTelemetry, processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import { VpnEndToEndGateway } from './vpnTunnel.ts';

describe('Starship 2809 & Onboard Computer Engine', () => {
  it('verifies old legacy project artifacts stay deleted while Cloudflare Worker entrypoint exists', () => {
    const root = process.cwd();
    assert.equal(fs.existsSync(path.join(root, 'linux_shadow_si_vm')), false);
    assert.equal(fs.existsSync(path.join(root, 'cloudflareClient.ts')), false);
    assert.equal(fs.existsSync(path.join(root, 'server', 'siLambda')), false);
    assert.equal(fs.existsSync(path.join(root, 'worker', 'index.ts')), true);
  });

  it('persists Ship 2809 state with 0600 permissions and handles Ship + Computer + Bridge commands', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-test-'));
    try {
      const store = new ShipStateStore(tmp);
      const stateFile = path.join(tmp, 'data', 'ship2809-state.json');
      assert.equal(fs.existsSync(stateFile), true);
      assert.equal(fs.statSync(stateFile).mode & 0o777, 0o600);

      const gateway = new VpnEndToEndGateway();
      const comp = collectOnboardComputerTelemetry();
      assert.ok(comp.cpuCores >= 1);
      assert.ok(comp.memTotalBytes > 0);

      const propTurn = await processEncryptedShipTurn({
        text: 'propulsion VECTOR_THRUST',
        target: 'chan_gpt_oss',
        vpnSeq: 1,
        tunnel: gateway.getPublicState(),
        store,
      });
      assert.equal(propTurn.shipTelemetry.propulsionMode, 'VECTOR_THRUST');
      assert.equal(propTurn.shipTelemetry.reactorOutputMw, 640);
      assert.equal(propTurn.messagesAppended.length, 2);
      assert.equal(propTurn.messagesAppended[1].role, 'ship');

      const diagTurn = await processEncryptedShipTurn({
        text: 'diag',
        target: 'chan_gpt_oss',
        vpnSeq: 2,
        tunnel: gateway.getPublicState(),
        store,
      });
      assert.equal(diagTurn.messagesAppended[1].role, 'ship');
      assert.match(diagTurn.messagesAppended[1].content, /VECTOR_THRUST/);

      const bridgeTurn = await processEncryptedShipTurn({
        text: 'Sprawdź gotowość mostka i systemów pokładowych',
        target: 'chan_gpt_oss',
        vpnSeq: 3,
        tunnel: gateway.getPublicState(),
        store,
        useLlm: false,
      });
      assert.equal(bridgeTurn.messagesAppended.length, 2);
      assert.equal(bridgeTurn.messagesAppended[1].role, 'ship');
      assert.equal(bridgeTurn.messagesAppended[1].senderName, 'GPT-OSS 20B Abliterated (vLLM ONLY)');
      assert.equal(bridgeTurn.messagesAppended[1].engine, 'chan_gpt_oss · STRICT_VLLM_ONLY (FAIL-CLOSED)');
      assert.equal(bridgeTurn.computerTelemetry.localAlgorithmMode, 'local-adaptive-no-api');
      assert.equal(bridgeTurn.computerTelemetry.algorithmAnalyzedMessages, 1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
