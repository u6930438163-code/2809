import type { Express, Request, Response } from 'express';
import { listPlusArtifacts, readPlusArtifact } from './plusArtifacts';
import { generatePlusDocument, PLUS_DOCUMENT_FORMATS } from './plusDocuments';
import { analyzePlusVision, getPlusVisionStatus } from './plusVision';
import { getPlusMemoryStore, startPlusMemoryAutomation, PlusMemoryError, type PlusMemoryStore } from './plusMemory';
import { getPlusDevopsStatus, auditPlusDependencies } from './plusDevops';
import { getPlusCodexStatus } from './plusCodex';
import { plusGmailConfiguration, inspectPlusGmail, diagnosePlusGmail } from './plusGmail';

// Mount only AFTER secureOperator(app). This surface is operator-only and is
// deliberately not exposed to the text relay or the general agent tool loop.
const OWNER_SCOPE = 'operator';
const MAX_ACTIVE = 2;
type Logic = (req: Request, res: Response) => Promise<void>;
export function installPlusRoutes(app: Express, deps: {store?:PlusMemoryStore; automationEnabled?:boolean} = {}) {
  const store = deps.store ?? getPlusMemoryStore();
  const scheduler = startPlusMemoryAutomation(store, deps.automationEnabled ?? process.env.PLUS_AUTOMATION_ENABLED !== 'false');
  let active = 0;
  const guarded = (logic: Logic) => async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    if (active >= MAX_ACTIVE) { res.status(429).json({ ok:false,code:'PLUS_BUSY' }); return; }
    active++;
    try { await logic(req, res); }
    catch (error) {
      // Only stable error codes, never raw file paths/provider replies/credentials.
      res.status(error instanceof PlusMemoryError ? 400 : 500).json({ ok:false,code:error instanceof PlusMemoryError ? 'PLUS_MEMORY_INVALID' : 'PLUS_OPERATION_FAILED' });
    } finally { active--; }
  };
  app.get('/api/plus/status', guarded(async (_req,res) => {
    res.json({
      ok:true, vision:getPlusVisionStatus(), documentFormats:PLUS_DOCUMENT_FORMATS,
      memory:store.status(OWNER_SCOPE), automation:scheduler.status(),
      gmail:plusGmailConfiguration(),
      codex:{ mode:'authorized-local-only', enabled:process.env.PLUS_CODEX_LOCAL_ENABLED==='true', remoteExecution:false },
      chatgptPlan:{ usesOpenAIPlatformBilling:false, notProvided:['ChatGPT native memory/history','ChatGPT hosted image generation','native Voice','native Deep Research','native Computer Use','Work Cloud and Dot runtime'], signInWithChatGPT:'requires eligible client approval; not connected' },
    });
  }));
  app.post('/api/plus/vision', guarded(async (req,res)=>{
    const result=await analyzePlusVision(req.body);
    const code=result.ok?200:result.code==='VISION_TIMEOUT'?504:result.code==='VISION_QUOTA'||result.code==='VISION_BUSY'?429:result.code==='IMAGE_TOO_LARGE'?413:['INVALID_INPUT','UNSUPPORTED_IMAGE'].includes(result.code)?400:503;
    res.status(code).json(result);
  }));
  app.post('/api/plus/document', guarded(async (req,res)=>{
    let doc;
    try { doc=await generatePlusDocument(req.body); }
    catch { res.status(400).json({ok:false,code:'DOCUMENT_INVALID_OR_TOO_LARGE'}); return; }
    res.setHeader('Content-Type',doc.mimeType);
    res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(doc.filename));
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('X-Content-SHA256',doc.sha256);
    res.send(doc.bytes);
  }));
  app.get('/api/plus/artifacts', guarded(async (_req,res)=>{res.json({ok:true,artifacts:listPlusArtifacts()});}));
  app.get('/api/plus/artifacts/:id', guarded(async (req,res)=>{
    const doc=readPlusArtifact(String(req.params.id));
    if(!doc){res.status(404).json({ok:false,code:'ARTIFACT_EXPIRED_OR_UNKNOWN'});return;}
    res.setHeader('Content-Type',doc.mimeType);
    res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(doc.filename));
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('X-Content-SHA256',doc.sha256);
    res.send(doc.bytes);
  }));
  app.post('/api/plus/memory/save', guarded(async (req,res)=>{
    res.json({ ok:true,note:store.saveNote(OWNER_SCOPE,req.body) });
  }));
  app.post('/api/plus/memory/search', guarded(async (req,res)=>{
    const {query='',limit=10}=req.body||{};
    res.json({ ok:true,notes:store.searchNotes(OWNER_SCOPE,query,limit) });
  }));
  app.post('/api/plus/tasks/schedule', guarded(async (req,res)=>{
    res.json({ ok:true,task:store.scheduleTask(OWNER_SCOPE,req.body) });
  }));
  app.get('/api/plus/tasks', guarded(async (_req,res)=>{
    res.json({ ok:true,tasks:store.listTasks(OWNER_SCOPE),automation:scheduler.status() });
  }));
  app.get('/api/plus/devops/status', guarded(async (_req,res)=>{ res.json(await getPlusDevopsStatus()); }));
  app.post('/api/plus/devops/audit', guarded(async (_req,res)=>{ res.json(await auditPlusDependencies()); }));
  app.get('/api/plus/codex/status', guarded(async (_req,res)=>{ res.json(await getPlusCodexStatus()); }));
  app.get('/api/plus/gmail/status', guarded(async (_req,res)=>{ res.json(await diagnosePlusGmail()); }));
  app.get('/api/plus/gmail/unread', guarded(async (_req,res)=>{ res.json(await inspectPlusGmail({},true)); }));
  return { stop:()=>scheduler.stop() };
}
