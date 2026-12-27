import React from 'react';
import type { evaluateTriangle } from '../utils/ars-360-triangle';
type Status=ReturnType<typeof evaluateTriangle>;
export function Ars360TrianglePanel({status}:{status:Status|null}){
 const labels={capabilities:'Możliwości',performance:'Wydajność',correctness:'Poprawność'};
 return <section aria-label="ARS-360" className="rounded-lg border border-current/20 p-3 text-xs">
 <div className="font-semibold">ARS-360 · Globalna optymalizacja</div>
 {(['capabilities','performance','correctness'] as const).map(axis=>{
 const item=status?.axes.find(a=>a.axis===axis);
 const value=item?.percent;
 return <div key={axis} className="mt-2">
 <div className="flex justify-between"><span>{labels[axis]}</span><span>{value==null?'—':value.toFixed(2)} / 100%</span></div>
 <progress className="w-full" max={100} value={value??0} aria-label={labels[axis]}/>
 {item&&<span>{item.passed}/{item.total} potwierdzonych · {item.unknown} nieznanych</span>}
 </div>;
 })}
 <div className="mt-2">Wynik zakresu: {status?.globalPercent==null?'—':status.globalPercent.toFixed(2)+'%'}</div>
 <div>{status?.closed?'Zakres zamknięty':'Zakres otwarty'}</div>
 <button type="button" disabled className="mt-2 opacity-50">Optymalizuj do 100% (oczekuje na integrację)</button>
 </section>;
}
