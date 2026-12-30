import { planSphere, type Point, type Sector, type Verdict } from './sphere';

type Dependencies = {
  maintain: () => void;
  sync: () => { enabled:boolean; running:boolean; tokenConfigured:boolean; lastStatus:string|null;
    shaVerified?:boolean; syncing?:boolean; conflicts?:unknown[] };
  relay: () => {enabled:boolean;configured:boolean;running:boolean;online:boolean;lastErrorCode?:string|null};
  startSync: () => void;
  startRelay: () => void;
  observe?: () => Point[];
  journal?: (record: string) => void;
};

export function createBastillaBackground(deps:Dependencies, enabled=true) {
  let timer:ReturnType<typeof setInterval>|undefined;
  let cycles=0, lastMaintenance=0, paused=false, lastRun:string|null=null;
  let sync='WAITING',relay='WAITING',database='WAITING',journal='WAITING';
  let points:Point[]=[], plan:ReturnType<typeof planSphere>|null=null;
  let actions:string[]=[];
  const retries = new Map<string,{count:number;until:number}>();
  let signature='', lastSaved=0;
  function tick() {
    if (!timer) return;
    const now=Date.now();
    const seen:Point[]=[];
    const add=(id:Sector,verdict:Verdict,detail:string,restart=false)=>seen.push({id,verdict,detail,restart});
    try {
      if (deps.observe) seen.push(...deps.observe());
    } catch { /* Missing measurements stay HOLD below. */ }
    for (const id of ['operator','storage','mesh','model','memory'] as const) {
      if (!seen.some(p=>p.id===id)) add(id,'HOLD','Brak pomiaru');
    }
    if (!paused && seen.some(p=>p.id==='storage' && p.verdict==='KNOWN') && (!lastMaintenance || now-lastMaintenance>=900_000)) {
      try { deps.maintain(); lastMaintenance=now; database='OK'; }
      catch {database='ERROR';}
    }
    add('database',database==='OK'?'KNOWN':'HOLD',database);
    try {
      const s=deps.sync();
      const conflict=s.lastStatus==='CONFLICT_DIVERGED'||Boolean(s.conflicts?.length)||
        (s.lastStatus==='SYNCED' && s.shaVerified===false && !s.syncing);
      sync=!s.enabled?'DISABLED':conflict?'CONFLICT':!s.tokenConfigured?'UNCONFIGURED':
        s.syncing?'SYNCING':!s.running?'STOPPED':s.lastStatus||'WAITING';
      add('sync',!s.enabled?'EXCLUDED':conflict?'CONFLICT':sync==='SYNCED' && s.shaVerified?'KNOWN':'HOLD',
        sync,sync==='STOPPED' && s.lastStatus!=='BRANCH_PROTECTED' && s.lastStatus!=='RATE_LIMITED');
      if (s.running) retries.delete('sync');
    } catch {sync='ERROR';add('sync','HOLD',sync);}
    try {
      const s=deps.relay();
      const conflict=Boolean(!s.running && s.online)||s.lastErrorCode==='RELAY_TOKEN_SCOPE_COLLISION';
      relay=!s.enabled?'DISABLED':conflict?'CONFLICT':!s.configured?'UNCONFIGURED':s.online?'ONLINE':s.running?'OFFLINE':'STOPPED';
      add('relay',!s.enabled?'EXCLUDED':conflict?'CONFLICT':relay==='ONLINE'?'KNOWN':'HOLD',
        s.lastErrorCode && /^RELAY_[A-Z0-9_]{1,48}$/.test(s.lastErrorCode) ? s.lastErrorCode : relay,relay==='STOPPED');
      if (s.running) retries.delete('relay');
    } catch {relay='ERROR';add('relay','HOLD',relay);}
    points=seen;
    plan=planSphere(points,paused);
    cycles++; lastRun=new Date(now).toISOString(); actions=[];
    const save=(phase:string)=>{
      if (!deps.journal) return true;
      try {
        deps.journal(JSON.stringify({at:lastRun,phase,points,plan,actions,paused}));
        journal='OK'; return true;
      } catch { journal='ERROR';return false; }
    };
    const actionable=plan.selected.filter(id=>now >= (retries.get(id)?.until||0));
    // Record intent before invoking either independent service. No shell or model output is executed.
    if (actionable.length && save('intent')) {
      for (const id of actionable) {
        const count=(retries.get(id)?.count||0)+1;
        retries.set(id,{count,until:now+60_000*Math.min(15,2**count)});
        try {
          if (id==='sync') {deps.startSync(); sync='RESTARTING';}
          else if (id==='relay') {deps.startRelay(); relay='RESTARTING';}
          actions.push(id+':REQUESTED');
        } catch {actions.push(id+':ERROR');}
      }
    }
    const next=JSON.stringify([points,actions,paused]);
    if ((next!==signature || now-lastSaved>=900_000 || journal==='ERROR') && save('observed')) {
      signature=next; lastSaved=now;
    }
  }
  return {
    start() {
      if (!enabled||timer) return;
      timer=setInterval(tick,60_000);timer.unref();tick();
    },
    stop(){if(timer) clearInterval(timer);timer=undefined;},
    setPaused(value:boolean){paused=value;tick();},
    status:()=>({enabled,running:Boolean(timer),cycles,lastRun,database,sync,relay,paused,journal,
      points,plan,actions, cooldowns:Object.fromEntries([...retries].map(([id,x])=>[id,new Date(x.until).toISOString()]))}),
  };
}
