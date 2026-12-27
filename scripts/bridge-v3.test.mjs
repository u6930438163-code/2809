import { fork } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { client, hash, SIZE } from "./bridge-v3.mjs";
const root = await mkdtemp("./bridge-test-"),
  children = [],
  file = new URL("./bridge-v3.mjs", import.meta.url);
function start(mode, env) {
  const child = fork(file, [mode], { silent: true, env: { ...env } });
  children.push(child);
  child.stderr.pipe(process.stderr);
  return child;
}
async function endpoint(name, peer) {
  const key = randomBytes(32).toString("hex");
  const child = start("serve", {
    BRIDGE_ROOT: root + "/" + name,
    BRIDGE_KEY: key,
    PORT: "0",
    ...(peer ? { BRIDGE_PEER: peer.base, BRIDGE_PEER_KEY: peer.key } : {}),
  });
  const base = "http://127.0.0.1:" + (await once(child, "message"))[0];
  return { base, key, ...client(base, key) };
}
async function verify(dst, id, expected) {
  const r = await fetch(dst.base + "/data/" + id, {
    headers: { authorization: "Bearer " + dst.key },
  });
  assert.equal(r.status, 200);
  const h = createHash("sha256");
  let n = 0;
  for await (const b of r.body) {
    n += b.length;
    h.update(b);
  }
  assert.equal(h.digest("hex"), expected);
  return n;
}
try {
  const b = await endpoint("b"),
    a = await endpoint("a", b);
  if (process.argv.includes("--large")) {
    const total = 16000000000,
      h = createHash("sha256");
    async function* generate() {
      for (let pos = 0; pos < total; pos += SIZE) {
        const buf = randomBytes(Math.min(SIZE, total - pos));
        h.update(buf);
        yield buf;
      }
    }
    const start = performance.now(),
      r = await b.send(generate()),
      end = performance.now();
    console.log("large", r, "ms", end - start);
    assert.equal(r.wire, total);
    assert.equal(await verify(b, r.id, h.digest("hex")), total);
    console.log("verified ms", performance.now() - end);
  }
  const mcp = start("mcp", { BRIDGE_LOCAL: a.base, BRIDGE_KEY: a.key });
  const lines = createInterface({ input: mcp.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  async function rpc(method, params = {}) {
    mcp.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id: ++seq, method, params }) + "\n",
    );
    const msg = JSON.parse((await lines.next()).value);
    assert.equal(msg.id, seq);
    assert.ok(msg.result, JSON.stringify(msg));
    return msg.result;
  }
  await rpc("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  mcp.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  assert.equal((await rpc("tools/list")).tools.length, 2);
  const move = async (name, id) =>
    JSON.parse(
      (await rpc("tools/call", { name, arguments: { id } })).content[0].text,
    );
  const [A, B, C, D] = Array.from({ length: 4 }, () => randomBytes(SIZE));
  const parts = [A, B, A, C, D, B],
    r = await a.send(parts);
  assert.equal(r.wire, 4 * SIZE);
  await b.put(B);
  await b.put(C);
  const first = await move("bridge_push", r.id);
  assert.equal(first.wire, 2 * SIZE);
  assert.equal((await move("bridge_push", r.id)).wire, 0);
  assert.equal(await verify(b, r.id, hash(Buffer.concat(parts))), 6 * SIZE);
  const alt = await b.send(
    [Buffer.alloc(SIZE, 65), Buffer.from("Zażółć")],
    "text/plain",
  );
  const reverse = await move("bridge_pull", alt.id);
  assert.ok(reverse.wire < SIZE);
  await verify(
    a,
    alt.id,
    hash(Buffer.concat([Buffer.alloc(SIZE, 65), Buffer.from("Zażółć")])),
  );
  const E = randomBytes(SIZE),
    F = randomBytes(SIZE),
    restart = await a.send([E, F]);
  await b.put(E);
  const broken = Buffer.from(F);
  broken[123] ^= 1;
  await assert.rejects(b.call("/blocks/" + hash(F), "PUT", broken), {
    status: 422,
  });
  assert.equal(await b.call("/blocks/" + hash(F), "HEAD"), false);
  assert.equal(await b.call("/objects/" + restart.id, "HEAD"), false);
  const http = await import("node:http");
  const req = http.request(b.base + "/blocks/" + hash(F), {
    method: "PUT",
    headers: { authorization: "Bearer " + b.key, "content-length": SIZE },
  });
  req.on("error", () => {});
  await new Promise((resolve) => req.write(F.subarray(0, SIZE / 2), resolve));
  req.destroy();
  assert.equal(await b.call("/blocks/" + hash(F), "HEAD"), false);
  assert.equal((await move("bridge_push", restart.id)).wire, SIZE);
  await verify(b, restart.id, hash(Buffer.concat([E, F])));
  await assert.rejects(b.call("/blocks/" + hash(A), "PUT", D), { status: 422 });
  await assert.rejects(
    client(b.base, "x".repeat(40)).call("/blocks/" + hash(A)),
    { status: 401 },
  );
  for (const [type, body] of [
    ["application/json", Buffer.from('{"id":2809,"city":"Opole"}')],
    [
      "application/octet-stream",
      Buffer.from(Array.from({ length: 256 }, (_, i) => i)),
    ],
    ["text/plain", Buffer.alloc(0)],
    [
      "image/png",
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    ],
  ]) {
    const res = await fetch(a.base + "/ingest", {
      method: "POST",
      headers: { authorization: "Bearer " + a.key, "content-type": type },
      body,
    });
    assert.equal(res.status, 201);
    const { id } = await res.json();
    await move("bridge_push", id);
    assert.equal(await verify(b, id, hash(body)), body.length);
    assert.equal(JSON.parse(await b.call("/objects/" + id)).type, type);
  }
  console.log("PASS", first, reverse);
} finally {
  for (const c of children) c.kill();
  await rm(root, { recursive: true, force: true });
}
