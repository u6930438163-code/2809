import { readdir, readFile, mkdir, cp, rm, stat } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Allow only production bundle files and explicitly named installability assets.
// AI Studio uploads, source assets, PDFs, private logs and source maps are excluded.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'dist');
const out = join(root, 'dist-firebase');
const assetPattern = /^[a-zA-Z0-9_.-]+-[a-zA-Z0-9_-]{6,}\.(?:js|css|woff2?|ttf|svg|png|jpe?g|webp|avif|gif|ico)$/i;
const staticFiles = ['index.html', 'manifest.webmanifest', 'bastilla-pwa.svg', 'firebase-pwa-sw.js'];
const indexSource = await readFile(join(src, 'index.html'), 'utf8');
if (!indexSource.includes('/assets/')) throw new Error('Production bundle missing. Run bun run build first.');
const entries = await readdir(join(src, 'assets'), { withFileTypes: true });
const assets = entries.filter(e => e.isFile() && assetPattern.test(e.name)).map(e => e.name);
if (!assets.some(name => name.endsWith('.js'))) throw new Error('No bundled JavaScript found');
for (const match of indexSource.matchAll(/(?:src|href)="\/assets\/([^"]+)"/g)) {
  if (!assets.includes(match[1])) throw new Error('Unapproved index asset: ' + match[1]);
}
for (const file of staticFiles) {
  if (!(await stat(join(src, file))).isFile()) throw new Error('Missing build file: ' + file);
}
// Fixed sibling output, never remove an arbitrary path.
await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'assets'), { recursive: true });
for (const file of staticFiles) await cp(join(src, file), join(out, file));
for (const file of assets) await cp(join(src, 'assets', file), join(out, 'assets', file));
console.log('Prepared ' + (assets.length + staticFiles.length) + ' allowlisted Firebase Hosting files; uploads excluded.');
