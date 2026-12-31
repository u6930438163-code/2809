import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentEvent } from '../../shared/types';
import { BastillaAgentEngine } from '../agentEngine';
import { DesktopStorage } from '../storage';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('BastillaAgentEngine tool-calling loops', () => {
  let tmpDir: string;
  let workDir: string;
  let storage: DesktopStorage;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-agent-data-'));
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-agent-work-'));
    storage = new DesktopStorage(tmpDir);
    storage.updateSettings({ workingDirectory: workDir });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it('executes Gemini multi-step tool-calling loop in autonomous mode', async () => {
    storage.updateSettings({
      provider: 'gemini',
      executionMode: 'autonomous',
      geminiApiKey: 'test-gemini-key-1234',
      geminiModel: 'gemini-2.5-flash',
    });

    let callCount = 0;
    const mockFetch: typeof fetch = async (_url, init) => {
      callCount++;
      if (callCount === 1) {
        return jsonResponse({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  {
                    functionCall: {
                      name: 'write_file',
                      args: { path: 'notatka.txt', content: 'Utworzono przez Gemini' },
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      const parsedBody = JSON.parse(String(init?.body ?? '{}'));
      const lastTurn = parsedBody.contents[parsedBody.contents.length - 1];
      expect(lastTurn.parts[0].functionResponse.name).toBe('write_file');
      expect(lastTurn.parts[0].functionResponse.response.ok).toBe(true);
      return jsonResponse({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: 'Zapisałam plik `notatka.txt` w Twoim katalogu roboczym.' }],
            },
          },
        ],
      });
    };

    const events: AgentEvent[] = [];
    const engine = new BastillaAgentEngine({
      storage,
      emit: (e) => events.push(e),
      fetchImpl: mockFetch,
    });

    const session = storage.createSession('Test Gemini');
    const updated = await engine.runUserMessageAndWait(session.id, 'Zapisz notatkę');

    expect(callCount).toBe(2);
    expect(fs.readFileSync(path.join(workDir, 'notatka.txt'), 'utf8')).toBe('Utworzono przez Gemini');
    const lastMsg = updated.messages[updated.messages.length - 1];
    expect(lastMsg.role).toBe('assistant');
    expect(lastMsg.content).toContain('notatka.txt');
    expect(lastMsg.toolCalls?.[0]?.status).toBe('success');
  });

  it('handles user rejection in confirm mode without executing the mutating tool', async () => {
    storage.updateSettings({
      provider: 'gemini',
      executionMode: 'confirm',
      geminiApiKey: 'test-gemini-key-1234',
    });

    let callCount = 0;
    const mockFetch: typeof fetch = async (_url, init) => {
      callCount++;
      if (callCount === 1) {
        return jsonResponse({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  {
                    functionCall: {
                      name: 'write_file',
                      args: { path: 'zablokowany.txt', content: 'nie powinno istnieć' },
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      const parsedBody = JSON.parse(String(init?.body ?? '{}'));
      const lastTurn = parsedBody.contents[parsedBody.contents.length - 1];
      expect(lastTurn.parts[0].functionResponse.response.rejectedByUser).toBe(true);
      return jsonResponse({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: 'Rozumiem — odrzuciłeś zapis pliku, nic nie zmieniłam.' }],
            },
          },
        ],
      });
    };

    const engine = new BastillaAgentEngine({
      storage,
      emit: (event) => {
        if (event.type === 'tool_approval_required') {
          setTimeout(() => {
            engine.resolveApproval(event.payload.approvalId, false);
          }, 10);
        }
      },
      fetchImpl: mockFetch,
    });

    const session = storage.createSession('Test Rejection');
    const updated = await engine.runUserMessageAndWait(session.id, 'Utwórz plik zablokowany.txt');

    expect(fs.existsSync(path.join(workDir, 'zablokowany.txt'))).toBe(false);
    const lastMsg = updated.messages[updated.messages.length - 1];
    expect(lastMsg.toolCalls?.[0]?.status).toBe('rejected');
    expect(lastMsg.content).toContain('odrzuciłeś');
  });

  it('executes OpenAI-compatible / vLLM tool-calling loop', async () => {
    fs.writeFileSync(path.join(workDir, 'projekt.md'), '# Test', 'utf8');
    storage.updateSettings({
      provider: 'openai',
      executionMode: 'confirm',
      openaiBaseUrl: 'http://127.0.0.1:8000/v1',
      openaiModel: 'openai/gpt-oss-20b',
      openaiApiKey: 'local-key',
    });

    let step = 0;
    const mockFetch: typeof fetch = async () => {
      step++;
      if (step === 1) {
        return jsonResponse({
          choices: [
            {
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'list_directory',
                      arguments: JSON.stringify({ path: '.' }),
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      return jsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content: 'W katalogu roboczym znalazłam plik `projekt.md`.',
            },
          },
        ],
      });
    };

    const engine = new BastillaAgentEngine({
      storage,
      emit: () => {},
      fetchImpl: mockFetch,
    });

    const session = storage.createSession('Test OpenAI');
    const updated = await engine.runUserMessageAndWait(session.id, 'Sprawdź pliki w katalogu');

    expect(step).toBe(2);
    const lastMsg = updated.messages[updated.messages.length - 1];
    expect(lastMsg.toolCalls?.[0]?.toolName).toBe('list_directory');
    expect(lastMsg.toolCalls?.[0]?.status).toBe('success');
    expect(lastMsg.content).toContain('projekt.md');
  });

  it('runs offline slash commands without any API key', async () => {
    const engine = new BastillaAgentEngine({
      storage,
      emit: () => {},
    });

    const session = storage.createSession('Offline');
    const afterSysinfo = await engine.runUserMessageAndWait(session.id, '/sysinfo');
    expect(afterSysinfo.messages.length).toBe(2);
    expect(afterSysinfo.messages[1].toolCalls?.[0]?.toolName).toBe('system_info');
    expect(afterSysinfo.messages[1].toolCalls?.[0]?.status).toBe('success');

    const afterClear = await engine.runUserMessageAndWait(session.id, '/clear');
    expect(afterClear.messages.length).toBe(0);
  });

  it('bridges to SYSTEM 2810 backend and verifies connection', async () => {
    storage.updateSettings({
      provider: 'system2810',
      system2810Url: 'http://127.0.0.1:3000',
      system2810Token: 'op-secret-token',
    });

    const mockFetch: typeof fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/api/health')) {
        return jsonResponse({ ok: true });
      }
      expect(urlStr).toBe('http://127.0.0.1:3000/api/chat');
      const headers = init?.headers as Record<string, string>;
      expect(headers['X-Operator-Token']).toBe('op-secret-token');
      return jsonResponse({
        aiMessage: {
          content: 'Melduję się z backendu SYSTEM 2810!',
          provider: 'SYSTEM 2810',
          modelId: 'vllm-2810',
        },
      });
    };

    const engine = new BastillaAgentEngine({
      storage,
      emit: () => {},
      fetchImpl: mockFetch,
    });

    const health = await engine.testConnection();
    expect(health.ok).toBe(true);

    const session = storage.createSession('Bridge');
    const updated = await engine.runUserMessageAndWait(session.id, 'Status systemu');
    expect(updated.messages[1].content).toContain('Melduję się z backendu SYSTEM 2810!');
  });
});
