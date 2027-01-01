import { Activity, ChevronRight, CircleDot, Cpu, GitBranch, ImageOff, ImagePlus, LayoutGrid, Link2, LogOut, Menu, MessageSquare, Monitor, Orbit, Palette, Plug, RefreshCw, Server, ShieldCheck, Terminal, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { GitHubAutoSyncStatus } from '../../server/githubAutoSync';
import type { VesselBridgeStatus } from '../../server/vesselBridge';
import type { InfrastructureProfile, Priorytet0Verification } from '../lib/types';
import { apiFetch } from '../lib/authClient';
import { isLocalWallpaperHeader, parseRelayObservation, type RelayObservation } from '../lib/commandCenterStatus';

export type CommandSection = 'chat' | 'ebon_hawk_28' | 'terminal' | 'ars360' | 'mcp' | 'verification';
const sections = [
  { id: 'chat', label: 'Rozmowa', detail: 'Bastilla Mitek', title: 'Mostek operacyjny', description: 'Rozmowa, narzędzia i dokumenty w jednym miejscu.', icon: MessageSquare },
  { id: 'ebon_hawk_28', label: 'Infrastruktura', detail: 'ebon_hawk_28', title: 'Infrastruktura systemu', description: 'Rzeczywista diagnostyka hosta, SSH i transportu MCP.', icon: Server },
  { id: 'terminal', label: 'Terminal i pulpit', detail: 'Linux · pliki · XFCE', title: 'Środowisko robocze', description: 'Terminal PTY, procesy, usługi, pliki i zdalny pulpit.', icon: Terminal },
  { id: 'ars360', label: 'ARS-360', detail: 'Analiza relacyjna', title: 'Laboratorium ARS-360', description: 'Silnik diagnostyczny i raporty oparte na pomiarach.', icon: Orbit },
  { id: 'mcp', label: 'Integracje', detail: 'MCP · GitHub', title: 'Centrum integracji', description: 'Konfiguracja usług, połączeń i synchronizacji repozytorium.', icon: Plug },
  { id: 'verification', label: 'Weryfikacja', detail: 'Dowody · stan systemu', title: 'Weryfikacja systemu', description: 'Sprawdź połączenia i wyniki testów akceptacyjnych.', icon: ShieldCheck },
] as const;

/** Original geometric emblem, drawn for this interface; not a game asset. */
export function BastillaGlyph({ className = '' }: { className?: string }) {
  return <svg className={className} viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <circle cx="32" cy="32" r="29" stroke="currentColor" strokeOpacity=".38" strokeWidth="1" />
    <circle cx="32" cy="32" r="23" stroke="currentColor" strokeOpacity=".65" strokeDasharray="2 4" />
    <path d="M32 6 46 20 57 32 46 44 32 58 18 44 7 32 18 20 32 6Z" stroke="currentColor" strokeOpacity=".35" />
    <path d="M32 11v17m0 8v17M11 32h17m8 0h17" stroke="currentColor" strokeLinecap="round" strokeOpacity=".8" />
    <path d="m32 18 4.5 9.5L46 32l-9.5 4.5L32 46l-4.5-9.5L18 32l9.5-4.5L32 18Z" stroke="currentColor" strokeWidth="1.6" />
    <circle cx="32" cy="32" r="3" fill="currentColor"/>
    <path d="M19 11 15 15m30-4 4 4M19 53l-4-4m30 4 4-4" stroke="currentColor" strokeWidth="1.5" />
  </svg>;
}

type Tone = 'good' | 'muted' | 'warn';
interface Observation { label: string; value: string; detail: string; tone: Tone; icon: typeof Cpu; section: CommandSection }
const time = (value?: string | null) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('pl-PL', { month:'2-digit', day:'2-digit', hour: '2-digit', minute: '2-digit' }) : 'brak pomiaru';

interface Props {
  section: CommandSection;
  onNavigate: (section: CommandSection) => void;
  onRefresh: () => void;
  onLogout: () => void;
  onClassic: () => void;
  loading: boolean;
  verification: Priorytet0Verification | null;
  infra: InfrastructureProfile | null;
  vesselBridge: VesselBridgeStatus | null;
  githubAutoSync: GitHubAutoSyncStatus | null;
  novncUrl: string | null;
  children: ReactNode;
}
export function CommandCenterShell({section,onNavigate,onRefresh,onLogout,onClassic,loading,verification,infra,vesselBridge,githubAutoSync,novncUrl,children}:Props){
  const [menuOpen,setMenuOpen]=useState(false);
  const [wallpaper,setWallpaper]=useState<string|null>(null);
  const [wallpaperError,setWallpaperError]=useState('');
  const wallpaperInput=useRef<HTMLInputElement>(null);
  const wallpaperRequest=useRef(0);
  useEffect(()=>()=>{wallpaperRequest.current++;},[]);
  useEffect(()=>()=>{if(wallpaper)URL.revokeObjectURL(wallpaper);},[wallpaper]);
  async function importWallpaper(file:File){
    const request=++wallpaperRequest.current;setWallpaperError('');
    if(file.size===0||file.size>5*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type)){
      setWallpaperError('Wybierz lokalny PNG, JPEG lub WebP do 5 MiB.');return;
    }
    try{
      const head=new Uint8Array(await file.slice(0,12).arrayBuffer());
      const valid=isLocalWallpaperHeader(file.type,head);
      if(!valid)throw Error('INVALID_WALLPAPER');
      if(request!==wallpaperRequest.current)return;
      setWallpaper(URL.createObjectURL(file));
    }catch{if(request===wallpaperRequest.current)setWallpaperError('Nie rozpoznano danych obrazu.');}
  }
  const [relay,setRelay]=useState<RelayObservation|null>(null);
  const [relayLoading,setRelayLoading]=useState(true);
  useEffect(()=>{
    const controller=new AbortController();let busy=false;
    async function refresh(){
      if(busy)return;busy=true;
      try{const response=await apiFetch('/api/relay/status?edge=0',{signal:controller.signal,cache:'no-store'});const parsed=response.ok?parseRelayObservation(await response.json()):null;if(!controller.signal.aborted)setRelay(parsed);}
      catch{if(!controller.signal.aborted)setRelay(null);}
      finally{busy=false;if(!controller.signal.aborted)setRelayLoading(false);}
    }
    void refresh();const timer=setInterval(refresh,30_000);
    return()=>{clearInterval(timer);controller.abort();};
  },[]);
  const choose=(next:CommandSection)=>{onNavigate(next);setMenuOpen(false);};
  const engineConnected=verification?.API_CONNECTION_STATUS==='CONNECTED'||verification?.API_CONNECTION_STATUS==='FALLBACK_CONNECTED';
  const recent=(value?:string|null)=>Boolean(value&&Date.now()>=Date.parse(value)&&Date.now()-Date.parse(value)<120_000);
  const recentEngine=recent(verification?.checkedAt);
  const observations:Observation[]=[
    {label:'Ostatni model',value:engineConnected && verification?.ACTUAL_MODEL_ID && verification.ACTUAL_MODEL_ID!=='none'?verification.ACTUAL_MODEL_ID:verification?'Brak potwierdzenia':'Brak odczytu',detail:engineConnected?`${verification?.ACTUAL_PROVIDER||'Dostawca niepodany'} · ${time(verification?.checkedAt)}`:verification?verification.API_CONNECTION_STATUS:'Weryfikacja API',tone:engineConnected&&recentEngine?'good':verification?'warn':'muted',icon:Cpu,section:'verification'},
    {label:'Most prywatny',value:relay?.online?'Połączony':relay?relay.configured?'Offline':'Nieskonfigurowany':relayLoading?'Sprawdzanie…':'Brak odczytu',detail:relay?`Ostatni kontakt ${time(relay.lastHeartbeatAt)}`:'Odczyt lokalnego agenta',tone:relay?.online?'good':relay?'warn':'muted',icon:Link2,section:'mcp'},
    {label:'Host',value:infra?[infra.osName,infra.osVersionId].filter(Boolean).join(' ')||'System niepodany':'Brak odczytu',detail:infra?`${infra.hostname} · ${time(infra.collectedAt)}`:'Profil infrastruktury',tone:infra?'good':'muted',icon:Server,section:'ebon_hawk_28'},
    {label:'GitHub',value:githubAutoSync?.lastStatus==='SYNCED'&&githubAutoSync.shaVerified?'Zsynchronizowano':githubAutoSync?.lastStatus==='SYNCED'?'SHA niepotwierdzone':githubAutoSync?.lastStatus||'Brak odczytu',detail:githubAutoSync?`${githubAutoSync.branch} · ${time(githubAutoSync.lastSyncedAt)}`:'Stan synchronizacji',tone:githubAutoSync?.lastStatus==='SYNCED'&&githubAutoSync.shaVerified?'good':githubAutoSync?'warn':'muted',icon:GitBranch,section:'mcp'},
    {label:'Pulpit',value:novncUrl?'Adres ustawiony':'Brak adresu',detail:novncUrl?'Dostęp niezweryfikowany':infra?.displaySession?`Odczyt sesji hosta: ${infra.displaySession}`:'XFCE / noVNC',tone:novncUrl?'warn':'muted',icon:Monitor,section:'terminal'},
  ];
  const active=sections.find(s=>s.id===section)??sections[0];
  return <div data-bastilla-theme="command" className="bastilla-command-shell">
    {wallpaper&&<div className="bastilla-local-wallpaper" aria-hidden="true" style={{backgroundImage:`url("${wallpaper}")`}}/>}
    <a href="#bastilla-workspace" className="bastilla-skip">Przejdź do treści</a>
    <header className="bastilla-topbar">
      <button className="bastilla-mobile-button bastilla-icon-button" type="button" aria-label={menuOpen?'Zamknij menu':'Otwórz menu'} aria-expanded={menuOpen} aria-controls="bastilla-navigation" onClick={()=>setMenuOpen(v=>!v)}>{menuOpen?<X size={21}/>:<Menu size={21}/>}</button>
      <button className="bastilla-brand" onClick={()=>choose('chat')} type="button" aria-label="Bastilla OS · powrót do mostka">
        <BastillaGlyph className="bastilla-brand-glyph"/>
        <span><strong>BASTILLA <span>OS</span></strong><small>SYSTEM 2810 · COMMAND CENTER</small></span>
      </button>
      <div className="bastilla-top-spacer" />
      <span className="bastilla-session-label"><ShieldCheck size={14}/> Sesja operatora</span>
      <button className="bastilla-icon-button bastilla-refresh" type="button" onClick={onRefresh} disabled={loading} aria-label="Odśwież stan" title="Odśwież stan"><RefreshCw size={17} className={loading?'animate-spin':''}/><span>Odśwież</span></button>
      <input type="file" ref={wallpaperInput} className="sr-only" tabIndex={-1} aria-label="Wybierz lokalne tło" accept="image/png,image/jpeg,image/webp" onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void importWallpaper(file);}}/>
      <button className="bastilla-icon-button" type="button" aria-label="Wczytaj lokalną tapetę" title="Wczytaj lokalną tapetę (tylko ta sesja)" onClick={()=>wallpaperInput.current?.click()}><ImagePlus size={17}/></button>
      {wallpaper&&<button className="bastilla-icon-button" type="button" aria-label="Usuń lokalną tapetę" title="Usuń tapetę" onClick={()=>{wallpaperRequest.current++;setWallpaper(null);setWallpaperError('');}}><ImageOff size={17}/></button>}
      <button className="bastilla-icon-button" type="button" aria-label="Przełącz na styl klasyczny" title="Przełącz na styl klasyczny" onClick={onClassic}><Palette size={17}/></button>
      <button className="bastilla-icon-button bastilla-logout" type="button" aria-label="Wyloguj operatora" title="Wyloguj" onClick={onLogout}><LogOut size={17}/></button>
    </header>
    <div className="bastilla-command-grid">
      <aside className={`bastilla-sidebar ${menuOpen?'bastilla-sidebar-open':''}`} id="bastilla-navigation">
        <p className="bastilla-sidebar-eyebrow"><LayoutGrid size={14}/> OBSZARY ROBOCZE</p>
        <nav aria-label="Nawigacja główna" className="bastilla-nav">
          {sections.map(item=>{const selected=section===item.id;return <button key={item.id} type="button" className="bastilla-nav-button" aria-current={selected?'page':undefined} onClick={()=>choose(item.id)}><item.icon aria-hidden="true" size={19}/><span><strong>{item.label}</strong><small>{item.detail}</small></span><ChevronRight aria-hidden="true" size={15} className="bastilla-nav-chevron"/></button>;})}
        </nav>
        <div className="bastilla-sidebar-bottom">
          <BastillaGlyph className="bastilla-sidebar-emblem"/>
          <p>POŁĄCZENIE ZEWNĘTRZNE</p>
          <div className="bastilla-sidebar-observation"><CircleDot size={13} className={vesselBridge?.mcp?.connected&&recent(vesselBridge.checkedAt)?'bastilla-good':''}/><span>MCP: {vesselBridge?.mcp?.connected?'połączony':vesselBridge?.mcp?'niepołączony':'brak odczytu'}</span></div>
          <div className="bastilla-sidebar-observation"><CircleDot size={13} className={vesselBridge?.ssh?.connected&&recent(vesselBridge.checkedAt)?'bastilla-good':''}/><span>SSH: {vesselBridge?.ssh?.connected?'połączony':vesselBridge?.ssh?'niepołączony':'brak odczytu'}</span></div>
          <small>{vesselBridge?.checkedAt?`Ostatni test ${time(vesselBridge.checkedAt)}`:'Połączenia wymagają weryfikacji'}</small>
        </div>
      </aside>
      <main id="bastilla-workspace" className="bastilla-main" tabIndex={-1}>
        {wallpaperError&&<p role="alert" className="bastilla-wallpaper-error">{wallpaperError}</p>}
        <div className="bastilla-hero">
          <div><p className="bastilla-eyebrow"><span/> KONSOLA OPERATORA <span className="bastilla-divider"/> {active.label.toUpperCase()}</p><h1>{active.title}</h1><p className="bastilla-description">{active.description}</p></div>
          <BastillaGlyph className="bastilla-hero-glyph"/>
        </div>
        <section className="bastilla-observations" aria-label="Aktualne odczyty integracji">
          {observations.map(o=><button type="button" key={o.label} className="bastilla-observation" onClick={()=>choose(o.section)}><span className="bastilla-observation-top"><o.icon aria-hidden="true" size={15}/><span>{o.label}</span><span className={`bastilla-indicator bastilla-indicator-${o.tone}`} /></span><strong title={o.value}>{o.value}</strong><small title={o.detail}>{o.detail}</small></button>)}
        </section>
        <div className="bastilla-workspace-content">{children}</div>
        <footer className="bastilla-footer"><Activity size={13}/> Dane pochodzą z odczytów backendu. Brak pomiaru nie oznacza aktywnego połączenia.</footer>
      </main>
    </div>
  </div>;
}
