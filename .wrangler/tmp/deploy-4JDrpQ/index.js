var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// ../../home/appuser/.npm/_npx/c943b712072b77c4/node_modules/unenv/dist/runtime/_internal/utils.mjs
// @__NO_SIDE_EFFECTS__
function createNotImplementedError(name) {
  return new Error(`[unenv] ${name} is not implemented yet!`);
}
__name(createNotImplementedError, "createNotImplementedError");
// @__NO_SIDE_EFFECTS__
function notImplemented(name) {
  const fn = /* @__PURE__ */ __name(() => {
    throw /* @__PURE__ */ createNotImplementedError(name);
  }, "fn");
  return Object.assign(fn, { __unenv__: true });
}
__name(notImplemented, "notImplemented");

// ../../home/appuser/.npm/_npx/c943b712072b77c4/node_modules/unenv/dist/runtime/node/internal/perf_hooks/performance.mjs
var _timeOrigin = globalThis.performance?.timeOrigin ?? Date.now();
var _performanceNow = globalThis.performance?.now ? globalThis.performance.now.bind(globalThis.performance) : () => Date.now() - _timeOrigin;
var nodeTiming = {
  name: "node",
  entryType: "node",
  startTime: 0,
  duration: 0,
  nodeStart: 0,
  v8Start: 0,
  bootstrapComplete: 0,
  environment: 0,
  loopStart: 0,
  loopExit: 0,
  idleTime: 0,
  uvMetricsInfo: {
    loopCount: 0,
    events: 0,
    eventsWaiting: 0
  },
  detail: void 0,
  toJSON() {
    return this;
  }
};
var PerformanceEntry = class {
  static {
    __name(this, "PerformanceEntry");
  }
  __unenv__ = true;
  detail;
  entryType = "event";
  name;
  startTime;
  constructor(name, options) {
    this.name = name;
    this.startTime = options?.startTime || _performanceNow();
    this.detail = options?.detail;
  }
  get duration() {
    return _performanceNow() - this.startTime;
  }
  toJSON() {
    return {
      name: this.name,
      entryType: this.entryType,
      startTime: this.startTime,
      duration: this.duration,
      detail: this.detail
    };
  }
};
var PerformanceMark = class PerformanceMark2 extends PerformanceEntry {
  static {
    __name(this, "PerformanceMark");
  }
  entryType = "mark";
  constructor() {
    super(...arguments);
  }
  get duration() {
    return 0;
  }
};
var PerformanceMeasure = class extends PerformanceEntry {
  static {
    __name(this, "PerformanceMeasure");
  }
  entryType = "measure";
};
var PerformanceResourceTiming = class extends PerformanceEntry {
  static {
    __name(this, "PerformanceResourceTiming");
  }
  entryType = "resource";
  serverTiming = [];
  connectEnd = 0;
  connectStart = 0;
  decodedBodySize = 0;
  domainLookupEnd = 0;
  domainLookupStart = 0;
  encodedBodySize = 0;
  fetchStart = 0;
  initiatorType = "";
  name = "";
  nextHopProtocol = "";
  redirectEnd = 0;
  redirectStart = 0;
  requestStart = 0;
  responseEnd = 0;
  responseStart = 0;
  secureConnectionStart = 0;
  startTime = 0;
  transferSize = 0;
  workerStart = 0;
  responseStatus = 0;
};
var PerformanceObserverEntryList = class {
  static {
    __name(this, "PerformanceObserverEntryList");
  }
  __unenv__ = true;
  getEntries() {
    return [];
  }
  getEntriesByName(_name, _type) {
    return [];
  }
  getEntriesByType(type) {
    return [];
  }
};
var Performance = class {
  static {
    __name(this, "Performance");
  }
  __unenv__ = true;
  timeOrigin = _timeOrigin;
  eventCounts = /* @__PURE__ */ new Map();
  _entries = [];
  _resourceTimingBufferSize = 0;
  navigation = void 0;
  timing = void 0;
  timerify(_fn, _options) {
    throw createNotImplementedError("Performance.timerify");
  }
  get nodeTiming() {
    return nodeTiming;
  }
  eventLoopUtilization() {
    return {};
  }
  markResourceTiming() {
    return new PerformanceResourceTiming("");
  }
  onresourcetimingbufferfull = null;
  now() {
    if (this.timeOrigin === _timeOrigin) {
      return _performanceNow();
    }
    return Date.now() - this.timeOrigin;
  }
  clearMarks(markName) {
    this._entries = markName ? this._entries.filter((e) => e.name !== markName) : this._entries.filter((e) => e.entryType !== "mark");
  }
  clearMeasures(measureName) {
    this._entries = measureName ? this._entries.filter((e) => e.name !== measureName) : this._entries.filter((e) => e.entryType !== "measure");
  }
  clearResourceTimings() {
    this._entries = this._entries.filter((e) => e.entryType !== "resource" || e.entryType !== "navigation");
  }
  getEntries() {
    return this._entries;
  }
  getEntriesByName(name, type) {
    return this._entries.filter((e) => e.name === name && (!type || e.entryType === type));
  }
  getEntriesByType(type) {
    return this._entries.filter((e) => e.entryType === type);
  }
  mark(name, options) {
    const entry = new PerformanceMark(name, options);
    this._entries.push(entry);
    return entry;
  }
  measure(measureName, startOrMeasureOptions, endMark) {
    let start;
    let end;
    if (typeof startOrMeasureOptions === "string") {
      start = this.getEntriesByName(startOrMeasureOptions, "mark")[0]?.startTime;
      end = this.getEntriesByName(endMark, "mark")[0]?.startTime;
    } else {
      start = Number.parseFloat(startOrMeasureOptions?.start) || this.now();
      end = Number.parseFloat(startOrMeasureOptions?.end) || this.now();
    }
    const entry = new PerformanceMeasure(measureName, {
      startTime: start,
      detail: {
        start,
        end
      }
    });
    this._entries.push(entry);
    return entry;
  }
  setResourceTimingBufferSize(maxSize) {
    this._resourceTimingBufferSize = maxSize;
  }
  addEventListener(type, listener, options) {
    throw createNotImplementedError("Performance.addEventListener");
  }
  removeEventListener(type, listener, options) {
    throw createNotImplementedError("Performance.removeEventListener");
  }
  dispatchEvent(event) {
    throw createNotImplementedError("Performance.dispatchEvent");
  }
  toJSON() {
    return this;
  }
};
var PerformanceObserver = class {
  static {
    __name(this, "PerformanceObserver");
  }
  __unenv__ = true;
  static supportedEntryTypes = [];
  _callback = null;
  constructor(callback) {
    this._callback = callback;
  }
  takeRecords() {
    return [];
  }
  disconnect() {
    throw createNotImplementedError("PerformanceObserver.disconnect");
  }
  observe(options) {
    throw createNotImplementedError("PerformanceObserver.observe");
  }
  bind(fn) {
    return fn;
  }
  runInAsyncScope(fn, thisArg, ...args) {
    return fn.call(thisArg, ...args);
  }
  asyncId() {
    return 0;
  }
  triggerAsyncId() {
    return 0;
  }
  emitDestroy() {
    return this;
  }
};
var performance = globalThis.performance && "addEventListener" in globalThis.performance ? globalThis.performance : new Performance();

// ../../home/appuser/.npm/_npx/c943b712072b77c4/node_modules/@cloudflare/unenv-preset/dist/runtime/polyfill/performance.mjs
if (!("__unenv__" in performance)) {
  const proto = Performance.prototype;
  for (const key of Object.getOwnPropertyNames(proto)) {
    if (key !== "constructor" && !(key in performance)) {
      const desc = Object.getOwnPropertyDescriptor(proto, key);
      if (desc) {
        Object.defineProperty(performance, key, desc);
      }
    }
  }
}
globalThis.performance = performance;
globalThis.Performance = Performance;
globalThis.PerformanceEntry = PerformanceEntry;
globalThis.PerformanceMark = PerformanceMark;
globalThis.PerformanceMeasure = PerformanceMeasure;
globalThis.PerformanceObserver = PerformanceObserver;
globalThis.PerformanceObserverEntryList = PerformanceObserverEntryList;
globalThis.PerformanceResourceTiming = PerformanceResourceTiming;

// ../../home/appuser/.npm/_npx/c943b712072b77c4/node_modules/unenv/dist/runtime/node/internal/process/hrtime.mjs
var hrtime = /* @__PURE__ */ Object.assign(/* @__PURE__ */ __name(function hrtime2(startTime) {
  const now = Date.now();
  const seconds = Math.trunc(now / 1e3);
  const nanos = now % 1e3 * 1e6;
  if (startTime) {
    let diffSeconds = seconds - startTime[0];
    let diffNanos = nanos - startTime[0];
    if (diffNanos < 0) {
      diffSeconds = diffSeconds - 1;
      diffNanos = 1e9 + diffNanos;
    }
    return [diffSeconds, diffNanos];
  }
  return [seconds, nanos];
}, "hrtime"), { bigint: /* @__PURE__ */ __name(function bigint() {
  return BigInt(Date.now() * 1e6);
}, "bigint") });

// ../../home/appuser/.npm/_npx/c943b712072b77c4/node_modules/unenv/dist/runtime/node/internal/process/process.mjs
import { EventEmitter } from "node:events";

// ../../home/appuser/.npm/_npx/c943b712072b77c4/node_modules/unenv/dist/runtime/node/internal/tty/read-stream.mjs
var ReadStream = class {
  static {
    __name(this, "ReadStream");
  }
  fd;
  isRaw = false;
  isTTY = false;
  constructor(fd) {
    this.fd = fd;
  }
  setRawMode(mode) {
    this.isRaw = mode;
    return this;
  }
};

// ../../home/appuser/.npm/_npx/c943b712072b77c4/node_modules/unenv/dist/runtime/node/internal/tty/write-stream.mjs
var WriteStream = class {
  static {
    __name(this, "WriteStream");
  }
  fd;
  columns = 80;
  rows = 24;
  isTTY = false;
  constructor(fd) {
    this.fd = fd;
  }
  clearLine(dir, callback) {
    callback && callback();
    return false;
  }
  clearScreenDown(callback) {
    callback && callback();
    return false;
  }
  cursorTo(x, y, callback) {
    callback && typeof callback === "function" && callback();
    return false;
  }
  moveCursor(dx, dy, callback) {
    callback && callback();
    return false;
  }
  getColorDepth(env2) {
    return 1;
  }
  hasColors(count, env2) {
    return false;
  }
  getWindowSize() {
    return [this.columns, this.rows];
  }
  write(str, encoding, cb) {
    if (str instanceof Uint8Array) {
      str = new TextDecoder().decode(str);
    }
    try {
      console.log(str);
    } catch {
    }
    cb && typeof cb === "function" && cb();
    return false;
  }
};

// ../../home/appuser/.npm/_npx/c943b712072b77c4/node_modules/unenv/dist/runtime/node/internal/process/node-version.mjs
var NODE_VERSION = "22.14.0";

// ../../home/appuser/.npm/_npx/c943b712072b77c4/node_modules/unenv/dist/runtime/node/internal/process/process.mjs
var Process = class _Process extends EventEmitter {
  static {
    __name(this, "Process");
  }
  env;
  hrtime;
  nextTick;
  constructor(impl) {
    super();
    this.env = impl.env;
    this.hrtime = impl.hrtime;
    this.nextTick = impl.nextTick;
    for (const prop of [...Object.getOwnPropertyNames(_Process.prototype), ...Object.getOwnPropertyNames(EventEmitter.prototype)]) {
      const value = this[prop];
      if (typeof value === "function") {
        this[prop] = value.bind(this);
      }
    }
  }
  // --- event emitter ---
  emitWarning(warning, type, code) {
    console.warn(`${code ? `[${code}] ` : ""}${type ? `${type}: ` : ""}${warning}`);
  }
  emit(...args) {
    return super.emit(...args);
  }
  listeners(eventName) {
    return super.listeners(eventName);
  }
  // --- stdio (lazy initializers) ---
  #stdin;
  #stdout;
  #stderr;
  get stdin() {
    return this.#stdin ??= new ReadStream(0);
  }
  get stdout() {
    return this.#stdout ??= new WriteStream(1);
  }
  get stderr() {
    return this.#stderr ??= new WriteStream(2);
  }
  // --- cwd ---
  #cwd = "/";
  chdir(cwd2) {
    this.#cwd = cwd2;
  }
  cwd() {
    return this.#cwd;
  }
  // --- dummy props and getters ---
  arch = "";
  platform = "";
  argv = [];
  argv0 = "";
  execArgv = [];
  execPath = "";
  title = "";
  pid = 200;
  ppid = 100;
  get version() {
    return `v${NODE_VERSION}`;
  }
  get versions() {
    return { node: NODE_VERSION };
  }
  get allowedNodeEnvironmentFlags() {
    return /* @__PURE__ */ new Set();
  }
  get sourceMapsEnabled() {
    return false;
  }
  get debugPort() {
    return 0;
  }
  get throwDeprecation() {
    return false;
  }
  get traceDeprecation() {
    return false;
  }
  get features() {
    return {};
  }
  get release() {
    return {};
  }
  get connected() {
    return false;
  }
  get config() {
    return {};
  }
  get moduleLoadList() {
    return [];
  }
  constrainedMemory() {
    return 0;
  }
  availableMemory() {
    return 0;
  }
  uptime() {
    return 0;
  }
  resourceUsage() {
    return {};
  }
  // --- noop methods ---
  ref() {
  }
  unref() {
  }
  // --- unimplemented methods ---
  umask() {
    throw createNotImplementedError("process.umask");
  }
  getBuiltinModule() {
    return void 0;
  }
  getActiveResourcesInfo() {
    throw createNotImplementedError("process.getActiveResourcesInfo");
  }
  exit() {
    throw createNotImplementedError("process.exit");
  }
  reallyExit() {
    throw createNotImplementedError("process.reallyExit");
  }
  kill() {
    throw createNotImplementedError("process.kill");
  }
  abort() {
    throw createNotImplementedError("process.abort");
  }
  dlopen() {
    throw createNotImplementedError("process.dlopen");
  }
  setSourceMapsEnabled() {
    throw createNotImplementedError("process.setSourceMapsEnabled");
  }
  loadEnvFile() {
    throw createNotImplementedError("process.loadEnvFile");
  }
  disconnect() {
    throw createNotImplementedError("process.disconnect");
  }
  cpuUsage() {
    throw createNotImplementedError("process.cpuUsage");
  }
  setUncaughtExceptionCaptureCallback() {
    throw createNotImplementedError("process.setUncaughtExceptionCaptureCallback");
  }
  hasUncaughtExceptionCaptureCallback() {
    throw createNotImplementedError("process.hasUncaughtExceptionCaptureCallback");
  }
  initgroups() {
    throw createNotImplementedError("process.initgroups");
  }
  openStdin() {
    throw createNotImplementedError("process.openStdin");
  }
  assert() {
    throw createNotImplementedError("process.assert");
  }
  binding() {
    throw createNotImplementedError("process.binding");
  }
  // --- attached interfaces ---
  permission = { has: /* @__PURE__ */ notImplemented("process.permission.has") };
  report = {
    directory: "",
    filename: "",
    signal: "SIGUSR2",
    compact: false,
    reportOnFatalError: false,
    reportOnSignal: false,
    reportOnUncaughtException: false,
    getReport: /* @__PURE__ */ notImplemented("process.report.getReport"),
    writeReport: /* @__PURE__ */ notImplemented("process.report.writeReport")
  };
  finalization = {
    register: /* @__PURE__ */ notImplemented("process.finalization.register"),
    unregister: /* @__PURE__ */ notImplemented("process.finalization.unregister"),
    registerBeforeExit: /* @__PURE__ */ notImplemented("process.finalization.registerBeforeExit")
  };
  memoryUsage = Object.assign(() => ({
    arrayBuffers: 0,
    rss: 0,
    external: 0,
    heapTotal: 0,
    heapUsed: 0
  }), { rss: /* @__PURE__ */ __name(() => 0, "rss") });
  // --- undefined props ---
  mainModule = void 0;
  domain = void 0;
  // optional
  send = void 0;
  exitCode = void 0;
  channel = void 0;
  getegid = void 0;
  geteuid = void 0;
  getgid = void 0;
  getgroups = void 0;
  getuid = void 0;
  setegid = void 0;
  seteuid = void 0;
  setgid = void 0;
  setgroups = void 0;
  setuid = void 0;
  // internals
  _events = void 0;
  _eventsCount = void 0;
  _exiting = void 0;
  _maxListeners = void 0;
  _debugEnd = void 0;
  _debugProcess = void 0;
  _fatalException = void 0;
  _getActiveHandles = void 0;
  _getActiveRequests = void 0;
  _kill = void 0;
  _preload_modules = void 0;
  _rawDebug = void 0;
  _startProfilerIdleNotifier = void 0;
  _stopProfilerIdleNotifier = void 0;
  _tickCallback = void 0;
  _disconnect = void 0;
  _handleQueue = void 0;
  _pendingMessage = void 0;
  _channel = void 0;
  _send = void 0;
  _linkedBinding = void 0;
};

