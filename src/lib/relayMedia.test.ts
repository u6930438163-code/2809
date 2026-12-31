import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { makeRelayTestImage, validateRelayImage, RELAY_IMAGE_MAX_BYTES } from './relayMedia';

test('relay creates a deterministic, decodable RGB PNG and a digest over exact bytes', async () => {
  const image = await makeRelayTestImage();
  assert.deepEqual(await makeRelayTestImage(), image);
  assert.deepEqual(await validateRelayImage(image), image);
  const bytes = Buffer.from(image.data, 'base64');
  assert.equal(bytes.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(bytes.readUInt32BE(16), 32);
  assert.equal(bytes.readUInt32BE(20), 24);
  assert.equal(image.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.ok(bytes.length <= RELAY_IMAGE_MAX_BYTES);
  const idat = bytes.indexOf(Buffer.from('IDAT'));
  const pixels = inflateSync(bytes.subarray(idat + 4, idat + 4 + bytes.readUInt32BE(idat - 4)));
  assert.equal(pixels.length, 24 * (32 * 3 + 1));
  assert.deepEqual(Array.from(pixels.subarray(0, 4)), [0, 25, 68, 95]);
  assert.notDeepEqual(pixels.subarray(1,4), pixels.subarray(25,28));
});

test('relay rejects altered payloads, wrong hashes, invalid MIME, bad encoding and oversized data', async () => {
  const image = await makeRelayTestImage();
  assert.equal(await validateRelayImage({ ...image, sha256: '0'.repeat(64) }), null);
  assert.equal(await validateRelayImage({ ...image, sha256: image.sha256.toUpperCase() }), null);
  assert.equal(await validateRelayImage({ ...image, mimeType: 'image/svg+xml' }), null);
  assert.equal(await validateRelayImage({ ...image, data: 'data:image/png;base64,' + image.data }), null);
  assert.equal(await validateRelayImage({ ...image, data: 'https://example.com/image.png' }), null);
  assert.equal(await validateRelayImage({ ...image, url: 'https://example.com' }), null);
  assert.equal(await validateRelayImage({ ...image, data: Buffer.alloc(RELAY_IMAGE_MAX_BYTES + 1).toString('base64') }), null);
  const bytes = Buffer.from(image.data, 'base64');
  bytes[45] ^= 1;
  assert.equal(await validateRelayImage({ ...image, data: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex') }), null);
  bytes.writeUInt32BE(10000, 16);
  assert.equal(await validateRelayImage({ ...image, data: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex') }), null);
  const bad = Buffer.from('not PNG');
  assert.equal(await validateRelayImage({ ...image, data: bad.toString('base64'), sha256: createHash('sha256').update(bad).digest('hex') }), null);
});
