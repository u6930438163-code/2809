// Collapse bursts and retry a failed read without replaying the command.
export function followRevision(read: () => Promise<void>, delay = 2000) {
  let wanted = '';
  let applied = '';
  let running = false;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  async function drain() {
    if (closed || running || wanted === applied || retry) return;
    running = true;
    const revision = wanted;
    try {
      await read();
      applied = revision;
    } catch {
      if (!closed) {
        retry = setTimeout(() => {
          retry = undefined;
          void drain();
        }, delay);
      }
    } finally {
      running = false;
      if (!closed && !retry && wanted !== applied) void drain();
    }
  }
  return {
    notify(value: unknown) {
      if (typeof value !== 'string' || !value || closed) return;
      wanted = value;
      void drain();
    },
    close() {
      closed = true;
      clearTimeout(retry);
    },
  };
}

export function canReload(busy: boolean, dirty: boolean, visible: boolean) {
  return visible && !busy && !dirty;
}