// ../../home/appuser/.npm/_npx/c943b712072b77c4/node_modules/@cloudflare/unenv-preset/dist/runtime/node/process.mjs
var globalProcess = globalThis["process"];
var getBuiltinModule = globalProcess.getBuiltinModule;
var workerdProcess = getBuiltinModule("node:process");
var unenvProcess = new Process({
  env: globalProcess.env,
  hrtime,
  // `nextTick` is available from workerd process v1
  nextTick: workerdProcess.nextTick
});
var { exit, features, platform } = workerdProcess;
var {
  _channel,
  _debugEnd,
  _debugProcess,
  _disconnect,
  _events,
  _eventsCount,
  _exiting,
  _fatalException,
  _getActiveHandles,
  _getActiveRequests,
  _handleQueue,
  _kill,
  _linkedBinding,
  _maxListeners,
  _pendingMessage,
  _preload_modules,
  _rawDebug,
  _send,
  _startProfilerIdleNotifier,
  _stopProfilerIdleNotifier,
  _tickCallback,
  abort,
  addListener,
  allowedNodeEnvironmentFlags,
  arch,
  argv,
  argv0,
  assert,
  availableMemory,
  binding,
  channel,
  chdir,
  config,
  connected,
  constrainedMemory,
  cpuUsage,
  cwd,
  debugPort,
  disconnect,
  dlopen,
  domain,
  emit,
  emitWarning,
  env,
  eventNames,
  execArgv,
  execPath,
  exitCode,
  finalization,
  getActiveResourcesInfo,
  getegid,
  geteuid,
  getgid,
  getgroups,
  getMaxListeners,
  getuid,
  hasUncaughtExceptionCaptureCallback,
  hrtime: hrtime3,
  initgroups,
  kill,
  listenerCount,
  listeners,
  loadEnvFile,
  mainModule,
  memoryUsage,
  moduleLoadList,
  nextTick,
  off,
  on,
  once,
  openStdin,
  permission,
  pid,
  ppid,
  prependListener,
  prependOnceListener,
  rawListeners,
  reallyExit,
  ref,
  release,
  removeAllListeners,
  removeListener,
  report,
  resourceUsage,
  send,
  setegid,
  seteuid,
  setgid,
  setgroups,
  setMaxListeners,
  setSourceMapsEnabled,
  setuid,
  setUncaughtExceptionCaptureCallback,
  sourceMapsEnabled,
  stderr,
  stdin,
  stdout,
  throwDeprecation,
  title,
  traceDeprecation,
  umask,
  unref,
  uptime,
  version,
  versions
} = unenvProcess;
var _process = {
  abort,
  addListener,
  allowedNodeEnvironmentFlags,
  hasUncaughtExceptionCaptureCallback,
  setUncaughtExceptionCaptureCallback,
  loadEnvFile,
  sourceMapsEnabled,
  arch,
  argv,
  argv0,
  chdir,
  config,
  connected,
  constrainedMemory,
  availableMemory,
  cpuUsage,
  cwd,
  debugPort,
  dlopen,
  disconnect,
  emit,
  emitWarning,
  env,
  eventNames,
  execArgv,
  execPath,
  exit,
  finalization,
  features,
  getBuiltinModule,
  getActiveResourcesInfo,
  getMaxListeners,
  hrtime: hrtime3,
  kill,
  listeners,
  listenerCount,
  memoryUsage,
  nextTick,
  on,
  off,
  once,
  pid,
  platform,
  ppid,
  prependListener,
  prependOnceListener,
  rawListeners,
  release,
  removeAllListeners,
  removeListener,
  report,
  resourceUsage,
  setMaxListeners,
  setSourceMapsEnabled,
  stderr,
  stdin,
  stdout,
  title,
  throwDeprecation,
  traceDeprecation,
  umask,
  uptime,
  version,
  versions,
  // @ts-expect-error old API
  domain,
  initgroups,
  moduleLoadList,
  reallyExit,
  openStdin,
  assert,
  binding,
  send,
  exitCode,
  channel,
  getegid,
  geteuid,
  getgid,
  getgroups,
  getuid,
  setegid,
  seteuid,
  setgid,
  setgroups,
  setuid,
  permission,
  mainModule,
  _events,
  _eventsCount,
  _exiting,
  _maxListeners,
  _debugEnd,
  _debugProcess,
  _fatalException,
  _getActiveHandles,
  _getActiveRequests,
  _kill,
  _preload_modules,
  _rawDebug,
  _startProfilerIdleNotifier,
  _stopProfilerIdleNotifier,
  _tickCallback,
  _disconnect,
  _handleQueue,
  _pendingMessage,
  _channel,
  _send,
  _linkedBinding
};
var process_default = _process;

// ../../home/appuser/.npm/_npx/c943b712072b77c4/node_modules/wrangler/_virtual_unenv_global_polyfill-@cloudflare-unenv-preset-node-process
globalThis.process = process_default;

