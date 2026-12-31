import { describe, expect, it } from 'vitest';
import { classifyToolRisk, requiresApproval } from '../security';

describe('security risk classifier & approval policy', () => {
  it('classifies read-only tools correctly and auto-approves them', () => {
    const readOnly = [
      'system_info',
      'list_directory',
      'read_file',
      'list_processes',
      'search_files',
      'clipboard_read',
    ] as const;

    for (const tool of readOnly) {
      const risk = classifyToolRisk(tool, {});
      expect(risk.level).toBe('read-only');
      expect(requiresApproval(risk, 'confirm')).toBe(false);
      expect(requiresApproval(risk, 'autonomous')).toBe(false);
    }
  });

  it('classifies normal shell/write tools as mutating', () => {
    const psRisk = classifyToolRisk('run_powershell', { command: 'Get-Process | Select -First 5' });
    expect(psRisk.level).toBe('mutating');
    expect(requiresApproval(psRisk, 'confirm', false)).toBe(true);
    expect(requiresApproval(psRisk, 'autonomous', false)).toBe(false);
    expect(requiresApproval(psRisk, 'confirm', true)).toBe(false);

    const writeRisk = classifyToolRisk('write_file', { path: 'C:\\Users\\Operator\\notes.txt', content: 'ok' });
    expect(writeRisk.level).toBe('mutating');
    expect(requiresApproval(writeRisk, 'confirm')).toBe(true);
    expect(requiresApproval(writeRisk, 'autonomous')).toBe(false);
  });

  it('detects high-risk destructive commands and forces approval even in autonomous mode', () => {
    const dangerousCommands = [
      'format C: /fs:NTFS',
      'diskpart /s wipe.txt',
      'Remove-Item -Recurse -Force C:\\',
      'rd /s /q C:\\Windows',
      'shutdown /p',
      'Stop-Computer -Force',
      'bcdedit /deletevalue safeboot',
      'reg delete HKLM\\SYSTEM\\CurrentControlSet',
    ];

    for (const command of dangerousCommands) {
      const risk = classifyToolRisk('run_powershell', { command });
      expect(risk.level).toBe('destructive');
      expect(requiresApproval(risk, 'confirm', false)).toBe(true);
      expect(requiresApproval(risk, 'autonomous', false)).toBe(true);
      expect(requiresApproval(risk, 'autonomous', true)).toBe(true);
    }
  });

  it('marks writes to critical Windows system directories as destructive', () => {
    const risk = classifyToolRisk('write_file', {
      path: 'C:\\Windows\\System32\\drivers\\etc\\hosts',
      content: '127.0.0.1 test',
    });
    expect(risk.level).toBe('destructive');
    expect(requiresApproval(risk, 'autonomous')).toBe(true);
  });
});
