import test from 'node:test';
import assert from 'node:assert/strict';
import {executePublicPing,isPublicIPv4,parsePingRequest,parseWebRead,publicWebUrl} from './networkDiagnostics';

test('single explicit public ping, rejects private, special ranges and shell syntax',()=>{
  assert.deepEqual(parsePingRequest('ping -c 1 -W 2 1.1.1.1'),{target:'1.1.1.1'});
  assert.deepEqual(parsePingRequest('Puść ping na 8.8.8.8'),{target:'8.8.8.8'});
  for(const ip of ['127.0.0.1','10.0.0.1','169.254.169.254','172.16.0.1','192.168.1.1','100.64.1.1','203.0.113.1','224.1.1.1','0.0.0.0','192.0.2.1','198.51.100.1','198.18.0.0','255.255.255.255'])
    assert.equal(isPublicIPv4(ip),false,ip);
  for(const msg of ['ping 1.1.1.1; whoami','ping 1.1.1.1/24','ping 1.1.1.1 8.8.8.8','ping 127.0.0.1','ping localhost']) assert.deepEqual(parsePingRequest(msg),{target:null});
  assert.equal(parsePingRequest('Czym jest ping 1.1.1.1?'),null);
});
test('ICMP process arguments are fixed and success, actual exit and missing binary are distinct',async()=>{
  const ok=await executePublicPing('1.1.1.1',async (bin,args)=>{
    assert.equal(bin,'ping'); assert.deepEqual(args,['-n','-4','-c','1','-W','2','1.1.1.1']);
    return {stdout:'actual fixture ping output',stderr:''};
  });
  assert.equal(ok.detail.exitCode,0);
  assert.match(ok.content,/actual fixture ping output/);
  const error=await executePublicPing('1.1.1.1',async()=>{throw {code:2,stderr:'Operation not permitted'}});
  assert.equal(error.detail.exitCode,2);assert.match(error.content,/Operation not permitted/);
  const missing=await executePublicPing('1.1.1.1',async()=>{throw {code:'ENOENT'}});
  assert.equal(missing.detail.exitCode,127);assert.match(missing.content,/Nie wykonano pomiaru/);
  const blocked=await executePublicPing('127.0.0.1',async()=>{throw Error('must never run')});
  assert.equal(blocked.detail.exitCode,126);
});
test('web URL policy and explicit scoped no-key index search',()=>{
  assert.equal(publicWebUrl('https://www.debian.org/releases/trixie/'),'https://www.debian.org/releases/trixie/');
  for(const url of ['http://example.org','https://127.0.0.1/','https://x.internal/','https://user:pass@example.org/','https://example.org/?token=hidden','https://test.trycloudflare.com/']) assert.equal(publicWebUrl(url),null,url);
  assert.deepEqual(parseWebRead('Odczytaj https://www.debian.org/releases/trixie/'),{urls:['https://www.debian.org/releases/trixie/'],kind:'page'});
  const search=parseWebRead('Wyszukaj w internecie Debian 13 Trixie');
  assert.equal(search?.kind,'encyclopedia');
  assert.equal(new URL(search!.urls[0]).searchParams.get('srsearch'),'Debian 13 Trixie');
  assert.deepEqual(parseWebRead('Wyszukaj w internecie mój token 123')?.urls,[]);
});
