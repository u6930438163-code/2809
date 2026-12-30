type Dependencies = {
  maintain: () => void;
  sync: () => { enabled: boolean; running: boolean; tokenConfigured: boolean; lastStatus: string | null };
  relay: () => { enabled: boolean; configured: boolean; running: boolean; online: boolean };
  startSync: () => void;
  startRelay: () => void;
};

export function createBastillaBackground(deps: Dependencies, enabled = true) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let cycles = 0;
  let lastRun: string | null = null;
  let lastMaintenance = 0;
  let sync = 'WAITING', relay = 'WAITING', database = 'WAITING';
  function tick() {
    if (!timer) return;
    const now = Date.now();
    if (!lastMaintenance || now - lastMaintenance >= 900_000) {
      try {
        deps.maintain();
        lastMaintenance = now;
        database = 'OK';
      } catch { database = 'ERROR'; }
    }
    try {
      const state = deps.sync();
      if (state.enabled && state.tokenConfigured && !state.running) deps.startSync();
      sync = !state.enabled ? 'DISABLED' : !state.tokenConfigured ? 'UNCONFIGURED'
        : !state.running ? 'RESTARTING' : state.lastStatus || 'WAITING';
    } catch { sync = 'ERROR'; }
    try {
      const state = deps.relay();
      // The relay owns its own backoff and poll. Never start overlapping work.
      if (state.enabled && !state.running) deps.startRelay();
      relay = !state.enabled ? 'DISABLED' : !state.configured ? 'UNCONFIGURED'
        : state.online ? 'ONLINE' : 'OFFLINE';
    } catch { relay = 'ERROR'; }
    cycles++;
    lastRun = new Date(now).toISOString();
  }
  return {
    start() {
      if (!enabled || timer) return;
      timer = setInterval(tick, 60_000);
      timer.unref();
      tick();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
    status: () => ({ enabled, running: Boolean(timer), cycles, lastRun, database, sync, relay }),
  };
}
