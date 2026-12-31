#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const [sourceModules, destinationModules] = process.argv.slice(2);
if (!sourceModules || !destinationModules || !fs.existsSync(sourceModules)) {
  console.error('pack-runtime-node-modules: expected existing source and destination node_modules paths.');
  process.exit(1);
}

const sourceRoot = path.resolve(sourceModules);
const destinationRoot = path.resolve(destinationModules);
const requiredPackages = ['dotenv', 'express', 'vite', '@google/genai', '@modelcontextprotocol/sdk', 'zod', 'fflate'];
const visited = new Set();
const target = { os: 'linux', cpu: 'x64', libc: 'glibc' };

function supportsTarget(values, value) {
  if (!Array.isArray(values)) return true;
  return values.includes(value) && !values.includes(`!${value}`);
}

function supportsRuntimeTarget(manifest) {
  return supportsTarget(manifest.os, target.os)
    && supportsTarget(manifest.cpu, target.cpu)
    && supportsTarget(manifest.libc, target.libc);
}

function resolvePackageRoot(name, fromDirectory) {
  // Package root discovery must not depend on a CommonJS entry (an ESM-only
  // package may expose only subpaths). Never inherit dependencies from outside
  // the source node_modules tree or resolve against the build host.
  const inside = (p) => {const rel=path.relative(sourceRoot,p);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
  if (!/^(@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name)) throw new Error('invalid package name');
  let current = path.resolve(fromDirectory);
  while (inside(current)) {
    const candidates = [path.join(current,'node_modules',name)];
    if (path.basename(current)==='node_modules') candidates.unshift(path.join(current,name));
    for (const candidate of candidates) {
      const manifestPath=path.join(candidate,'package.json');
      if(!fs.existsSync(manifestPath)) continue;
      const resolved=fs.realpathSync(candidate);
      if(!inside(resolved)) throw new Error(`dependency "${name}" resolves outside node_modules`);
      const manifest=JSON.parse(fs.readFileSync(path.join(resolved,'package.json'),'utf8'));
      if(manifest.name!==name)continue;
      return {directory:resolved,manifest};
    }
    if(current===sourceRoot)break;
    current=path.dirname(current);
  }
  return null;
}

function copyPackage(name, fromDirectory, required = false) {
  const resolved = resolvePackageRoot(name, fromDirectory);
  if (!resolved) {
    if (required) throw new Error(`required runtime dependency "${name}" is missing from node_modules`);
    return;
  }
  if (!supportsRuntimeTarget(resolved.manifest)) return;

  const relative = path.relative(sourceRoot, resolved.directory);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`dependency "${name}" resolves outside node_modules`);
  }
  const destination = path.join(destinationRoot, relative);
  const key = resolved.directory;
  if (visited.has(key)) return;
  visited.add(key);

  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(resolved.directory, destination, {
    recursive: true,
    filter: (source) => {
      const relativePath = path.relative(resolved.directory, source);
      return relativePath === '' || relativePath.split(path.sep)[0] !== 'node_modules';
    },
  });

  const manifest = resolved.manifest;
  const optional=manifest.optionalDependencies||{};
  for (const dependency of Object.keys(manifest.dependencies||{}))
    if(!Object.hasOwn(optional,dependency)) copyPackage(dependency,resolved.directory,true);
  for (const dependency of Object.keys(optional)) copyPackage(dependency,resolved.directory,false);
  for (const dependency of Object.keys(manifest.peerDependencies||{}))
    copyPackage(dependency,resolved.directory,manifest.peerDependenciesMeta?.[dependency]?.optional!==true);

}

try {
  fs.rmSync(destinationRoot, { recursive: true, force: true });
  fs.mkdirSync(destinationRoot, { recursive: true });
  for (const name of requiredPackages) copyPackage(name, sourceRoot, true);
} catch (error) {
  fs.rmSync(destinationRoot, { recursive: true, force: true });
  console.error(`pack-runtime-node-modules: ${error.message}`);
  process.exit(1);
}
