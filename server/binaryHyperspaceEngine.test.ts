import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  BINARY_HYPERSPACE_SECTOR,
  verifyBinaryHyperspaceFrame,
} from '../src/core/binary-hyperspace.ts';
import {
  binaryHyperspaceRuntime,
  formatBinaryHyperspaceReportMarkdown,
} from './binaryHyperspaceEngine.ts';
import { shipDebianOs } from './debianOsEngine.ts';
import { mitekLlmService } from './mitekLlm.ts';
import { processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import { shipVmEncryption } from './vmEncryptionEngine.ts';

const tmpDirs: string[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  shipDebianOs.stopBackgroundAutopilot();
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
});

describe('binaryHyperspaceEngine', () => {
  it('bootstraps binary-hyperspace.service and Q12 orbitVector on startup', () => {
    const ws = makeTmpDir('bh-boot-');
    const store = new ShipStateStore(ws);

    const snap = binaryHyperspaceRuntime.bootstrapOnStartup(store);
    assert.equal(snap.sector, BINARY_HYPERSPACE_SECTOR);
    assert.equal(snap.dimensions, 12);
    assert.equal(snap.totalVertices, 4096);
    assert.equal(snap.parityResidualR, 0);
    assert.equal(snap.allParityClosed, true);
    assert.equal(snap.migratedSubsystemsCount, 8);
    assert.equal(snap.totalSubsystemsCount, 8);

    const deb = shipDebianOs.getState();
    assert.ok(
      deb.services.some((s) => s.unit === 'binary-hyperspace.service' && s.status === 'active'),
      'Expected binary-hyperspace.service to be active after bootstrap'
    );
    assert.match(store.getState().shipTelemetry.orbitVector, /BINARY-HYPERSPACE · BH-2810-Q12 · R=0/);
  });

  it('executes full project migration into Q12 binary hyperspace with honest vLLM probe', async () => {
    const ws = makeTmpDir('bh-migrate-');
    const store = new ShipStateStore(ws);
    const prevRev = binaryHyperspaceRuntime.getSnapshot().migrationRevision;

    const mockOfflineFetch: typeof fetch = async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:8100');
    };

    const res = await binaryHyperspaceRuntime.executeFullMigration({
      store,
      fetchImpl: mockOfflineFetch,
    });

    assert.equal(res.snapshot.migrationRevision, prevRev + 1);
    assert.equal(res.snapshot.status, 'BINARY_HYPERSPACE_ACTIVE');
    assert.equal(res.snapshot.parityResidualR, 0);
    assert.equal(res.snapshot.allParityClosed, true);
    assert.equal(res.liveVllmStatus, 'OFFLINE');
    assert.equal(mitekLlmService.getStatus().status, 'OFFLINE');
    assert.equal(shipVmEncryption.getState().profileId, 'QUANTUM_CASCADE_MAX');
    assert.match(store.getState().shipTelemetry.shipName, /Binarna Hiperprzestrzeń/);
    assert.ok(res.dbSyncRuns >= 1);

    const vertices = res.snapshot.subsystems.map((s) => s.vertexId);
    assert.equal(
      verifyBinaryHyperspaceFrame(res.snapshot.frame, vertices, res.snapshot.migrationRevision),
      true
    );

    const md = formatBinaryHyperspaceReportMarkdown(res.snapshot, res.liveVllmStatus);
    assert.match(md, /BH-2810-Q12/);
    assert.match(md, /```2809-ui/);
    assert.match(md, /OFFLINE/);
  });

  it('handles full Polish binary hyperspace migration chat command via shipComputer', async () => {
    const ws = makeTmpDir('bh-chat-');
    const store = new ShipStateStore(ws);

    const fakeTunnel = {
      tunnelId: 'test-tunnel-bh',
      status: 'connected' as const,
      transport: 'vpn-e2e' as const,
      cipher: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM' as const,
      onlyVpnAllowed: true as const,
      cleartextBlocked: true as const,
      clientVpnIp: '10.28.9.2',
      shipVpnIp: '10.28.9.1',
      computerVpnIp: '10.28.9.254',
      clientFingerprint: 'fp-client-test',
      peerFingerprint: 'fp-peer-test',
      txPackets: 1,
      rxPackets: 1,
      blockedAttempts: 0,
      establishedAt: new Date().toISOString(),
      lastPacketAt: new Date().toISOString(),
      externalWireGuard: { configured: false, endpoint: null, detectedHostInterfaces: [] },
    };

    const turn = await processEncryptedShipTurn({
      text: 'Przenieś cały system do binarnej hiperprzestrzeni i cały projekt zmigruj. Misja dla subagenta Chat gpt 20b oss',
      target: 'chan_gpt_oss',
      vpnSeq: 1,
      tunnel: fakeTunnel,
      store,
      useLlm: false,
    });

    assert.equal(turn.messagesAppended.length, 2);
    const reply = turn.messagesAppended[1].content;
    assert.match(reply, /Binarnej Hiperprzestrzeni/i);
    assert.match(reply, /BH-2810-Q12/);
    assert.match(reply, /```2809-ui/);
  });
});
