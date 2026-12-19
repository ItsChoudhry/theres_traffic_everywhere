import { describe, expect, it } from 'vitest';
import { buildVictoryCardFilename } from './victoryCard';

describe('victoryCard helpers', () => {
  it('formats campaign and endless level filenames cleanly', () => {
    expect(
      buildVictoryCardFilename({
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

    expect(
      buildVictoryCardFilename({
        levelOrder: 301,
        levelTitle: 'America #301',
        difficulty: 'expert',
        regionId: 'america',
        grade: 'A',
        gradeLabel: '5 Bays Used',
        moves: 46,
        elapsedSeconds: 210,
      }),
    ).toBe('traffic-everywhere-level-301.png');
  });
});
