import { analyzePlusText } from '../lib/plusTextAnalysis';
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/authClient';

type Tool = 'vision'|'documents'|'memory'|'tasks'|'devops'|'gmail'|'codex'|'status'|'files'|'distribution';
const tabs: Array<[Tool,string]> = [['vision','Real Vision'],['files','Analiza plików'],['documents','Dokumenty'],['memory','Pamięć'],['tasks','Automatyzacja'],['devops','GitHub / CVE'],['gmail','Gmail'],['codex','Codex'],['status','Status'],['distribution','Debian 13']];
const input = 'w-full rounded bg-[#0B0F17] border border-slate-700 px-3 py-2 text-sm text-slate-100';
const button = 'rounded border border-cyan-800 text-cyan-200 hover:bg-cyan-950 px-3 py-2 text-xs disabled:opacity-50';
function fileBase64(file: File): Promise<string> {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(Error('Nie udało się odczytać obrazu.'));
    reader.onload=()=>typeof reader.result==='string'&&reader.result.includes(',')?resolve(reader.result.split(',')[1]):reject(Error('Nieprawidłowy obraz.'));
    reader.readAsDataURL(file);
  });
}
function localDateTimeValue() {
  const d=new Date(Date.now()+60*60*1000);
  return new Date(d.getTime()-d.getTimezoneOffset()*60_000).toISOString().slice(0,16);
}
export function PlusToolsPanel({lastReply='',onUseText}:{lastReply?:string;onUseText:(text:string)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [tool,setTool]=useState<Tool>('status');
  const [busy,setBusy]=useState(false);
  const [out,setOut]=useState('');
  const [title,setTitle]=useState('Raport Bastilla Mitek');
  const [body,setBody]=useState('');
  const [format,setFormat]=useState('pdf');
  const [query,setQuery]=useState('');
  const [file,setFile]=useState<File|null>(null);
  const [textFile,setTextFile]=useState<File|null>(null);
  const [prompt,setPrompt]=useState('Opisz obraz, odczytaj tekst i wskaż niepewne elementy.');
  const [date,setDate]=useState(localDateTimeValue);
  const [kind,setKind]=useState<'reminder'|'memory_review'>('reminder');
  const [artifacts,setArtifacts]=useState<Array<{id:string;filename:string}>>([]);
  const [download,setDownload]=useState<{url:string;name:string}|null>(null);
  useEffect(()=>()=>{if(download) URL.revokeObjectURL(download.url)},[download]);
  function select(next:Tool){setTool(next);setOut('');setDownload(null);}
  async function run(fn:()=>Promise<unknown>){if(busy)return;setBusy(true);setOut('');try{const result=await fn();if(result!==undefined)setOut(typeof result==='string'?result:JSON.stringify(result,null,2));}catch(e){setOut(e instanceof Error?e.message:'Operacja nie powiodła się.');}finally{setBusy(false);}}
  async function request(url:string,payload?:unknown) {
    const r=await apiFetch('/api/plus/'+url,payload===undefined?undefined:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const json=await r.json().catch(()=>({code:'BACKEND_UNAVAILABLE'}));
    if(!r.ok||json.ok===false) throw Error(json.message||json.code||'Błąd backendu');
    return json;
  }
  async function analyze() {
    if(!file)throw Error('Wybierz obraz PNG, JPEG lub WebP.');
    if(file.size>2*1024*1024)throw Error('Maksymalny rozmiar obrazu to 2 MiB.');
    const result=await request('vision',{mimeType:file.type,imageBase64:await fileBase64(file),prompt});
    return 'Gemini · '+result.model+'\n\n'+result.text;
  }
  async function makeDocument(){
    const r=await apiFetch('/api/plus/document',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({format,title,body})});
    if(!r.ok)throw Error((await r.json().catch(()=>({code:'DOCUMENT_FAILED'}))).code||'Nie udało się wygenerować pliku.');
    const disposition=r.headers.get('Content-Disposition')||'';
    const name=disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    setDownload({url:URL.createObjectURL(await r.blob()),name:name?decodeURIComponent(name):'raport.'+format});
    return 'Dokument gotowy · SHA-256: '+(r.headers.get('X-Content-SHA256')||'brak');
  }
  function speak(){if(!('speechSynthesis' in window)){setOut('Brak syntezy mowy w tej przeglądarce.');return;}const utterance=new SpeechSynthesisUtterance(lastReply.slice(0,12000));utterance.lang='pl-PL';window.speechSynthesis.cancel();window.speechSynthesis.speak(utterance);}
  return <>
    <button type="button" className={button} onClick={()=>dialog.current?.showModal()}>Narzędzia SI+</button>
    <dialog ref={dialog} onCancel={e=>{if(busy)e.preventDefault()}} aria-label="Narzędzia SYSTEM 2810" className="m-auto w-[94vw] max-w-3xl max-h-[92dvh] overflow-auto rounded-xl border border-slate-700 bg-[#0b111c] text-slate-200 p-4 backdrop:bg-black/80">
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold text-base text-cyan-200">SYSTEM 2810 · Narzędzia SI+</h2><button className={button} disabled={busy} onClick={()=>dialog.current?.close()}>Zamknij</button></div>
      <div className="flex flex-wrap gap-2 my-3">{tabs.map(([id,label])=><button type="button" className={button+(tool===id?' bg-cyan-950':'')} disabled={busy} onClick={()=>select(id)} key={id}>{label}</button>)}</div>
      <fieldset disabled={busy} className="space-y-3">
        {tool==='vision'&&<>
          <p className="text-xs text-slate-400">Wybrany obraz i polecenie trafią do Google Gemini 3.5 Flash Lite. Analiza nie generuje nowych zdjęć.</p>
          <input type="file" accept="image/png,image/jpeg,image/webp" className={input} onChange={e=>setFile(e.target.files?.[0]||null)} />
          <textarea className={input} aria-label="Pytanie o obraz" value={prompt} maxLength={2000} onChange={e=>setPrompt(e.target.value)}/>
          <button className={button} onClick={()=>void run(analyze)}>Analizuj obraz</button>
        </>}
        {tool==='files'&&<>
          <p className="text-xs text-slate-400">Lokalna analiza TXT, Markdown, CSV i JSON do 256 KiB. Plik zostaje w przeglądarce do momentu świadomego wstawienia do czatu.</p>
          <input type="file" accept=".txt,.md,.csv,.json" className={input} onChange={e=>setTextFile(e.target.files?.[0]||null)}/>
          <button className={button} onClick={()=>void run(async()=>{if(!textFile||textFile.size>256*1024)throw Error('Wybierz prawidłowy plik do 256 KiB.');return analyzePlusText(textFile.name,await textFile.text());})}>Analizuj lokalnie</button>
        </>}
        {tool==='documents'&&<>
          <select aria-label="Format dokumentu" className={input} value={format} onChange={e=>setFormat(e.target.value)}>{['pdf','docx','xlsx','html','csv'].map(x=><option key={x}>{x}</option>)}</select>
          <input aria-label="Tytuł" className={input} maxLength={140} value={title} onChange={e=>setTitle(e.target.value)}/>
          <textarea aria-label="Treść dokumentu" className={input+' min-h-32'} maxLength={30000} value={body} onChange={e=>setBody(e.target.value)}/>
          <button className={button} onClick={()=>setBody(lastReply.slice(0,30000))}>Użyj ostatniej odpowiedzi</button>{' '}
          <button className={button} onClick={()=>void run(makeDocument)}>Generuj</button>
          <button className={button} onClick={()=>void run(async()=>{const r=await request('artifacts');setArtifacts(r.artifacts);return 'Dokumenty SI dostępne przez 30 minut: '+r.artifacts.length;})}>Pokaż dokumenty SI</button>
          {artifacts.map(a=><button type="button" className={button+' block'} key={a.id} onClick={()=>void run(async()=>{const r=await apiFetch('/api/plus/artifacts/'+encodeURIComponent(a.id));if(!r.ok)throw Error('Dokument wygasł.');setDownload({url:URL.createObjectURL(await r.blob()),name:a.filename});return 'Dokument gotowy do pobrania.';})}>{a.filename}</button>)}
          {download&&<a className="block text-cyan-300 underline" href={download.url} download={download.name}>Pobierz {download.name}</a>}
        </>}
        {tool==='memory'&&<>
          <p className="text-xs text-slate-400">Pamięć lokalna SQLite. Zapisuj tylko informacje przeznaczone dla SI; nie zapisuj sekretów.</p>
          <input aria-label="Tytuł notatki" className={input} maxLength={160} value={title} onChange={e=>setTitle(e.target.value)}/>
          <textarea aria-label="Treść notatki" className={input} maxLength={6000} value={body} onChange={e=>setBody(e.target.value)}/>
          <button className={button} onClick={()=>void run(()=>request('memory/save',{title,body,idempotencyKey:crypto.randomUUID()}))}>Zapisz notatkę</button>
          <input aria-label="Wyszukaj w pamięci" className={input} value={query} onChange={e=>setQuery(e.target.value)}/>
          <button className={button} onClick={()=>void run(()=>request('memory/search',{query,limit:10}))}>Szukaj</button>
        </>}
        {tool==='tasks'&&<>
          <p className="text-xs text-slate-400">Zadania lokalne działają podczas pracy backendu. Po restarcie odtwarzają kolejkę; nie wysyłają e-maili i nie wykonują poleceń powłoki.</p>
          <select aria-label="Typ zadania" className={input} value={kind} onChange={e=>setKind(e.target.value as typeof kind)}><option value="reminder">Przypomnienie lokalne</option><option value="memory_review">Przegląd pamięci</option></select>
          <input aria-label="Tytuł zadania" className={input} value={title} maxLength={160} onChange={e=>setTitle(e.target.value)}/>
          <textarea aria-label="Opis zadania" className={input} maxLength={2000} value={body} onChange={e=>setBody(e.target.value)}/>
          <input aria-label="Termin" type="datetime-local" className={input} value={date} onChange={e=>setDate(e.target.value)}/>
          <button className={button} onClick={()=>void run(()=>request('tasks/schedule',{title,body,kind,dueAt:new Date(date).toISOString(),idempotencyKey:crypto.randomUUID()}))}>Zaplanuj zadanie</button>{' '}
          <button className={button} onClick={()=>void run(()=>request('tasks'))}>Pokaż kolejkę</button>
        </>}
        {tool==='devops'&&<>
          <p className="text-xs text-slate-400">Odczyt repozytorium i CI/CD; audyt wersji pakietów według OSV. Bez automatycznego push lub wdrożenia.</p>
          <button className={button} onClick={()=>void run(()=>request('devops/status'))}>Repo i CI/CD</button>{' '}
          <button className={button} onClick={()=>void run(()=>request('devops/audit',{}))}>Audyt CVE</button>
        </>}
        {tool==='gmail'&&<>
          <p className="text-xs text-slate-400">Po autoryzacji OAuth: odczyt wyłącznie metadanych skrzynki właściciela. Bez wysyłania, kasowania i automatycznego przekazywania poczty do modelu.</p>
          <button className={button} onClick={()=>void run(async()=>{const r=await apiFetch('/api/plus/gmail/status');return r.json();})}>Sprawdź połączenie Gmail</button>{' '}
          <button className={button} onClick={()=>void run(()=>request('gmail/unread'))}>Nieprzeczytane (maks. 5)</button>
          <p className="text-xs text-slate-400">Jeśli test wykaże brak konfiguracji, włącz Gmail w Integrations AI Studio i wykonaj autoryzację Google. Przy własnym OAuth brakujące nazwy Secrets wyświetlane są bez wartości. Nie wpisuj loginów, haseł ani tokenów do czatu.</p>
        </>}
        {tool==='codex'&&<>
          <p className="text-xs text-slate-400">Oficjalne logowanie Codex na prywatnym hoście. Nie udostępniamy sesji ChatGPT przez publiczne API i nie włączamy billingu.</p>
          <button className={button} onClick={()=>void run(()=>request('codex/status'))}>Sprawdź autoryzację lokalną</button>
          <a className="block text-cyan-300 underline" href="https://learn.chatgpt.com/docs/auth" target="_blank" rel="noreferrer">Instrukcja logowania Codex</a>
        </>}
        {tool==='distribution'&&<>
          <p className="text-xs text-slate-400">Rzeczywisty odczyt bieżącego hosta, pakietu Bastilla OS i usługi systemd. Nie potwierdza zdalnej maszyny, instalacji ISO ani dostępu root.</p>
          <button className={button} onClick={()=>void run(async()=>{const r=await apiFetch('/api/distribution/status');if(!r.ok)throw Error('Odczyt hosta niedostępny');return r.json();})}>Sprawdź system i usługę autonomiczną</button>
        </>}
        {tool==='status'&&<>
          <button className={button} onClick={()=>void run(()=>request('status'))}>Status narzędzi</button>{' '}
          <button className={button} disabled={!lastReply} onClick={speak}>Przeczytaj odpowiedź na głos</button>{' '}
          <button className={button} onClick={()=>{if('speechSynthesis' in window)window.speechSynthesis.cancel()}}>Zatrzymaj głos</button>
          <p className="text-xs text-slate-400">Płatne API OpenAI, natywne usługi ChatGPT i generowanie zdjęć nie są automatycznie aktywowane przez Plus.</p>
        </>}
      </fieldset>
      {busy&&<p role="status" className="text-sm text-cyan-300 mt-3">Przetwarzanie…</p>}
      {out&&<><pre className="text-xs whitespace-pre-wrap break-words max-h-80 overflow-y-auto p-3 mt-4 bg-slate-950 rounded border border-slate-800">{out}</pre>{(tool==='vision'||tool==='memory'||tool==='devops'||tool==='files')&&<button className={button} onClick={()=>{onUseText(out.slice(0,16000));dialog.current?.close()}}>Wstaw do pola czatu</button>}</>}
    </dialog>
  </>;
}