// worker/security.ts
function buildWorkerSecurityHeaders(isApi = true) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
  };
  if (isApi) {
    headers["Cache-Control"] = "no-store";
    headers["X-Frame-Options"] = "DENY";
  }
  return headers;
}
__name(buildWorkerSecurityHeaders, "buildWorkerSecurityHeaders");
function isWorkerRequestOriginAllowed(request, env2) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const reqOrigin = new URL(request.url).origin;
  if (origin === reqOrigin) return true;
  const extra = (env2.CLOUDFLARE_ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return extra.includes(origin);
}
__name(isWorkerRequestOriginAllowed, "isWorkerRequestOriginAllowed");
function buildWorkerCorsHeaders(request, env2) {
  const origin = request.headers.get("origin");
  const base = buildWorkerSecurityHeaders(true);
  if (!origin) return base;
  const reqOrigin = new URL(request.url).origin;
  const allowed = /* @__PURE__ */ new Set([
    reqOrigin,
    ...(env2.CLOUDFLARE_ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean)
  ]);
  if (!allowed.has(origin)) return base;
  return {
    ...base,
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, X-Requested-With",
    "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version",
    Vary: "Origin"
  };
}
__name(buildWorkerCorsHeaders, "buildWorkerCorsHeaders");
function extractBearerToken(request) {
  const auth = request.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return "";
  return auth.slice(7).trim();
}
__name(extractBearerToken, "extractBearerToken");
async function sha256Hex(input) {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha256Hex, "sha256Hex");
async function constantTimeSecretEquals(candidate, secret) {
  if (!candidate || !secret || secret.length < 32 || candidate.length > 1024) return false;
  const aHex = await sha256Hex(candidate);
  const bHex = await sha256Hex(secret);
  let diff = 0;
  for (let i = 0; i < aHex.length; i++) {
    diff |= aHex.charCodeAt(i) ^ bHex.charCodeAt(i);
  }
  return diff === 0;
}
__name(constantTimeSecretEquals, "constantTimeSecretEquals");
function isWorkerJsonContentType(request) {
  const ct = (request.headers.get("content-type") || "").toLowerCase();
  return ct.includes("application/json");
}
__name(isWorkerJsonContentType, "isWorkerJsonContentType");
async function readBoundedRequestText(request, maxBytes) {
  const cl = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(cl) && cl > maxBytes) {
    return { ok: false, status: 413, error: `Payload exceeds ${maxBytes} bytes.` };
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    return { ok: false, status: 413, error: `Payload exceeds ${maxBytes} bytes.` };
  }
  return { ok: true, text };
}
__name(readBoundedRequestText, "readBoundedRequestText");
var PRIVATE_HOST_RE = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|169\.254\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|\[?fe80:.*\]?)$/i;
function validateSafeExternalHttpsUrl(rawUrl, allowedHosts = []) {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") {
      return { ok: false, reason: "Only HTTPS origin URLs are permitted." };
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || PRIVATE_HOST_RE.test(host)) {
      return { ok: false, reason: "Loopback or private network origin hosts are blocked." };
    }
    const normalizedAllow = allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (normalizedAllow.length > 0 && !normalizedAllow.includes(host)) {
      return { ok: false, reason: `Origin host ${host} is not in ORIGIN_2809_ALLOWED_HOST allowlist.` };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, reason: "Malformed external origin URL." };
  }
}
__name(validateSafeExternalHttpsUrl, "validateSafeExternalHttpsUrl");
async function signEdgeSessionToken(secret, expiresAtMs) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const payload = `s2810.${expiresAtMs}`;
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  const sigHex = Array.from(new Uint8Array(sigBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${payload}.${sigHex}`;
}
__name(signEdgeSessionToken, "signEdgeSessionToken");
async function verifyEdgeSessionToken(token, secret) {
  if (!token || !secret || secret.length < 32) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "s2810") return false;
  const exp = Number(parts[1]);
  if (!Number.isSafeInteger(exp) || exp <= Date.now()) return false;
  const expected = await signEdgeSessionToken(secret, exp);
  return constantTimeSecretEquals(token, expected);
}
__name(verifyEdgeSessionToken, "verifyEdgeSessionToken");
async function verifyWorkerApiAuth(request, env2, scope) {
  if (!isWorkerRequestOriginAllowed(request, env2)) {
    return { authorized: false, status: 403, code: "ORIGIN_DENIED", error: "Origin denied.", principal: null };
  }
  const bearer = extractBearerToken(request);
  const cookieHeader = request.headers.get("cookie") || "";
  const cookieToken = cookieHeader.split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === "__Host-bastilla" || k === "bastilla_session")?.[1] || "";
  const operatorSecret = (env2.OPERATOR_TOKEN || "").trim();
  const mcpReadSecret = (env2.MCP_AUTH_TOKEN || "").trim();
  const mcpWriteSecret = (env2.MCP_WRITE_TOKEN || "").trim();
  const agentSecret = (env2.RELAY_AGENT_TOKEN || "").trim();
  if (bearer && agentSecret && await constantTimeSecretEquals(bearer, agentSecret)) {
    return {
      authorized: false,
      status: 403,
      code: "AGENT_TOKEN_SCOPE_MISMATCH",
      error: "RELAY_AGENT_TOKEN cannot be used for client API/MCP requests.",
      principal: null
    };
  }
  if (scope === "mcp") {
    if (bearer) {
      if (mcpWriteSecret && await constantTimeSecretEquals(bearer, mcpWriteSecret)) {
        return { authorized: true, status: 200, code: "OK", principal: "mcp-write-client" };
      }
      if (mcpReadSecret && await constantTimeSecretEquals(bearer, mcpReadSecret)) {
        return { authorized: true, status: 200, code: "OK", principal: "mcp-read-client" };
      }
    }
  }
  if (operatorSecret.length >= 32) {
    if (bearer && await constantTimeSecretEquals(bearer, operatorSecret)) {
      return { authorized: true, status: 200, code: "OK", principal: "operator" };
    }
    if (bearer && await verifyEdgeSessionToken(bearer, operatorSecret)) {
      return { authorized: true, status: 200, code: "OK", principal: "operator" };
    }
    if (cookieToken && await verifyEdgeSessionToken(cookieToken, operatorSecret)) {
      return { authorized: true, status: 200, code: "OK", principal: "operator" };
    }
  }
  const anyConfigured = operatorSecret.length >= 32 || scope === "mcp" && (mcpReadSecret.length >= 32 || mcpWriteSecret.length >= 32);
  if (!anyConfigured) {
    return {
      authorized: false,
      status: 503,
      code: "WORKER_AUTH_UNCONFIGURED",
      error: "Skonfiguruj OPERATOR_TOKEN lub MCP_AUTH_TOKEN / MCP_WRITE_TOKEN w sekretach Workera system-2810.",
      principal: null
    };
  }
  return {
    authorized: false,
    status: 401,
    code: "UNAUTHORIZED",
    error: "Wymagane uwierzytelnienie Bearer lub sesji operatora SYSTEM 2810.",
    principal: null
  };
}
__name(verifyWorkerApiAuth, "verifyWorkerApiAuth");

// src/lib/relayMedia.ts
var RELAY_IMAGE_MAX_BYTES = 24 * 1024;
var RELAY_IMAGE_MAX_DIMENSION = 256;
var signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
function crc32(bytes) {
  let crc = 4294967295;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc >>> 1 ^ (crc & 1 ? 3988292384 : 0);
  }
  return (crc ^ 4294967295) >>> 0;
}
__name(crc32, "crc32");
function adler32(bytes) {
  let a = 1, b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return (b << 16 | a) >>> 0;
}
__name(adler32, "adler32");
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((size, p) => size + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
__name(concat, "concat");
function uint32(value) {
  const result = new Uint8Array(4);
  new DataView(result.buffer).setUint32(0, value);
  return result;
}
__name(uint32, "uint32");
function pngChunk(name, data) {
  const contents = concat(new TextEncoder().encode(name), data);
  return concat(uint32(data.length), contents, uint32(crc32(contents)));
}
__name(pngChunk, "pngChunk");
function deflateStored(data) {
  if (data.length > 65535) throw new RangeError("PNG_DIAGNOSTIC_PIXEL_LIMIT");
  const length = data.length;
  const complement = ~length & 65535;
  return concat(new Uint8Array([120, 1, 1, length & 255, length >>> 8, complement & 255, complement >>> 8]), data, uint32(adler32(data)));
}
__name(deflateStored, "deflateStored");
function base64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
__name(base64, "base64");
async function sha256(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
__name(sha256, "sha256");
async function makeRelayTestImage() {
  const width = 32, height = 24;
  const header = concat(uint32(width), uint32(height), new Uint8Array([8, 2, 0, 0, 0]));
  const pixels = new Uint8Array(height * (width * 3 + 1));
  const colors = [[25, 68, 95], [67, 201, 202], [245, 190, 62], [240, 240, 240]];
  let offset = 0;
  for (let y = 0; y < height; y++) {
    pixels[offset++] = 0;
    for (let x = 0; x < width; x++) {
      const color = colors[(Math.floor(x / 8) + Math.floor(y / 8)) % colors.length];
      for (const component of color) pixels[offset++] = component;
    }
  }
  const bytes = concat(signature, pngChunk("IHDR", header), pngChunk("IDAT", deflateStored(pixels)), pngChunk("IEND", new Uint8Array()));
  return { mimeType: "image/png", data: base64(bytes), sha256: await sha256(bytes) };
}
__name(makeRelayTestImage, "makeRelayTestImage");
async function validateRelayImage(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const image = input;
  if (Object.keys(image).some((key) => !["mimeType", "data", "sha256"].includes(key))) return null;
  if (image.mimeType !== "image/png" || typeof image.data !== "string" || typeof image.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(image.sha256)) return null;
  const encoded = image.data;
  if (!encoded.length || encoded.length > 4 * Math.ceil(RELAY_IMAGE_MAX_BYTES / 3) || encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
  try {
    const binary = atob(encoded);
    if (binary.length < 45 || binary.length > RELAY_IMAGE_MAX_BYTES) return null;
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    if (base64(bytes) !== encoded || !signature.every((byte, i) => byte === bytes[i])) return null;
    const view = new DataView(bytes.buffer);
    if (view.getUint32(8) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null;
    const width = view.getUint32(16), height = view.getUint32(20);
    if (!width || !height || width > RELAY_IMAGE_MAX_DIMENSION || height > RELAY_IMAGE_MAX_DIMENSION) return null;
    if (bytes[24] !== 8 || ![2, 6].includes(bytes[25]) || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] !== 0) return null;
    let offset = 8, sawData = false, ended = false;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset);
      if (length > bytes.length - offset - 12) return null;
      const start = offset + 4, end = start + 4 + length;
      const kind = String.fromCharCode(...bytes.subarray(start, start + 4));
      if (view.getUint32(end) !== crc32(bytes.subarray(start, end))) return null;
      if (kind === "IHDR") {
        if (offset !== 8 || length !== 13) return null;
      } else if (kind === "IDAT") {
        if (!length) return null;
        sawData = true;
      } else if (kind === "IEND") {
        if (length || !sawData || end + 4 !== bytes.length) return null;
        ended = true;
        break;
      } else return null;
      offset = end + 4;
    }
    if (!ended || await sha256(bytes) !== image.sha256) return null;
    return { mimeType: "image/png", data: encoded, sha256: image.sha256 };
  } catch {
    return null;
  }
}
__name(validateRelayImage, "validateRelayImage");

// worker/durableObject.ts
var RELAY_KEY = "preview_relay_v1";
var relayImageKey = /* @__PURE__ */ __name((id) => "preview_relay_image_v1:" + id, "relayImageKey");
var ASDNS_KEY = "asdns_ledger_v1";
var WAL_KEY = "wal_status_v1";
var MAX_JOBS = 128;
var RETENTION_MS = 24 * 36e5;
var CONTENT_TTL_MS = 10 * 6e4;
var ACTIVE_TTL_MS = 9e4;
var ONLINE_TTL_MS = 5e4;
var GENESIS_HASH = "0".repeat(64);
function isRecord(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}
__name(isRecord, "isRecord");
function validId(v) {
  return typeof v === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(v);
}
__name(validId, "validId");
function bounded(v, maxLen) {
  return typeof v === "string" && v.length <= maxLen;
}
__name(bounded, "bounded");
var System2810CoordinatorDO = class {
  constructor(state, env2) {
    this.tail = Promise.resolve();
    this.sqlInitialized = false;
    this.rateHits = /* @__PURE__ */ new Map();
    this.state = state;
    this.env = env2;
  }
  static {
    __name(this, "System2810CoordinatorDO");
  }
  serialized(fn) {
    const run = this.tail.then(fn, fn);
    this.tail = run.catch(() => {
    });
    return run;
  }
  ensureSqlSchema() {
    if (this.sqlInitialized || !this.state.storage.sql) return;
    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS asdns_ledger (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        prev_hash TEXT NOT NULL,
        state_hash TEXT NOT NULL UNIQUE,
        node_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        state_key TEXT NOT NULL,
        state_value_json TEXT NOT NULL,
        ts TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS wal_checkpoints (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        head_seq INTEGER NOT NULL,
        head_hash TEXT NOT NULL,
        sync_head_sha TEXT
      );
    `);
    this.sqlInitialized = true;
  }
  async loadAsdnsEntries() {
    this.ensureSqlSchema();
    if (this.state.storage.sql) {
      const rows = this.state.storage.sql.exec(
        "SELECT seq, prev_hash, state_hash, node_id, agent_id, state_key, state_value_json, ts FROM asdns_ledger ORDER BY seq ASC"
      ).toArray();
      return rows.map((r) => ({
        seq: r.seq,
        prevHash: r.prev_hash,
        stateHash: r.state_hash,
        nodeId: r.node_id,
        agentId: r.agent_id,
        stateKey: r.state_key,
        stateValueJson: r.state_value_json,
        ts: r.ts
      }));
    }
    return await this.state.storage.get(ASDNS_KEY) ?? [];
  }
  async verifyAsdnsChain() {
    const entries = await this.loadAsdnsEntries();
    let expectedPrev = GENESIS_HASH;
    const activeState = {};
    for (const e of entries) {
      if (e.prevHash !== expectedPrev) {
        return {
          valid: false,
          entriesCount: entries.length,
          headSeq: entries.at(-1)?.seq ?? 0,
          headHash: entries.at(-1)?.stateHash ?? GENESIS_HASH,
          activeState,
          brokenAtSeq: e.seq
        };
      }
      const computed = await sha256Hex(
        JSON.stringify({
          prevHash: e.prevHash,
          nodeId: e.nodeId,
          agentId: e.agentId,
          stateKey: e.stateKey,
          stateValueJson: e.stateValueJson,
          ts: e.ts
        })
      );
      if (computed !== e.stateHash) {
        return {
          valid: false,
          entriesCount: entries.length,
          headSeq: entries.at(-1)?.seq ?? 0,
          headHash: entries.at(-1)?.stateHash ?? GENESIS_HASH,
          activeState,
          brokenAtSeq: e.seq
        };
      }
      expectedPrev = e.stateHash;
      try {
        activeState[e.stateKey] = JSON.parse(e.stateValueJson);
      } catch {
        activeState[e.stateKey] = e.stateValueJson;
      }
    }
    return {
      valid: true,
      entriesCount: entries.length,
      headSeq: entries.at(-1)?.seq ?? 0,
      headHash: expectedPrev,
      activeState,
      brokenAtSeq: null
    };
  }
  async appendAsdnsEntry(input) {
    const entries = await this.loadAsdnsEntries();
    const prevHash = entries.at(-1)?.stateHash ?? GENESIS_HASH;
    const ts = (/* @__PURE__ */ new Date()).toISOString();
    const stateValueJson = JSON.stringify(input.stateValue ?? null);
    const stateHash = await sha256Hex(
      JSON.stringify({
        prevHash,
        nodeId: input.nodeId,
        agentId: input.agentId,
        stateKey: input.stateKey,
        stateValueJson,
        ts
      })
    );
    if (this.state.storage.sql) {
      this.state.storage.sql.exec(
        "INSERT INTO asdns_ledger (prev_hash, state_hash, node_id, agent_id, state_key, state_value_json, ts) VALUES (?, ?, ?, ?, ?, ?, ?)",
        prevHash,
        stateHash,
        input.nodeId,
        input.agentId,
        input.stateKey,
        stateValueJson,
        ts
      );
      const inserted = this.state.storage.sql.exec("SELECT seq FROM asdns_ledger WHERE state_hash = ?", stateHash).toArray();
      return {
        seq: inserted[0]?.seq ?? entries.length + 1,
        prevHash,
        stateHash,
        nodeId: input.nodeId,
        agentId: input.agentId,
        stateKey: input.stateKey,
        stateValueJson,
        ts
      };
    }
    const next = {
      seq: (entries.at(-1)?.seq ?? 0) + 1,
      prevHash,
      stateHash,
      nodeId: input.nodeId,
      agentId: input.agentId,
      stateKey: input.stateKey,
      stateValueJson,
      ts
    };
    const boundedList = [...entries.slice(-199), next];
    await this.state.storage.put(ASDNS_KEY, boundedList);
    return next;
  }
  async runWalCheckpoint(syncHeadSha) {
    this.ensureSqlSchema();
    const chain = await this.verifyAsdnsChain();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const prevWal = await this.state.storage.get(WAL_KEY) ?? {
      walMode: this.state.storage.sql ? "DO_SQLITE_WAL" : "DO_KV_FALLBACK",
      lastCheckpointAt: null,
      checkpointCount: 0,
      lastSyncHeadSha: null
    };
    const nextWal = {
      walMode: this.state.storage.sql ? "DO_SQLITE_WAL" : "DO_KV_FALLBACK",
      lastCheckpointAt: now,
      checkpointCount: prevWal.checkpointCount + 1,
      lastSyncHeadSha: syncHeadSha ?? prevWal.lastSyncHeadSha
    };
    if (this.state.storage.sql) {
      this.state.storage.sql.exec(
        "INSERT INTO wal_checkpoints (ts, head_seq, head_hash, sync_head_sha) VALUES (?, ?, ?, ?)",
        now,
        chain.headSeq,
        chain.headHash,
        nextWal.lastSyncHeadSha
      );
    }
    await this.state.storage.put(WAL_KEY, nextWal);
    return { ...nextWal, headSeq: chain.headSeq, headHash: chain.headHash };
  }
  async loadRelay() {
    const now = Date.now();
    const s = await this.state.storage.get(RELAY_KEY) ?? {
      lastPoll: 0,
      lastRequest: 0,
      windowStart: 0,
      windowCount: 0,
      jobs: []
    };
    for (const job of s.jobs) {
      if (now - job.created >= RETENTION_MS && job.kind === "image_test") await this.state.storage.delete(relayImageKey(job.id));
    }
    s.jobs = s.jobs.filter((j) => now - j.created < RETENTION_MS);
    for (const j of s.jobs) {
      if ((j.state === "queued" || j.state === "claimed") && now - j.created >= ACTIVE_TTL_MS) {
        j.state = "expired";
        j.finished = now;
        delete j.question;
        delete j.context;
        delete j.claim;
      }
      if (j.finished && now - j.finished >= CONTENT_TTL_MS) {
        if (j.kind === "image_test" && j.result !== void 0) await this.state.storage.delete(relayImageKey(j.id));
        delete j.result;
        delete j.question;
        delete j.context;
        delete j.claim;
      }
    }
    return s;
  }
  async saveRelay(s) {
    await this.state.storage.put(RELAY_KEY, s);
    if (this.state.storage.setAlarm && s.jobs.length > 0) {
      const now = Date.now();
      const next = Math.min(
        ...s.jobs.map(
          (j) => j.state === "queued" || j.state === "claimed" ? j.created + ACTIVE_TTL_MS : j.result !== void 0 ? (j.finished ?? j.created) + CONTENT_TTL_MS : j.created + RETENTION_MS
        )
      );
      await this.state.storage.setAlarm(Math.max(now + 1e3, next));
    }
  }
  async alarm() {
    await this.serialized(async () => {
      const s = await this.loadRelay();
      await this.saveRelay(s);
    });
  }
  async fetch(request) {
    return this.serialized(async () => {
      const url = new URL(request.url);
      const path = url.pathname;
      if (path === "/do/rate-limit" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const key = String(body.key || "default");
        const windowMs = Math.max(1e3, Number(body.windowMs || 6e4));
        const maxRequests = Math.max(1, Number(body.maxRequests || 120));
        const now = Date.now();
        const hits = (this.rateHits.get(key) || []).filter((ts) => now - ts < windowMs);
        if (hits.length >= maxRequests) {
          this.rateHits.set(key, hits);
          const oldest = hits[0] ?? now;
          return Response.json({
            allowed: false,
            retryAfterSeconds: Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1e3))
          });
        }
        hits.push(now);
        this.rateHits.set(key, hits);
        return Response.json({ allowed: true, retryAfterSeconds: 0 });
      }
      if (path === "/do/arsdns/status" && request.method === "GET") {
        const chain = await this.verifyAsdnsChain();
        const wal = await this.state.storage.get(WAL_KEY) ?? {
          walMode: this.state.storage.sql ? "DO_SQLITE_WAL" : "DO_KV_FALLBACK",
          lastCheckpointAt: null,
          checkpointCount: 0,
          lastSyncHeadSha: null
        };
        return Response.json({ ok: true, worker: this.env.CLOUDFLARE_WORKER_NAME || "system-2810", ...chain, wal });
      }
      if (path === "/do/arsdns/verify" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const entry = await this.appendAsdnsEntry({
          nodeId: "system-2810-edge-verify",
          agentId: "bastilla-mitek",
          stateKey: typeof body.stateKey === "string" && body.stateKey.trim() ? body.stateKey.trim() : "system2810.edge.attestation",
          stateValue: body.stateValue ?? {
            worker: this.env.CLOUDFLARE_WORKER_NAME || "system-2810",
            repository: this.env.GITHUB_REPOSITORY || "u6930438163-code/2809",
            branch: this.env.GITHUB_BRANCH || "main",
            verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
          }
        });
        const wal = await this.runWalCheckpoint(typeof body.syncHeadSha === "string" ? body.syncHeadSha : null);
        const chain = await this.verifyAsdnsChain();
        return Response.json({ ok: chain.valid, entry, chain, wal });
      }
      if (path === "/do/wal/checkpoint" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const wal = await this.runWalCheckpoint(typeof body.syncHeadSha === "string" ? body.syncHeadSha : null);
        return Response.json({ ok: true, ...wal });
      }
      if (path.startsWith("/do/relay/")) {
        const sub = path.slice("/do/relay/".length);
        const now = Date.now();
        const s = await this.loadRelay();
        const reply = /* @__PURE__ */ __name((status, code) => Response.json({ ok: false, code }, { status }), "reply");
        if (sub === "status" && request.method === "GET") {
          await this.saveRelay(s);
          return Response.json({
            ok: true,
            mode: "outbound-preview",
            worker: this.env.CLOUDFLARE_WORKER_NAME || "system-2810",
            agentOnline: s.lastPoll > 0 && now - s.lastPoll < ONLINE_TTL_MS,
            lastContactAt: s.lastPoll ? new Date(s.lastPoll).toISOString() : null
          });
        }
        if (request.method !== "POST") return reply(405, "METHOD_NOT_ALLOWED");
        const b = await request.json().catch(() => null);
        if (!isRecord(b)) return reply(400, "INVALID_REQUEST");
        if (sub === "ask") {
          if (!validId(b.requestId) || !bounded(b.question, 2e3) || !b.question.trim() || !(b.context === void 0 || bounded(b.context, 8e3))) {
            return reply(400, "INVALID_QUESTION");
          }
          if (b.kind !== void 0 && b.kind !== "text" && b.kind !== "image_test") return reply(400, "INVALID_RELAY_KIND");
          const imageTest = b.kind === "image_test";
          if (b.image !== void 0) return reply(400, "UNEXPECTED_IMAGE_UPLOAD");
          if (/^\/2809(?:\s|$)/i.test(b.question.trim())) return reply(400, "TEXT_ONLY_RELAY");
          const hash = await sha256Hex(JSON.stringify(imageTest ? ["image_test", b.question, String(b.context ?? "")] : [b.question, String(b.context ?? "")]));
          const old = s.jobs.find((j) => j.id === b.requestId);
          if (old) {
            await this.saveRelay(s);
            return old.digest !== hash ? reply(409, "REQUEST_ID_CONFLICT") : Response.json({ ok: true, requestId: old.id, state: old.state, ...old.kind ? { kind: old.kind } : {} }, { status: old.state === "done" ? 200 : 202 });
          }
          if (!s.lastPoll || now - s.lastPoll >= ONLINE_TTL_MS) return reply(503, "PREVIEW_OFFLINE");
          if (now - s.windowStart >= 6e4) {
            s.windowStart = now;
            s.windowCount = 0;
          }
          if (s.windowCount >= 6 || s.jobs.length >= MAX_JOBS || s.jobs.filter((j) => ["queued", "claimed"].includes(j.state)).length >= 6) {
            return reply(429, "RELAY_LIMIT");
          }
          s.windowCount++;
          s.lastRequest = now;
          s.jobs.push({ id: b.requestId, digest: hash, created: now, state: "queued", question: b.question, context: String(b.context ?? ""), ...imageTest ? { kind: "image_test" } : {} });
          await this.saveRelay(s);
          return Response.json({ ok: true, requestId: b.requestId, state: "queued", ...imageTest ? { kind: "image_test" } : {} }, { status: 202 });
        }
        if (sub === "store-direct") {
          if (!validId(b.requestId) || !bounded(b.question, 2e3) || !b.question.trim() || !(b.context === void 0 || bounded(b.context, 8e3))) {
            return reply(400, "INVALID_QUESTION");
          }
          if (/^\/2809(?:\s|$)/i.test(b.question.trim())) return reply(400, "TEXT_ONLY_RELAY");
          if (!isRecord(b.result) || !bounded(b.result.reply, 12e3) || !bounded(b.result.model, 200) || !bounded(b.result.provider, 100)) {
            return reply(400, "INVALID_RESULT");
          }
          if (b.result.image !== void 0 || b.kind === "image_test") return reply(400, "UNEXPECTED_IMAGE_RESULT");
          const hash = await sha256Hex(JSON.stringify([b.question, String(b.context ?? "")]));
          const old = s.jobs.find((j) => j.id === b.requestId);
          if (old) {
            await this.saveRelay(s);
            return old.digest !== hash ? reply(409, "REQUEST_ID_CONFLICT") : Response.json({ ok: true, requestId: old.id, state: old.state, result: old.result }, { status: 200 });
          }
          if (s.jobs.length >= MAX_JOBS) {
            const removed = s.jobs.shift();
            if (removed?.kind === "image_test") await this.state.storage.delete(relayImageKey(removed.id));
          }
          const storedResult = {
            reply: b.result.reply,
            model: b.result.model,
            provider: b.result.provider,
            source: typeof b.result.source === "string" && b.result.source.trim() ? b.result.source.trim().slice(0, 120) : "system-2810 edge autonomous (Bastilla Mitek \xB7 GPT-OSS 20B)"
          };
          s.lastRequest = now;
          s.jobs.push({
            id: b.requestId,
            digest: hash,
            created: now,
            finished: now,
            state: "done",
            result: storedResult
          });
          await this.saveRelay(s);
          return Response.json(
            { ok: true, requestId: b.requestId, state: "done", result: storedResult },
            { status: 200 }
          );
        }
        if (sub === "result") {
          if (!validId(b.requestId)) return reply(400, "INVALID_ID");
          const j = s.jobs.find((x) => x.id === b.requestId);
          await this.saveRelay(s);
          if (!j) return reply(404, "UNKNOWN_REQUEST");
          if (j.state === "done" && j.result === void 0) return reply(410, "RESULT_EXPIRED");
          let storedResult = j.result;
          if (j.kind === "image_test" && j.state === "done") {
            if (!isRecord(storedResult)) return reply(500, "IMAGE_RESULT_UNAVAILABLE");
            const image = await validateRelayImage(await this.state.storage.get(relayImageKey(j.id)));
            if (!image || image.sha256 !== storedResult.imageSha256) return reply(500, "IMAGE_INTEGRITY_FAILURE");
            const { imageSha256: _hash, ...fields } = storedResult;
            storedResult = { ...fields, image };
          }
          return Response.json(
            {
              ok: j.state !== "failed" && j.state !== "expired",
              requestId: j.id,
              state: j.state,
              ...j.kind ? { kind: j.kind } : {},
              ...j.state === "done" ? { result: storedResult } : j.state === "failed" ? { code: j.kind === "image_test" ? "IMAGE_TEST_FAILED" : "MODEL_UNAVAILABLE" } : j.state === "expired" ? { code: "REQUEST_EXPIRED" } : {}
            },
            { status: ["queued", "claimed"].includes(j.state) ? 202 : 200 }
          );
        }
        if (sub === "agent/poll") {
          s.lastPoll = now;
          const j = s.jobs.some((x) => x.state === "claimed") ? void 0 : s.jobs.find((x) => x.state === "queued");
          if (!j) {
            await this.saveRelay(s);
            return Response.json({ ok: true, job: null });
          }
          j.state = "claimed";
          j.claim = crypto.randomUUID();
          j.claimed = now;
          const job = { requestId: j.id, claim: j.claim, question: j.question, context: j.context, ...j.kind ? { kind: j.kind } : {} };
          delete j.question;
          delete j.context;
          await this.saveRelay(s);
          return Response.json({ ok: true, job });
        }
        if (sub === "agent/complete") {
          if (!validId(b.requestId) || !bounded(b.claim, 100) || typeof b.success !== "boolean") {
            return reply(400, "INVALID_COMPLETION");
          }
          const j = s.jobs.find((x) => x.id === b.requestId);
          if (!j || j.claim !== b.claim || j.state !== "claimed" && j.state !== "done" && j.state !== "failed") {
            return reply(409, "STALE_CLAIM");
          }
          if (j.state === "done" || j.state === "failed") return Response.json({ ok: true, state: j.state });
          if (b.success && (!isRecord(b.result) || !bounded(b.result.reply, 12e3) || !bounded(b.result.model, 200) || !bounded(b.result.provider, 100))) {
            return reply(400, "INVALID_RESULT");
          }
          let image = null;
          if (j.kind === "image_test" && b.success && isRecord(b.result)) {
            if (b.result.model !== "none" || b.result.provider !== "bastilla-local-diagnostic") {
              return reply(400, "INVALID_IMAGE_TEST_PROVENANCE");
            }
            image = await validateRelayImage(b.result.image);
            if (!image) return reply(400, "INVALID_IMAGE_RESULT");
          } else if (isRecord(b.result) && b.result.image !== void 0) {
            return reply(400, "UNEXPECTED_IMAGE_RESULT");
          }
          j.state = b.success ? "done" : "failed";
          j.finished = now;
          if (b.success && isRecord(b.result)) {
            j.result = {
              reply: b.result.reply,
              model: b.result.model,
              provider: b.result.provider,
              source: j.kind === "image_test" ? "system-2810 Bastilla outbound-preview local diagnostic (no inference)" : "system-2810 outbound-preview relay",
              ...image ? { imageSha256: image.sha256 } : {}
            };
          }
          if (image) await this.state.storage.put(relayImageKey(j.id), image);
          try {
            await this.saveRelay(s);
          } catch (error) {
            if (image) await this.state.storage.delete(relayImageKey(j.id)).catch(() => void 0);
            throw error;
          }
          return Response.json({ ok: true, state: j.state });
        }
        return reply(404, "UNKNOWN_RELAY_PATH");
      }
      return Response.json({ ok: false, code: "UNKNOWN_DO_PATH" }, { status: 404 });
    });
  }
};

