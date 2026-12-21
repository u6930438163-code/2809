const root = 'https://api.github.com/repos/u6930438163-code/2809';
const routes = {
  status:'', commits:'/commits?sha=main', branches:'/branches', issues:'/issues',
  prs:'/pulls', actions:'/actions/runs', releases:'/releases', files:'/contents'
};
export async function githubCommand(input:string, request:typeof fetch=fetch){
  const [,cmd='help',...rest]=input.trim().split(/\s+/);
  const path=rest.join(' ');
  const help='GitHub 2809 · gh status | commits | branches | issues | prs | actions | releases | files [katalog] | file <plik>';
  if(!Object.hasOwn(routes,cmd) && cmd!=='file') return help;
  if(path && !['files','file'].includes(cmd)) return help;
  if(cmd==='file' && !path) return help;
  if(path && path.split('/').some(s=>!s || s==='.' || s==='..')) return help;
  const route=cmd==='file'||cmd==='files'
    ? '/contents'+(path?'/'+path.split('/').map(encodeURIComponent).join('/'):'')+'?ref=main'
    : routes[cmd as keyof typeof routes];
  try {
    // Shared chat only receives public data, even when sync has credentials.
    const response=await request(root+route,{redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok) return 'GitHub HTTP '+response.status;
    const data=await response.json();
    if(cmd==='status') return [data.full_name,data.default_branch,data.pushed_at,data.html_url].join(' · ');
    if(cmd==='file'){
      if(data.encoding!=='base64'||data.size>64000) return 'Wybierz plik tekstowy do 64 kB.';
      const value=Buffer.from(data.content,'base64').toString('utf8');
      if(value.includes('\0')) return 'Plik binarny';
      return 'GitHub · '+path+'\n\n'+value.slice(0,6000).split('\n').map(s=>'    '+s).join('\n')+(value.length>6000?'\n…':'');
    }
    const rows=cmd==='actions'?data.workflow_runs:data;
    if(!Array.isArray(rows)) return help;
    return rows.filter(x=>cmd!=='issues'||!x.pull_request).slice(0,15).map(x=>
      [x.number?'#'+x.number:'',x.sha?.slice(0,8),x.commit?.message?.split('\n')[0]||x.title||x.name||x.tag_name,
       x.conclusion||x.status,x.html_url].filter(Boolean).join(' · ')).join('\n\n').slice(0,6000)||'Brak wyników na pierwszej stronie.';
  } catch {return 'Nie udało się pobrać danych GitHub.'}
}
