/**
 * ============================================================================
 * bastilla-mitek-worker — Rzeczywisty proces roboczy kolejki zadań
 * ============================================================================
 * Działa automatycznie wewnątrz backendu Node.js (server.ts) albo jako
 * samodzielny proces CLI:
 *   npx tsx server/bastilla-mitek-worker.ts --once
 */

import { pathToFileURL } from 'node:url';
import { bastillaMitekEngine, type BastillaMitekEngine, type MitekTaskRecord } from './bastillaMitek.ts';

export interface MitekWorkerStatus {
  serviceName: 'bastilla-mitek-worker';
  running: boolean;
  pid: number;
  intervalMs: number;
  ticksCompleted: number;
  tasksProcessed: number;
  tasksSucceeded: number;
  tasksFailedOrRetrying: number;
  lastTickAt: string | null;
  lastTaskId: string | null;
  lastError: string | null;
}

export class BastillaMitekWorker {
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private intervalMs = 5_000;
  private ticksCompleted = 0;
  private tasksProcessed = 0;
  private tasksSucceeded = 0;
  private tasksFailedOrRetrying = 0;
  private lastTickAt: string | null = null;
  private lastTaskId: string | null = null;
  private lastError: string | null = null;

  constructor(private readonly engine: BastillaMitekEngine = bastillaMitekEngine) {}

  public async tick(options?: { retryBaseDelayMs?: number }): Promise<MitekTaskRecord | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      this.ticksCompleted += 1;
      this.lastTickAt = new Date().toISOString();
      const processed = await this.engine.processNextTask(options);
      if (processed) {
        this.tasksProcessed += 1;
        this.lastTaskId = processed.id;
        if (processed.status === 'COMPLETED') {
          this.tasksSucceeded += 1;
        } else {
          this.tasksFailedOrRetrying += 1;
          this.lastError = processed.lastError;
        }
      }
      return processed;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.engine.logAudit('bastilla-mitek-worker', 'WORKER_TICK_ERROR', false, this.lastError);
      return null;
    } finally {
      this.busy = false;
    }
  }

  public start(intervalMs = 5_000): void {
    if (this.timer) return;
    this.intervalMs = Math.max(250, Math.round(intervalMs));
    this.engine.logAudit('bastilla-mitek-worker', 'WORKER_STARTED', true, `intervalMs=${this.intervalMs}`);
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    this.engine.logAudit('bastilla-mitek-worker', 'WORKER_STOPPED', true, 'graceful stop');
  }

  public getStatus(): MitekWorkerStatus {
    return {
      serviceName: 'bastilla-mitek-worker',
      running: this.timer !== null,
      pid: process.pid,
      intervalMs: this.intervalMs,
      ticksCompleted: this.ticksCompleted,
      tasksProcessed: this.tasksProcessed,
      tasksSucceeded: this.tasksSucceeded,
      tasksFailedOrRetrying: this.tasksFailedOrRetrying,
      lastTickAt: this.lastTickAt,
      lastTaskId: this.lastTaskId,
      lastError: this.lastError,
    };
  }
}

export const bastillaMitekWorker = new BastillaMitekWorker();

// Tryb samodzielny CLI (--once)
const isDirectEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectEntry && process.argv.includes('--once')) {
  void (async () => {
    const task = await bastillaMitekWorker.tick();
    console.log(JSON.stringify({ status: bastillaMitekWorker.getStatus(), processedTask: task }, null, 2));
    bastillaMitekEngine.close();
  })();
}
