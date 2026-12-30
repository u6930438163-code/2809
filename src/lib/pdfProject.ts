import { projectBlock } from './pdfBlocks';
export const templates = {
  'Raport badawczy': ['#103451','#08766F'],
  'Projekt techniczny': ['#14243C','#2158AE'],
  'Oferta': ['#382453','#953C69'],
  'Instrukcja': ['#143B38','#216541'],
  'Artykuł': ['#272B36','#954226'],
};
export type Project = {
  title:string; author:string; body:string; theme:keyof typeof templates;
  paper:'A4'|'LETTER'|'A5'; landscape:boolean; cover:boolean; toc:boolean;
  image?:string; draft?:boolean;
};
const inline = (s:string) => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map(v=>
  v.startsWith('**') && v.length>4 ? {text:v.slice(2,-2),bold:true} :
  v.startsWith('`') && v.length>2 ? {text:v.slice(1,-1),background:'#E4EDF4'} : v);

export function definition(p:Project) {
  const [ink,accent] = templates[p.theme];
  const [short,long] = {A4:[595,842],LETTER:[612,792],A5:[420,595]}[p.paper];
  const width = p.landscape ? long : short;
  const height = p.landscape ? short : long;
  const w = width-88;
  const parts:any[] = [];
  const lines = p.body.replace(/\r\n?/g,'\n').split('\n');
  let headings=0;
  let page=false;
  function put(item:any) {
    if(page && parts.length) item.pageBreak='before';
    page=false;
    parts.push(item);
  }
  for(let i=0;i<lines.length;i++) {
    const line=lines[i].trim();
    if(!line) continue;
    if(line==='---') {page=true;continue;}
    const h=line.match(/^(#{1,4})\s+(.+)/);
    if(h) {
      const level=h[1].length;
      put({text:h[2].replace(/\*\*/g,''),fontSize:[20,16,13,12][level-1],bold:true,
        color:level<=2?ink:accent,margin:[0,12,0,6],headlineLevel:level,
        ...(level<=2 && p.toc ? {tocItem:true,id:'section-'+(++headings),tocMargin:[(level-1)*12,5,0,4]}:{})});
      continue;
    }
    if(line.startsWith('```')) {
      const code:string[]=[];
      while(++i<lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i]);
      put({text:code.join('\n'),background:'#E7EEF5',color:ink,fontSize:9,margin:[8,5,0,9]});
      continue;
    }
    if(line.startsWith('|') && /^\|[\s:|-]+\|$/.test(lines[i+1]?.trim()||'')) {
      const split=(s:string)=>s.trim().replace(/^\||\|$/g,'').split('|').map(v=>v.trim());
      const rows=[split(line)];
      i++;
      while(lines[i+1]?.trim().startsWith('|')) rows.push(split(lines[++i]));
      const n=Math.max(...rows.map(r=>r.length));
      if(n>Math.floor(w/44)) throw Error('Tabela jest zbyt szeroka. Wybierz układ poziomy lub podziel kolumny.');
      put({margin:[0,6,0,12],layout:'noBorders',fontSize:n>5?8:9,
        table:{headerRows:1,widths:Array(n).fill('*'),body:rows.map((r,j)=>
          Array.from({length:n},(_,k)=>({text:inline(r[k]||''),margin:[3,4,3,4],bold:j===0,
            fillColor:j===0?ink:j%2?'#EAF1F5':'#F7FAFC',color:j===0?'white':ink})))}});
      continue;
    }
    const block=projectBlock(line,w,ink,accent);
    if(block) {put(block);continue;}
    const bar=line.match(/^@bar\s+(.+?)\s+([0-9]{1,3}(?:[.,]\d+)?)%$/);
    if(bar && Number(bar[2].replace(',','.'))<=100) {
      const value=Number(bar[2].replace(',','.'));
      put({unbreakable:true,margin:[0,6,0,8],stack:[
        {text:bar[1]+'   '+bar[2]+'%',bold:true,fontSize:10,margin:[0,0,0,4]},
        {canvas:[{type:'rect',x:0,y:0,w,h:7,color:'#E1EBF0'},
          {type:'rect',x:0,y:0,w:w*value/100,h:7,color:accent}]}]});
      continue;
    }
    if(/^[-*] /.test(line)) {
      const ul=[{text:inline(line.slice(2))}];
      while(/^[-*] /.test(lines[i+1]?.trim()||'')) ul.push({text:inline(lines[++i].trim().slice(2))});
      put({ul,margin:[4,3,0,7]});
    } else if(line.startsWith('> ')) {
      put({text:inline(line.slice(2)),color:accent,italics:true,fontSize:12,margin:[12,6,8,10]});
    } else put({text:inline(line),margin:[0,0,0,6]});
  }
  if(!parts.length) throw Error('Uzupełnij treść dokumentu.');
  const content:any[]=[];
  if(p.cover) {
    content.push({canvas:[{type:'rect',x:0,y:0,w,h:6,color:accent}],margin:[0,0,0,22]},
      {text:p.theme.toUpperCase(),characterSpacing:2,color:accent,bold:true,fontSize:10,margin:[0,0,0,18]});
  }
  content.push({text:p.title,bold:true,fontSize:p.cover?Math.min(34,w/12):22,color:ink,margin:[0,0,0,10]},
    {text:p.author,color:accent,bold:true,margin:[0,0,0,18]});
  if(p.image) content.push({image:p.image,fit:[w,height*.36],alignment:'center',margin:[0,5,0,12]});
  else if(p.cover && height>500) {
    const radius=Math.min(w*.32,height*.16);
    content.push({canvas:Array.from({length:18},(_,i)=>({type:'ellipse',x:w*.5,y:radius+14,
      r1:radius*(1-i*.053),r2:radius,lineWidth:.85,lineColor:i%3?accent:ink})),margin:[0,16,0,0]});
  }
  if(headings) content.push({toc:{title:{text:'Spis treści',fontSize:20,bold:true,margin:[0,0,0,15]}},
    ...(p.cover?{pageBreak:'before'}:{}),margin:[0,0,0,16]});
  if(p.cover || headings) parts[0].pageBreak='before';
  content.push(...parts);
  return {
    ...(p.draft?{watermark:{text:'WERSJA ROBOCZA',color:ink,opacity:0.085,bold:true,angle:-35}}:{}),
    info:{title:p.title,author:p.author,creator:'Bastilla Mitek'},pageSize:p.paper,
    pageOrientation:p.landscape?'landscape':'portrait',pageMargins:[44,55,44,52],
    defaultStyle:{font:'Roboto',fontSize:11,lineHeight:1.24,color:ink},
    header:(n:number)=>n===1?null:{text:p.theme.toUpperCase(),margin:[44,23,44,0],fontSize:8,color:accent,characterSpacing:1.4},
    footer:(n:number,count:number)=>({margin:[44,16,44,0],fontSize:9,color:ink,
      columns:[{text:'BASTILLA   /   2810',bold:true},{text:n+'   /   '+count,alignment:'right'}]}),
    pageBreakBefore:(node:any,ctx:any)=>!!node.headlineLevel && !ctx.getFollowingNodesOnPage().length && ctx.getPreviousNodesOnPage().length>0,
    content
  };
}

export async function makePdf(project:Project):Promise<Blob> {
  const doc=definition(project);
  const [{default:pdf},{default:fonts}]=await Promise.all([
    import('pdfmake/build/pdfmake'), import('pdfmake/build/vfs_fonts')
  ]);
  pdf.addVirtualFileSystem(fonts);
  return pdf.createPdf(doc).getBlob();
}
