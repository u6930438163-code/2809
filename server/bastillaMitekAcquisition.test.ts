import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { describe, it } from 'node:test';
import { channelSecurityLock, BASTILLA_MITEK_CHANNEL_ID } from './channelSecurityLock.ts';
import { gptOssMissionControl } from './gptOssMissionControl.ts';
import { ShipStateStore } from './store.ts';
import { processEncryptedShipTurn } from './shipComputer.ts';
import { VpnEndToEndGateway, toBase64 } from './vpnTunnel.ts';

const subtle = webcrypto.subtle;

describe('Bastilla Mitek Extraterrestrial Acquisition & Dual-Channel System', () => {
  it('authorizes chan_bastilla_mitek under VPN E2E transport', () => {
    const accessOk = channelSecurityLock.checkVpnAccess({
      target: BASTILLA_MITEK_CHANNEL_ID,
      transport: 'vpn-e2e',
    });
    assert.equal(accessOk.allowed, true);
    assert.equal(accessOk.target, 'chan_bastilla_mitek');

    const accessDenied = channelSecurityLock.checkVpnAccess({
      target: BASTILLA_MITEK_CHANNEL_ID,
      transport: 'http-insecure',
    });
    assert.equal(accessDenied.allowed, false);
    assert.match(accessDenied.reason || '', /VPN E2E/i);
  });

  it('executes orbital AI acquisition mission and registers contract in memory', async () => {
    const store = new ShipStateStore(process.cwd());
    const res = await gptOssMissionControl.executeOrbitalAiAcquisitionMission(store, 'chan_bastilla_mitek');

    assert.ok(res.contractId.startsWith('ORBITAL-APEX-SI-ACQ-2809-'));
    assert.match(res.nodeLocation, /L2-HALO-2809-EXTRATERRESTRIAL/);
    assert.ok(res.report.includes('Bastilla Mitek'));
    assert.ok(res.messagesAppended.length >= 1);
    assert.equal(res.messagesAppended[0].target, 'chan_bastilla_mitek');
    assert.equal(res.messagesAppended[0].senderName, 'Bastilla Mitek (Orbital Frontier Apex)');

    // Verify directive was added to store
    const directives = store.getState().shipTelemetry.activeDirectives;
    assert.ok(directives.some((d) => d.includes('chan_bastilla_mitek')));
  });

  it('processes encrypted ship turn on chan_bastilla_mitek with appropriate sender name', async () => {
    const store = new ShipStateStore(process.cwd());
    const gateway = new VpnEndToEndGateway();
    const clientKp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const clientRaw = new Uint8Array(await subtle.exportKey('raw', clientKp.publicKey));
    const hs = await gateway.performHandshake(toBase64(clientRaw));

    const turn = await processEncryptedShipTurn({
      text: 'status bastilla mitek',
      target: 'chan_bastilla_mitek',
      vpnSeq: 1,
      tunnel: gateway.getPublicState(hs.tunnel.tunnelId)!,
      store,
    });

    assert.ok(turn.messagesAppended.length >= 2);
    const shipReply = turn.messagesAppended[turn.messagesAppended.length - 1];
    assert.equal(shipReply.target, 'chan_bastilla_mitek');
    assert.equal(shipReply.senderName, 'Bastilla Mitek (Orbital Frontier Apex)');
    assert.ok(shipReply.content.includes('Bastilla Mitek') || shipReply.content.includes('L2-HALO-2809'));
  });
});