// worker/mcpServer.ts
var WORKER_SUPPORTED_MCP_PROTOCOLS = ["2025-03-26", "2024-11-05"];
var WORKER_MCP_TOOLS = [
  {
    name: "system_2810_status",
    description: "Sprawdza stan nowego Workera Cloudflare system-2810, punktu ko\u0144cowego /mcp, ASDNS, WAL, mostu relay i konfiguracji zewn\u0119trznego backendu (Cloudflare tylko transport).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    requiresRole: "bastilla-agent"
  },
  {
    name: "arsdns_state",
    description: "Odczytuje deterministyczny rejestr ASDNS (hash chain), stan aktywny i telemetri\u0119 WAL z Durable Object.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    requiresRole: "bastilla-agent"
  },
  {
    name: "arsdns_verify",
    description: "Weryfikuje integralno\u015B\u0107 ASDNS, zapisuje deterministyczn\u0105 atestacj\u0119 i wykonuje checkpoint WAL.",
    inputSchema: {
      type: "object",
      properties: {
        stateKey: { type: "string", maxLength: 120 },
        stateValue: {},
        syncHeadSha: { type: "string", maxLength: 64 }
      },
      additionalProperties: false
    },
    requiresRole: "bastilla-agent"
  },
  {
    name: "wal_checkpoint",
    description: "Wykonuje deterministyczny punkt kontrolny WAL w SQLite Durable Object system-2810 (oraz opcjonalnym origin Node).",
    inputSchema: {
      type: "object",
      properties: { syncHeadSha: { type: "string", maxLength: 64 } },
      additionalProperties: false
    },
    requiresRole: "bastilla-agent"
  },
  {
    name: "vllm_status",
    description: "Sprawdza zewn\u0119trzny serwer vLLM i dost\u0119pno\u015B\u0107 skonfigurowanego modelu bez Workers AI.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    requiresRole: "bastilla-agent"
  },
  {
    name: "si_ask",
    description: "Wysy\u0142a pytanie tekstowe do skonfigurowanego vLLM lub originu Bastilla Mitek; bez bezpo\u015Bredniego backendu kolejkuje przez uwierzytelniony relay (wynik: si2809_result).",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", maxLength: 2e3 },
        context: { type: "string", maxLength: 8e3 },
        requestId: { type: "string", maxLength: 128 }
      },
      required: ["question"],
      additionalProperties: false
    },
    requiresRole: "bastilla-agent"
  },
  {
    name: "si2809_status",
    description: "Sprawdza rzeczywist\u0105 \u0142\u0105czno\u015B\u0107 relay i dost\u0119pno\u015B\u0107 skonfigurowanego zewn\u0119trznego backendu, bez Workers AI.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    requiresRole: "bastilla-agent"
  },
  {
    name: "si2809_ask",
    description: "Kieruje tekst do skonfigurowanego backendu Bastilla Mitek lub kolejkuje \u017C\u0105danie przez uwierzytelniony relay; wynik pod requestId; kind=image_test zleca bezpieczny test PNG do Bastilli bez inferencji.",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", maxLength: 2e3 },
        context: { type: "string", maxLength: 8e3 },
        requestId: { type: "string", maxLength: 128 },
        kind: { type: "string", enum: ["text", "image_test"] }
      },
      required: ["question"],
      additionalProperties: false
    },
    requiresRole: "bastilla-agent"
  },
  {
    name: "si2809_result",
    description: "Odczytuje wynik/status si2809_ask z Durable Object; zwraca prawdziwy blok obrazu PNG dla zweryfikowanego testu.",
    inputSchema: {
      type: "object",
      properties: {
        requestId: { type: "string", maxLength: 128 }
      },
      required: ["requestId"],
      additionalProperties: false
    },
    requiresRole: "bastilla-agent"
  },
  {
    name: "pdf_generate",
    description: "Deleguje generowanie dokumentu PDF (Markdown -> PDF + SHA-256) do bezpiecznego originu Node SYSTEM 2810 (ORIGIN_2809_URL/mcp) bez obci\u0105\u017Cania paczki Edge.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: 200 },
        author: { type: "string", maxLength: 200 },
        body: { type: "string", maxLength: 3e4 },
        theme: { type: "string", maxLength: 80 }
      },
      required: ["title", "body"],
      additionalProperties: false
    },
    requiresRole: "bastilla-agent"
  },
  {
    name: "ars360_diagnose",
    description: "Zwraca lekk\u0105 diagnostyk\u0119 ARS-360 warstwy brzegowej system-2810 (lub deleguje pe\u0142n\u0105 diagnostyk\u0119 do ORIGIN_2809_URL).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    requiresRole: "bastilla-agent"
  },
  {
    name: "cloudflare_services_status",
    description: "Sprawdza live wszystkie skonfigurowane us\u0142ugi Cloudflare dla system-2810: Workers, Static Assets, Durable Object SQLite, Workers KV, D1, MCP /mcp i Relay; Workers AI jest wy\u0142\u0105czone.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    requiresRole: "bastilla-agent"
  },
  {
    name: "kv_state",
    description: "Odczytuje, listuje lub zapisuje bezpieczne klucze stanu w Cloudflare Workers KV (SYSTEM_2810_KV).",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "get", "put", "delete"] },
        key: { type: "string", maxLength: 120 },
        prefix: { type: "string", maxLength: 80 },
        value: {},
        ttlSeconds: { type: "number", minimum: 60, maximum: 2592e3 }
      },
      additionalProperties: false
    },
    requiresRole: "bastilla-agent"
  },
  {
    name: "d1_audit_log",
    description: "Odczytuje ostatnie wpisy audytu MCP, migawki ASDNS i checkpointy WAL z bazy Cloudflare D1 (SYSTEM_2810_DB).",
    inputSchema: {
      type: "object",
      properties: {
        table: { type: "string", enum: ["mcp_audit_log", "asdns_snapshots", "wal_checkpoints", "service_registry"] },
        limit: { type: "number", minimum: 1, maximum: 50 }
      },
      additionalProperties: false
    },
    requiresRole: "bastilla-agent"
  }
];
var WORKER_MCP_RESOURCES = [
  { uri: "system2810://worker/status", name: "Cloudflare Worker system-2810 Status", mimeType: "application/json" },
  { uri: "system2810://cloudflare/services", name: "Cloudflare Bound Services (DO, KV, D1, Assets, MCP; no inference)", mimeType: "application/json" },
  { uri: "system2810://arsdns/state", name: "ASDNS Deterministic State Mesh & WAL Ledger", mimeType: "application/json" },
  { uri: "system2810://sync/status", name: "SYSTEM 2810 GitHub -> Cloudflare Auto-Sync Metadata", mimeType: "application/json" },
  { uri: "system2810://mcp/endpoints", name: "SYSTEM 2810 MCP & Legacy Bridge Endpoints", mimeType: "application/json" }
];
var SESSION_TTL_MS = 30 * 6e4;
var isolateSessions = /* @__PURE__ */ new Map();
var revokedSessionIds = /* @__PURE__ */ new Set();
function pruneSessions(now = Date.now()) {
  for (const [sid, s] of isolateSessions) {
    if (now - s.lastSeenAt > SESSION_TTL_MS) isolateSessions.delete(sid);
  }
}
__name(pruneSessions, "pruneSessions");
async function signMcpSessionId(version2, expiresAtMs, env2) {
  const idPart = crypto.randomUUID().replace(/-/g, "");
  const signingSecret = (env2.OPERATOR_TOKEN || env2.MCP_WRITE_TOKEN || env2.MCP_AUTH_TOKEN || "").trim() || `ephemeral-${env2.CLOUDFLARE_WORKER_NAME || "system-2810"}`;
  const sig = (await sha256Hex(`${signingSecret}|${idPart}|${version2}|${expiresAtMs}`)).slice(0, 32);
  return `s2810_${idPart}.${version2}.${expiresAtMs}.${sig}`;
}
__name(signMcpSessionId, "signMcpSessionId");
async function verifyMcpSessionId(sid, env2) {
  if (!sid || revokedSessionIds.has(sid)) return null;
  const cached = isolateSessions.get(sid);
  if (cached && Date.now() - cached.lastSeenAt <= SESSION_TTL_MS) {
    return cached;
  }
  const parts = sid.split(".");
  if (parts.length !== 4 || !parts[0].startsWith("s2810_")) return null;
  const [idPart, version2, expRaw, sig] = parts;
  if (!WORKER_SUPPORTED_MCP_PROTOCOLS.includes(version2)) return null;
  const exp = Number(expRaw);
  if (!Number.isSafeInteger(exp) || exp <= Date.now()) return null;
  const signingSecret = (env2.OPERATOR_TOKEN || env2.MCP_WRITE_TOKEN || env2.MCP_AUTH_TOKEN || "").trim() || `ephemeral-${env2.CLOUDFLARE_WORKER_NAME || "system-2810"}`;
  const expected = (await sha256Hex(`${signingSecret}|${idPart.slice(6)}|${version2}|${exp}`)).slice(0, 32);
  if (sig !== expected) return null;
  const reconstructed = { version: version2, initialized: true, lastSeenAt: Date.now() };
  isolateSessions.set(sid, reconstructed);
  return reconstructed;
}
__name(verifyMcpSessionId, "verifyMcpSessionId");
function getDoStub(env2) {
  if (!env2.SYSTEM_2810_DO) return null;
  const id = env2.SYSTEM_2810_DO.idFromName("system-2810-primary");
  return env2.SYSTEM_2810_DO.get(id);
}
__name(getDoStub, "getDoStub");
function blockedInferenceHost(host, env2) {
  const h = host.toLowerCase();
  const legacy = "ship-2809-edge.bastilla-u6930438163.workers.dev";
  const self = (env2.CLOUDFLARE_WORKER_NAME || "system-2810").trim().toLowerCase() + ".bastilla-u6930438163.workers.dev";
  return h === "api.cloudflare.com" || h === "gateway.ai.cloudflare.com" || h === "api.openai.com" || h === legacy || h === self;
}
__name(blockedInferenceHost, "blockedInferenceHost");
function safeProviderUrl(raw, env2, allowed = []) {
  const validated = validateSafeExternalHttpsUrl(raw, allowed);
  if (!validated.ok) return { ok: false, reason: "UNSAFE_PROVIDER_URL" };
  const url = validated.url;
  if (url.username || url.password || url.search || url.hash || blockedInferenceHost(url.hostname, env2)) {
    return { ok: false, reason: "UNSAFE_PROVIDER_URL" };
  }
  return { ok: true, url };
}
__name(safeProviderUrl, "safeProviderUrl");
function getOriginConfig(env2) {
  const rawUrl = (env2.ORIGIN_2809_URL || "").trim();
  const token = (env2.ORIGIN_2809_TOKEN || "").trim();
  if (!rawUrl) return { configured: false, reason: "ORIGIN_2809_URL_UNCONFIGURED" };
  if (!token && !(env2.CF_ORIGIN_ACCESS_CLIENT_ID && env2.CF_ORIGIN_ACCESS_CLIENT_SECRET)) {
    return { configured: false, reason: "ORIGIN_2809_AUTH_UNCONFIGURED" };
  }
  const allow = (env2.ORIGIN_2809_ALLOWED_HOST || "").split(",").map((s) => s.trim()).filter(Boolean);
  const validated = safeProviderUrl(rawUrl, env2, allow);
  if (!validated.ok) return { configured: false, reason: validated.reason };
  return { configured: true, url: validated.url, token };
}
__name(getOriginConfig, "getOriginConfig");
function originHeaders(env2, token) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json"
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (env2.CF_ORIGIN_ACCESS_CLIENT_ID && env2.CF_ORIGIN_ACCESS_CLIENT_SECRET) {
    headers["CF-Access-Client-Id"] = env2.CF_ORIGIN_ACCESS_CLIENT_ID;
    headers["CF-Access-Client-Secret"] = env2.CF_ORIGIN_ACCESS_CLIENT_SECRET;
  }
  return headers;
}
__name(originHeaders, "originHeaders");
function getVllmConfig(env2) {
  const raw = (env2.VLLM_BASE_URL || env2.GPT_OSS_BASE_URL || "").trim();
  const model = (env2.VLLM_MODEL || "").trim() || null;
  if (!raw) return { configured: false, reason: "VLLM_BASE_URL_UNCONFIGURED", model };
  if (!model || model.length > 200) return { configured: false, reason: "VLLM_MODEL_UNCONFIGURED", model: null };
  if (model.toLowerCase().startsWith("@cf/")) return { configured: false, reason: "WORKERS_AI_DISABLED", model: null };
  const validated = safeProviderUrl(raw, env2);
  if (!validated.ok) return { configured: false, reason: validated.reason, model };
  const root = (validated.url.origin + validated.url.pathname).replace(/\/+$/, "");
  const api = /\/v1\/chat\/completions$/i.test(root) ? root.replace(/\/chat\/completions$/i, "") : /\/v1$/i.test(root) ? root : root + "/v1";
  return {
    configured: true,
    model,
    apiKey: (env2.VLLM_API_KEY || env2.GPT_OSS_API_KEY || "").trim(),
    modelsUrl: api + "/models",
    completionsUrl: api + "/chat/completions"
  };
}
__name(getVllmConfig, "getVllmConfig");
function buildWorkerMetadata(env2, requestUrl) {
  const workerName = (env2.CLOUDFLARE_WORKER_NAME || "system-2810").trim();
  const originOrigin = requestUrl ? new URL(requestUrl).origin : `https://${workerName}.bastilla-u6930438163.workers.dev`;
  const vllm = getVllmConfig(env2);
  const origin = getOriginConfig(env2);
  return {
    workerName,
    architecture: "cloudflare-worker-transport + durable-object-sqlite + kv + d1",
    githubRepository: env2.GITHUB_REPOSITORY || "u6930438163-code/2809",
    githubBranch: env2.GITHUB_BRANCH || "main",
    newMcpEndpoint: `${originOrigin}/mcp`,
    legacyWorkerUrl: env2.LEGACY_WORKER_URL || "https://ship-2809-edge.bastilla-u6930438163.workers.dev",
    vllmConfigured: vllm.configured,
    vllmModel: vllm.model,
    workersAiBound: false,
    workersAiEnabled: false,
    workersAiModel: null,
    kvBound: Boolean(env2.SYSTEM_2810_KV),
    d1Bound: Boolean(env2.SYSTEM_2810_DB),
    durableObjectBound: Boolean(env2.SYSTEM_2810_DO),
    staticAssetsBound: Boolean(env2.ASSETS),
    origin2809Configured: origin.configured,
    mcpAuthTokenConfigured: (env2.MCP_AUTH_TOKEN || "").trim().length >= 32,
    previewIndependentMcp: false,
    // Configuration alone is not evidence that inference is reachable.
    directInferenceConfigured: vllm.configured || origin.configured,
    independentFallbackSupported: vllm.configured || origin.configured,
    inferenceHostedAtEdge: false,
    paidServicesEnabled: false
  };
}
__name(buildWorkerMetadata, "buildWorkerMetadata");
var SAFE_KV_KEY_RE = /^[a-z0-9._:/-]{1,120}$/i;
var validRequestId = /* @__PURE__ */ __name((id) => /^[A-Za-z0-9_-]{16,128}$/.test(id), "validRequestId");
function relayAgentConfigured(env2) {
  const agentToken = (env2.RELAY_AGENT_TOKEN || "").trim();
  return agentToken.length >= 32 && ![
    env2.OPERATOR_TOKEN,
    env2.MCP_AUTH_TOKEN,
    env2.MCP_WRITE_TOKEN,
    env2.RELAY_CHATGPT_TOKEN,
    env2.ORIGIN_2809_TOKEN,
    env2.GEMINI_API_KEY,
    env2.VLLM_API_KEY,
    env2.GPT_OSS_API_KEY
  ].some((value) => value && value.trim() === agentToken);
}
__name(relayAgentConfigured, "relayAgentConfigured");
function asRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
}
__name(asRecord, "asRecord");
async function boundedProviderJson(response) {
  if (!response.ok) {
    await response.body?.cancel().catch(() => void 0);
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const maxBytes = 512 * 1024;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (true) {
      const row = await reader.read();
      if (row.done) break;
      size += row.value.byteLength;
      if (size > maxBytes) return null;
      text += decoder.decode(row.value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } catch {
    return null;
  } finally {
    await reader.cancel().catch(() => void 0);
    reader.releaseLock();
  }
}
__name(boundedProviderJson, "boundedProviderJson");
function providerLabel(value, maxLength) {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maxLength ? value.trim() : null;
}
__name(providerLabel, "providerLabel");
async function collectCloudflareServicesStatus(env2, requestUrl) {
  const meta = buildWorkerMetadata(env2, requestUrl);
  const stub = getDoStub(env2);
  let doOk = false;
  let arsdnsSummary = null;
  let relaySummary = null;
  if (stub) {
    try {
      const [a, r] = await Promise.all([
        stub.fetch("https://do.internal/do/arsdns/status").then((res) => res.json()),
        stub.fetch("https://do.internal/do/relay/status").then((res) => res.json())
      ]);
      arsdnsSummary = a;
      relaySummary = r;
      doOk = true;
    } catch {
      doOk = false;
    }
  }
  let kvOk = false;
  let kvKeyCount = 0;
  if (env2.SYSTEM_2810_KV) {
    try {
      const listed = await env2.SYSTEM_2810_KV.list({ limit: 50 });
      kvOk = true;
      kvKeyCount = Array.isArray(listed?.keys) ? listed.keys.length : 0;
    } catch {
      kvOk = false;
    }
  }
  let d1Ok = false;
  let d1Tables = [];
  if (env2.SYSTEM_2810_DB) {
    try {
      const res = await env2.SYSTEM_2810_DB.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      ).all();
      d1Ok = Boolean(res.success);
      d1Tables = (res.results || []).map((r) => r.name);
    } catch {
      d1Ok = false;
    }
  }
  return {
    worker: meta.workerName,
    mcpEndpoint: meta.newMcpEndpoint,
    paidServicesEnabled: false,
    services: {
      workersRuntime: { active: true, name: meta.workerName },
      staticAssets: { active: Boolean(env2.ASSETS), binding: "ASSETS" },
      mcpStreamableHttp: { active: true, endpoint: "/mcp", protocols: WORKER_SUPPORTED_MCP_PROTOCOLS },
      durableObjectSqlite: { active: doOk, binding: "SYSTEM_2810_DO", arsdns: arsdnsSummary, relay: relaySummary },
      workersKv: { active: kvOk, binding: "SYSTEM_2810_KV", keyCount: kvKeyCount },
      d1Database: { active: d1Ok, binding: "SYSTEM_2810_DB", tables: d1Tables },
      workersAi: { active: false, enabled: false, binding: null, model: null, reason: "WORKERS_AI_DISABLED" },
      vllmExternal: { active: false, configured: meta.vllmConfigured, model: meta.vllmModel, verified: false },
      originTunnel: { active: false, configured: meta.origin2809Configured, verified: false }
    },
    timestamp: (/* @__PURE__ */ new Date()).toISOString()
  };
}
__name(collectCloudflareServicesStatus, "collectCloudflareServicesStatus");
async function recordD1Audit(env2, method, toolName, principal, ok, detail) {
  if (!env2.SYSTEM_2810_DB) return;
  try {
    await env2.SYSTEM_2810_DB.prepare(
      "INSERT INTO mcp_audit_log (method, tool_name, principal, ok, detail, ts) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(method, toolName, principal, ok ? 1 : 0, detail.slice(0, 240), (/* @__PURE__ */ new Date()).toISOString()).run();
  } catch {
  }
}
__name(recordD1Audit, "recordD1Audit");
async function probeVllmOnEdge(env2) {
  const cfg = getVllmConfig(env2);
  if (!cfg.configured) return { configured: false, reachable: false, verifiedWorking: false, inferenceVerified: false, model: cfg.model, reason: cfg.reason };
  try {
    const resp = await fetch(cfg.modelsUrl, {
      headers: { ...cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(6e3)
    });
    const data = asRecord(await boundedProviderJson(resp));
    const availableModels = Array.isArray(data?.data) ? data.data.flatMap((m) => {
      const id = providerLabel(asRecord(m)?.id, 200);
      return id ? [id] : [];
    }).slice(0, 1e3) : [];
    const modelListed = resp.ok && availableModels.includes(cfg.model);
    return {
      configured: true,
      reachable: modelListed,
      verifiedWorking: false,
      // The models API is not an inference test.
      modelListVerified: modelListed,
      inferenceVerified: false,
      httpStatus: resp.status,
      model: cfg.model,
      availableModels,
      reason: modelListed ? null : resp.ok ? "VLLM_MODEL_NOT_LISTED" : `VLLM_HTTP_${resp.status}`
    };
  } catch {
    return { configured: true, reachable: false, verifiedWorking: false, inferenceVerified: false, model: cfg.model, reason: "VLLM_PROBE_FAILED" };
  }
}
__name(probeVllmOnEdge, "probeVllmOnEdge");
async function probeOriginMcp(env2) {
  const cfg = getOriginConfig(env2);
  if (!cfg.configured) return false;
  const id = "edge-ping-" + crypto.randomUUID();
  try {
    const resp = await fetch(`${cfg.url.origin}/mcp`, {
      method: "POST",
      headers: originHeaders(env2, cfg.token),
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "ping" }),
      redirect: "error",
      signal: AbortSignal.timeout(6e3)
    });
    const rpc = asRecord(await boundedProviderJson(resp));
    return resp.ok && rpc?.jsonrpc === "2.0" && rpc.id === id && !rpc.error && asRecord(rpc.result)?.pong === true;
  } catch {
    return false;
  }
}
__name(probeOriginMcp, "probeOriginMcp");
function toolFailure(code, hostId = "system-2810") {
  return { ok: false, output: { ok: false, code }, hostId, exitCode: 1 };
}
__name(toolFailure, "toolFailure");
function truthfulTextResponse(reply, model, provider) {
  const label = providerLabel(provider, 100);
  const modelId = providerLabel(model, 200);
  if (typeof reply !== "string" || !reply.trim() || !label || !modelId || /cloudflare[ _-]*workers[ _-]*ai|workers[ _-]*ai/i.test(label) || modelId.startsWith("@cf/")) return null;
  const text = reply.trim();
  return { reply: text.length > 12e3 ? text.slice(0, 11960) + "\n[Odpowied\u017A skr\xF3cona przez relay.]" : text, model: modelId, provider: label, agent: "Bastilla Mitek" };
}
__name(truthfulTextResponse, "truthfulTextResponse");
async function runDirectInference(question, context, env2) {
  const vllm = getVllmConfig(env2);
  let vllmFailed = false;
  if (vllm.configured) {
    try {
      const resp = await fetch(vllm.completionsUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...vllm.apiKey ? { Authorization: `Bearer ${vllm.apiKey}` } : {} },
        body: JSON.stringify({
          model: vllm.model,
          messages: [
            { role: "system", content: "Odpowiadaj uczciwie i technicznie po polsku jako interfejs SYSTEM 2810. Nie wymy\u015Blaj wykonanych operacji." },
            { role: "user", content: context ? `Kontekst:
${context}

Pytanie:
${question}` : question }
          ]
        }),
        redirect: "error",
        signal: AbortSignal.timeout(2e4)
      });
      const data = asRecord(await boundedProviderJson(resp));
      const first = Array.isArray(data?.choices) ? asRecord(data.choices[0]) : null;
      const reply = truthfulTextResponse(asRecord(first?.message)?.content, data?.model, "vllm-edge-direct");
      if (resp.ok && reply && reply.model === vllm.model) {
        return { ok: true, output: reply, hostId: "vllm-external", exitCode: 0 };
      }
      vllmFailed = true;
    } catch {
      vllmFailed = true;
    }
  }
  const origin = getOriginConfig(env2);
  if (origin.configured) {
    const id = "edge-si-" + crypto.randomUUID();
    try {
      const resp = await fetch(`${origin.url.origin}/mcp`, {
        method: "POST",
        headers: originHeaders(env2, origin.token),
        body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "si_ask", arguments: { question, context } } }),
        redirect: "error",
        signal: AbortSignal.timeout(25e3)
      });
      const rpc = asRecord(await boundedProviderJson(resp));
      if (!resp.ok) return toolFailure(`ORIGIN_HTTP_${resp.status}`, "origin-2809");
      if (rpc?.jsonrpc !== "2.0" || rpc.id !== id || rpc.error) return toolFailure("ORIGIN_RPC_ERROR", "origin-2809");
      const result = asRecord(rpc.result);
      const content = Array.isArray(result?.content) ? asRecord(result.content[0]) : null;
      if (result?.isError !== false || typeof content?.text !== "string") return toolFailure("ORIGIN_MODEL_UNAVAILABLE", "origin-2809");
      const out = asRecord(JSON.parse(content.text));
      const reply = truthfulTextResponse(out?.reply, out?.model, out?.provider);
      if (!reply) return toolFailure("ORIGIN_INVALID_OR_DISABLED_PROVIDER", "origin-2809");
      return { ok: true, output: reply, hostId: "origin-2809", exitCode: 0 };
    } catch {
      return toolFailure("ORIGIN_UNAVAILABLE_NO_RETRY", "origin-2809");
    }
  }
  if (vllmFailed && !relayAgentConfigured(env2)) return toolFailure("VLLM_UNAVAILABLE", "vllm-external");
  return null;
}
__name(runDirectInference, "runDirectInference");
async function queueRelay(stub, env2, requestId, question, context, kind) {
  if (!relayAgentConfigured(env2)) return toolFailure("RELAY_AGENT_TOKEN_UNCONFIGURED_OR_COLLISION", "system-2810-do");
  const response = await stub.fetch("https://do.internal/do/relay/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ requestId, question, context, ...kind ? { kind } : {} })
  });
  const result = asRecord(await response.json().catch(() => null));
  const ok = response.ok && result?.ok === true;
  return { ok, output: result || { ok: false, code: "RELAY_INVALID_RESPONSE" }, hostId: "system-2810-do", exitCode: ok ? 0 : 1 };
}
__name(queueRelay, "queueRelay");
async function callWorkerMcpTool(name, args, env2, requestUrl, principal = "operator") {
  const stub = getDoStub(env2);
  switch (name) {
    case "system_2810_status": {
      const meta = buildWorkerMetadata(env2, requestUrl);
      const [arsdnsResp, relayResp] = stub ? await Promise.all([
        stub.fetch("https://do.internal/do/arsdns/status").then((r) => r.json()).catch(() => null),
        stub.fetch("https://do.internal/do/relay/status").then((r) => r.json()).catch(() => null)
      ]) : [null, null];
      return {
        ok: true,
        output: {
          ...meta,
          arsdns: arsdnsResp,
          relay: relayResp,
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        },
        hostId: meta.workerName,
        exitCode: 0
      };
    }
    case "arsdns_state": {
      if (!stub) {
        return { ok: false, output: { code: "DO_MISSING" }, hostId: "system-2810", exitCode: 1 };
      }
      const data = await stub.fetch("https://do.internal/do/arsdns/status").then((r) => r.json());
      return { ok: true, output: data, hostId: "system-2810-do", exitCode: 0 };
    }
    case "arsdns_verify": {
      if (!stub) {
        return { ok: false, output: { code: "DO_MISSING" }, hostId: "system-2810", exitCode: 1 };
      }
      const resp = await stub.fetch("https://do.internal/do/arsdns/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stateKey: args.stateKey,
          stateValue: args.stateValue,
          syncHeadSha: args.syncHeadSha
        })
      });
      const data = await resp.json();
      const persistedTo = ["SYSTEM_2810_DO"];
      if (resp.ok && data.ok && data.chain) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (env2.SYSTEM_2810_DB) {
          try {
            await env2.SYSTEM_2810_DB.prepare(
              "INSERT INTO asdns_snapshots (head_seq, head_hash, valid, sync_head_sha, recorded_at) VALUES (?, ?, ?, ?, ?)"
            ).bind(
              Number(data.chain.headSeq || 0),
              String(data.chain.headHash || ""),
              data.chain.valid ? 1 : 0,
              typeof args.syncHeadSha === "string" ? args.syncHeadSha : data.wal?.lastSyncHeadSha ?? null,
              now
            ).run();
            persistedTo.push("SYSTEM_2810_DB");
          } catch {
          }
        }
        if (env2.SYSTEM_2810_KV) {
          try {
            await env2.SYSTEM_2810_KV.put(
              "asdns:latest",
              JSON.stringify({
                headSeq: data.chain.headSeq ?? 0,
                headHash: data.chain.headHash ?? "",
                valid: Boolean(data.chain.valid),
                syncHeadSha: typeof args.syncHeadSha === "string" ? args.syncHeadSha : null,
                updatedAt: now
              })
            );
            persistedTo.push("SYSTEM_2810_KV");
          } catch {
          }
        }
      }
      return {
        ok: Boolean(resp.ok && data.ok),
        output: { ...data, persistedTo },
        hostId: "system-2810-do",
        exitCode: resp.ok ? 0 : 1
      };
    }
    case "wal_checkpoint": {
      if (!stub) {
        return { ok: false, output: { code: "DO_MISSING" }, hostId: "system-2810", exitCode: 1 };
      }
      const data = await stub.fetch("https://do.internal/do/wal/checkpoint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ syncHeadSha: args.syncHeadSha ?? null })
      }).then((r) => r.json());
      const persistedTo = ["SYSTEM_2810_DO"];
      if (env2.SYSTEM_2810_DB) {
        try {
          await env2.SYSTEM_2810_DB.prepare(
            "INSERT INTO wal_checkpoints (source, head_seq, head_hash, sync_head_sha, ts) VALUES (?, ?, ?, ?, ?)"
          ).bind(
            "system-2810-edge",
            Number(data.headSeq || 0),
            String(data.headHash || ""),
            data.lastSyncHeadSha ?? null,
            data.lastCheckpointAt || (/* @__PURE__ */ new Date()).toISOString()
          ).run();
          persistedTo.push("SYSTEM_2810_DB");
        } catch {
        }
      }
      if (env2.SYSTEM_2810_KV) {
        try {
          await env2.SYSTEM_2810_KV.put("wal:latest", JSON.stringify({ ...data, persistedTo }));
          persistedTo.push("SYSTEM_2810_KV");
        } catch {
        }
      }
      return { ok: true, output: { ...data, persistedTo }, hostId: "system-2810-do", exitCode: 0 };
    }
    case "vllm_status": {
      const edgeVllm = await probeVllmOnEdge(env2);
      const workersAiFallback = { available: false, enabled: false, model: null, provider: null };
      if (!edgeVllm.reachable) {
        const originCfg = getOriginConfig(env2);
        if (originCfg.configured) {
          try {
            const resp = await fetch(`${originCfg.url.origin}/api/vllm/status`, {
              headers: originHeaders(env2, originCfg.token),
              redirect: "error",
              signal: AbortSignal.timeout(7e3)
            });
            const originData = asRecord(await boundedProviderJson(resp));
            const model = providerLabel(originData?.model, 200) || providerLabel(originData?.modelId, 200);
            const verified = resp.ok && originData?.verifiedWorking === true && !model?.startsWith("@cf/");
            return {
              ok: verified,
              output: { source: "origin-2809", configured: true, reachable: verified, verifiedWorking: verified, model, workersAiFallback },
              hostId: "origin-2809",
              exitCode: verified ? 0 : 1
            };
          } catch {
          }
        }
      }
      return {
        ok: edgeVllm.reachable,
        output: { ...edgeVllm, workersAiFallback },
        hostId: "vllm-external",
        exitCode: edgeVllm.reachable ? 0 : 1
      };
    }
    case "si2809_status": {
      const [edgeVllm, originMcpReachable, relayData] = await Promise.all([
        probeVllmOnEdge(env2),
        probeOriginMcp(env2),
        stub ? stub.fetch("https://do.internal/do/relay/status").then(async (r) => r.ok ? asRecord(await r.json()) : null).catch(() => null) : Promise.resolve(null)
      ]);
      const lastContactAt = typeof relayData?.lastContactAt === "string" ? relayData.lastContactAt : null;
      const age = lastContactAt ? Date.now() - Date.parse(lastContactAt) : Infinity;
      const previewRelayOnline = relayAgentConfigured(env2) && relayData?.ok === true && relayData.agentOnline === true && age >= 0 && age < 5e4;
      const directModelReachable = edgeVllm.reachable;
      const previewIndependent = directModelReachable || originMcpReachable;
      const agentOnline = previewRelayOnline || previewIndependent;
      return {
        ok: true,
        output: {
          ok: true,
          agentName: "Bastilla Mitek",
          agentOnline,
          previewRelayOnline,
          lastContactAt,
          relayConfigured: relayAgentConfigured(env2),
          previewIndependent,
          directModelReachable,
          originMcpReachable,
          // No status probe performs model inference.
          inferenceVerified: false,
          mode: previewRelayOnline && previewIndependent ? "hybrid-external-and-preview" : directModelReachable ? "external-vllm" : originMcpReachable ? "external-origin" : "outbound-preview",
          model: directModelReachable ? edgeVllm.model : null,
          provider: directModelReachable ? "vllm-edge-direct" : null,
          workersAiEnabled: false,
          mcpAuthTokenConfigured: (env2.MCP_AUTH_TOKEN || "").trim().length >= 32
        },
        hostId: previewIndependent ? "external-backend" : "system-2810-do",
        exitCode: 0
      };
    }
    case "si_ask":
    case "si2809_ask": {
      const question = typeof args.question === "string" ? args.question.trim() : "";
      const context = typeof args.context === "string" ? args.context.trim() : "";
      if (!question || question.length > 2e3 || context.length > 8e3 || args.context !== void 0 && typeof args.context !== "string") return toolFailure("INVALID_QUESTION");
      if (/^\/2809(?:\s|$)/i.test(question)) return toolFailure("TEXT_ONLY_RELAY");
      if (args.requestId !== void 0 && (typeof args.requestId !== "string" || !validRequestId(args.requestId.trim()))) {
        return toolFailure("INVALID_REQUEST_ID");
      }
      const requestId = typeof args.requestId === "string" ? args.requestId.trim() : `req_${crypto.randomUUID().replace(/-/g, "")}`;
      if (name === "si2809_ask" && !stub) return toolFailure("DO_MISSING");
      if (args.kind !== void 0 && args.kind !== "text" && args.kind !== "image_test") return toolFailure("INVALID_RELAY_KIND");
      if (args.kind === "image_test") {
        if (name !== "si2809_ask" || !stub) return toolFailure("IMAGE_TEST_REQUIRES_RELAY");
        return queueRelay(stub, env2, requestId, question, context, "image_test");
      }
      if (name === "si2809_ask" && stub && (getVllmConfig(env2).configured || getOriginConfig(env2).configured)) {
        const previous = await stub.fetch("https://do.internal/do/relay/result", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ requestId })
        });
        if (previous.status !== 404) {
          return toolFailure(previous.ok ? "REQUEST_ID_ALREADY_USED_USE_RESULT" : "RELAY_RESULT_LOOKUP_FAILED", "system-2810-do");
        }
      }
      const infer = await runDirectInference(question, context, env2);
      if (infer) {
        if (!infer.ok || name === "si_ask") return infer;
        const out = asRecord(infer.output);
        const result = truthfulTextResponse(out?.reply, out?.model, out?.provider);
        if (!result || !stub) return toolFailure("INFERENCE_RESULT_UNAVAILABLE");
        const resp = await stub.fetch("https://do.internal/do/relay/store-direct", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ requestId, question, context, result: { ...result, source: "system-2810 authenticated external backend" } })
        });
        const stored = asRecord(await resp.json().catch(() => null));
        const ok = resp.ok && stored?.ok === true;
        return { ok, output: stored ? { ...stored, previewIndependent: true } : { ok: false, code: "RELAY_RESULT_STORE_FAILED" }, hostId: infer.hostId, exitCode: ok ? 0 : 1 };
      }
      if (!stub) return toolFailure("DO_MISSING");
      return queueRelay(stub, env2, requestId, question, context);
    }
    case "si2809_result": {
      if (!stub) return toolFailure("DO_MISSING");
      if (typeof args.requestId !== "string" || !validRequestId(args.requestId)) return toolFailure("INVALID_REQUEST_ID");
      const resp = await stub.fetch("https://do.internal/do/relay/result", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: args.requestId })
      });
      const data = asRecord(await resp.json().catch(() => null));
      const ok = resp.ok && data?.ok === true;
      return { ok, output: data || { ok: false, code: "RELAY_INVALID_RESPONSE" }, hostId: "system-2810-do", exitCode: ok ? 0 : 1 };
    }
    case "pdf_generate":
    case "ars360_diagnose": {
      const originCfg = getOriginConfig(env2);
      if (originCfg.configured) {
        try {
          const resp = await fetch(`${originCfg.url.origin}/mcp`, {
            method: "POST",
            headers: originHeaders(env2, originCfg.token),
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: `edge-${name}-${crypto.randomUUID()}`,
              method: "tools/call",
              params: { name, arguments: args }
            }),
            redirect: "error",
            signal: AbortSignal.timeout(25e3)
          });
          const rpc = await resp.json().catch(() => ({}));
          const txt = rpc.result?.content?.[0]?.text;
          if (resp.ok && txt) {
            return {
              ok: !rpc.result?.isError,
              output: JSON.parse(txt),
              hostId: "origin-2809",
              exitCode: rpc.result?.isError ? 1 : 0
            };
          }
        } catch (err) {
          return {
            ok: false,
            output: {
              code: "ORIGIN_2809_FETCH_FAILED",
              error: err instanceof Error ? err.message : "Origin proxy error"
            },
            hostId: "origin-2809",
            exitCode: 1
          };
        }
      }
      if (name === "ars360_diagnose") {
        const meta = buildWorkerMetadata(env2, requestUrl);
        const arsdns = stub ? await stub.fetch("https://do.internal/do/arsdns/status").then((r) => r.json()).catch(() => null) : null;
        return {
          ok: true,
          output: {
            mode: "edge-lightweight-diagnostic",
            worker: meta.workerName,
            cloudflareIndependence: "PASS",
            arsdns,
            note: "Pe\u0142ny 8-etapowy silnik ARS-360 dzia\u0142a r\xF3wnie\u017C lokalnie w fallbacku Node (/mcp) bez zale\u017Cno\u015Bci od Cloudflare."
          },
          hostId: meta.workerName,
          exitCode: 0
        };
      }
      return {
        ok: false,
        output: {
          code: "ORIGIN_2809_UNCONFIGURED",
          error: "Generator PDF (pdfmake ~2.5 MB) wymaga skonfigurowania ORIGIN_2809_URL + ORIGIN_2809_TOKEN w Cloudflare Worker system-2810 lub bezpo\u015Bredniego wywo\u0142ania lokalnego/fallbackowego endpointu /mcp."
        },
        hostId: "system-2810",
        exitCode: 1
      };
    }
    case "cloudflare_services_status": {
      const report2 = await collectCloudflareServicesStatus(env2, requestUrl);
      return { ok: true, output: report2, hostId: report2.worker, exitCode: 0 };
    }
    case "kv_state": {
      if (!env2.SYSTEM_2810_KV) {
        return { ok: false, output: { code: "KV_UNBOUND", error: "SYSTEM_2810_KV nie jest podpi\u0119ty." }, hostId: "system-2810", exitCode: 1 };
      }
      const action = typeof args.action === "string" ? args.action.trim().toLowerCase() : "list";
      if (action === "list") {
        const prefix = typeof args.prefix === "string" ? args.prefix.trim().slice(0, 80) : void 0;
        const listed = await env2.SYSTEM_2810_KV.list({ prefix, limit: 50 });
        return { ok: true, output: { action: "list", keys: listed.keys || [] }, hostId: "system-2810-kv", exitCode: 0 };
      }
      const key = typeof args.key === "string" ? args.key.trim() : "";
      if (!SAFE_KV_KEY_RE.test(key)) {
        return { ok: false, output: { code: "INVALID_KV_KEY", error: "Klucz KV musi spe\u0142nia\u0107 wzorzec [a-z0-9._:/-] (1..120)." }, hostId: "system-2810-kv", exitCode: 1 };
      }
      if (action === "get") {
        const raw = await env2.SYSTEM_2810_KV.get(key, "text");
        let parsed = raw;
        if (typeof raw === "string") {
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = raw;
          }
        }
        return { ok: true, output: { action: "get", key, found: raw !== null && raw !== void 0, value: parsed ?? null }, hostId: "system-2810-kv", exitCode: 0 };
      }
      if (action === "put" || action === "delete") {
        if (principal === "mcp-read-client") {
          return {
            ok: false,
            output: { code: "INSUFFICIENT_MCP_SCOPE", error: "Zapis/usuwanie w KV wymaga MCP_WRITE_TOKEN lub OPERATOR_TOKEN." },
            hostId: "system-2810-kv",
            exitCode: 1
          };
        }
      }
      if (action === "put") {
        const serialized = typeof args.value === "string" ? args.value : JSON.stringify(args.value ?? null);
        if (new TextEncoder().encode(serialized).length > 32 * 1024) {
          return { ok: false, output: { code: "KV_VALUE_TOO_LARGE", error: "Maksymalny rozmiar warto\u015Bci KV to 32 KB." }, hostId: "system-2810-kv", exitCode: 1 };
        }
        const ttl = typeof args.ttlSeconds === "number" && Number.isFinite(args.ttlSeconds) ? Math.max(60, Math.min(2592e3, Math.round(args.ttlSeconds))) : void 0;
        await env2.SYSTEM_2810_KV.put(key, serialized, ttl ? { expirationTtl: ttl } : void 0);
        return { ok: true, output: { action: "put", key, storedBytes: serialized.length, ttlSeconds: ttl ?? null }, hostId: "system-2810-kv", exitCode: 0 };
      }
      if (action === "delete") {
        await env2.SYSTEM_2810_KV.delete(key);
        return { ok: true, output: { action: "delete", key, deleted: true }, hostId: "system-2810-kv", exitCode: 0 };
      }
      return { ok: false, output: { code: "INVALID_KV_ACTION" }, hostId: "system-2810-kv", exitCode: 1 };
    }
    case "d1_audit_log": {
      if (!env2.SYSTEM_2810_DB) {
        return { ok: false, output: { code: "D1_UNBOUND", error: "SYSTEM_2810_DB nie jest podpi\u0119ty." }, hostId: "system-2810", exitCode: 1 };
      }
      const table = typeof args.table === "string" ? args.table.trim() : "mcp_audit_log";
      const limit = Math.max(1, Math.min(50, Number(args.limit || 20) || 20));
      const queries = {
        mcp_audit_log: "SELECT id, method, tool_name, principal, ok, detail, ts FROM mcp_audit_log ORDER BY id DESC LIMIT ?",
        asdns_snapshots: "SELECT id, head_seq, head_hash, valid, sync_head_sha, recorded_at FROM asdns_snapshots ORDER BY id DESC LIMIT ?",
        wal_checkpoints: "SELECT id, source, head_seq, head_hash, sync_head_sha, ts FROM wal_checkpoints ORDER BY id DESC LIMIT ?",
        service_registry: "SELECT service_key, status, detail_json, updated_at FROM service_registry ORDER BY updated_at DESC LIMIT ?"
      };
      const sql = queries[table];
      if (!sql) {
        return { ok: false, output: { code: "INVALID_D1_TABLE" }, hostId: "system-2810-db", exitCode: 1 };
      }
      const rows = await env2.SYSTEM_2810_DB.prepare(sql).bind(limit).all();
      return {
        ok: Boolean(rows.success),
        output: { table, count: (rows.results || []).length, rows: rows.results || [] },
        hostId: "system-2810-db",
        exitCode: rows.success ? 0 : 1
      };
    }
    default:
      return {
        ok: false,
        output: { error: `Nieznane narz\u0119dzie MCP: ${name}` },
        hostId: "system-2810",
        exitCode: 1
      };
  }
}
__name(callWorkerMcpTool, "callWorkerMcpTool");
async function handleWorkerMcpJsonRpc(body, env2, requestUrl, principal = "operator") {
  const hasId = Boolean(body && typeof body === "object" && Object.hasOwn(body, "id"));
  const rawId = hasId ? body.id : null;
  const validId2 = rawId === null || typeof rawId === "string" || typeof rawId === "number" && Number.isSafeInteger(rawId);
  const id = validId2 ? rawId : null;
  if (!body || typeof body !== "object" || Array.isArray(body) || body.jsonrpc !== "2.0" || typeof body.method !== "string" || !validId2) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32600, message: "Invalid Request: wymagany obiekt JSON-RPC 2.0 z polem method." }
    };
  }
  if (body.params !== void 0 && (typeof body.params !== "object" || body.params === null || Array.isArray(body.params))) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32602, message: "Invalid params: oczekiwano obiektu." }
    };
  }
  const params = body.params || {};
  switch (body.method) {
    case "initialize": {
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion.trim() : "";
      const negotiated = WORKER_SUPPORTED_MCP_PROTOCOLS.includes(requested) ? requested : WORKER_SUPPORTED_MCP_PROTOCOLS[0];
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiated,
          supportedProtocolVersions: WORKER_SUPPORTED_MCP_PROTOCOLS,
          serverInfo: {
            name: "system-2810-cloudflare-mcp",
            version: "2.0.0"
          },
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false }
          },
          workerName: env2.CLOUDFLARE_WORKER_NAME || "system-2810"
        }
      };
    }
    case "notifications/initialized":
      return {
        jsonrpc: "2.0",
        id: hasId ? id : null,
        result: {
          acknowledged: true,
          initialized: true,
          protocolVersion: WORKER_SUPPORTED_MCP_PROTOCOLS[0],
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        }
      };
    case "notifications/cancelled":
      return {
        jsonrpc: "2.0",
        id: hasId ? id : null,
        result: {
          acknowledged: true,
          cancelled: true,
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        }
      };
    case "ping":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          pong: true,
          worker: env2.CLOUDFLARE_WORKER_NAME || "system-2810",
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        }
      };
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: WORKER_MCP_TOOLS }
      };
    case "tools/call": {
      if (typeof params.name !== "string" || !params.name.trim()) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Invalid params: wymagane pole params.name (string)." }
        };
      }
      if (params.arguments !== void 0 && (typeof params.arguments !== "object" || params.arguments === null || Array.isArray(params.arguments))) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Invalid params: params.arguments musi by\u0107 obiektem." }
        };
      }
      const res = await callWorkerMcpTool(
        params.name.trim(),
        params.arguments || {},
        env2,
        requestUrl,
        principal
      );
      const content = [];
      let output = res.output;
      let toolOk = res.ok;
      if (params.name.trim() === "si2809_result" && res.ok) {
        const envelope = asRecord(output);
        const result = asRecord(envelope?.result);
        if (result?.image !== void 0 || envelope?.kind === "image_test" && envelope.state === "done") {
          const image = envelope?.kind === "image_test" && envelope.state === "done" && result?.provider === "bastilla-local-diagnostic" && result.model === "none" ? await validateRelayImage(result.image) : null;
          if (!image) {
            output = { ok: false, code: "IMAGE_INTEGRITY_FAILURE" };
            toolOk = false;
          } else {
            output = { ...envelope, result: { ...result, image: { mimeType: image.mimeType, sha256: image.sha256 } } };
            content.push({ type: "image", data: image.data, mimeType: image.mimeType });
          }
        }
      }
      content.unshift({ type: "text", text: JSON.stringify(output, null, 2) });
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content,
          isError: !toolOk,
          meta: { hostId: res.hostId, exitCode: toolOk ? res.exitCode : 1 }
        }
      };
    }
    case "resources/list":
      return {
        jsonrpc: "2.0",
        id,
        result: { resources: WORKER_MCP_RESOURCES }
      };
    case "resources/read": {
      const uri = String(params.uri || "");
      const stub = getDoStub(env2);
      if (uri === "system2810://worker/status") {
        const meta = buildWorkerMetadata(env2, requestUrl);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [{ uri, mimeType: "application/json", text: JSON.stringify(meta, null, 2) }]
          }
        };
      }
      if (uri === "system2810://cloudflare/services") {
        const report2 = await collectCloudflareServicesStatus(env2, requestUrl);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [{ uri, mimeType: "application/json", text: JSON.stringify(report2, null, 2) }]
          }
        };
      }
      if (uri === "system2810://arsdns/state") {
        const data = stub ? await stub.fetch("https://do.internal/do/arsdns/status").then((r) => r.json()) : { ok: false, error: "SYSTEM_2810_DO unavailable" };
        return {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [{ uri, mimeType: "application/json", text: JSON.stringify(data, null, 2) }]
          }
        };
      }
      if (uri === "system2810://sync/status") {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: "application/json",
                text: JSON.stringify(
                  {
                    repository: env2.GITHUB_REPOSITORY || "u6930438163-code/2809",
                    branch: env2.GITHUB_BRANCH || "main",
                    worker: env2.CLOUDFLARE_WORKER_NAME || "system-2810",
                    workflow: ".github/workflows/cloudflare-sync.yml"
                  },
                  null,
                  2
                )
              }
            ]
          }
        };
      }
      if (uri === "system2810://mcp/endpoints") {
        const meta = buildWorkerMetadata(env2, requestUrl);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: "application/json",
                text: JSON.stringify(
                  {
                    primaryMcpUrl: meta.newMcpEndpoint,
                    legacyWorkerUrl: meta.legacyWorkerUrl,
                    supportedProtocols: WORKER_SUPPORTED_MCP_PROTOCOLS
                  },
                  null,
                  2
                )
              }
            ]
          }
        };
      }
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: `Nieznany zas\xF3b MCP: ${uri}` }
      };
    }
    default:
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Nieobs\u0142ugiwana metoda MCP: ${body.method}` }
      };
  }
}
__name(handleWorkerMcpJsonRpc, "handleWorkerMcpJsonRpc");
async function handleWorkerMcpHttp(request, env2) {
  pruneSessions();
  const cors = buildWorkerCorsHeaders(request, env2);
  if (request.method === "OPTIONS") {
    if (!isWorkerRequestOriginAllowed(request, env2)) {
      return new Response(JSON.stringify({ ok: false, code: "ORIGIN_DENIED" }), { status: 403, headers: { "Content-Type": "application/json", ...cors } });
    }
    return new Response(null, { status: 204, headers: cors });
  }
  const auth = await verifyWorkerApiAuth(request, env2, "mcp");
  if (!auth.authorized) {
    const headers = { "Content-Type": "application/json; charset=utf-8", ...cors };
    if (auth.status === 401) {
      headers["WWW-Authenticate"] = 'Bearer realm="system-2810-mcp"';
    }
    return new Response(JSON.stringify({ ok: false, code: auth.code, error: auth.error }), {
      status: auth.status,
      headers
    });
  }
  const stub = getDoStub(env2);
  if (stub) {
    const rlKey = `mcp:${extractBearerToken(request).slice(0, 8) || "session"}`;
    const rl = await stub.fetch("https://do.internal/do/rate-limit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: rlKey, windowMs: 6e4, maxRequests: 120 })
    }).then((r) => r.json()).catch(() => ({ allowed: true }));
    if (rl.allowed === false) {
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32e3, message: "MCP rate limit exceeded." } }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Retry-After": String(rl.retryAfterSeconds || 30),
            ...cors
          }
        }
      );
    }
  }
  const sessionId = request.headers.get("Mcp-Session-Id")?.trim();
  const session = sessionId ? await verifyMcpSessionId(sessionId, env2) : null;
  if (sessionId && !session) {
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unknown or expired MCP session." } }),
      { status: 404, headers: { "Content-Type": "application/json; charset=utf-8", ...cors } }
    );
  }
  if (request.method === "GET") {
    return new Response(null, { status: 405, headers: { Allow: "POST, DELETE, OPTIONS", ...cors } });
  }
  if (request.method === "DELETE") {
    if (!session || !sessionId) {
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Mcp-Session-Id required." } }),
        { status: 400, headers: { "Content-Type": "application/json; charset=utf-8", ...cors } }
      );
    }
    isolateSessions.delete(sessionId);
    revokedSessionIds.add(sessionId);
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST, DELETE, OPTIONS", ...cors } });
  }
  if (!isWorkerJsonContentType(request)) {
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Content-Type application/json required." } }),
      { status: 415, headers: { "Content-Type": "application/json; charset=utf-8", ...cors } }
    );
  }
  const bounded2 = await readBoundedRequestText(request, 512 * 1024);
  if (!bounded2.ok) {
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: bounded2.error } }),
      { status: bounded2.status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors } }
    );
  }
  let message;
  try {
    const parsed = JSON.parse(bounded2.text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid JSON-RPC payload");
    }
    message = parsed;
  } catch {
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: invalid JSON." } }),
      { status: 400, headers: { "Content-Type": "application/json; charset=utf-8", ...cors } }
    );
  }
  if (session) {
    const reqProto = request.headers.get("Mcp-Protocol-Version")?.trim();
    if (reqProto && reqProto !== session.version) {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: message.id ?? null,
          error: { code: -32600, message: "Protocol version mismatch." }
        }),
        { status: 400, headers: { "Content-Type": "application/json; charset=utf-8", ...cors } }
      );
    }
    session.lastSeenAt = Date.now();
  }
  const isNotification = !Object.hasOwn(message, "id");
  if (isNotification && typeof message.method === "string" && message.method.startsWith("notifications/")) {
    if (message.method === "notifications/initialized" && session) {
      session.initialized = true;
    }
    return new Response(null, { status: 202, headers: cors });
  }
  const rpcResp = await handleWorkerMcpJsonRpc(
    message,
    env2,
    request.url,
    auth.principal
  );
  if (message.method === "tools/call") {
    const p = message.params || {};
    const toolName = typeof p.name === "string" ? p.name.trim() : null;
    const isErr = Boolean("error" in rpcResp || "result" in rpcResp && rpcResp.result?.isError);
    await recordD1Audit(env2, "tools/call", toolName, auth.principal || "authenticated", !isErr, isErr ? "error" : "ok");
  }
  const responseHeaders = { ...cors };
  if (message.method === "initialize" && "result" in rpcResp && rpcResp.result && typeof rpcResp.result === "object") {
    const ver = String(rpcResp.result.protocolVersion || WORKER_SUPPORTED_MCP_PROTOCOLS[0]);
    const newSid = await signMcpSessionId(ver, Date.now() + SESSION_TTL_MS, env2);
    if (isolateSessions.size >= 128) {
      const oldest = isolateSessions.keys().next().value;
      if (oldest) isolateSessions.delete(oldest);
    }
    isolateSessions.set(newSid, { version: ver, initialized: false, lastSeenAt: Date.now() });
    responseHeaders["Mcp-Session-Id"] = newSid;
    responseHeaders["Mcp-Protocol-Version"] = ver;
  }
  const accept = (request.headers.get("Accept") || "application/json").toLowerCase();
  if (accept.includes("text/event-stream") && !accept.includes("application/json")) {
    return new Response(`event: message
