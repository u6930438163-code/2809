import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';

const CHALLENGE_TTL = 120_000;
const LOGIN_TTL = 600_000;
const SESSION_TTL = 8 * 60 * 60_000;
const MAX_PENDING = 64;
const MAX_SESSIONS = 128;
const FIXED_CODE = '2809';
const PREAUTH = 'bastilla_login';
const SESSION = 'bastilla_session';
const ID = /^[A-Za-z0-9_-]{43}$/;
const TYPES = ['addition', 'subtraction', 'sequence', 'letters', 'symbols', 'comparison'] as const;
type Kind = typeof TYPES[number];
type Challenge = { id: string; kind: Kind; prompt: string; digest: Buffer; expires: number };
type Pending = { expires: number; used: Set<Kind>; active?: Challenge };
type ServiceDeps = { now?: () => number; pick?: (max: number) => number };

export const safeToken = (expected: string | undefined, candidate: unknown): boolean => {
  if (typeof candidate !== 'string' || candidate.length > 512) return false;
  const a = Buffer.from(expected || '', 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  return a.length >= 32 && a.length <= 512 && a.length === b.length && timingSafeEqual(a, b);
};

function cookie(req: Request, name: string): string | undefined {
  const values = (req.get('cookie') || '').split(';').map(x => x.trim())
    .filter(x => x.startsWith(name + '=')).map(x => x.slice(name.length + 1));
  return values.length === 1 && ID.test(values[0]) ? values[0] : undefined;
}
function setCookie(req: Request, res: Response, name: string, value: string, maxAge: number) {
  res.cookie(name, value, { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/', maxAge });
}
function clearCookie(req: Request, res: Response, name: string) {
  res.clearCookie(name, { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/' });
}
const randomId = () => randomBytes(32).toString('base64url');
function escape(value: string) {
  return value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
}

export function createNativeLogin(deps: ServiceDeps = {}) {
  const now = deps.now || Date.now;
  const pick = deps.pick || ((max: number) => randomInt(max));
  const key = randomBytes(32);
  const pending = new Map<string, Pending>();
  const sessions = new Map<string, number>();
  let rateStart = now(), issues = 0, attempts = 0;
  function rate(kind: 'issue'|'attempt') {
    const t = now();
    if (t - rateStart >= 300_000 || t < rateStart) { rateStart=t; issues=attempts=0; }
    if (kind === 'issue') return ++issues <= 60;
    return ++attempts <= 20;
  }
  function clean() {
    const t=now();
    for (const [id,p] of pending) if (p.expires <= t) pending.delete(id);
    for (const [id,expires] of sessions) if (expires <= t) sessions.delete(id);
  }
  const digest = (id: string, answer: string) => createHmac('sha256',key).update(id).update('\0').update(answer).digest();
  const sessionKey=(id:string)=>createHmac('sha256',key).update('session\0').update(id).digest('hex');
  function generate(p: Pending): Challenge | undefined {
    const available=TYPES.filter(type=>!p.used.has(type));
    if(!available.length)return undefined;
    const kind=available[pick(available.length)]; p.used.add(kind);
    let prompt: string, answer: string;
    const a=12+pick(39), b=2+pick(10);
    switch(kind) {
      case 'addition': prompt=`Dodaj: ${a} + ${b}`; answer=String(a+b); break;
      case 'subtraction': prompt=`Odejmij: ${a} - ${b}`; answer=String(a-b); break;
      case 'sequence': prompt=`Podaj następny element: ${a}, ${a+b}, ${a+2*b}, …`; answer=String(a+3*b); break;
      case 'letters': {
        const word=['PLANETA','KOMPAS','SYSTEM','ORBITA','TERMINAL','KLAWIATURA','GWIEZDA'][pick(7)];
        prompt=`Ile liter ma słowo: ${word}?`; answer=String(word.length); break;
      }
      case 'symbols': {
        const chosen=['A','K','M','R','T','Z'][pick(6)];
        const count=2+pick(4), list=Array.from({length:count},()=>chosen);
        list.push(...['B','D','G','H'].slice(0,1+pick(4)));
        for(let i=list.length-1;i>0;i--){const j=pick(i+1);[list[i],list[j]]=[list[j],list[i]];}
        prompt=`Ile razy występuje litera ${chosen} w ciągu: ${list.join(' ')}?`; answer=String(count); break;
      }
      case 'comparison': {
        const c=a+b;
        prompt=`Podaj większą liczbę: ${pick(2)?a+' lub '+c:c+' lub '+a}`; answer=String(c); break;
      }
    }
    const id=randomId();
    return {id,kind,prompt,digest:digest(id,answer),expires:now()+CHALLENGE_TTL};
  }
  function authenticated(req:Request) {
    clean();
    const id=cookie(req,SESSION);
    return !!id && sessions.has(sessionKey(id));
  }
  function headers(res:Response) {
    res.set({'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-store'});
  }
  function page(res:Response, status:number, text:string, content:string) {
    headers(res);
    return res.status(status).type('html').send(`<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Bastilla OS | Logowanie</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 50% 0%,#0e2938,#020617 65%);color:#e2e8f0;font:1rem system-ui,sans-serif}main{box-sizing:border-box;width:min(92vw,29rem);padding:2rem;background:#0f172a;border:1px solid #155e75;border-radius:1rem;box-shadow:0 12px 50px #0008}h1{color:#67e8f9;letter-spacing:.08em;margin:0 0 .4rem}label{display:block;color:#a5f3fc;margin-top:1rem}input,button{box-sizing:border-box;width:100%;margin-top:.4rem;padding:.8rem;border:1px solid #334155;border-radius:.5rem;background:#020617;color:#e2e8f0;font:inherit}button{background:#0e7490;color:white;cursor:pointer;font-weight:600;margin-top:1.2rem}input:focus,button:focus,a:focus{outline:2px solid #67e8f9;outline-offset:3px}p{line-height:1.45;color:#cbd5e1}.question{padding:1rem;border:1px solid #334155;background:#020617;border-radius:.5rem;margin-top:1rem}a{color:#67e8f9}.note{font-size:.875rem;color:#94a3b8}</style></head><body><main><h1>BASTILLA OS</h1><p>PRYWATNY DOSTĘP OPERATORA</p><p role="status">${escape(text)}</p>${content}<p class="note">Połączenie lokalne. Kod 2809 i zadanie nie zastępują poufnego tokenu operatora.</p></main></body></html>`);
  }
  function getPage(req:Request,res:Response,status=200,message='Wprowadź dane dostępu i rozwiąż zadanie.') {
    clean();
    if(authenticated(req))return page(res,200,'Sesja jest aktywna.','<p><a href="/">Wróć do systemu</a></p><form method="post" action="/logout"><button type="submit">Wyloguj</button></form>');
    let id=cookie(req,PREAUTH);
    let p=id?pending.get(id):undefined;
    if(!p){
      if(pending.size>=MAX_PENDING || !rate('issue'))return page(res,429,'Limit prób. Odczekaj kilka minut.','<p><a href="/login">Wróć do logowania</a></p>');
      id=randomId(); p={expires:now()+LOGIN_TTL,used:new Set()};pending.set(id,p);setCookie(req,res,PREAUTH,id,LOGIN_TTL);
    }
    if(!p.active || p.active.expires<=now()){
      if(p.used.size>=TYPES.length)return page(res,429,'Wszystkie rodzaje zadań w tej sesji wykorzystane. Rozpocznij nową sesję.','<form method="post" action="/login/restart"><button type="submit">Nowa sesja logowania</button></form>');
      if(!rate('issue'))return page(res,429,'Limit zadań. Odczekaj kilka minut.','<p><a href="/login">Wróć do logowania</a></p>');
      p.active=generate(p);
    }
    const challenge=p.active!;
    return page(res,status,message,`<form method="post" action="/login" autocomplete="off"><input type="hidden" name="challenge" value="${escape(challenge.id)}"><label for="token">Poufny token operatora</label><input id="token" name="token" type="password" maxlength="512" required autocomplete="current-password"><label for="code">Dodatkowy kod (4 cyfry)</label><input id="code" name="code" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required><div class="question" data-kind="${challenge.kind}"><strong>Zadanie jednorazowe</strong><p id="question">${escape(challenge.prompt)}</p><p class="note">Ważne przez maksymalnie 2 minuty. Tekst dostępny dla czytników ekranu.</p><label for="answer">Odpowiedź</label><input id="answer" name="answer" inputmode="numeric" maxlength="12" required aria-describedby="question"></div><button type="submit">Zaloguj</button></form>`);
  }
  function consume(req:Request) {
    const id=cookie(req,PREAUTH), p=id?pending.get(id):undefined;
    const challenge=p?.active;
    if(p)p.active=undefined; // consume on *every* attempt
    return {id,p,challenge};
  }
  function submit(req:Request,res:Response,body:unknown) {
    const {id,p,challenge}=consume(req);
    const permitted=rate('attempt');
    const data=body && typeof body==='object' && !Array.isArray(body)?body as Record<string,unknown>:{};
    const answer=typeof data.answer==='string' && data.answer.length<=12?data.answer.trim():'';
    const candidate=challenge?digest(challenge.id,answer):undefined;
    const valid=!!challenge&&!!candidate&&!!p&&p.expires>now()&&challenge.expires>now()&&data.challenge===challenge.id&&timingSafeEqual(candidate,challenge.digest)
      && data.code===FIXED_CODE&&safeToken(process.env.SVL_OPERATOR_TOKEN,data.token);
    if(!permitted)return page(res,429,'Limit prób. Odczekaj kilka minut.','<p><a href="/login">Wróć do logowania</a></p>');
    if(!valid)return getPage(req,res,401,'Nieprawidłowe dane lub wygasłe zadanie. Spróbuj ponownie.');
    clean();
    const previous=cookie(req,SESSION);
    if(previous)sessions.delete(sessionKey(previous));
    if(sessions.size>=MAX_SESSIONS)return page(res,503,'Limit aktywnych sesji. Spróbuj później.','');
    if(id)pending.delete(id);
    const session=randomId();sessions.set(sessionKey(session),now()+SESSION_TTL);
    clearCookie(req,res,PREAUTH);setCookie(req,res,SESSION,session,SESSION_TTL);
    return res.redirect(303,'/');
  }
  function restart(req:Request,res:Response) {
    const id=cookie(req,PREAUTH);
    if(id)pending.delete(id);
    clearCookie(req,res,PREAUTH);
    return res.redirect(303,'/login');
  }
  function logout(req:Request,res:Response) {
    const id=cookie(req,SESSION);
    if(id)sessions.delete(sessionKey(id));
    clearCookie(req,res,SESSION);clearCookie(req,res,PREAUTH);
    return res.redirect(303,'/login');
  }
  return {authenticated,getPage,submit,restart,logout};
}
