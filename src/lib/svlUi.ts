/** Declarative SVL-style proposals; untrusted model text is NEVER executable UI or telemetry. */
const TYPES=['lightsaber','text','card','badge','alert','button','button_group','toggle','checkbox','radio','slider','text_input','textarea','select','tabs','accordion','divider','code'] as const;
type Type=typeof TYPES[number];
const allowed=new Set<string>(TYPES);
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const text=(x:unknown,max:number)=>typeof x==='string'?x.slice(0,max):'';
const finite=(x:unknown,fallback:number)=>typeof x==='number'&&Number.isFinite(x)?x:fallback;
export interface SvlUiItem {type:Type;label:string;title:string;description:string;value:string|number|boolean;action:string;options:string[];min:number;max:number;step:number;}
export type SvlUiPart={kind:'text';text:string}|{kind:'ui';title:string;components:SvlUiItem[]}|{kind:'blocked'};
export function validateSvlUi(input:unknown):Extract<SvlUiPart,{kind:'ui'}>|null {
  if(!obj(input)||!Array.isArray(input.components)||input.components.length<1||input.components.length>40)return null;
  const components:SvlUiItem[]=[];
  for(const entry of input.components){
    if(!obj(entry)||typeof entry.type!=='string'||!allowed.has(entry.type))return null;
    // Reject data-bearing fields from the model. Actual metric/status/progress/table/terminal only from tool receipts.
    if(['status','rows','metric','progress','host','exitCode','html','script','href','url'].some(k=>Object.hasOwn(entry,k)))return null;
    if(entry.options!==undefined&&(!Array.isArray(entry.options)||entry.options.length>30||!entry.options.every(o=>typeof o==='string')))return null;
    const min=Math.max(-1000000,Math.min(1000000,finite(entry.min,0)));
    const max=Math.min(1000000,Math.max(min+1,finite(entry.max,100)));
    const value=typeof entry.value==='number'&&Number.isFinite(entry.value)?Math.max(min,Math.min(max,entry.value)):typeof entry.value==='boolean'?entry.value:text(entry.value,2000);
    components.push({type:entry.type as Type,label:text(entry.label,140),title:text(entry.title,140),description:text(entry.description,600),value,action:text(entry.action,1000),options:(entry.options as string[]|undefined)?.map(o=>o.slice(0,120))??[],min,max,step:Math.max(.001,Math.min(max-min,finite(entry.step,1)))});
  }
  return {kind:'ui',title:text(input.title,140),components};
}
export function splitSvlUi(content:string):SvlUiPart[] {
  const marker=String.fromCharCode(96).repeat(3);
  const regex=new RegExp(marker+'svl-ui\\s*\\n([\\s\\S]*?)'+marker,'gi');
  const parts:SvlUiPart[]=[];let offset=0,blocks=0;
  for(const m of content.matchAll(regex)){
    const index=m.index??0;if(index>offset)parts.push({kind:'text',text:content.slice(offset,index)});
    let parsed:null|Extract<SvlUiPart,{kind:'ui'}>=null;
    try{if(++blocks<=6&&m[1].length<=30000)parsed=validateSvlUi(JSON.parse(m[1]));}catch{}
    parts.push(parsed??{kind:'blocked'});offset=index+m[0].length;
  }
  if(offset<content.length)parts.push({kind:'text',text:content.slice(offset)});
  return parts.length?parts:[{kind:'text',text:content}];
}
