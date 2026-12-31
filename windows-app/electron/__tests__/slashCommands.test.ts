import { describe, expect, it } from 'vitest';
import { parseSlashCommand } from '../slashCommands';

describe('parseSlashCommand', () => {
  it('returns none for natural language messages', () => {
    expect(parseSlashCommand('Sprawdź wolne miejsce na dysku C')).toEqual({ kind: 'none' });
  });

  it('parses /ps and /cmd commands with arguments', () => {
    expect(parseSlashCommand('/ps Get-Volume')).toEqual({
      kind: 'tool',
      slash: '/ps',
      toolName: 'run_powershell',
      args: { command: 'Get-Volume' },
    });

    expect(parseSlashCommand('/cmd ipconfig /all')).toEqual({
      kind: 'tool',
      slash: '/cmd',
      toolName: 'run_cmd',
      args: { command: 'ipconfig /all' },
    });
  });

  it('parses /sysinfo, /ls, /read, /open, /procs, /clear, /help', () => {
    expect(parseSlashCommand('/sysinfo')).toEqual({
      kind: 'tool',
      slash: '/sysinfo',
      toolName: 'system_info',
      args: {},
    });

    expect(parseSlashCommand('/ls C:\\Users')).toEqual({
      kind: 'tool',
      slash: '/ls',
      toolName: 'list_directory',
      args: { path: 'C:\\Users' },
    });

    expect(parseSlashCommand('/ls')).toEqual({
      kind: 'tool',
      slash: '/ls',
      toolName: 'list_directory',
      args: {},
    });

    expect(parseSlashCommand('/read README.md')).toEqual({
      kind: 'tool',
      slash: '/read',
      toolName: 'read_file',
      args: { path: 'README.md' },
    });

    expect(parseSlashCommand('/open https://example.com')).toEqual({
      kind: 'tool',
      slash: '/open',
      toolName: 'open_path_or_url',
      args: { target: 'https://example.com' },
    });

    expect(parseSlashCommand('/procs chrome')).toEqual({
      kind: 'tool',
      slash: '/procs',
      toolName: 'list_processes',
      args: { filter: 'chrome' },
    });

    expect(parseSlashCommand('/clear')).toEqual({ kind: 'clear' });
    expect(parseSlashCommand('/help')).toEqual({ kind: 'help' });
  });

  it('returns invalid for missing required args or unknown slash commands', () => {
    expect(parseSlashCommand('/ps').kind).toBe('invalid');
    expect(parseSlashCommand('/cmd   ').kind).toBe('invalid');
    expect(parseSlashCommand('/read').kind).toBe('invalid');
    expect(parseSlashCommand('/open').kind).toBe('invalid');
    expect(parseSlashCommand('/nieznana').kind).toBe('invalid');
  });
});
