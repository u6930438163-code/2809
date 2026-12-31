import {test} from 'node:test';import assert from 'node:assert/strict';import {validateSvlUi,splitSvlUi} from './svlUi';
const fence=String.fromCharCode(96).repeat(3);
test('valid declarative controls become draft-only UI',()=>{
 const r=splitSvlUi('before\n'+fence+'svl-ui\n'+JSON.stringify({components:[{type:'button',label:'Status',action:'/status'},{type:'select',options:['A','B']}]})+'\n'+fence+'\nafter');
 assert.deepEqual(r.map(x=>x.kind),['text','ui','text']);assert.equal(r[1].kind==='ui'&&r[1].components[0].action,'/status');
});
test('model cannot manufacture official-looking telemetry or executable markup',()=>{
 for(const type of ['status','metric','progress','terminal','table','bar_chart','iframe','script'])assert.equal(validateSvlUi({components:[{type,value:100}]}),null);
 assert.equal(validateSvlUi({components:[{type:'button',html:'<script>'}]}),null);
 assert.equal(validateSvlUi({components:[{type:'card',href:'https://example.com'}]}),null);
 assert.equal(validateSvlUi({components:Array(41).fill({type:'text'})}),null);
 assert.equal(splitSvlUi(fence+'svl-ui\n{"components":[{"type":"progress","value":90}]}\n'+fence)[0].kind,'blocked');
});
