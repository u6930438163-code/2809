import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeOperatorAuth } from '../src/lib/nativeOperatorAuth.ts';

test('native owner loopback accepts exact local port and rejects other browser origins',()=>{
  const keys=['SVL_NATIVE_MODE','SVL_OPERATOR_TOKEN'];
  const original=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  process.env.SVL_NATIVE_MODE='true';process.env.SVL_OPERATOR_TOKEN='a'.repeat(48);
  try{
    function check(extra={}){
      const headers={host:'localhost:3000','x-svl-native-token':process.env.SVL_OPERATOR_TOKEN,...extra};
      const req={get(k){return headers[k];},socket:{localPort:3000,remoteAddress:'127.0.0.1'},path:'/api/apps/list'};
      const state={code:200,next:false};
      const res={locals:{},set(){return this;},status(c){state.code=c;return this;},json(){return this;}};
      nativeOperatorAuth(req,res,()=>state.next=true);return state;
    }
    assert.deepEqual(check(),{code:200,next:true});
    assert.deepEqual(check({'sec-fetch-site':'same-origin',origin:'http://localhost:3000'}),{code:401,next:false});
    assert.deepEqual(check({host:'localhost:3001'}),{code:403,next:false});
    assert.deepEqual(check({'sec-fetch-site':'same-site'}),{code:403,next:false});
    assert.deepEqual(check({origin:'null'}),{code:403,next:false});
    assert.deepEqual(check({'x-svl-native-token':'b'.repeat(48)}),{code:401,next:false});
  }finally{for(const key of keys){if(original[key]===undefined)delete process.env[key];else process.env[key]=original[key];}}
});
