import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/authClient';
import type { createBastillaBackground } from '../../server/bastillaBackground';
import type { Sector, Verdict } from '../../server/sphere';

export type Snapshot = ReturnType<ReturnType<typeof createBastillaBackground>['status']>;
const name:Record<Sector,string> = { operator:'Operator',storage:'Dysk',memory:'RAM',database:'SQLite',mesh:'ASDNS',model:'Model SI',relay:'Most MCP',sync:'GitHub' };
const color:Record<Verdict,string> = {KNOWN:'#5eead4',HOLD:'#fbbf24',EXCLUDED:'#94a3b8',CONFLICT:'#fb7185'};
const label:Record<Verdict,string> = {KNOWN:'Potwierdzone',HOLD:'Do sprawdzenia',EXCLUDED:'Wyłączone',CONFLICT:'Konflikt'};
const clock=(iso:string)=>new Date(iso).toLocaleTimeString('pl-PL');
type Event = {seq:number;at:string;phase:string;actions:string[];plan:{roots:Sector[]}};
export function SpherePanel({state,update}:{state:Snapshot;update:(s:Snapshot)=>void}) {
  const [selected,select]=useState<Sector>('relay');
  const [history,setHistory]=useState<Event[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    const c=new AbortController();
    apiFetch('/api/subagent/sphere/history',{signal:c.signal}).then(async r=>{
      if(!r.ok) throw Error();
      const list=await r.json(); if(!c.signal.aborted) setHistory(list);
    }).catch(()=>{if(!c.signal.aborted)setError('Nie udało się odczytać historii.')});
    return ()=>c.abort();
  },[state.lastRun,state.paused]);
  async function toggle(){
    setBusy(true);setError('');
    try {
      const r=await apiFetch('/api/subagent/sphere/pause',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({paused:!state.paused})});
      if(!r.ok) throw Error();
      update(await r.json());
    } catch {setError('Zmiana trybu nie została potwierdzona.');}
    finally {setBusy(false);}
  }
  const point=state.points.find(p=>p.id===selected);
  return <section className="bg-[#07141e] border-b border-cyan-800/60 p-4 text-xs text-slate-200 max-h-[48vh] overflow-y-auto shrink-0">
    <div className="flex flex-wrap justify-between items-center gap-2">
      <h3 className="font-mono tracking-widest text-cyan-200">ARS-360 · NULL NODE 0D</h3>
      <button type="button" disabled={busy||!state.running} onClick={toggle} className="rounded border border-cyan-700 px-3 py-1 hover:bg-cyan-950">{state.paused?'Wznów konserwację':'Wstrzymaj konserwację'}</button>
    </div>
    <p className="text-slate-400 mt-2">{state.lastRun?clock(state.lastRun):'Brak odczytu'} · Cykl {state.cycles} · WAL {state.journal} · {state.plan?.pruned.length??0} pominiętych w kroku zerowym</p>
    <div className="flex flex-wrap gap-3 items-center my-3">
      <svg viewBox="-100 -100 200 200" className="w-40 mx-auto" role="img" aria-label="Osiem obszarów pod nadzorem punktu 0D">
        <g fill="none" stroke="#164e63"><circle r="80"/><circle r="58"/><ellipse rx="80" ry="32"/><ellipse rx="32" ry="80"/></g>
        {state.points.map((p,i)=>{
          const a=Math.PI*i/4-Math.PI/2,x=80*Math.cos(a),y=80*Math.sin(a);
          return <g key={p.id} stroke={color[p.verdict]}><line x2={x} y2={y} opacity={selected===p.id?1:.35}/><circle cx={x} cy={y} r={selected===p.id?9:5} fill={color[p.verdict]}><title>{name[p.id]} · {p.verdict}</title></circle></g>;
        })}
        <circle r="20" fill="#083344" stroke="#67e8f9"/><text y="5" textAnchor="middle" fill="#cffafe" fontSize="16">0D</text>
      </svg>
      <div className="grid grid-cols-2 gap-1 flex-1 min-w-[205px]">
        {state.points.map(p=><button type="button" key={p.id} aria-pressed={selected===p.id} onClick={()=>select(p.id)} className={'text-left p-2 rounded '+(selected===p.id?'bg-cyan-950 ring-1 ring-cyan-600':'bg-slate-900')}>
          {name[p.id]}<span className="block text-[10px] font-mono" style={{color:color[p.verdict]}}>{p.verdict}</span>
        </button>)}
      </div>
    </div>
    {point && <p className="break-words">{name[selected]} · {label[point.verdict]} · {point.detail}</p>}
    <p className="mt-1 text-slate-300">Przyczyny wymagające uwagi · {state.plan?.roots.map(x=>name[x as Sector]).join(', ')||'brak'}</p>
    <p className="text-slate-400 mt-1">Pauza działa do wznowienia lub restartu serwera. Obserwacja i niezależne usługi pozostają aktywne.</p>
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    <details className="mt-3"><summary className="cursor-pointer text-cyan-200">Historia decyzji 0D</summary>
      {history.map(e=><div key={e.seq} className="border-t border-slate-800 py-1">{clock(e.at)} · {e.phase==='intent'?'Plan':e.actions.length?'Próba':'Pomiar'} · {e.actions.join(', ')||e.plan.roots.map(x=>name[x]).join(', ')||'bez blokad'}</div>)}
    </details>
  </section>;
}
