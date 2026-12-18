import { describe, expect, it } from 'vitest';
import { buildVictoryCardFilename, formatOrdinalRank } from './victoryCard';

describe('victoryCard helpers', () => {
  it('formats daily filenames and level filenames cleanly', () => {
    expect(
      buildVictoryCardFilename({
        isDaily: true,
        dailyDateKey: '2026-12-18',
        levelOrder: 1,
        levelTitle: 'Daily',
        difficulty: 'expert',
        regionId: 'america',
        grade: 'A+',
        gradeLabel: '4 Bays Only!',
        moves: 40,
        elapsedSeconds: 185,
      }),
    ).toBe('traffic-everywhere-daily-2026-12-18.png');

    expect(
      buildVictoryCardFilename({
        isDaily: false,
        levelOrder: 100,
        levelTitle: 'World Tour Finale',
        difficulty: 'expert',
        regionId: 'america',
        grade: 'A+',
        gradeLabel: '5 Bays Only!',
        moves: 54,
        elapsedSeconds: 312,
      }),
    ).toBe('traffic-everywhere-level-100.png');
  });

  it('formats ordinal finisher ranks accurately', () => {
    expect(formatOrdinalRank(1)).toBe('#1 FIRST TO CLEAR');
    expect(formatOrdinalRank(2)).toBe('#2 · 2ND FINISHER');
    expect(formatOrdinalRank(3)).toBe('#3 · 3RD FINISHER');
    expect(formatOrdinalRank(4)).toBe('#4 · 4TH FINISHER');
    expect(formatOrdinalRank(11)).toBe('#11 · 11TH FINISHER');
    expect(formatOrdinalRank(21)).toBe('#21 · 21ST FINISHER');
  });
});
