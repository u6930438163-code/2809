import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { certificatePortalPoint, certificatePortalState, shortestMeasuredPath } from '../src/lib/portalMesh.ts';
import { publicIpv4, validatePortalEndpoint, resolvePortalIpv4, createPortalReportTransport } from '../src/lib/portalMeshTransport.ts';
const ids=['01'.repeat(32),'02'.repeat(32),'03'.repeat(32)];
test('original Portal Mesh binary certificate membership and state test vector, never fabricate K1 point',()=>{
 const p=certificatePortalPoint([ids[2],ids[0],ids[1]]);assert.equal(p,'250feb120c013835523339b8142e983289d1cba63dd20682064db8b5ceb2c619');
 assert.equal(certificatePortalPoint([ids[0]]),null);assert.equal(certificatePortalPoint([ids[0],ids[0]]),null);assert.equal(certificatePortalPoint(['notcert',ids[0]]),null);
 const counter=Buffer.alloc(8);counter.writeBigUInt64BE(7n);assert.equal(certificatePortalState(p,7n),createHash('sha256').update(Buffer.from('ARS360/state/1')).update(Buffer.from(p,'hex')).update(counter).digest('hex'));assert.equal(certificatePortalState(p,-1n),null);assert.equal(certificatePortalState(p,2n**64n),null);
});
test('bounded weighted path chooses verified authorized lower-cost fixture; scope and hop bound cannot be bypassed',()=>{
 const e=(from,to,roundTripMs,extra={})=>({from,to,roundTripMs,authorized:true,verified:true,scope:'remote-report',...extra});
 const edges=[e('a','d',9),e('a','b',2),e('b','d',3),e('a','c',1,{authorized:false}),e('c','d',1),e('a','d',0),e('a','d',.1,{verified:false}),e('a','d',.2,{scope:'local-read'})];
 assert.deepEqual(shortestMeasuredPath(edges,'a','d',4),{path:['a','b','d'],roundTripMs:5,hops:2});assert.deepEqual(shortestMeasuredPath(edges,'a','d',1),{path:['a','d'],roundTripMs:9,hops:1});
 assert.equal(shortestMeasuredPath([e('a','d',1,{verified:false})],'a','d'),null);assert.equal(shortestMeasuredPath(edges,'a','absent'),null);assert.equal(shortestMeasuredPath(edges,'a','d',5),null);
});
test('transport refuses non-public/unsafe endpoints and pins only a completely public IPv4 DNS answer',async()=>{
 for(const a of ['0.0.0.0','10.1.2.3','127.0.0.1','169.254.169.254','172.31.0.1','192.168.1.2','100.64.0.1','192.0.2.4','192.88.99.1','198.18.0.1','198.51.100.4','203.0.113.4','224.0.0.1','::1','::ffff:127.0.0.1'])assert.equal(publicIpv4(a),false,a);
 assert.equal(publicIpv4('1.1.1.1'),true);assert.equal(publicIpv4('8.8.8.8'),true);
 for(const url of ['http://example.com/mcp','https://user:pass@example.com/mcp','https://127.0.0.1/mcp','https://[::1]/mcp','https://example.com:8443/mcp','https://foo.internal/mcp','https://example.com/mcp?token=x','https://example.com/mcp#x'])assert.equal(validatePortalEndpoint(new URL(url)),false,url);
 assert.equal(validatePortalEndpoint(new URL('https://example.com/mcp')),true);
 // Resolver fixtures only; no real DNS requests made.
 await assert.rejects(resolvePortalIpv4('example.com',async()=>[{address:'1.1.1.1',family:4},{address:'127.0.0.1',family:4}]),/UNSAFE_DNS/);
 assert.equal(await resolvePortalIpv4('example.com',async()=>[{address:'1.1.1.1',family:4},{address:'8.8.8.8',family:4}]),'1.1.1.1');
});
test('explicit transport rejects endpoint, method and credential mismatch before any DNS/network request',async()=>{
 const token='fixture-report-token-1234567890123456789012345';const endpoint=new URL('https://example.com/mcp');const observed=[];const transport=createPortalReportTransport(endpoint,'ebon_hawk_28',token,observed);
 const good={method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'host_inspect',arguments:{}}})};
 await assert.rejects(transport('https://other.example.com/mcp',good),/UNAUTHORIZED_ENDPOINT/);
 await assert.rejects(transport(endpoint,{...good,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'execute_shell',arguments:{}}})}),/UNAUTHORIZED_METHOD/);
 await assert.rejects(transport(endpoint,{...good,headers:{Authorization:'Bearer bad'}}),/UNAUTHORIZED_CREDENTIAL/);
 assert.deepEqual(observed,[]);
});

test('measurement fixtures: verified read-only report edge, failed route HOLD, no automatic retries and credential changes invalidate HOLD',async()=>{
 const {PortalMeshRuntime}=await import('../src/lib/portalMesh.ts');
 const env={MCP_NAMED_REPORTS_ENABLED:'true',MCP_PORTAL_MESH_PROBES_ENABLED:'true',MITEK_1_REPORT_TOKEN:'fixture-report-token-1234567890123456789012345'};
 const registry=new Map([['named_host_report',{name:'named_host_report',scope:'remote-report',available:true}]]);
 let calls=0;let succeed=false;const mesh=new PortalMeshRuntime(async()=>{calls++;return succeed?{evidence:[{source:'Mitek_1 authenticated /api/studio/status',ok:true,httpStatus:200}],tls:[{status:200,elapsedMs:1,tlsVersion:'TLSv1.3',certificateSha256:'01'.repeat(32)}]}:{evidence:[{source:'Mitek_1 authenticated /api/studio/status',ok:false,httpStatus:403}],tls:[{status:403,elapsedMs:2,tlsVersion:'TLSv1.3',certificateSha256:'01'.repeat(32)}]};});
 const probe={action:'probe_route',target:'Mitek_1',scope:'remote-report'};
 const first=await mesh.handle(registry,probe,env);assert.equal(first.ok,false);assert.equal(first.reason,'REMOTE_PATH_UNVERIFIED');assert.equal(first.retryAfterMs,2000);assert.equal(first.proof.probeAttempted,true);assert.equal(calls,1);
 const hold=await mesh.handle(registry,probe,env);assert.equal(hold.reason,'HOLD');assert.ok(hold.retryAfterMs>0);assert.equal(calls,1);
 const view=await mesh.handle(registry,{action:'topology'},env);assert.equal(view.candidates.find(x=>x.name==='Mitek_1').reason,'HOLD');assert.equal(calls,1);
 env.MITEK_1_REPORT_TOKEN='rotated-fixture-report-token-123456789012345';succeed=true;
 const good=await mesh.handle(registry,probe,env);assert.equal(good.ok,true);assert.equal(good.selection,'MEASURED_DIRECT_REPORT');assert.equal(good.executed,false);assert.equal(good.topology.certificateMembership,0);assert.equal(good.topology.observedServerCertificates,1);assert.equal(good.topology.certificatePortalPoint,null);assert.equal(good.physicalPathVerified,false);assert.equal(good.mutualTlsVerified,false);assert.equal(good.route.hops,1);assert.equal(calls,2);assert.ok(!JSON.stringify(good).includes(env.MITEK_1_REPORT_TOKEN));
});
