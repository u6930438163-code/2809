import React,{useState} from 'react';
import { Button as SdkButton } from '@openai/apps-sdk-ui/components/Button';
import { Badge as SdkBadge } from '@openai/apps-sdk-ui/components/Badge';
import type { SvlUiItem } from '../lib/svlUi';

function Control({item,onDraft}:{item:SvlUiItem;onDraft:(value:string)=>void}){
  const [value,setValue]=useState<string|number|boolean>(item.value);
  const [selected,setSelected]=useState(0);
  const label=item.label||item.title||'Wybór';
  const draft=(choice?:string)=>onDraft([item.action||label,choice].filter(Boolean).join(' — '));
  const selectValue=(x:string)=>setValue(x);
  const stringValue=String(value??'');
  const button=(name:string,cb:()=>void)=><SdkButton key={name} type="button" color="secondary" variant="outline" pill={false} size="md" className="bastilla-sdk-action" onClick={cb}>{name}</SdkButton>;
  switch(item.type){
    case 'lightsaber':return <button type="button" aria-pressed={Boolean(value)} aria-label="Przełącz dekoracyjny motyw świetlny" onClick={()=>setValue(!value)} className="p-3 border rounded"><span style={{color:value?'#80E7A5':'#B9C3CF'}}>Meridian · {value?'włączony':'wyłączony'}</span></button>;
    case 'divider':return <hr className="border-slate-700"/>;
    case 'text':return <p>{item.description||stringValue||label}</p>;
    case 'code':return <pre className="whitespace-pre-wrap break-all">{stringValue||item.description}</pre>;
    case 'badge':return <SdkBadge color="secondary" variant="outline">{label}</SdkBadge>;
    case 'card':case 'alert':return <div className="border border-amber-900/60 p-3 rounded"><strong>{label}</strong><p>{item.description||stringValue}</p></div>;
    case 'button':return button(label,()=>draft());
    case 'button_group':return <div className="flex flex-wrap gap-2">{item.options.map((o,i)=><span key={i}>{button(o,()=>draft(o))}</span>)}</div>;
    case 'toggle':case 'checkbox':return <div className="flex gap-2 items-center"><label className="flex gap-2"><input type="checkbox" checked={Boolean(value)} onChange={e=>setValue(e.target.checked)}/>{label}</label>{button('Przygotuj',()=>draft(value?'Tak':'Nie'))}</div>;
    case 'radio':case 'select':return <div className="flex flex-wrap gap-2 items-center"><label>{label} <select className="bg-slate-900 rounded p-2" value={stringValue} onChange={e=>selectValue(e.target.value)}><option value="">Wybierz…</option>{item.options.map((o,i)=><option key={i} value={o}>{o}</option>)}</select></label>{button('Przygotuj',()=>draft(stringValue))}</div>;
    case 'slider':return <div className="flex flex-col gap-2"><label>{label}: {typeof value==='number'?value:item.min}<input className="w-full" type="range" min={item.min} max={item.max} step={item.step} value={typeof value==='number'?value:item.min} onChange={e=>setValue(Number(e.target.value))}/></label>{button('Przygotuj',()=>draft(String(typeof value==='number'?value:item.min)))}</div>;
    case 'text_input':case 'textarea':return <div className="flex flex-col gap-2"><label>{label}{item.type==='textarea'?<textarea className="w-full bg-slate-900 rounded p-2" maxLength={1000} value={stringValue} onChange={e=>setValue(e.target.value)}/>:<input className="w-full bg-slate-900 rounded p-2" maxLength={1000} value={stringValue} onChange={e=>setValue(e.target.value)}/>}</label>{button('Przygotuj',()=>draft(stringValue))}</div>;
    case 'accordion':return <details><summary>{label}</summary><p>{item.description||stringValue}</p></details>;
    case 'tabs':return <div><div className="flex flex-wrap gap-2">{item.options.map((o,i)=><span key={i}>{button(o,()=>setSelected(i))}</span>)}</div><p>{item.options[selected]||label} · {item.description}</p>{button('Przygotuj',()=>draft(item.options[selected]))}</div>;
    default:return null;
  }
}
export function SvlCommandUi({title,components,onDraft}:{title:string;components:SvlUiItem[];onDraft:(value:string)=>void}){
  return <section className="rounded border border-amber-800/60 bg-slate-900/60 p-3 space-y-3" aria-label="Interaktywne propozycje modelu"><header><SdkBadge color="secondary" variant="outline">PROPOZYCJE · NIE RAPORT</SdkBadge><p className="text-sm"> {title||'Panel poleceń'} </p><p className="text-xs text-slate-400">Przyciski przygotowują tekst do wysłania; nie wykonują operacji ani nie potwierdzają stanu hosta.</p></header>{components.map((item,i)=><Control key={i} item={item} onDraft={onDraft}/>)}</section>;
}
