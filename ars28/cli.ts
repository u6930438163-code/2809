import {mapSphere} from './closure';
import {searchRelations} from './search';
import {readFile,lstat} from 'node:fs/promises';
import {apply,rollback,optimize,sphere,interpret,validateSpace} from './engine';
const [action,filename]=process.argv.slice(2);
if(!filename)throw Error('Usage: npm run ars28 -- inspect|apply|optimize|search|sphere|command|rollback input.json');
const stat=await lstat(filename);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>256*1024)throw Error('INPUT_LIMIT');
const x=JSON.parse(await readFile(filename,'utf8'));
let result:unknown;
switch(action){
 case 'inspect':result=sphere(x);break;
 case 'apply':result=apply(x.space,x.operations);break;
 case 'optimize':result=optimize(x.space,x.goal,x.candidates);break;
 case 'sphere':result=mapSphere(x.space,x.options);break;
 case 'search':result=searchRelations(x.space,x.goal,x.palette,x.options);break;
 case 'command':{const s=validateSpace(x.space);const p=interpret(x.command);result=p.status==='READY'?apply(s,p.operations):p;break;}
 case 'rollback':result=rollback(x.transaction,x.current);break;
 default:throw Error('UNKNOWN_ACTION');
}
console.log(JSON.stringify(result,null,2));
