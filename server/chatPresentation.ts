import { parseInteractiveMessage } from '../src/utils/interactive-block-parser.ts';

export type ReplyProfile = 'brief' | 'normal' | 'detailed';
function normalized(s:string){return s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/ł/g,'l');}
export function replyProfile(question:string, hasAttachments=false):ReplyProfile {
  const q=normalized(question);
  if(/\b(?:krotko|zwiezle|jednym zdaniem|tylko (?:tak|nie)|briefly|concise|one sentence|tl;dr)\b/.test(q))return 'brief';
  if(hasAttachments||/\b(?:szczegolowo|dokladnie|obszern\w*|pelny raport|pelna analiz\w*|rozbudowan\w*|krok po kroku|porownaj|przeanalizuj|analiza|raport|audyt|plan wdrozenia|detailed|in depth|step by step|compare|full report|analyse|analyze)\b/.test(q))return 'detailed';
  return 'normal';
}
export function widgetsRequested(question:string){return !/\b(?:bez widzetow|bez widgetow|tylko tekst|bez elementow interaktywnych|plain text only|no widgets)\b/.test(normalized(question));}
export function presentationInstruction(profile:ReplyProfile, widgets:boolean):string {
  const format=widgets?'Korzystaj z 2809-ui, gdy przydatny: dla planu interaktywna checklist, porównania table, realnych pomiarów chart/metrics, raportu tabs. W tekście wyjaśnij wyniki; nie wymyślaj liczb, statusów ani dowodów.':'Użytkownik wybrał sam tekst: nie twórz widżetów.';
  if(profile==='brief')return 'PROFIL TEJ TURY: KRÓTKI. Odpowiedz bez zbędnych rozwinięć. '+format;
  if(profile==='detailed')return 'PROFIL TEJ TURY: RAPORT. Odpowiedz wyczerpująco adekwatnie do pytania, z konkretnymi informacjami, sekcjami Markdown, uzasadnieniem, ograniczeniami i krokami, jeżeli są istotne. Nie kończ na ogólniku ani obietnicy. '+format;
  return 'PROFIL TEJ TURY: NATURALNY. Proste pytania krótko; złożone techniczne zadania pełną, uporządkowaną odpowiedzią. '+format;
}
export function shouldExpand(profile:ReplyProfile, draft:string, finishReason?:string|null):boolean {
  if(profile!=='detailed'||finishReason!=='stop'||!draft.trim()||draft.length>=300||draft.includes('2809-ui'))return false;
  const d=normalized(draft);
  // A refusal, lack of information, request for clarification, or safety decision
  // is a valid concise answer. Never retry to circumvent it.
  if(/\b(?:nie|brak|odmow\w*|niedostep\w*|cannot|can't|unable|sorry|no|not|refuse|unavailable|insufficient)\b/.test(d)||draft.trim().endsWith('?'))return false;
  return true;
}
const FENCE=String.fromCharCode(96).repeat(3);
function widgetBlock(widget:unknown){return FENCE+'2809-ui\n'+JSON.stringify(widget)+'\n'+FENCE;}
// Preserve the entire answer and never synthesize measurements or finished tasks.
export function enrichPresentation(reply:string,profile:ReplyProfile,allowWidgets:boolean):string {
  if(!allowWidgets||profile==='brief'||reply.includes('2809-ui')||reply.length>60_000)return reply;
  const segments=parseInteractiveMessage(reply);
  if(segments.some(s=>s.kind==='widget'))return reply;
  const lines=reply.split('\n');
  let fence:string|null=null;
  const available:boolean[]=lines.map(line=>{
    const f=line.match(/^\s{0,3}(\x60{3,}|~{3,})/);
    if(f){if(!fence)fence=f[1];else if(f[1][0]===fence[0]&&f[1].length>=fence.length&&/^\s{0,3}(?:\x60{3,}|~{3,})\s*$/.test(line))fence=null;return false;}
    return !fence;
  });
  const task=/^\s{0,3}[-*]\s+\[ \]\s+(.{1,240})$/;
  for(let i=0;i<lines.length;i++){
    if(!available[i]||!task.test(lines[i]))continue;
    let j=i;const items:Array<{id:string;label:string;done:boolean}>=[];
    while(j<lines.length&&available[j]&&task.test(lines[j])&&items.length<30){
      const label=lines[j].match(task)![1];if(/[\x60<>\[\]*_]/.test(label))break;
      items.push({id:'step-'+items.length,label,done:false});j++;
    }
    if(items.length>=2&&(j===lines.length||!lines[j].trim())){
      const block=widgetBlock({type:'checklist',title:'Lista kroków',items});
      return [...lines.slice(0,i),'',block,'',...lines.slice(j)].join('\n').trim();
    }
  }
  if(profile!=='detailed')return reply;
  const headings=lines.map((line,i)=>({i,match:available[i]?line.match(/^(#{2,3})\s+([^#\n]{1,60})\s*$/):null})).filter(x=>x.match);
  if(headings.length<2||headings.length>6||headings.some(x=>x.match![1]!==headings[0].match![1]))return reply;
  const tabs=headings.map((h,i)=>({id:'section-'+i,label:h.match![2].trim(),content:lines.slice(h.i,(headings[i+1]?.i??lines.length)).join('\n').trim()}));
  if(tabs.some(t=>t.content.length>20_000||t.content.split('\n').length<2||!t.label))return reply;
  return [lines.slice(0,headings[0].i).join('\n').trim(),widgetBlock({type:'tabs',title:'Szczegóły odpowiedzi',tabs})].filter(Boolean).join('\n\n');
}
