// Node 24. Binary API and optional MCP stdio control. No external dependencies.
import http from "node:http";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  rm,
  statfs,
  stat,
} from "node:fs/promises";
import { gzip, gunzip } from "node:zlib";
import { once } from "node:events";
import { promisify } from "node:util";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
const zip = promisify(gzip),
  unzip = promisify(gunzip);
export const SIZE = 4 * 1024 * 1024;
export const hash = (b) => createHash("sha256").update(b).digest("hex");
const valid = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const requireThat = (ok, status = 400) => {
  if (!ok) throw Object.assign(Error("bridge " + status), { status });
};
function manifest(b) {
  const m = JSON.parse(b);
  requireThat(
    typeof m.type === "string" &&
      /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(m.type) &&
      m.type.length <= 120,
  );
  requireThat(
    Array.isArray(m.blocks) &&
      m.blocks.length <= 16384 &&
      m.blocks.every(valid),
  );
  return m;
}
async function collect(stream, limit) {
  const pieces = [];
  let n = 0;
  for await (const b of stream) {
    n += b.length;
    requireThat(n <= limit, 413);
    pieces.push(b);
  }
  return Buffer.concat(pieces);
}
export function client(base, key) {
  const url = new URL(base);
  requireThat(
    key?.length >= 32 &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["127.0.0.1", "[::1]"].includes(url.hostname))),
  );
  async function call(path, method = "GET", body, encoding = "identity") {
    const r = await fetch(new URL(path, url), {
      method,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(method === "POST" ? 3600000 : 60000),
      headers: { authorization: "Bearer " + key, "content-encoding": encoding },
    });
    if (method === "HEAD" && r.status === 404) return false;
    requireThat(r.ok, r.status);
    if (method === "HEAD") return true;
    return collect(r.body || [], SIZE);
  }
  async function put(b) {
    const id = hash(b),
      path = "/blocks/" + id;
    if (await call(path, "HEAD")) return { id, wire: 0 };
    const sample = b.subarray(0, 32768);
    const compressed =
      (await zip(sample, { level: 1 })).length < sample.length * 0.95
        ? await zip(b, { level: 1 })
        : b;
    const data = compressed.length < b.length ? compressed : b;
    await call(path, "PUT", data, data === b ? "identity" : "gzip");
    return { id, wire: data.length };
  }
  async function commit(m) {
    const b = Buffer.from(JSON.stringify(m));
    manifest(b);
    const id = hash(b);
    await call("/objects/" + id, "PUT", b);
    return id;
  }
  async function send(stream, type = "application/octet-stream") {
    const blocks = [],
      running = new Set(),
      pending = new Map();
    let wire = 0,
      bytes = 0;
    async function schedule(b) {
      requireThat(blocks.length < 16384, 413);
      const id = hash(b);
      blocks.push(id);
      bytes += b.length;
      if (pending.has(id)) return;
      const task = put(b)
        .then((r) => {
          wire += r.wire;
        })
        .catch((e) => {
          failure = e;
        })
        .finally(() => running.delete(task));
      pending.set(id, true);
      running.add(task);
      if (running.size >= 4) await Promise.race(running);
      if (failure) throw failure;
    }
    let failure,
      parts = [],
      len = 0;
    for await (const chunk of stream) {
      const b = Buffer.from(chunk);
      for (let pos = 0; pos < b.length; ) {
        const n = Math.min(SIZE - len, b.length - pos);
        parts.push(b.subarray(pos, pos + n));
        len += n;
        pos += n;
        if (len === SIZE) {
          await schedule(Buffer.concat(parts));
          parts = [];
          len = 0;
        }
      }
    }
    if (len) await schedule(Buffer.concat(parts));
    await Promise.all(running);
    if (failure) throw failure;
    return {
      id: await commit({ type, blocks }),
      bytes,
      wire,
      blocks: blocks.length,
    };
  }
  return { call, put, commit, send };
}
export async function serve(root, key, port, peer) {
  requireThat(key?.length >= 32);
  await mkdir(root, { recursive: true, mode: 0o700 });
  let active = 0,
    transferring = false;
  const server = http.createServer(async (req, res) => {
    if (active >= 12) {
      res.writeHead(429).end();
      return;
    }
    active++;
    try {
      requireThat(
        timingSafeEqual(
          Buffer.from(hash(req.headers.authorization || "")),
          Buffer.from(hash("Bearer " + key)),
        ),
        401,
      );
      if (req.url === "/ingest") {
        requireThat(req.method === "POST", 405);
        requireThat(!transferring, 429);
        const type = (req.headers["content-type"] || "application/octet-stream")
          .split(";")[0]
          .trim();
        manifest(Buffer.from(JSON.stringify({ type, blocks: [] })));
        transferring = true;
        try {
          const self = client("http://127.0.0.1:" + server.address().port, key);
          const result = await self.send(req, type);
          res
            .writeHead(201, { "content-type": "application/json" })
            .end(JSON.stringify(result));
        } finally {
          transferring = false;
        }
        return;
      }
      const op = /^\/(push|pull)\/([a-f0-9]{64})$/.exec(req.url);
      if (op) {
        requireThat(req.method === "POST", 405);
        requireThat(peer, 503);
        requireThat(!transferring, 429);
        transferring = true;
        try {
          const self = client("http://127.0.0.1:" + server.address().port, key);
          const result =
            op[1] === "push"
              ? await transfer(self, peer, op[2])
              : await transfer(peer, self, op[2]);
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(result));
        } finally {
          transferring = false;
        }
        return;
      }
      const match = /^\/(blocks|objects|data)\/([a-f0-9]{64})$/.exec(req.url);
      requireThat(match, 404);
      const [, kind, id] = match,
        block = kind === "blocks",
        file = root + "/" + (block ? "b" : "m") + id;
      if (req.method === "PUT" && kind !== "data") {
        let b = await collect(req, SIZE);
        const enc = req.headers["content-encoding"] || "identity";
        if (enc === "gzip" && block)
          b = await unzip(b, { maxOutputLength: SIZE });
        else requireThat(enc === "identity", 415);
        requireThat(hash(b) === id, 422);
        if (!block)
          for (const h of new Set(manifest(b).blocks))
            await stat(root + "/b" + h);
        const fs = await statfs(root);
        requireThat(fs.bavail * fs.bsize > 2 ** 31 + SIZE * 12, 507);
        const tmp = root + "/" + randomUUID();
        try {
          await writeFile(tmp, b, { flag: "wx", mode: 0o600 });
          await rename(tmp, file);
        } finally {
          await rm(tmp, { force: true });
        }
        res.writeHead(201).end();
        return;
      }
      requireThat(["GET", "HEAD"].includes(req.method), 405);
      const b = await readFile(file);
      requireThat(hash(b) === id, 409);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Disposition", "attachment");
      if (kind !== "data") {
        res.end(req.method === "HEAD" ? undefined : b);
        return;
      }
      const m = manifest(b);
      res.setHeader("Content-Type", m.type);
      if (req.method === "GET")
        for (const h of m.blocks) {
          const buf = await readFile(root + "/b" + h);
          requireThat(hash(buf) === h, 409);
          if (res.destroyed) return;
          if (!res.write(buf))
            await once(res, "drain", { signal: AbortSignal.timeout(30000) });
        }
      res.end();
    } catch (e) {
      if (res.headersSent) res.destroy();
      else res.writeHead(e.code === "ENOENT" ? 404 : e.status || 400).end();
    } finally {
      active--;
    }
  });
  server.requestTimeout = 3600000;
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return server;
}
// Send a stored object to a fixed peer, with no arbitrary URLs or filesystem paths.
export async function transfer(src, dst, id) {
  requireThat(valid(id));
  const raw = await src.call("/objects/" + id);
  requireThat(hash(raw) === id, 409);
  const m = manifest(raw),
    ids = [...new Set(m.blocks)];
  let wire = 0,
    count = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (ids.length) {
        const h = ids.pop(),
          path = "/blocks/" + h;
        if (await dst.call(path, "HEAD")) continue;
        const b = await src.call(path);
        requireThat(hash(b) === h, 409);
        const result = await dst.put(b);
        wire += result.wire;
        count++;
      }
    }),
  );
  await dst.call("/objects/" + id, "PUT", raw);
  return { id, wire, count };
}
export async function control(env) {
  const local = client(env.BRIDGE_LOCAL, env.BRIDGE_KEY);

  for await (const line of createInterface({ input: process.stdin })) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.id === undefined) continue;
    const answer = { jsonrpc: "2.0", id: msg.id };
    try {
      if (msg.method === "initialize")
        answer.result = {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "bridge-2809", version: "3.0.0" },
        };
      else if (msg.method === "ping") answer.result = {};
      else if (msg.method === "tools/list")
        answer.result = {
          tools: ["bridge_push", "bridge_pull"].map((name) => ({
            name,
            description: "Transfer one object with the configured peer",
            inputSchema: {
              type: "object",
              properties: { id: { type: "string", pattern: "^[a-f0-9]{64}$" } },
              required: ["id"],
              additionalProperties: false,
            },
          })),
        };
      else if (
        msg.method === "tools/call" &&
        ["bridge_push", "bridge_pull"].includes(msg.params?.name)
      ) {
        const push = msg.params.name === "bridge_push";
        const id = msg.params.arguments?.id;
        requireThat(valid(id));
        const r = JSON.parse(
          await local.call((push ? "/push/" : "/pull/") + id, "POST"),
        );
        answer.result = {
          content: [{ type: "text", text: JSON.stringify(r) }],
        };
      } else answer.error = { code: -32601, message: "Unknown method or tool" };
    } catch (e) {
      answer.error = {
        code: -32603,
        message: "Transfer failed " + (e.status || ""),
      };
    }
    console.log(JSON.stringify(answer));
  }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  if (process.argv[2] === "mcp") await control(process.env);
  else if (process.argv[2] === "serve") {
    const peer = process.env.BRIDGE_PEER
      ? client(process.env.BRIDGE_PEER, process.env.BRIDGE_PEER_KEY)
      : null;
    const s = await serve(
      process.env.BRIDGE_ROOT,
      process.env.BRIDGE_KEY,
      Number(process.env.PORT || 8810),
      peer,
    );
    process.send?.(s.address().port);
  } else throw Error("Use serve or mcp");
}
