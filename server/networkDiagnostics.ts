import { execFile } from 'node:child_process';
import { isIPv4 } from 'node:net';
import { hostname } from 'node:os';
import { promisify } from 'node:util';
import type { ExecutionDetail } from '../src/lib/types';

const runFile = promisify(execFile);

// A single explicit, read-only ICMP probe. No arbitrary shell, DNS lookups, ranges,
// background jobs, or private/reserved destinations from the text connector.
export function isPublicIPv4(ip: string): boolean {
  if (!isIPv4(ip)) return false;
  const [a,b,c] = ip.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 192 && b === 0) || (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113));
}

export function parsePingRequest(message: string): { target: string | null } | null {
  const text = message.trim();
  if (!/\bping\b/i.test(text) || !/^(?:ping\b|(?:proszę\s+|prosze\s+)?(?:pu[śs][ćc]|wykonaj|uruchom|zrób|zrob|sprawd[źz]|przetestuj)(?=\s|:))/i.test(text)) return null;
  if (/[;&|\x60$<>\r\n]/.test(text)) return {target:null};
  const addresses = text.match(/(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w]|\.\d)/g) || [];
  if (addresses.length !== 1 || /\d\/\d/.test(text) || !isPublicIPv4(addresses[0])) return {target:null};
  return {target:addresses[0]};
}

type Runner = (bin:string,args:string[])=>Promise<{stdout:string;stderr:string}>;
const defaultRunner: Runner = (bin,args)=>runFile(bin,args,{
  timeout: 5000, maxBuffer: 8*1024, encoding:'utf8',
  env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'}, shell:false,
});
let lastProbe = 0;
let running = false;
export async function executePublicPing(target:string|null, runner:Runner=defaultRunner):Promise<{content:string;detail:ExecutionDetail}> {
  const start=Date.now();
  const hostId='local-sandbox ('+hostname()+')';
  const command=target && isPublicIPv4(target) ? 'ping -n -4 -c 1 -W 2 '+target : 'ping (odrzucony cel)';
  const result=(exitCode:number, output:string, label:string)=>({
    content: 'Diagnostyka ICMP: '+label+'\nHost: '+hostId+'\nPolecenie: '+command+'\nKod: '+exitCode+'\n'+output,
    detail:{tool:'network_ping',command,hostId,exitCode,durationMs:Date.now()-start,output}
  });
  if (!target || !isPublicIPv4(target)) return result(126,'Podaj jeden publiczny adres IPv4; zakresy, adresy prywatne i dodatkowe polecenia są niedozwolone.','ODRZUCONE (polityka)');
  if (runner===defaultRunner && (running || start-lastProbe<5000)) return result(75,'Odczekaj 5 sekund przed następnym testem.','OGRANICZENIE CZĘSTOTLIWOŚCI');
  if (runner===defaultRunner) {running=true;lastProbe=start;}
  try {
    const {stdout,stderr}=await runner('ping',['-n','-4','-c','1','-W','2',target]);
    return result(0,[stdout,stderr].filter(Boolean).join('\n').slice(0,8000),'PROCES ZAKOŃCZONY KODEM 0');
  } catch(e) {
    const err=e as {code?:number|string;killed?:boolean;stdout?:string;stderr?:string};
    const output=[err.stdout,err.stderr].filter(Boolean).join('\n').slice(0,8000);
    if(err.code==='ENOENT') return result(127,'Brak programu ping na tym hoście. Nie wykonano pomiaru ICMP.','NIEDOSTĘPNE');
    if(err.killed) return result(124,output||'Przekroczono limit czasu procesu.','TIMEOUT');
    if(typeof err.code==='number') return result(err.code,output||'Proces zakończył się błędem bez dodatkowych danych.','BŁĄD PROCESU');
    return result(125,output||'Nie udało się uruchomić procesu: '+(err.code||'UNKNOWN'),'NIE URUCHOMIONO');
  } finally {if(runner===defaultRunner) running=false;}
}

export function publicWebUrl(raw:string):string|null {
  try {
    const u=new URL(raw);
    const host=u.hostname.toLowerCase();
    // Public URL Context is hosted by Gemini; never send credentials, query
    // secrets, local names, IP literals, or private/tunnel hosts.
    if(u.protocol!=='https:' || u.username || u.password || u.port || u.search ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(host) || isIPv4(host) ||
      /\.(?:local|localhost|internal|test|invalid|onion|lan|home)$/.test(host) ||
      /(?:ngrok|pinggy|trycloudflare|loca\.lt)/i.test(host)) return null;
    u.hash='';
    return u.href;
  } catch {return null;}
}

export function parseWebRead(message:string):{urls:string[];kind:'page'|'encyclopedia';query?:string}|null {
  const text=message.trim();
  if(!/^(?:proszę\s+|prosze\s+)?(?:odczytaj|otw[oó]rz|pobierz|przeanalizuj|sprawd[źz]|wyszukaj|poszukaj|znajd[źz])(?=\s|:)/i.test(text)) return null;
  const raw=text.match(/https?:\/\/[^\s<>"']+/gi)||[];
  if(raw.length) {
    const urls=raw.map(x=>publicWebUrl(x.replace(/[),.;]+$/,''))).filter((x):x is string=>x!==null);
    return {urls:urls.length===raw.length && urls.length<=3 ? [...new Set(urls)] : [],kind:'page'};
  }
  const search=text.match(/^(?:proszę\s+|prosze\s+)?(?:wyszukaj|poszukaj|znajd[źz])\s+(?:w\s+(?:internecie|sieci)|online)\s+(.+)$/i);
  if(!search) return null;
  const query=search[1].slice(0,180).trim();
  if(!query || /(?:token|has[łl]o|api.?key|password|secret|@|https?:)/i.test(query)) return {urls:[],kind:'encyclopedia'};
  const u=new URL('https://pl.wikipedia.org/w/api.php');
  u.search=new URLSearchParams({action:'query',list:'search',srsearch:query,srlimit:'5',format:'json'}).toString();
  return {urls:[u.href],kind:'encyclopedia',query};
}
