import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { analyzePlusVision, getPlusVisionStatus, PLUS_VISION_MAX_BYTES, PLUS_VISION_MODEL, type PlusVisionRequest } from './plusVision';

// A real 1×1 PNG encoded as input data; no real user data, URLs, or external traffic.
const onePixel: PlusVisionRequest = {
  mimeType: 'image/png',
  imageBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AFAAMLAQp0cW+UAAAAAElFTkSuQmCC',
  prompt: 'Co widać?',
};
const env = { GEMINI_API_KEY: 'test-credential-not-real' };
const neverCalled = async () => { throw Error('Should not call backend'); };

function checkFailure(result: Awaited<ReturnType<typeof analyzePlusVision>>, code: string) {
  assert.equal(result.ok, false);
  assert.equal(result.verifiedLive, false);
  assert.equal(result.provider, 'gemini');
  assert.equal(result.model, PLUS_VISION_MODEL);
  if (!result.ok) assert.equal(result.code, code);
}

test('Vision advertises exact Gemini model and no fabricated provider status', () => {
  assert.equal(getPlusVisionStatus({}).availability, 'unconfigured');
  assert.equal(getPlusVisionStatus({ GEMINI_API_KEY: ' none ' }).configured, false);
  assert.equal(getPlusVisionStatus(env).availability, 'configured_unverified');
  assert.equal(getPlusVisionStatus({ ...env, PLUS_VISION_ENABLED: 'false' }).availability, 'disabled');
});

test('Vision validates and passes image bytes and prompt to the specific injected backend', async () => {
  let calls = 0;
  const result = await analyzePlusVision(onePixel, { env, backend: async (input, key, signal) => {
    calls++;
    assert.equal(input.mimeType, 'image/png');
    assert.equal(input.imageBase64, onePixel.imageBase64);
    assert.equal(input.prompt, onePixel.prompt);
    assert.equal(input.bytes, Buffer.from(onePixel.imageBase64, 'base64').length);
    assert.deepEqual([input.width, input.height], [1, 1]);
    assert.equal(key, env.GEMINI_API_KEY);
    assert.equal(signal.aborted, false);
    return 'Jeden piksel';
  }});
  assert.equal(calls, 1);
  assert.equal(result.ok, true);
  assert.equal(result.verifiedLive, false); // mock is not proof of actual model inference
  if (result.ok) assert.equal(result.text, 'Jeden piksel');
});

test('Vision rejects MIME mismatches, bad base64, URLs, excessive dimensions and payloads before provider call', async () => {
  const options = { env, backend: neverCalled };
  checkFailure(await analyzePlusVision(null, options), 'INVALID_INPUT');
  checkFailure(await analyzePlusVision({ ...onePixel, imageBase64: 'https://example.com/image.png' }, options), 'INVALID_INPUT');
  checkFailure(await analyzePlusVision({ ...onePixel, imageBase64: 'data:image/png;base64,' + onePixel.imageBase64 }, options), 'INVALID_INPUT');
  checkFailure(await analyzePlusVision({ ...onePixel, url: 'http://127.0.0.1' }, options), 'INVALID_INPUT');
  checkFailure(await analyzePlusVision({ ...onePixel, imageBase64: 'Zg=+' }, options), 'INVALID_INPUT');
  checkFailure(await analyzePlusVision({ ...onePixel, imageBase64: 'Zh==' }, options), 'INVALID_INPUT');
  checkFailure(await analyzePlusVision({ ...onePixel, mimeType: 'image/jpeg' }, options), 'UNSUPPORTED_IMAGE');
  checkFailure(await analyzePlusVision({ ...onePixel, mimeType: 'image/svg+xml' }, options), 'UNSUPPORTED_IMAGE');
  checkFailure(await analyzePlusVision({ ...onePixel, prompt: 'a'.repeat(6001) }, options), 'INVALID_INPUT');
  checkFailure(await analyzePlusVision({ ...onePixel, imageBase64: Buffer.alloc(PLUS_VISION_MAX_BYTES + 1).toString('base64') }, options), 'IMAGE_TOO_LARGE');
  const largeDimensions = Buffer.from(onePixel.imageBase64, 'base64');
  largeDimensions.writeUInt32BE(0x7fffffff, 16);
  checkFailure(await analyzePlusVision({ ...onePixel, imageBase64: largeDimensions.toString('base64') }, options), 'UNSUPPORTED_IMAGE');
});

