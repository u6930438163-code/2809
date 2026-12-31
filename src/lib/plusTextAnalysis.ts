const MAX_BYTES=256*1024;
const MAX_PREVIEW=12_000;
export function analyzePlusText(name:string,text:string){
  if(typeof name!=='string'||! /\.(txt|md|csv|json)$/i.test(name)||name.startsWith('.')||name.length>200)throw Error('Dozwolone: TXT, Markdown, CSV, JSON.');
  if(new TextEncoder().encode(text).length>MAX_BYTES||text.includes('\0'))throw Error('Plik za duży lub binarny (maks. 256 KiB).');
  const lines=text.replace(/\r\n?/g,'\n').split('\n');
  const facts:Record<string,unknown>={filename:name,bytes:new TextEncoder().encode(text).length,characters:text.length,lines:lines.length,words:text.trim()?text.trim().split(/\s+/u).length:0};
  if(/\.json$/i.test(name)){
    const value:unknown=JSON.parse(text);
    facts.type=Array.isArray(value)?'array':value===null?'null':typeof value;
    if(Array.isArray(value))facts.items=value.length;
    else if(value&&typeof value==='object')facts.keys=Object.keys(value).length;
  }
  // Report only a preview, not a purported full parse of quoted/multiline CSV.
  if(/\.csv$/i.test(name)) facts.note='Podgląd tekstowy CSV; liczba linii nie musi odpowiadać rekordom przy polach wielowierszowych.';
  return {facts,preview:text.slice(0,MAX_PREVIEW),truncated:text.length>MAX_PREVIEW,localOnly:true};
}
