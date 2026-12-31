import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parseRelayObservation, isLocalWallpaperHeader } from './commandCenterStatus';

test('Command Center only reports relay online after valid configured running recent heartbeat',()=>{
  const now=Date.parse('2026-01-01T10:00:00Z');
  const base={agentOnline:true,configured:true,enabled:true,running:true,lastHeartbeatAt:'2026-01-01T09:59:50Z'};
  assert.equal(parseRelayObservation(base,now)?.online,true);
  for(const update of [{configured:false},{enabled:false},{running:false},{agentOnline:false},{lastHeartbeatAt:'2026-01-01T09:58:00Z'},{lastHeartbeatAt:'invalid'},{lastHeartbeatAt:'2026-01-01T10:01:00Z'}])assert.equal(parseRelayObservation({...base,...update},now)?.online,false);
  assert.equal(parseRelayObservation({ok:true},now),null);
  assert.equal(parseRelayObservation({...base,lastErrorCode:'<untrusted text>'},now)?.lastErrorCode,null);
});
test('Local wallpaper validates actual known PNG/JPEG/WebP headers, rejects SVG and spoofed types',()=>{
  const png=new Uint8Array([137,80,78,71,13,10,26,10]);
  const jpeg=new Uint8Array([255,216,255]);
  const webp=new TextEncoder().encode('RIFF0000WEBP');
  assert.equal(isLocalWallpaperHeader('image/png',png),true);
  assert.equal(isLocalWallpaperHeader('image/jpeg',jpeg),true);
  assert.equal(isLocalWallpaperHeader('image/webp',webp),true);
  assert.equal(isLocalWallpaperHeader('image/png',jpeg),false);
  assert.equal(isLocalWallpaperHeader('image/svg+xml',new TextEncoder().encode('<svg>')),false);
});
