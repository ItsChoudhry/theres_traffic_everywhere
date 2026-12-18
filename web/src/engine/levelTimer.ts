/**
 * Pause-aware elapsed timer for a single level attempt.
 * Starts on the first move, pauses while hidden/in-menu/lost, and resumes cleanly.
 */
export class LevelTimer {
  private readonly now: () => number;
  private started = false;
  private runningSinceMs: number | null = null;
  private accumulatedMs = 0;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  isStarted(): boolean {
    return this.started;
  }

  isRunning(): boolean {
    return this.runningSinceMs !== null;
  }

  reset(): void {
    this.started = false;
    this.runningSinceMs = null;
    this.accumulatedMs = 0;
  }

  start(): void {
    if (!this.started) {
      this.started = true;
      this.runningSinceMs = this.now();
    } else if (this.runningSinceMs === null) {
      this.runningSinceMs = this.now();
    }
  }

  pause(): void {
    if (this.runningSinceMs === null) return;
    this.accumulatedMs += Math.max(0, this.now() - this.runningSinceMs);
    this.runningSinceMs = null;
  }

  resume(): void {
    if (!this.started || this.runningSinceMs !== null) return;
    this.runningSinceMs = this.now();
  }

  sync(shouldRun: boolean): void {
    if (!this.started) return;
    if (shouldRun) {
      this.resume();
    } else {
      this.pause();
    }
  }

  getElapsedMs(): number {
    if (this.runningSinceMs === null) {
      return this.accumulatedMs;
    }
    return this.accumulatedMs + Math.max(0, this.now() - this.runningSinceMs);
  }

  finishSeconds(): number {
    this.pause();
    return Math.max(1, Math.round(this.accumulatedMs / 1000));
  }
}
