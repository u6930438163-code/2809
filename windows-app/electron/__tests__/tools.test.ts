import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executeTool } from '../tools';

describe('Windows tools executor', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-win-tools-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('writes, reads, lists and searches files safely inside working directory', async () => {
    const writeRes = await executeTool(
      'write_file',
      { path: 'sub/raport-2810.txt', content: 'Witaj w SYSTEM 2810!' },
      { workingDirectory: tmpDir }
    );
    expect(writeRes.ok).toBe(true);

    const readRes = await executeTool(
      'read_file',
      { path: 'sub/raport-2810.txt' },
      { workingDirectory: tmpDir }
    );
    expect(readRes.ok).toBe(true);
    expect(readRes.stdout).toContain('Witaj w SYSTEM 2810!');

    const listRes = await executeTool('list_directory', { path: 'sub' }, { workingDirectory: tmpDir });
    expect(listRes.ok).toBe(true);
    expect(listRes.stdout).toContain('raport-2810.txt');

    const searchRes = await executeTool(
      'search_files',
      { directory: '.', pattern: '*.txt' },
      { workingDirectory: tmpDir }
    );
    expect(searchRes.ok).toBe(true);
    expect(searchRes.stdout).toContain('raport-2810.txt');
  });

  it('returns host diagnostics via system_info', async () => {
    const res = await executeTool('system_info', {}, { workingDirectory: tmpDir });
    expect(res.ok).toBe(true);
    expect(res.stdout).toContain('Host:');
    expect(res.stdout).toContain('CPU:');
    expect(res.stdout).toContain('RAM:');
  });

  it('runs shell commands and captures stdout and exitCode', async () => {
    const res = await executeTool(
      'run_powershell',
      { command: 'echo bastilla-ok' },
      { workingDirectory: tmpDir }
    );
    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain('bastilla-ok');

    const failRes = await executeTool(
      'run_cmd',
      { command: 'exit 7' },
      { workingDirectory: tmpDir }
    );
    expect(failRes.ok).toBe(false);
    expect(failRes.exitCode).toBe(7);
  });

  it('supports clipboard and open_path_or_url through runtime hooks', async () => {
    let clip = 'initial';
    const openedUrls: string[] = [];

    const read1 = await executeTool('clipboard_read', {}, {
      workingDirectory: tmpDir,
      hooks: { clipboardRead: () => clip },
    });
    expect(read1.stdout).toBe('initial');

    const write1 = await executeTool(
      'clipboard_write',
      { text: 'SYSTEM 2810' },
      {
        workingDirectory: tmpDir,
        hooks: { clipboardWrite: (t) => { clip = t; } },
      }
    );
    expect(write1.ok).toBe(true);
    expect(clip).toBe('SYSTEM 2810');

    const openRes = await executeTool(
      'open_path_or_url',
      { target: 'https://github.com' },
      {
        workingDirectory: tmpDir,
        hooks: { openExternal: async (u) => { openedUrls.push(u); } },
      }
    );
    expect(openRes.ok).toBe(true);
    expect(openedUrls).toEqual(['https://github.com']);
  });
});
