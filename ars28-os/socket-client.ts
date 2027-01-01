import net from 'node:net';
/** Fixed owner-configured Unix socket, never a URL from chat text.
 * Socket unavailable -> caller falls back to local exact engine. */
export async function callArs28Socket(question:string):Promise<Record<string,unknown>|null>{
 const path=process.env.ARS28_SOCKET_PATH?.trim();
 if(!path||!path.startsWith('/')||path.length>100||!/^ars28\s+verify(?:\s|$)/i.test(question.trim()))return null;
 return new Promise(resolve=>{
  let done=false,size=0,data='';
  const c=net.createConnection({path});
  const stop=(r:Record<string,unknown>|null)=>{if(done)return;done=true;c.destroy();clearTimeout(timer);resolve(r);};
  const timer=setTimeout(()=>stop(null),1500);
  c.setEncoding('utf8');c.on('error',()=>stop(null));c.on('connect',()=>c.write(JSON.stringify({question})+'\n'));
  c.on('data',chunk=>{size+=Buffer.byteLength(chunk);if(size>256*1024){stop(null);return;}data+=chunk;});
  c.on('end',()=>{try{const x=JSON.parse(data);if(x&&typeof x==='object'&&typeof x.ok==='boolean')stop(x);else stop(null);}catch{stop(null);}});
 });
}
