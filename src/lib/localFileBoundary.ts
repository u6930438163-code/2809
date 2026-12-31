import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const validAppId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(value);

export function safeLocalPath(root: string, value: unknown, kind: 'file'|'directory'|'new-file'): string | null {
  if (typeof value !== 'string' || value.length > 512 || value.includes('\\') || value.includes('\0')) return null;
  const parts = value.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || p.startsWith('.'))) return null;
  try {
    let candidate = path.resolve(root);
    if (!fs.lstatSync(candidate).isDirectory()) return null;
    for (let i=0;i<parts.length;i++) {
      candidate=path.join(candidate,parts[i]);
      const last=i===parts.length-1;
      let st:fs.Stats;
      try {st=fs.lstatSync(candidate);} catch(e:any) {
        if (e?.code==='ENOENT' && last && kind==='new-file') return candidate;
        return null;
      }
      if (!last || kind==='directory') {
        if (!st.isDirectory()) return null;
      } else if (!st.isFile() || (kind==='new-file'&&st.nlink!==1)) return null;
    }
    return candidate;
  } catch{return null;}
}

/** Trusted immutable, reviewed bundled UI; edited/generated content remains isolated. */
const trustedHtml:Record<string,string>={
  'hyper_com_module':'a30dffc68961ea79d17fdb9e3dba3947ab6baf05fd2e85b13e2fb735559454a3',
  'ai_desktop_nexus':'16ee710add8cabc67b59f52a171e0eff8cae595e59165fea972c26b1bdf7955e',
};
export function trustedPreview(appId:string, relativePath:string, content:Buffer):boolean{
  return relativePath==='index.html' && Object.hasOwn(trustedHtml,appId)
    && createHash('sha256').update(content).digest('hex')===trustedHtml[appId];
}
export const sandboxPreviewCsp="sandbox allow-scripts allow-forms allow-modals; object-src 'none'; base-uri 'none'";

/** Refuse final-component symlinks on open, before any write occurs. */
export function writeLocalText(file:string, content:string):void{
  const fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_NOFOLLOW,0o600);
  try{
    const st=fs.fstatSync(fd);
    if(!st.isFile()||st.nlink!==1)throw new Error('Invalid local file.');
    fs.ftruncateSync(fd,0);
    fs.writeFileSync(fd,content,'utf8');
  }finally{fs.closeSync(fd);}
}
