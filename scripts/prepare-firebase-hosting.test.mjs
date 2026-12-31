import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { collectAllowedAssets, prepareFirebaseHosting } from './prepare-firebase-hosting.mjs';

test('manifest allowlist rejects traversal and uploaded media', () => {
  for (const file of ['../private.txt', 'assets/aistudio/Screenshot.jpg', 'assets/report-123456.pdf', 'assets/index-AbCdEf.js.map']) {
    assert.throws(() => collectAllowedAssets({ entry: { file } }));
  }
});

test('Firebase public staging contains only manifest assets and the index', async () => {
  const root = await mkdtemp(join(tmpdir(), 'firebase-staging-test-'));
  try {
    const dist = join(root, 'dist');
    await mkdir(join(dist, '.vite'), { recursive: true });
    await mkdir(join(dist, 'assets', 'aistudio'), { recursive: true });
    await mkdir(join(dist, 'src', 'assets'), { recursive: true });
    await writeFile(join(dist, 'index.html'), '<script type="module" src="/assets/index-AbCdEf.js"></script>');
    await writeFile(join(dist, 'assets', 'index-AbCdEf.js'), 'console.log("app")');
    await writeFile(join(dist, 'assets', 'aistudio', 'private.jpg'), 'private');
    await writeFile(join(dist, 'src', 'assets', 'private.pdf'), 'private');
    await writeFile(join(dist, 'credentials.json'), 'private');
    await writeFile(join(dist, '.vite', 'manifest.json'), JSON.stringify({'index.html': { file: 'assets/index-AbCdEf.js', isEntry: true }}));
    const result = await prepareFirebaseHosting(root);
    assert.deepEqual(result.files, ['index.html', 'assets/index-AbCdEf.js']);
    assert.deepEqual((await readdir(result.output)).sort(), ['assets', 'index.html']);
    assert.deepEqual(await readdir(join(result.output, 'assets')), ['index-AbCdEf.js']);
  } finally { await rm(root, { recursive: true, force: true }); }
});