data: ${JSON.stringify(rpcResp)}

`, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        ...responseHeaders
      }
    });
  }
  const statusCode = "error" in rpcResp && rpcResp.error?.code === -32600 ? 400 : 200;
  return new Response(JSON.stringify(rpcResp), {
    status: statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...responseHeaders
    }
  });
}
__name(handleWorkerMcpHttp, "handleWorkerMcpHttp");

// worker/previewRelay.ts
function jsonWithCors(request, env2, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...buildWorkerCorsHeaders(request, env2)
    }
  });
}
__name(jsonWithCors, "jsonWithCors");
function getRelayStub(env2) {
  if (!env2.SYSTEM_2810_DO) return null;
  const id = env2.SYSTEM_2810_DO.idFromName("system-2810-primary");
  return env2.SYSTEM_2810_DO.get(id);
}
__name(getRelayStub, "getRelayStub");
async function isValidRelayAgentToken(token, env2) {
  const agentSecret = (env2.RELAY_AGENT_TOKEN || "").trim();
  if (agentSecret.length < 32) {
    return { ok: false, status: 503, code: "RELAY_AGENT_TOKEN_UNCONFIGURED" };
  }
  if (!token) {
    return { ok: false, status: 401, code: "AUTH_BEARER_MISSING" };
  }
  const reserved = [
    env2.OPERATOR_TOKEN,
    env2.MCP_AUTH_TOKEN,
    env2.MCP_WRITE_TOKEN,
    env2.RELAY_CHATGPT_TOKEN,
    env2.ORIGIN_2809_TOKEN,
    env2.GEMINI_API_KEY,
    env2.VLLM_API_KEY,
    env2.GPT_OSS_API_KEY
  ].map((v) => (v || "").trim()).filter((v) => v.length >= 32);
  for (const r of reserved) {
    if (await constantTimeSecretEquals(agentSecret, r)) {
      return { ok: false, status: 503, code: "RELAY_TOKEN_SCOPE_COLLISION" };
    }
  }
  const matches = await constantTimeSecretEquals(token, agentSecret);
  if (!matches) {
    return { ok: false, status: 401, code: "INVALID_RELAY_AGENT_TOKEN" };
  }
  return { ok: true, status: 200, code: "OK" };
}
__name(isValidRelayAgentToken, "isValidRelayAgentToken");
async function isValidRelayClientToken(token, env2) {
  if (!token) {
    return { ok: false, status: 401, code: "AUTH_BEARER_MISSING" };
  }
  const agentSecret = (env2.RELAY_AGENT_TOKEN || "").trim();
  if (agentSecret.length >= 32 && await constantTimeSecretEquals(token, agentSecret)) {
    return { ok: false, status: 403, code: "AGENT_TOKEN_SCOPE_MISMATCH" };
  }
  const allowedClientSecrets = [
    env2.MCP_AUTH_TOKEN,
    env2.MCP_WRITE_TOKEN,
    env2.RELAY_CHATGPT_TOKEN,
    env2.OPERATOR_TOKEN
  ].map((v) => (v || "").trim()).filter((v) => v.length >= 32);
  if (allowedClientSecrets.length === 0) {
    return { ok: false, status: 503, code: "RELAY_CLIENT_TOKENS_UNCONFIGURED" };
  }
  for (const secret of allowedClientSecrets) {
    if (await constantTimeSecretEquals(token, secret)) {
      return { ok: true, status: 200, code: "OK" };
    }
  }
  return { ok: false, status: 401, code: "INVALID_RELAY_CLIENT_TOKEN" };
}
__name(isValidRelayClientToken, "isValidRelayClientToken");
async function handleWorkerPreviewRelay(request, env2) {
  if (request.method === "OPTIONS") {
    if (!isWorkerRequestOriginAllowed(request, env2)) {
      return jsonWithCors(request, env2, 403, { ok: false, code: "ORIGIN_DENIED" });
    }
    return new Response(null, { status: 204, headers: buildWorkerCorsHeaders(request, env2) });
  }
  if (!isWorkerRequestOriginAllowed(request, env2)) {
    return jsonWithCors(request, env2, 403, { ok: false, code: "ORIGIN_DENIED" });
  }
  const url = new URL(request.url);
  const subPath = url.pathname.slice("/api/relay/".length);
  if (!["status", "ask", "result", "agent/poll", "agent/complete", "media-test"].includes(subPath)) return jsonWithCors(request, env2, 404, { ok: false, code: "UNKNOWN_RELAY_PATH" });
  const token = extractBearerToken(request);
  const isAgentRoute = subPath === "agent/poll" || subPath === "agent/complete";
  const auth = isAgentRoute ? await isValidRelayAgentToken(token, env2) : await isValidRelayClientToken(token, env2);
  if (!auth.ok) {
    return jsonWithCors(request, env2, auth.status, {
      ok: false,
      code: auth.code
    });
  }
  if (subPath === "media-test") {
    if (request.method !== "GET") return jsonWithCors(request, env2, 405, { ok: false, code: "METHOD_NOT_ALLOWED" });
    const image = await makeRelayTestImage();
    return jsonWithCors(request, env2, 200, {
      ok: true,
      source: "system-2810 worker transport only",
      agent: "system-2810-worker",
      inferenceUsed: false,
      image
    });
  }
  const stub = getRelayStub(env2);
  if (!stub) {
    return jsonWithCors(request, env2, 503, {
      ok: false,
      code: "DURABLE_OBJECT_UNCONFIGURED",
      error: "SYSTEM_2810_DO Durable Object binding is missing."
    });
  }
  let forwardedBody;
  if (request.method === "POST") {
    if (!isWorkerJsonContentType(request)) {
      return jsonWithCors(request, env2, 415, { ok: false, code: "UNSUPPORTED_MEDIA_TYPE" });
    }
    const maxBytes = subPath === "agent/complete" ? 64 * 1024 : 32 * 1024;
    const bounded2 = await readBoundedRequestText(request, maxBytes);
    if (!bounded2.ok) {
      return jsonWithCors(request, env2, bounded2.status, { ok: false, code: "PAYLOAD_TOO_LARGE", error: bounded2.error });
    }
    forwardedBody = bounded2.text;
  }
  const doResp = await stub.fetch(`https://do.internal/do/relay/${subPath}`, {
    method: request.method,
    headers: request.method === "POST" ? { "Content-Type": "application/json" } : void 0,
    body: forwardedBody
  });
  const text = await doResp.text();
  return new Response(text, {
    status: doResp.status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...buildWorkerCorsHeaders(request, env2)
    }
  });
}
__name(handleWorkerPreviewRelay, "handleWorkerPreviewRelay");

