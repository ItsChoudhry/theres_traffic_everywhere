import { describe, expect, it } from 'vitest';
import { formatClock, LevelTimer } from './levelTimer';

describe('LevelTimer', () => {
  it('stays idle until started and ignores resume before start', () => {
    let clock = 1000;
    const timer = new LevelTimer(() => clock);

    expect(timer.isStarted()).toBe(false);
    expect(timer.isRunning()).toBe(false);
    timer.resume();
    clock += 5000;
    expect(timer.getElapsedMs()).toBe(0);
    expect(timer.isRunning()).toBe(false);
  });

  it('pauses and resumes without counting paused time', () => {
    let clock = 10_000;
    const timer = new LevelTimer(() => clock);

    timer.start();
    clock += 3200;
    timer.pause();
    timer.pause(); // idempotent
    expect(timer.isRunning()).toBe(false);

    // 10 seconds pass while paused (e.g. tab hidden or menu open)
    clock += 10_000;
    expect(timer.getElapsedMs()).toBe(3200);

    timer.resume();
    timer.resume(); // idempotent
    clock += 1800;
    expect(timer.getElapsedMs()).toBe(5000);
    expect(timer.finishSeconds()).toBe(5);
    expect(timer.isRunning()).toBe(false);
  });

  it('resumes cleanly after a loss rescue and resets on new level', () => {
    let clock = 0;
    const timer = new LevelTimer(() => clock);

    timer.start();
    clock += 4000;
    timer.sync(false); // e.g. Bays Full loss or hidden tab
    clock += 20_000;
    timer.sync(true); // unlocked extra bay or returned to tab
    clock += 2400;
    expect(timer.finishSeconds()).toBe(6);

    timer.reset();
    expect(timer.isStarted()).toBe(false);
    expect(timer.getElapsedMs()).toBe(0);
    expect(timer.finishSeconds()).toBe(1); // minimum 1s display
  });

  it('formats live clock strings cleanly', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(5)).toBe('0:05');
    expect(formatClock(65)).toBe('1:05');
    expect(formatClock(612)).toBe('10:12');
    expect(formatClock(3665)).toBe('1:01:05');
    expect(formatClock(-4)).toBe('0:00');
  });
});
