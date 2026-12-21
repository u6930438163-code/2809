import test from 'node:test';
import assert from 'node:assert/strict';
import {githubCommand} from './github.ts';
test('GitHub 2809 limits chat to public repository reads', async()=>{
  const mock:typeof fetch=async (url,options)=>{
    assert.equal(String(url),'https://api.github.com/repos/u6930438163-code/2809/contents/src/a%20b?ref=main');
    assert.equal(options?.headers,undefined);
    return Response.json({encoding:'base64',content:'b2s=',size:2});
  };
  assert.match(await githubCommand('gh file src/a b',mock),/    ok/);
  assert.match(await githubCommand('gh file ../secret',mock),/gh status/);
  assert.match(await githubCommand('gh status',async()=>new Response(null,{status:403})),/403/);
});
