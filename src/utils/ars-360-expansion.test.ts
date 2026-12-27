import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SphereExpansion } from './ars-360-expansion';

test('empty or unverified scope cannot close', () => {
  assert.throws(() => new SphereExpansion([]).close());
  const s = new SphereExpansion([{id:'cpu',description:'CPU benchmark'}]);
  assert.throws(() => s.close());
  s.record('cpu',{verdict:'FAIL',reference:'benchmark'});
  assert.equal(s.status().percent,0);
  assert.throws(() => s.close());
});
test('expansion revalidates inherited criteria and rollback restores closed scope', () => {
  const s = new SphereExpansion([{id:'cpu',description:'CPU benchmark'}]);
  s.record('cpu',{verdict:'PASS',reference:'benchmark'});
  s.close();
  assert.throws(() => s.record('cpu',{verdict:'FAIL',reference:'regression'}));
  assert.throws(() => s.expand('duplicate',[{id:'cpu',description:'duplicate'}]));
  assert.equal(s.status().version,1);
  s.expand('memory',[{id:'ram',description:'Memory benchmark'}]);
  assert.equal(s.status().unknown,2);
  s.record('ram',{verdict:'PASS',reference:'benchmark'});
  assert.equal(s.status().percent,50);
  assert.throws(() => s.close());
  assert.equal(s.rollback().percent,100);
  assert.equal(s.status().closed,true);
});