test('Vision fails closed when disabled or without a valid Gemini secret', async () => {
  checkFailure(await analyzePlusVision(onePixel, { env: {}, backend: neverCalled }), 'VISION_UNCONFIGURED');
  checkFailure(await analyzePlusVision(onePixel, { env: { ...env, PLUS_VISION_ENABLED: 'false' }, backend: neverCalled }), 'VISION_DISABLED');
});

test('Vision redacts credentials, bounds text and returns safe provider errors', async () => {
  const quota = await analyzePlusVision(onePixel, { env, backend: async () => { throw { status: 429, message: env.GEMINI_API_KEY }; } });
  checkFailure(quota, 'VISION_QUOTA');
  assert.ok(!JSON.stringify(quota).includes(env.GEMINI_API_KEY));
  checkFailure(await analyzePlusVision(onePixel, { env, backend: async () => { throw { status: 403, message: env.GEMINI_API_KEY }; } }), 'VISION_PROVIDER_AUTH');
  checkFailure(await analyzePlusVision(onePixel, { env, backend: async () => { throw Error(env.GEMINI_API_KEY); } }), 'VISION_PROVIDER_UNAVAILABLE');
  checkFailure(await analyzePlusVision(onePixel, { env, backend: async () => '   ' }), 'VISION_EMPTY_RESPONSE');
  const success = await analyzePlusVision(onePixel, { env, backend: async () => env.GEMINI_API_KEY + 'a'.repeat(20000) });
  assert.equal(success.ok, true);
  if (success.ok) {
    assert.equal(success.text.length, 16000);
    assert.ok(!success.text.includes(env.GEMINI_API_KEY));
  }
});

test('Vision times out and signals abort without returning provider error internals', async () => {
  let sawAbort = false;
  const result = await analyzePlusVision(onePixel, { env, timeoutMs: 10, backend: async (_r, _k, signal) => new Promise((_res, reject) => {
    signal.addEventListener('abort', () => { sawAbort = true; reject(Error('internal credentials')); }, { once: true });
  }) });
  checkFailure(result, 'VISION_TIMEOUT');
  assert.equal(sawAbort, true);
});

test('Vision accepts structurally valid JPEG and WebP files with the correct dimensions', async () => {
  const images: PlusVisionRequest[] = [
    { mimeType: 'image/jpeg', imageBase64: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAMDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDjKKKK+dP3E//Z' },
    { mimeType: 'image/webp', imageBase64: 'UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoDAAIAAUAmJaACdLoB+AADsAD+8ql//KVeCxujz/9Lg/S4P0uD/0XAAAA=' },
  ];
  for (const image of images) {
    const result = await analyzePlusVision(image, { env, backend: async (input) => {
      assert.deepEqual([input.width, input.height], [3, 2]);
      return 'Obraz 3 × 2';
    }});
    assert.equal(result.ok, true);
  }
});

test('Gemini SDK sends inline image to the official endpoint without tools or remote persistence (mock HTTP)', async (t) => {
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  t.mock.method(globalThis, 'fetch', async (input: Request | string | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const body = await request.json() as Record<string, unknown>;
    requests.push({ url: request.url, body });
    assert.equal(request.headers.get('x-goog-api-key'), env.GEMINI_API_KEY);
    return Response.json({ object: 'interaction', id: 'mock-vision', status: 'completed', model: PLUS_VISION_MODEL, output_text: 'Opis testowy' });
  });
  const result = await analyzePlusVision(onePixel, { env });
  assert.equal(result.ok, true);
  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.equal(new URL(request.url).origin, 'https://generativelanguage.googleapis.com');
  assert.match(new URL(request.url).pathname, /\/interactions$/);
  assert.equal(request.body.model, PLUS_VISION_MODEL);
  assert.equal(request.body.store, false);
  assert.equal('tools' in request.body, false);
  assert.deepEqual(request.body.input, [
    { type: 'text', text: onePixel.prompt },
    { type: 'image', data: onePixel.imageBase64, mime_type: onePixel.mimeType },
  ]);
  // The HTTP response is a local stub, not a real inference.
});
