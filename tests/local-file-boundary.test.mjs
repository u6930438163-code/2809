import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safeLocalPath, validAppId, trustedPreview } from '../src/lib/localFileBoundary.ts';

test('app and export paths are constrained to regular local entries',()=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'bastilla-boundary-'));
  try{
    const root=path.join(base,'apps');fs.mkdirSync(root);
    fs.mkdirSync(path.join(root,'demo'));
    const external=path.join(base,'outside.txt');fs.writeFileSync(external,'fixture');
    const regular=path.join(root,'demo','index.html');fs.writeFileSync(regular,'demo');
    fs.symlinkSync(external,path.join(root,'demo','link.html'));
    fs.linkSync(external,path.join(root,'demo','hard.html'));
    fs.symlinkSync(base,path.join(root,'outside'));
    assert.equal(validAppId('demo'),true);
    for(const id of ['.','..','../demo','demo/../outside','demo\\outside']) assert.equal(validAppId(id),false);
    assert.equal(safeLocalPath(root,'demo/index.html','file'),regular);
    assert.equal(safeLocalPath(root,'demo/new.html','new-file'),path.join(root,'demo','new.html'));
    assert.equal(safeLocalPath(root,'demo/link.html','file'),null);
    assert.equal(safeLocalPath(root,'demo/link.html','new-file'),null);
    assert.equal(safeLocalPath(root,'demo/hard.html','new-file'),null);
    assert.equal(safeLocalPath(root,'outside/outside.txt','file'),null);
    assert.equal(safeLocalPath(root,'../outside.txt','file'),null);
    assert.equal(fs.readFileSync(external,'utf8'),'fixture');
  } finally {fs.rmSync(base,{recursive:true,force:true});}
});

test('only unchanged bundled preview bytes obtain the reviewed exception',()=>{
  const content=fs.readFileSync(new URL('../apps/hyper_com_module/index.html',import.meta.url));
  assert.equal(trustedPreview('hyper_com_module','index.html',content),true);
  assert.equal(trustedPreview('hyper_com_module','index.html',Buffer.concat([content,Buffer.from('changed')])),false);
  assert.equal(trustedPreview('another_app','index.html',content),false);
});
