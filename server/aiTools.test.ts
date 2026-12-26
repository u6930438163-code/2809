import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { executeShipAiTool, listWorkspaceFilesSafe, readWorkspaceFileSafe, SHIP_AI_TOOLS } from './aiTools.ts';

describe('SI 2809 Authorized Project, GitHub & Workspace Tools', () => {
  it('synthesizes a missing logical side without network access', async () => {
    const noFetch: typeof fetch = async () => { throw new Error('Network forbidden'); };
    const r = await executeShipAiTool('ars360_dual_sphere', {inputJson:'{"left":"P => Q"}'}, {fetchImpl:noFetch}) as {
      ok:boolean; globalEquivalent:boolean; right:string;
    };
    assert.equal(r.ok,true);
    assert.equal(r.globalEquivalent,true);
    assert.equal(r.right,'!Q => !P');
  });
  it('runs ARS-360 discovery without user input or a network call', async () => {
    const noFetch: typeof fetch = async () => { throw new Error('Network forbidden'); };
    const r = await executeShipAiTool('ars360_discover', {}, {fetchImpl:noFetch}) as {
      ok:boolean; mode:string; empiricalFactsDiscovered:number; equivalentExpressions:string[][];
    };
    assert.equal(r.ok,true);
    assert.equal(r.mode,'ZERO_OPERATOR_DATA');
    assert.equal(r.empiricalFactsDiscovered,0);
    assert.ok(r.equivalentExpressions.some(g=>g.includes('P => Q')&&g.includes('!Q => !P')));
  });
  it('declares valid JSON Schema tools with lowercase types', () => {
    assert.ok(SHIP_AI_TOOLS.length >= 6);
    for (const tool of SHIP_AI_TOOLS) {
      assert.equal(tool.type, 'function');
      assert.equal(tool.parameters.type, 'object');
      assert.ok(tool.name);
      assert.ok(tool.description.length > 10);
    }
  });

  it('executes github_repo_overview, github_list_files, and github_read_file via GitHub REST API without leaking token', async () => {
    const prevToken = process.env.GITHUB_TOKEN;
    const secret = 'ghp_ToolSecretTest2809';
    process.env.GITHUB_TOKEN = secret;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = (init?.headers || {}) as Record<string, string>;
      assert.equal(headers.Authorization, `Bearer ${secret}`);
      assert.equal(headers['User-Agent'], 'Statek-2809-Bridge/2.0');

      if (url === 'https://api.github.com/user') {
        return Response.json({ login: 'u6930438163-code' }, { headers: { 'x-ratelimit-remaining': '4990' } });
      }
      if (url === 'https://api.github.com/repos/u6930438163-code/2809') {
        return Response.json(
          {
            full_name: 'u6930438163-code/2809',
            private: false,
            pushed_at: '2026-12-21T18:55:49Z',
            permissions: { admin: true, push: true, pull: true },
          },
          { headers: { 'x-ratelimit-remaining': '4990' } }
        );
      }
      if (url.includes('/commits/main')) {
        return Response.json({ sha: 'cccab4e4d01c999' });
      }
      if (url.includes('/commits?sha=main')) {
        return Response.json([
          { sha: 'cccab4e4d01c', commit: { message: 'Update 2809', author: { name: '2809', date: '2026-12-21T18:55:49Z' } } },
        ]);
      }
      if (url.includes('/branches?')) {
        return Response.json([{ name: 'main' }]);
      }
      if (url.includes('/actions/runs?')) {
        return Response.json({ workflow_runs: [{ id: 1, name: 'CI', status: 'completed', conclusion: 'success' }] });
      }
      if (url.endsWith('/contents?ref=main')) {
        return Response.json([
          { name: 'package.json', path: 'package.json', type: 'file', size: 1240 },
          { name: 'server', path: 'server', type: 'dir', size: 0 },
          { name: 'src', path: 'src', type: 'dir', size: 0 },
        ]);
      }
      if (url.endsWith('/contents/package.json?ref=main')) {
        return Response.json({
          type: 'file',
          encoding: 'base64',
          size: 16,
          content: Buffer.from('{"name":"2809"}\n').toString('base64'),
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    try {
      const overview = (await executeShipAiTool('github_repo_overview', {}, { fetchImpl: mockFetch })) as {
        verification: { ok: boolean; login: string };
        rootFiles: Array<{ name: string }>;
        recentCommits: Array<{ sha: string }>;
      };
      assert.equal(overview.verification.ok, true);
      assert.equal(overview.verification.login, 'u6930438163-code');
      assert.ok(overview.rootFiles.some((f) => f.name === 'server'));
      assert.equal(overview.recentCommits[0].sha, 'cccab4e4');
      assert.ok(!JSON.stringify(overview).includes(secret));

      const listing = (await executeShipAiTool('github_list_files', { path: '' }, { fetchImpl: mockFetch })) as {
        ok: boolean;
        entries: Array<{ name: string }>;
      };
      assert.equal(listing.ok, true);
      assert.ok(listing.entries.some((e) => e.name === 'package.json'));

      const fileRes = (await executeShipAiTool('github_read_file', { path: 'package.json' }, { fetchImpl: mockFetch })) as {
        ok: boolean;
        content: string;
      };
      assert.equal(fileRes.ok, true);
      assert.match(fileRes.content, /"name":"2809"/);

      const blockedGitHub = (await executeShipAiTool('github_read_file', { path: '../secret' }, { fetchImpl: mockFetch })) as {
        ok: boolean;
      };
      assert.equal(blockedGitHub.ok, false);
    } finally {
      if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevToken;
    }
  });

  it('safely lists and reads workspace files while blocking .env, .git, data/, and traversal', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-tools-ws-'));
    try {
      fs.writeFileSync(path.join(tmp, '.env'), 'SECRET=topsecret\n');
      fs.writeFileSync(path.join(tmp, '.env.example'), 'PORT=3000\n');
      fs.writeFileSync(path.join(tmp, 'README.md'), '# Statek 2809\n');
      fs.mkdirSync(path.join(tmp, 'data'));
      fs.writeFileSync(path.join(tmp, 'data', 'vault.bin'), 'secret');
      fs.mkdirSync(path.join(tmp, 'src'));
      fs.writeFileSync(path.join(tmp, 'src', 'App.tsx'), 'export const App = () => null;');

      const rootList = listWorkspaceFilesSafe(tmp, '');
      assert.equal(rootList.ok, true);
      const names = (rootList.entries || []).map((e) => e.name);
      assert.ok(names.includes('README.md'));
      assert.ok(names.includes('.env.example'));
      assert.ok(names.includes('src'));
      assert.equal(names.includes('.env'), false);
      assert.equal(names.includes('data'), false);

      assert.equal(readWorkspaceFileSafe(tmp, '.env').ok, false);
      assert.equal(readWorkspaceFileSafe(tmp, 'data/vault.bin').ok, false);
      assert.equal(readWorkspaceFileSafe(tmp, '../etc/passwd').ok, false);
      assert.equal(readWorkspaceFileSafe(tmp, 'README.md').ok, true);
      assert.equal(readWorkspaceFileSafe(tmp, '.env.example').ok, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
