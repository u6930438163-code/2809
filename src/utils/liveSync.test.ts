import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { followRevision, canReload } from './liveSync.ts';

test('coalesces duplicate frames and follows changes during a read', async () => {
  let reads = 0;
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const sync = followRevision(async () => {
    reads++;
    await gate;
  });
  for (const rev of ['a', 'a', 'b', 'c', 'c']) sync.notify(rev);
  assert.equal(reads, 1);
  finish();
  await delay(0);
  sync.notify('c');
  assert.equal(reads, 2);
  sync.close();
  sync.notify('d');
  assert.equal(reads, 2);
});

test('retries a failed snapshot and cancels pending retries on disconnect', async () => {
  let reads = 0;
  const sync = followRevision(async () => {
    if (++reads === 1) throw Error('offline');
  }, 1);
  sync.notify('v');
  await delay(30);
  assert.equal(reads, 2);
  sync.close();
  const stopped = followRevision(async () => {
    reads++;
    throw Error('offline');
  }, 5);
  stopped.notify('v');
  await delay(0);
  stopped.close();
  await delay(15);
  assert.equal(reads, 3);
});

test('never reload in the background, during work or with a draft', () => {
  assert.equal(canReload(false, false, true), true);
  assert.equal(canReload(true, false, true), false);
  assert.equal(canReload(false, true, true), false);
  assert.equal(canReload(false, false, false), false);
});
