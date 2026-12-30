export const snippets = {
  'Wskaźniki': '@kpi Próby | 24 | Poprawne | 21 | Do analizy | 3',
  'Wykres liniowy': '@trend Czas odpowiedzi (ms) | 420, 350, 390, 285, 240',
  'Pasek postępu': '@bar Realizacja 75%',
  'Tabela': '| Etap | Wynik |\n|---|---|\n| Pilotaż | W toku |',
  'Źródło': '@source Nazwa publikacji | https://example.org/',
  'Kod QR': '@qr https://example.org/',
  'Nowa strona': '---',
};

function https(raw:string) {
  try {
    const url=new URL(raw);
    if(url.protocol==='https:' && !url.username && !url.password && url.href.length<=480) return url.href;
  } catch { /* report a readable error below */ }
  throw Error('PDF: podaj pełny adres HTTPS bez danych logowania (do 480 znaków).');
}

export function projectBlock(line:string,w:number,ink:string,accent:string):any {
  const cmd=line.match(/^@(kpi|trend|source|qr)\s+(.+)$/);
  if(!cmd) return;
  const args=cmd[2].split('|').map(v=>v.trim());
  const margin=[0,8,0,14];
  if(cmd[1]==='kpi') {
    if(![2,4,6].includes(args.length)||args.some(x=>!x || x.length>42))
      throw Error('PDF: wskaźniki wymagają od jednej do trzech par nazwa | wartość.');
    return {margin,table:{widths:Array(args.length/2).fill('*'),body:[args.filter((_,i)=>i%2===0).map((label,i)=>({
      fillColor:i===1?accent:ink,margin:[7,8,7,9],stack:[
        {text:label,color:'#FFFFFF',fontSize:9},
        {text:args[2*i+1],bold:true,color:'#FFFFFF',fontSize:args[2*i+1].length>7?12:19,margin:[0,3,0,0]}]
    }))]},layout:'noBorders'};
  }
  if(cmd[1]==='trend') {
    const values=(args[1]||'').split(',').map(s=>s.trim());
    const nums=values.map(Number);
    if(args.length!==2||!args[0]||args[0].length>100||nums.length<2||nums.length>24||
       values.some(s=>!/^[-+]?\d+(?:\.\d+)?$/.test(s)|| !Number.isFinite(Number(s)) || Math.abs(Number(s))>1e9))
      throw Error('PDF: wykres wymaga 2–24 liczb oddzielonych przecinkami. Użyj kropki dziesiętnej.');
    const low=Math.min(...nums), high=Math.max(...nums);
    const points=nums.map((v,i)=>({x:4+(w-8)*i/(nums.length-1),y:high===low?54:104-100*(v-low)/(high-low)}));
    return {unbreakable:true,margin,stack:[
      {text:args[0],bold:true,fontSize:13,color:ink},
      {text:'Min. '+low+'     /     Maks. '+high+'     /     Liczba pomiarów '+nums.length,fontSize:9,color:accent,margin:[0,3,0,10]},
      {canvas:[
        ...[4,54,104].map(y=>({type:'line',x1:0,x2:w,y1:y,y2:y,lineWidth:.6,lineColor:'#D1DFE7'})),
        {type:'polyline',points,lineWidth:2,lineColor:accent},
        ...points.map(pt=>({type:'ellipse',...pt,r1:3.3,r2:3.3,color:ink}))]},
      {text:values.join('   /   '),fontSize:9,margin:[0,7,0,0]}]};
  }
  if(cmd[1]==='source') {
    if(args.length!==2||!args[0]) throw Error('PDF: podaj nazwę źródła i adres oddzielone znakiem |.');
    const link=https(args[1]);
    return {margin,stack:[{text:args[0],bold:true},{text:link,link,color:accent,fontSize:9,decoration:'underline'}]};
  }
  const link=https(cmd[2]);
  return {margin,unbreakable:true,columns:[{width:128,qr:link,fit:110,eccLevel:'M',margin:[6,6,6,6]},
    {width:'*',stack:[{text:'Otwórz odnośnik',bold:true,margin:[0,20,0,6]},{text:link,link,color:accent,fontSize:10}]}]};
}
