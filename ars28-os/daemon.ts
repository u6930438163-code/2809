import net from 'node:net';
import {Aacs} from './aacs';
const MAX_BYTES=34_000,engine=new Aacs();
function response(raw:string){
 try{const x=JSON.parse(raw);if(!x||Object.keys(x).length!==1||!Object.hasOwn(x,'question'))throw Error('INVALID_REQUEST');return engine.handle(x.question);}
 catch{return {ok:false,code:'INVALID_REQUEST',externalActions:false};}
}
const serialize=(x:unknown)=>JSON.stringify(x)+'\n';
if(process.argv[2]==='--stdio'){
 let size=0,buf='';
 process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{
  size+=Buffer.byteLength(chunk);if(size>MAX_BYTES){process.stdout.write(serialize({ok:false,code:'INPUT_LIMIT'}));process.exit(1);}buf+=chunk;
 });process.stdin.on('end',()=>process.stdout.write(serialize(response(buf))));
}else{
 let active=0;
 const server=net.createServer(socket=>{
  if(active>=16){socket.end(serialize({ok:false,code:'BUSY'}));return;}active++;
  let size=0,buf='',answered=false;
  socket.setTimeout(1500,()=>socket.destroy());
  socket.setEncoding('utf8');
  socket.on('error',()=>{});
  socket.on('close',()=>active--);
  socket.on('data',chunk=>{
   if(answered)return;
   size+=Buffer.byteLength(chunk);
   if(size>MAX_BYTES){answered=true;socket.end(serialize({ok:false,code:'INPUT_LIMIT'}));return;}
   buf+=chunk;
   const newline=buf.indexOf('\n');
   if(newline<0)return;answered=true;
   if(buf.slice(newline+1).trim()){socket.end(serialize({ok:false,code:'ONE_REQUEST_ONLY'}));return;}
   socket.end(serialize(response(buf.slice(0,newline))));
  });
 });
 server.on('error',err=>{console.error('ARS28 socket error:',(err as NodeJS.ErrnoException).code??'UNKNOWN');process.exitCode=1;});
 if(process.argv[2]==='--socket'&&process.argv[3])server.listen(process.argv[3]);
 else if(Number(process.env.LISTEN_PID)===process.pid&&process.env.LISTEN_FDS==='1')server.listen({fd:3});
 else {console.error('Requires systemd socket activation or explicit isolated test socket');process.exit(2);}
}
