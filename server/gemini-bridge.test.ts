import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

test('legacy provider is not imported by the application or its chat processor', () => {
  for (const path of ['server.ts', 'server/ship-computer.ts', 'vite.config.ts']) {
    const source = fs.readFileSync(path, 'utf8');
    assert.doesNotMatch(source, /from ['"].*gemini-bridge|shipGeminiBridge|@google\/genai/);
  }
  const processor = fs.readFileSync('server/ship-computer.ts', 'utf8');
  assert.doesNotMatch(processor, /useGemini|generateLocalAutonomousSpeech|sanitizeUncensoredOutput/);
  assert.match(processor, /analyzeOnly: true/);
});
