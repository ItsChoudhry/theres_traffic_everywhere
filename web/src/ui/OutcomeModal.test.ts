import { describe, expect, it } from 'vitest';
import { formatDuration } from './OutcomeModal';

describe('formatDuration', () => {
  it('formats sub-minute, minute, and hour durations cleanly', () => {
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(5)).toBe('5s');
    expect(formatDuration(42)).toBe('42s');
    expect(formatDuration(60)).toBe('1:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(612)).toBe('10:12');
    expect(formatDuration(3665)).toBe('1:01:05');
    expect(formatDuration(-3)).toBe('0s');
  });
});
