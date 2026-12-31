import { readdir, readFile, mkdir, cp, rm, lstat } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Firebase Hosting publishes ONLY the generated Vite manifest outputs.
// Files copied from public/ (including operator screenshots, PDFs and uploads)
// and unbundled src assets do not enter this allowlist.
const publicAsset = /^assets\/[a-zA-Z0-9_.-]+-[a-zA-Z0-9_-]{6,}\.(?:js|mjs|css|woff2?|ttf|svg|png|jpe?g|webp|avif|gif|ico|wasm)$/i;

export function collectAllowedAssets(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('Invalid Vite manifest');
  const files = new Set();
  for (const entry of Object.values(manifest)) {
    if (!entry || typeof entry !== 'object' || typeof entry.file !== 'string') throw new Error('Invalid manifest entry');
    for (const asset of [entry.file, ...(entry.css || []), ...(entry.assets || [])]) {
      if (typeof asset !== 'string' || !publicAsset.test(asset)) throw new Error('Unexpected non-public bundle asset: ' + asset);
      files.add(asset);
    }
  }
  if (![...files].some(file => /\.(?:m?js)$/.test(file))) throw new Error('No bundled JavaScript found');
  return [...files].sort();
}

export async function prepareFirebaseHosting(root) {
  const dist = join(root, 'dist');
  const out = join(root, 'dist-firebase');
  const manifest = JSON.parse(await readFile(join(dist, '.vite', 'manifest.json'), 'utf8'));
  const assets = collectAllowedAssets(manifest);
  const index = await readFile(join(dist, 'index.html'), 'utf8');
  for (const match of index.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)) {
    if (!assets.includes(match[1])) throw new Error('Index references unapproved asset: ' + match[1]);
  }
  const staticFiles = ['index.html'];
  // Include PWA assets only when explicitly added by the separate PWA integration.
  const entries = await readdir(dist);
  for (const name of ['manifest.webmanifest', 'bastilla-pwa.svg', 'firebase-pwa-sw.js']) {
    if (entries.includes(name)) staticFiles.push(name);
  }
  for (const file of [...staticFiles, ...assets]) {
    const stat = await lstat(join(dist, file));
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Not a regular build file: ' + file);
  }
  // Controlled sibling output path, never delete arbitrary user directories.
  await rm(out, { recursive: true, force: true });
  await mkdir(join(out, 'assets'), { recursive: true });
  for (const file of [...staticFiles, ...assets]) await cp(join(dist, file), join(out, file));
  console.log('Firebase staging: ' + (staticFiles.length + assets.length) + ' allowlisted public files; private uploads excluded.');
  return { files: [...staticFiles, ...assets], output: out };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  await prepareFirebaseHosting(root);
}
