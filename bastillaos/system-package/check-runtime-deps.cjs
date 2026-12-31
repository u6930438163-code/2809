#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const modulesDirectory = process.argv[2];
if (!modulesDirectory || !fs.existsSync(modulesDirectory)) {
  console.error('check-runtime-deps: production node_modules directory is missing.');
  process.exit(1);
}

const resolvedModulesDirectory = path.resolve(modulesDirectory);
const runtimeRequire = createRequire(path.join(path.dirname(resolvedModulesDirectory), 'server.mjs'));
const runtimeDependencies = ['dotenv', 'express', 'vite', '@google/genai', '@modelcontextprotocol/sdk/server/mcp.js', '@modelcontextprotocol/sdk/server/streamableHttp.js', 'zod', 'fflate'];

for (const dependency of runtimeDependencies) {
  try {
    const resolved=runtimeRequire.resolve(dependency);
    const relative=path.relative(resolvedModulesDirectory,fs.realpathSync(resolved));
    if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw new Error('outside packaged node_modules');
  } catch (error) {
    console.error(`check-runtime-deps: runtime dependency "${dependency}" cannot be resolved.`);
    process.exit(1);
  }
}
