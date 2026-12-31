// Compatibility port for the native MCP endpoint. No independent tools, no token generation,
// no operator credential forwarding. The authoritative MCP implementation is in server.ts.
import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const tokenRegex=/^[A-Za-z0-9._~+\/-]{32,512}={0,2}$/;
const hash=s=>createHash('sha256').update(s).digest();
const eq=(a,b)=>timingSafeEqual(hash(a),hash(b));
const validPort=p=>Number.isInteger(p)&&p>0&&p<=65535;
const send=(res,status,msg,headers={})=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(JSON.stringify(msg));};
export function createMcpServer({token,appPort=3000,env=process.env}={}) {
  if(!tokenRegex.test(token||'')||token.length>512||['SVL_OPERATOR_TOKEN','SVL_AI_ACCESS_TOKEN','SVL_MCP_TOKEN'].some(k=>env[k]&&eq(env[k],token)))throw Error('Set a distinct explicit MCP_AUTH_TOKEN of at least 32 characters.');
  if(!validPort(Number(appPort)))throw Error('Invalid SVL_APP_PORT.');
  let active=0;
  return createServer(async(req,res)=>{
    const host=req.headers.host||'';const matched=/^(localhost|127\.0\.0\.1)(?::([0-9]{1,5}))?$/i.exec(host);
    if(!matched||matched[2]&&Number(matched[2])!==req.socket.localPort||!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||req.headers.origin&&req.headers.origin!==`http://${host}`&&req.headers.origin!==`https://${host}`||req.headers['sec-fetch-site']==='cross-site')return send(res,403,{error:'Direct loopback required'});
    if(req.url!=='/mcp'&&req.url!=='/healthz')return send(res,404,{error:'Not found'});
    const provided=/^Bearer ([A-Za-z0-9._~+\/-]{32,512}={0,2})$/.exec(req.headers.authorization||'')?.[1];
    if(!provided||provided.length>512||!eq(provided,token))return send(res,401,{error:'Unauthorized'},{'WWW-Authenticate':'Bearer realm="Bastilla MCP"'});
    if(req.method!==(req.url==='/healthz'?'GET':'POST'))return send(res,405,{error:'Method not allowed'},{Allow:req.url==='/healthz'?'GET':'POST'});
    if(req.url==='/mcp'&&!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return send(res,415,{error:'Expected application/json'});
    if(active>=8)return send(res,429,{error:'Concurrency limit'});active++;
    try{
      let body;
      if(req.url==='/healthz')body=JSON.stringify({jsonrpc:'2.0',id:1,method:'ping'});
      else{let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>65536)return send(res,413,{error:'Request too large'});chunks.push(chunk);}body=Buffer.concat(chunks).toString('utf8');}
      const headers={Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:req.headers.accept||'application/json, text/event-stream'};
      if(typeof req.headers['mcp-protocol-version']==='string')headers['MCP-Protocol-Version']=req.headers['mcp-protocol-version'];
      const upstream=await fetch(`http://127.0.0.1:${Number(appPort)}/mcp`,{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(35000)});
      const reader=upstream.body?.getReader();let size=0;const parts=[];
      if(reader)try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>256*1024){await reader.cancel();return send(res,502,{error:'Native MCP response too large'});}parts.push(Buffer.from(value));}}finally{reader.releaseLock();}
      const result=Buffer.concat(parts);
      if(req.url==='/healthz'){
        let live=false;try{const rpc=JSON.parse(result.toString('utf8'));live=upstream.ok&&rpc.jsonrpc==='2.0'&&rpc.id===1&&!!rpc.result&&!rpc.error;}catch{}
        return send(res,live?200:503,{ok:live,service:'svl-mcp-bridge',nativeMcpReachable:live});
      }
      const contentType=upstream.headers.get('content-type');res.writeHead(upstream.status,{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(contentType?{'Content-Type':contentType}:{})});res.end(result);
    }catch{send(res,503,{error:'Native MCP unavailable'});}finally{active--;}
  });
}
export function startMcpBridge({token=process.env.MCP_AUTH_TOKEN,port=Number(process.env.MCP_PORT||3100),appPort=Number(process.env.SVL_APP_PORT||3000)}={}) {
  if(!validPort(port))throw Error('Invalid MCP_PORT.');
  const server=createMcpServer({token,appPort});
  server.listen(port,'127.0.0.1',()=>console.log('[MCP] Loopback compatibility bridge active. Native MCP is the only upstream.'));
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)startMcpBridge();
