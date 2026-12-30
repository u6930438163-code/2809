import { snippets } from '../lib/pdfBlocks';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {makePdf,templates,type Project} from '../lib/pdfProject';

const example = '## Cel projektu\nOpisz problem i oczekiwany wynik.\n\n## Plan prac\n| Etap | Rezultat |\n|---|---|\n| Analiza | Lista wymagań |\n| Testy | Raport z pomiarów |\n\n> Przykładowe dane do zastąpienia\n@bar Realizacja planu 75%';
const field='block w-full mt-1 p-2 text-sm text-slate-100 bg-slate-950 border border-slate-700 rounded focus:border-cyan-400';
export function PdfStudio({text}:{text?:string}) {
  const [open,setOpen]=useState(false);
  return <>
    <button type="button" className="text-xs text-cyan-300 border border-cyan-900 hover:bg-cyan-950 rounded px-3 py-2 my-1 mr-2" onClick={()=>setOpen(true)}>
      {text?'Utwórz PDF':'Studio PDF'}
    </button>
    {open && createPortal(<Editor source={text} close={()=>setOpen(false)}/>,document.body)}
  </>;
}
function Editor({source,close}:{source?:string;close:()=>void}) {
  const editor=useRef<HTMLTextAreaElement>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const [p,set]=useState<Project>(()=>{
    const title=source?.match(/^# (.{1,120})\r?\n/);
    return {title:title?.[1]||'Projekt SYSTEM 2810',author:'Bastilla Mitek',
      body:source?source.slice(title?.[0].length||0):example,theme:'Raport badawczy',
      paper:'A4',landscape:false,draft:false,cover:true,toc:true};
  });
  const [busy,working]=useState(false);
  const [error,warn]=useState('');
  const [url,link]=useState('');
  useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close()},[]);
  useEffect(()=>()=>{if(url) URL.revokeObjectURL(url)},[url]);
  function update(patch:Partial<Project>) {link('');warn('');set(prev=>({...prev,...patch}))}
  function insert(value:string) {
    const el=editor.current!;
    const start=el.selectionStart;
    const prefix=p.body.slice(0,start);
    const chunk=(prefix?'\n\n':'')+value+'\n';
    update({body:prefix+chunk+p.body.slice(el.selectionEnd)});
    requestAnimationFrame(()=>{
      el.focus();
      el.setSelectionRange(start+chunk.length-value.length-1,start+chunk.length-1);
    });
  }
  async function image(file:File) {
    working(true);
    try {
      if(!['image/png','image/jpeg'].includes(file.type)||file.size>8000000) throw Error();
      const bmp=await createImageBitmap(file);
      try {
        const scale=Math.min(1,1800/Math.max(bmp.width,bmp.height));
        const canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.round(bmp.width*scale));
        canvas.height=Math.max(1,Math.round(bmp.height*scale));
        const ctx=canvas.getContext('2d')!;
        ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(bmp,0,0,canvas.width,canvas.height);
        update({image:canvas.toDataURL('image/jpeg',.92)});
      } finally {bmp.close()}
    } catch {warn('Wybierz prawidłowy plik PNG lub JPEG do 8 MB.')}
    finally {working(false)}
  }
  async function build(){
    if(!p.title.trim()||!p.body.trim()) return warn('Wpisz tytuł i treść.');
    working(true);warn('');
    try {link(URL.createObjectURL(await makePdf(p)))}
    catch(e){warn(e instanceof Error && /^(PDF:|Tabela|Uzupełnij)/.test(e.message)?e.message:'Nie udało się utworzyć PDF. Sprawdź treść i dostępność biblioteki.')}
    finally {working(false)}
  }
  const name=p.title.replace(/[^\p{L}\p{N} _-]/gu,'').trim()||'Bastilla';
  return <dialog ref={dialog} onCancel={e=>{e.preventDefault();if(!busy)close()}}
    aria-label="Studio PDF" className="m-auto w-[94vw] max-w-3xl max-h-[92dvh] overflow-auto rounded-xl border border-slate-700 bg-[#0b111c] text-slate-200 p-4 backdrop:bg-black/80">
    <div className="flex items-center justify-between mb-4"><h2 className="font-bold text-lg">Studio PDF</h2>
      <button disabled={busy} onClick={close} className="text-sm text-cyan-300">Zamknij</button></div>
    <fieldset disabled={busy} className="grid gap-3 text-xs min-w-0">
      <label>Tytuł<input className={field} maxLength={140} value={p.title} onChange={e=>update({title:e.target.value})}/></label>
      <div className="grid grid-cols-2 gap-2">
        <label>Autor<input className={field} maxLength={100} value={p.author} onChange={e=>update({author:e.target.value})}/></label>
        <label>Szablon<select className={field} value={p.theme} onChange={e=>update({theme:e.target.value as Project['theme']})}>{Object.keys(templates).map(x=><option key={x}>{x}</option>)}</select></label>
      </div>
      <div className="flex gap-3 flex-wrap items-center">
        <select aria-label="Papier" className="bg-slate-900 p-2" value={p.paper} onChange={e=>update({paper:e.target.value as Project['paper']})}>{['A4','A5','LETTER'].map(x=><option key={x}>{x}</option>)}</select>
        {([['cover','Okładka'],['toc','Spis treści'],['landscape','Poziomo'],['draft','Znak wodny · wersja robocza']] as const).map(([k,label])=>
          <label key={k}><input type="checkbox" checked={p[k]} onChange={e=>update({[k]:e.target.checked})}/> {label}</label>)}
      </div>
      <label>Ilustracja na początku dokumentu · PNG lub JPEG do 8 MB
        <input type="file" accept="image/png,image/jpeg" className={field} onChange={e=>{const f=e.target.files?.[0];if(f)void image(f);e.target.value=''}}/>
      </label>
      {p.image && <button onClick={()=>update({image:undefined})}>Usuń ilustrację</button>}
      <div className="space-y-2">
        <p>Wstaw w miejscu kursora · zastąp przykładowe dane własnymi</p>
        <div className="flex flex-wrap gap-1">{Object.entries(snippets).map(([label,value])=>
          <button key={label} type="button" className="rounded border border-cyan-900 text-cyan-200 hover:bg-cyan-950 px-2 py-2" onClick={()=>insert(value)}>+ {label}</button>)}</div>
      </div>
      <label>Treść dokumentu<textarea ref={editor} className={field+' min-h-48'} value={p.body} onChange={e=>update({body:e.target.value})}/></label>
      <p className="text-slate-400 leading-5">Użyj # i ## dla nagłówków, tabel Markdown, list z myślnikami oraz --- w osobnym wierszu dla nowej strony. Wykres wpisz jako @bar Postęp 75%.</p>
      <div className="flex gap-3 items-center flex-wrap">
        <button className="bg-cyan-400 text-slate-950 px-4 py-3 rounded font-bold" onClick={build}>{busy?'Przetwarzanie…':'Generuj PDF'}</button>
        {url && <><a href={url} download={name+'.pdf'} className="underline text-cyan-300 p-2">Pobierz PDF</a>
          <a target="_blank" rel="noopener noreferrer" href={url} className="underline p-2">Podgląd</a></>}
      </div>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </fieldset>
  </dialog>
}
