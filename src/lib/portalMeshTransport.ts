import { lookup } from 'node:dns/promises';
import { request, type RequestOptions } from 'node:https';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { TLSSocket } from 'node:tls';

// Deliberately IPv4-only. Refuse all special-use IPv4, IPv6 and literal addresses rather than
// trust DNS shape or proxy settings. Each HTTPS request connects to a validated, pinned address.
export function publicIpv4(address:string):boolean {
  if(isIP(address)!==4)return false;
  const [a,b,c]=address.split('.').map(Number);
  return !(a===0||a===10||a===127||a>=224||a===100&&b>=64&&b<=127||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===0||b===168||b===88&&c===99)||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}
export function validatePortalEndpoint(url:URL):boolean {
  return url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&(!url.port||url.port==='443')&&!isIP(url.hostname)&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(url.hostname)&&!/(?:^|\.)(?:localhost|local|internal|onion|test|invalid)$/i.test(url.hostname);
}
export async function resolvePortalIpv4(hostname:string,resolver:typeof lookup=lookup){
  const addresses=await resolver(hostname,{family:4,all:true,verbatim:true});
  if(!addresses.length||addresses.length>16||addresses.some(a=>a.family!==4||!publicIpv4(a.address)))throw Error('UNSAFE_DNS');
  return addresses[0]!.address;
}
export type TlsObservation={status:number;elapsedMs:number;tlsVersion:'TLSv1.3';certificateSha256:string};
function allowedRpc(body:string):boolean {
  try {const x=JSON.parse(body);if(x.jsonrpc!=='2.0'||typeof x.method!=='string')return false;
    if(['initialize','notifications/initialized','tools/list'].includes(x.method))return true;
    return x.method==='tools/call'&&x.params?.name==='host_inspect'&&x.params.arguments&&Object.keys(x.params.arguments).length===0;
  }catch{return false;}
}
/** Dedicated no-redirect, no-proxy HTTPS transport for one exact authorized report endpoint. */
export function createPortalReportTransport(endpoint:URL,kind:'Mitek_1'|'ebon_hawk_28',token:string,observations:TlsObservation[]):typeof fetch {
  if(!validatePortalEndpoint(endpoint)||token.length<32||token.length>512)throw Error('UNSAFE_ENDPOINT');
  return (async(input:RequestInfo|URL,init?:RequestInit)=>{
    const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
    if(url.href!==endpoint.href)throw Error('UNAUTHORIZED_ENDPOINT');
    const method=init?.method||'GET',body=typeof init?.body==='string'?init.body:'';
    if(kind==='Mitek_1'?(method!=='GET'||!!body):(method!=='POST'||body.length>8192||!allowedRpc(body)))throw Error('UNAUTHORIZED_METHOD');
    const supplied=new Headers(init?.headers);if(supplied.get('authorization')!=='Bearer '+token)throw Error('UNAUTHORIZED_CREDENTIAL');
    const headers:Record<string,string>={Authorization:'Bearer '+token,Accept:'application/json, text/event-stream','User-Agent':'BastillaPortalMesh/1'};
    for(const key of ['content-type','mcp-protocol-version','mcp-session-id']){const value=supplied.get(key);if(value&&value.length<=256)headers[key]=value;}
    if(body)headers['Content-Length']=String(Buffer.byteLength(body));
    const signal=AbortSignal.any([AbortSignal.timeout(6500),...(init?.signal?[init.signal]:[])]);
    const started=performance.now();
    // DNS timeout is also bounded even though the OS resolver itself cannot be cancelled.
    const ip=await new Promise<string>((resolve,reject)=>{
      const stop=()=>reject(Error('TIMEOUT'));signal.addEventListener('abort',stop,{once:true});
      if(signal.aborted){stop();return;}
      resolvePortalIpv4(url.hostname).then(resolve,reject).finally(()=>signal.removeEventListener('abort',stop));
    });
    if(signal.aborted)throw Error('TIMEOUT');
    return new Promise<Response>((resolve,reject)=>{
      // Address pinned, TLS SNI and certificate hostname validation retain original host.
      const options:RequestOptions={hostname:url.hostname,port:443,path:url.pathname,method,headers,servername:url.hostname,
        minVersion:'TLSv1.3',maxVersion:'TLSv1.3',rejectUnauthorized:true,agent:false,family:4,signal,
        lookup:(_hostname,options,callback)=>{if((options as any)?.all)(callback as any)(null,[{address:ip,family:4}]);else callback(null,ip,4);}};
      const req=request(options,res=>{
        const socket=res.socket as TLSSocket;const cert=socket.getPeerCertificate();
        if(!socket.authorized||socket.getProtocol()!=='TLSv1.3'||!cert?.raw){res.destroy();reject(Error('TLS_IDENTITY_UNVERIFIED'));return;}
        const status=res.statusCode||0;if(status<200||status>599||status>=300&&status<400){res.destroy();reject(Error('HTTP_STATUS_OR_REDIRECT'));return;}
        const parts:Buffer[]=[];let total=0;
        res.on('data',(chunk:Buffer)=>{total+=chunk.byteLength;if(total>65536){res.destroy(Error('RESPONSE_TOO_LARGE'));return;}parts.push(chunk);});
        res.on('error',reject);res.on('aborted',()=>reject(Error('RESPONSE_ABORTED')));
        res.on('end',()=>{
          const bytes=Buffer.concat(parts),outputHeaders=new Headers();
          for(const key of ['content-type','mcp-session-id']){const value=res.headers[key];if(typeof value==='string'&&value.length<=256)outputHeaders.set(key,value);}
          const observed={status,elapsedMs:performance.now()-started,tlsVersion:'TLSv1.3' as const,certificateSha256:createHash('sha256').update(cert.raw).digest('hex')};observations.push(observed);
          resolve(new Response(status===204||status===205?null:new Uint8Array(bytes),{status,headers:outputHeaders}));
        });
      });
      req.on('error',reject);req.end(body||undefined);
    });
  }) as typeof fetch;
}
