import { describe, expect, it } from 'vitest';
import { createInitialGameState, defaultSettings } from '../shared';
import { cryptoRng, rollDie } from '../functions/src/random';

describe('server randomness', () => {
  it('returns values in the range expected by shuffle', () => {
    for (let i = 0; i < 500; i++) {
      const n = cryptoRng();
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }
  });

  it('supports initial game creation without exceeding Node randomInt limits', () => {
    const players = [
      { uid: 'p1', name: 'Ada' },
      { uid: 'p2', name: 'Ben' },
      { uid: 'p3', name: 'Cy' },
    ];
    const state = createInitialGameState(players, defaultSettings(), cryptoRng);
    expect(state.players.map((p) => p.uid).sort()).toEqual(['p1', 'p2', 'p3']);
    expect(state.hexes).toHaveLength(19);
    expect(state.devDeck.length).toBeGreaterThan(0);
  });

  it('rolls standard six-sided dice', () => {
    for (let i = 0; i < 100; i++) {
      const d = rollDie();
      expect(d).toBeGreaterThanOrEqual(1);
      expect(d).toBeLessThanOrEqual(6);
    }
  });
});