// worker/index.ts
var memoryCaptchas = /* @__PURE__ */ new Map();
function generateEdgeCaptchaChallenge() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const digits = Array.from(bytes, (b) => String(b % 10)).join("");
  const id = `cfcap_${crypto.randomUUID().replace(/-/g, "")}`;
  const noiseBytes = new Uint8Array(12);
  crypto.getRandomValues(noiseBytes);
  const chars = digits.split("").map((ch, i) => {
    const x = 18 + i * 26 + noiseBytes[i] % 5 - 2;
    const y = 34 + noiseBytes[i + 6] % 9 - 4;
    const rot = noiseBytes[i] % 25 - 12;
    return `<text x="${x}" y="${y}" font-family="monospace" font-size="24" font-weight="700" fill="#e2e8f0" transform="rotate(${rot} ${x} ${y})">${ch}</text>`;
  }).join("");
  const l1 = 10 + noiseBytes[0] % 26;
  const l2 = 16 + noiseBytes[1] % 26;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="52" viewBox="0 0 180 52"><rect width="180" height="52" fill="#0f172a"/><line x1="6" y1="${l1}" x2="174" y2="${52 - l1}" stroke="#22d3ee" stroke-opacity="0.35" stroke-width="1.5"/><line x1="6" y1="${l2}" x2="174" y2="${l1}" stroke="#94a3b8" stroke-opacity="0.3" stroke-width="1"/>${chars}</svg>`;
  const image = `data:image/svg+xml;base64,${btoa(svg)}`;
  return { id, digits, image };
}
__name(generateEdgeCaptchaChallenge, "generateEdgeCaptchaChallenge");
function jsonResponse(request, env2, status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...buildWorkerCorsHeaders(request, env2),
      ...extraHeaders
    }
  });
}
__name(jsonResponse, "jsonResponse");
function getCoordinatorStub(env2) {
  if (!env2.SYSTEM_2810_DO) return null;
  const id = env2.SYSTEM_2810_DO.idFromName("system-2810-primary");
  return env2.SYSTEM_2810_DO.get(id);
}
__name(getCoordinatorStub, "getCoordinatorStub");
async function proxyToOriginIfConfigured(request, env2) {
  const rawOrigin = (env2.ORIGIN_2809_URL || "").trim();
  if (!rawOrigin) return null;
  const allow = (env2.ORIGIN_2809_ALLOWED_HOST || "").split(",").map((s) => s.trim()).filter(Boolean);
  const validated = validateSafeExternalHttpsUrl(rawOrigin, allow);
  if (!validated.ok) {
    return jsonResponse(request, env2, 502, {
      ok: false,
      code: "ORIGIN_2809_INVALID",
      error: validated.reason
    });
  }
  const reqUrl = new URL(request.url);
  const targetUrl = new URL(reqUrl.pathname + reqUrl.search, validated.url.origin);
  const headers = new Headers(request.headers);
  headers.delete("host");
  const originToken = (env2.ORIGIN_2809_TOKEN || "").trim();
  if (originToken) {
    headers.set("Authorization", `Bearer ${originToken}`);
  }
  if (env2.CF_ORIGIN_ACCESS_CLIENT_ID && env2.CF_ORIGIN_ACCESS_CLIENT_SECRET) {
    headers.set("CF-Access-Client-Id", env2.CF_ORIGIN_ACCESS_CLIENT_ID);
    headers.set("CF-Access-Client-Secret", env2.CF_ORIGIN_ACCESS_CLIENT_SECRET);
  }
  try {
    const resp = await fetch(targetUrl.toString(), {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? void 0 : request.body,
      redirect: "manual"
    });
    const outHeaders = new Headers(resp.headers);
    for (const [k, v] of Object.entries(buildWorkerSecurityHeaders(true))) {
      outHeaders.set(k, v);
    }
    return new Response(resp.body, {
      status: resp.status,
      statusText: resp.statusText,
      headers: outHeaders
    });
  } catch (err) {
    return jsonResponse(request, env2, 502, {
      ok: false,
      code: "ORIGIN_2809_UNREACHABLE",
      error: err instanceof Error ? err.message : "Tunnel origin unreachable"
    });
  }
}
__name(proxyToOriginIfConfigured, "proxyToOriginIfConfigured");
async function handleWorkerFetch(request, env2, _ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  const workerName = (env2.CLOUDFLARE_WORKER_NAME || "system-2810").trim();
  if (path === "/mcp" || path === "/api/mcp") {
    return handleWorkerMcpHttp(request, env2);
  }
  if (path.startsWith("/api/relay/")) {
    return handleWorkerPreviewRelay(request, env2);
  }
  if (path === "/api/health" && request.method === "GET") {
    const auth = await verifyWorkerApiAuth(request, env2, "api");
    const basePayload = {
      ok: true,
      service: workerName,
      worker: workerName,
      mcpEndpoint: "/mcp",
      repository: env2.GITHUB_REPOSITORY || "u6930438163-code/2809",
      branch: env2.GITHUB_BRANCH || "main",
      independentFallbackSupported: Boolean((env2.VLLM_BASE_URL || env2.GPT_OSS_BASE_URL || env2.ORIGIN_2809_URL || "").trim()),
      inferenceHostedAtEdge: false,
      services: {
        staticAssets: Boolean(env2.ASSETS),
        durableObjectSqlite: Boolean(env2.SYSTEM_2810_DO),
        kv: Boolean(env2.SYSTEM_2810_KV),
        d1: Boolean(env2.SYSTEM_2810_DB),
        workersAi: false,
        mcp: true
      },
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (!auth.authorized) {
      return jsonResponse(request, env2, 200, basePayload);
    }
    const stub = getCoordinatorStub(env2);
    const [arsdns, relay, cfServices] = await Promise.all([
      stub ? stub.fetch("https://do.internal/do/arsdns/status").then((r) => r.json()).catch(() => null) : Promise.resolve(null),
      stub ? stub.fetch("https://do.internal/do/relay/status").then((r) => r.json()).catch(() => null) : Promise.resolve(null),
      collectCloudflareServicesStatus(env2, request.url).catch(() => null)
    ]);
    return jsonResponse(request, env2, 200, {
      ...basePayload,
      legacyWorkerUrl: env2.LEGACY_WORKER_URL || "https://ship-2809-edge.bastilla-u6930438163.workers.dev",
      origin2809Configured: Boolean((env2.ORIGIN_2809_URL || "").trim()),
      arsdns,
      relay,
      cloudflareServices: cfServices
    });
  }
  if (path === "/api/auth/captcha" && request.method === "GET") {
    const stub = getCoordinatorStub(env2);
    if (stub) {
      const ip = request.headers.get("cf-connecting-ip") || "edge";
      const rl = await stub.fetch("https://do.internal/do/rate-limit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: `captcha:${ip}`, windowMs: 6e4, maxRequests: 30 })
      }).then((r) => r.json()).catch(() => ({ allowed: true }));
      if (rl.allowed === false) {
        return jsonResponse(request, env2, 429, { ok: false, error: "Too many CAPTCHA requests." });
      }
    }
    const ch = generateEdgeCaptchaChallenge();
    const answerHash = await sha256Hex(`${ch.id}:${ch.digits}`);
    const exp = Date.now() + 18e4;
    if (env2.SYSTEM_2810_KV) {
      await env2.SYSTEM_2810_KV.put(`captcha:${ch.id}`, JSON.stringify({ hash: answerHash, exp }), {
        expirationTtl: 180
      }).catch(() => {
      });
    } else {
      if (memoryCaptchas.size >= 256) {
        const oldest = memoryCaptchas.keys().next().value;
        if (oldest) memoryCaptchas.delete(oldest);
      }
      memoryCaptchas.set(ch.id, { hash: answerHash, exp });
    }
    return jsonResponse(request, env2, 200, { captchaId: ch.id, image: ch.image });
  }
  if (path === "/api/auth/status" && request.method === "GET") {
    const auth = await verifyWorkerApiAuth(request, env2, "api");
    const operatorConfigured = (env2.OPERATOR_TOKEN || "").trim().length >= 32;
    const mode = operatorConfigured ? "env_token" : "setup_required";
    return jsonResponse(request, env2, 200, {
      authenticated: auth.authorized,
      transport: auth.authorized ? "bearer" : null,
      mode,
      configured: operatorConfigured,
      minLength: operatorConfigured ? 32 : 12,
      needsSetup: !operatorConfigured,
      worker: workerName,
      edgeAuth: true,
      originConfigured: Boolean((env2.ORIGIN_2809_URL || "").trim())
    });
  }
  if (path === "/api/auth/login" && request.method === "POST") {
    const stub = getCoordinatorStub(env2);
    if (stub) {
      const ip = request.headers.get("cf-connecting-ip") || "edge";
      const rl = await stub.fetch("https://do.internal/do/rate-limit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: `login:${ip}`, windowMs: 6e4, maxRequests: 15 })
      }).then((r) => r.json()).catch(() => ({ allowed: true }));
      if (rl.allowed === false) {
        return jsonResponse(request, env2, 429, {
          ok: false,
          error: "Zbyt wiele pr\xF3b logowania. Odczekaj minut\u0119 i spr\xF3buj ponownie."
        });
      }
    }
    if (!isWorkerRequestOriginAllowed(request, env2)) {
      return jsonResponse(request, env2, 403, { ok: false, error: "Origin denied" });
    }
    if (!isWorkerJsonContentType(request)) {
      return jsonResponse(request, env2, 415, { ok: false, error: "Content-Type application/json required" });
    }
    const operatorSecret = (env2.OPERATOR_TOKEN || "").trim();
    if (operatorSecret.length < 32) {
      const originProxy = await proxyToOriginIfConfigured(request, env2);
      if (originProxy) return originProxy;
      return jsonResponse(request, env2, 503, {
        ok: false,
        code: "OPERATOR_TOKEN_UNCONFIGURED",
        error: "Ustaw sekret OPERATOR_TOKEN (>= 32 znaki) w Cloudflare Workerze system-2810 lub skonfiguruj ORIGIN_2809_URL."
      });
    }
    const bounded2 = await readBoundedRequestText(request, 8192);
    if (!bounded2.ok) {
      return jsonResponse(request, env2, bounded2.status, { ok: false, error: bounded2.error });
    }
    const body = JSON.parse(bounded2.text || "{}");
    if (typeof body.captchaId === "string" && body.captchaId.trim()) {
      const cid = body.captchaId.trim();
      const enteredCaptcha = typeof body.captcha === "string" ? body.captcha.trim() : "";
      const enteredPin = typeof body.pin === "string" ? body.pin.trim() : "";
      let stored = null;
      if (env2.SYSTEM_2810_KV) {
        const raw = await env2.SYSTEM_2810_KV.get(`captcha:${cid}`, "text").catch(() => null);
        await env2.SYSTEM_2810_KV.delete(`captcha:${cid}`).catch(() => {
        });
        if (typeof raw === "string") {
          try {
            stored = JSON.parse(raw);
          } catch {
            stored = null;
          }
        }
      } else {
        stored = memoryCaptchas.get(cid) ?? null;
        memoryCaptchas.delete(cid);
      }
      const expectedHash = await sha256Hex(`${cid}:${enteredCaptcha}`);
      if (!stored || stored.exp <= Date.now() || stored.hash !== expectedHash || enteredPin !== "2809") {
        return jsonResponse(request, env2, 401, {
          ok: false,
          error: "B\u0142\u0119dny kod lub CAPTCHA. Przepisz nowy obrazek i wpisz kod ponownie."
        });
      }
    }
    const candidate = (body.token || body.password || "").trim();
    if (!await constantTimeSecretEquals(candidate, operatorSecret)) {
      return jsonResponse(request, env2, 401, { ok: false, error: "Nieprawid\u0142owy token operatora SYSTEM 2810." });
    }
    const exp = Date.now() + 12 * 36e5;
    const sessionToken = await signEdgeSessionToken(operatorSecret, exp);
    const cookieName = url.protocol === "https:" ? "__Host-bastilla" : "bastilla_session";
    const secureFlag = url.protocol === "https:" ? "; Secure; SameSite=None; Partitioned" : "; SameSite=Lax";
    return jsonResponse(
      request,
      env2,
      200,
      {
        ok: true,
        sessionToken,
        mode: "env_token",
        worker: workerName,
        expiresAt: new Date(exp).toISOString()
      },
      {
        "Set-Cookie": `${cookieName}=${sessionToken}; Path=/; HttpOnly; Max-Age=43200${secureFlag}`
      }
    );
  }
  if (path === "/api/auth/logout" && request.method === "POST") {
    const cookieName = url.protocol === "https:" ? "__Host-bastilla" : "bastilla_session";
    const secureFlag = url.protocol === "https:" ? "; Secure; SameSite=None; Partitioned" : "; SameSite=Lax";
    return jsonResponse(
      request,
      env2,
      200,
      { ok: true },
      {
        "Set-Cookie": `${cookieName}=; Path=/; HttpOnly; Max-Age=0${secureFlag}`
      }
    );
  }
  if (path.startsWith("/api/") || path.startsWith("/ws/")) {
    if (request.method === "OPTIONS") {
      if (!isWorkerRequestOriginAllowed(request, env2)) {
        return jsonResponse(request, env2, 403, { ok: false, code: "ORIGIN_DENIED" });
      }
      return new Response(null, { status: 204, headers: buildWorkerCorsHeaders(request, env2) });
    }
    const auth = await verifyWorkerApiAuth(request, env2, "api");
    if (!auth.authorized) {
      return jsonResponse(request, env2, auth.status, { ok: false, code: auth.code, error: auth.error });
    }
    const stub = getCoordinatorStub(env2);
    if (path === "/api/arsdns/status" && request.method === "GET" && stub) {
      const data = await stub.fetch("https://do.internal/do/arsdns/status").then((r) => r.json());
      return jsonResponse(request, env2, 200, data);
    }
    if (path === "/api/arsdns/verify" && request.method === "POST" && stub) {
      const raw = await readBoundedRequestText(request, 32 * 1024);
      if (!raw.ok) return jsonResponse(request, env2, raw.status, { ok: false, error: raw.error });
      const data = await stub.fetch("https://do.internal/do/arsdns/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: raw.text || "{}"
      }).then((r) => r.json());
      return jsonResponse(request, env2, 200, data);
    }
    if (path === "/api/system/wal-checkpoint" && request.method === "POST" && stub) {
      const raw = await readBoundedRequestText(request, 16 * 1024);
      if (!raw.ok) return jsonResponse(request, env2, raw.status, { ok: false, error: raw.error });
      const data = await stub.fetch("https://do.internal/do/wal/checkpoint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: raw.text || "{}"
      }).then((r) => r.json());
      return jsonResponse(request, env2, 200, data);
    }
    if (path === "/api/cloudflare/services" && request.method === "GET") {
      const report2 = await collectCloudflareServicesStatus(env2, request.url);
      return jsonResponse(request, env2, 200, { ok: true, ...report2 });
    }
    if (path === "/api/d1/audit" && request.method === "GET") {
      if (!env2.SYSTEM_2810_DB) {
        return jsonResponse(request, env2, 503, { ok: false, code: "D1_UNBOUND" });
      }
      const rows = await env2.SYSTEM_2810_DB.prepare(
        "SELECT id, method, tool_name, principal, ok, detail, ts FROM mcp_audit_log ORDER BY id DESC LIMIT ?"
      ).bind(25).all();
      return jsonResponse(request, env2, 200, { ok: true, rows: rows.results || [] });
    }
    const proxied = await proxyToOriginIfConfigured(request, env2);
    if (proxied) return proxied;
    return jsonResponse(request, env2, 503, {
      ok: false,
      code: "ORIGIN_2809_UNCONFIGURED",
      worker: workerName,
      error: "Ten endpoint wymaga po\u0142\u0105czenia Cloudflare Tunnel z niezale\u017Cnym backendem Node SYSTEM 2810 (ORIGIN_2809_URL) lub uruchomienia w trybie fallback Node."
    });
  }
  if (env2.ASSETS) {
    const assetResp = await env2.ASSETS.fetch(request);
    const headers = new Headers(assetResp.headers);
    for (const [k, v] of Object.entries(buildWorkerSecurityHeaders(false))) {
      headers.set(k, v);
    }
    return new Response(assetResp.body, {
      status: assetResp.status,
      statusText: assetResp.statusText,
      headers
    });
  }
  return new Response("SYSTEM 2810 Edge Worker active. Static ASSETS binding missing in test harness.", {
    status: 200,
    headers: buildWorkerSecurityHeaders(false)
  });
}
__name(handleWorkerFetch, "handleWorkerFetch");
var index_default = {
  fetch: handleWorkerFetch
};
export {
  System2810CoordinatorDO,
  index_default as default,
  handleWorkerFetch
};
//# sourceMappingURL=index.js.map
