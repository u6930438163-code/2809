// Run from the repository root: node --import tsx scripts/study-context-0d.mjs
import { harmonizeContext, contextEvidence, classifyContext } from '../server/ai_core_ars360.ts';

// Fixed synthetic intent labels. No calls to providers or external data.
const names = ['dysk','RAM','model','synchronizacja','zegar'];
const labels = ['dysk','pamięć RAM','model AI','synchronizacja','zegar'];
const groups = {};
const turn = content => ({role:'user', content});
function measure(group, texts, expected, q = 'A teraz?') {
  const h = texts.map(turn);
  const {attraction:p,repulsion:n,followUp} = contextEvidence(h,q);
  const fresh = contextEvidence(h,q,true);
  const predictions = {
    hybrid: harmonizeContext(h,q).topic,
    resetLinear: classifyContext(fresh.attraction.map((a,i)=>a-fresh.repulsion[i]),followUp).topic,
    cosine: harmonizeContext(h,q,false).topic,
    linear: classifyContext(p.map((v,i)=>v-n[i]),followUp).topic,
    lastTurn: harmonizeContext(h.slice(-1),q).topic,
  };
  const rows = groups[group] ??= {};
  for (const [model,answer] of Object.entries(predictions)) {
    const row = rows[model] ??= {total:0,correct:0,missed:0,unwanted:0,wrong:0};
    row.total++;
    if (expected===answer) row.correct++;
    else if (answer===null) row.missed++;
    else if (expected===null) row.unwanted++;
    else row.wrong++;
  }
}
// Explicit selection replaces focus. Excluding only the current subject clears it.
// Excluding something else preserves focus; never restore an older subject.
function enumerate(history, focus) {
  if (history.length===5) return;
  for (const [text, next] of [
    ['dysk',0],['RAM',1],['nie dysk',focus===0?null:focus],
    ['nie RAM',focus===1?null:focus],['nie dysk tylko RAM',1],['nie RAM tylko dysk',0]
  ]) {
    const h = [...history,text];
    measure('finite',h,labels[next]??null);
    enumerate(h,next);
  }
}
enumerate([],null);
for (let i=0;i<5;i++) for (let j=0;j<5;j++) {
  if (i===j) continue;
  const x=names[i], y=names[j];
  // Additional prompts set aside after selecting the hybrid rule.
  for (const q of ['A teraz?', 'I jak to wygląda?', 'Jaki status?']) {
    measure('additional',[x,x,'Interesuje mnie '+y],labels[j],q);
    measure('additional',[x,x,'Darujmy sobie '+x+'. Wolę '+y],labels[j],q);
    measure('additional',[x,x,'Pomiń '+y],labels[i],q);
    measure('additional',[x,x,'Zapomnij o obu'],null,q);
  }
  for (let k=1;k<=8;k++) {
    measure('switch',[...Array(k).fill(x),y],labels[j]);
    measure('retain',[...Array(k).fill(x),'pomiń '+y],labels[i]);
  }
  for(const s of [
    'Temat '+x+' odpada. Zostaje '+y,
    'Skup się na: '+y+'. Porzuć: '+x,
    'Przechodzimy z tematu '+x+' na temat '+y,
    'Nie '+x+', lecz '+y,
    'Wybieram '+y+' bez '+x,
    'Wyłącznie '+y+'. '+x+' mnie nie interesuje'
  ]) measure('paraphrase',[s],labels[j]);
  for(const s of ['Porównaj '+x+' oraz '+y, x+' czy '+y+'?', 'Nie '+x+' i nie '+y])
    measure('hold',[s],null);
}
console.log(JSON.stringify(groups,null,2));
