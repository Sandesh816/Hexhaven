// The full rolled-7 flow: discard -> robber -> main, including the
// advanceAfterDiscards safety valve that prevents stuck games.

import { describe, expect, it } from 'vitest';
import { stealCandidates, totalResources, type GameState } from '../shared';
import { apply, completeSetup, giveResources, newGame, roll } from './helpers';

/** A hex the robber can move to with no adjacent opponents to rob. */
function safeRobberHex(s: GameState, player: number): string {
  const hex = s.hexes.find(
    (h) => h.id !== s.robberHex && stealCandidates(s, player, h.id).length === 0,
  );
  if (!hex) throw new Error('no victim-free hex in this seed');
  return hex.id;
}

const R0 = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };

describe('rolling a 7: phase flow', () => {
  it('skips discard entirely when nobody holds more than 7 cards', () => {
    let s = completeSetup(newGame());
    s.players.forEach((_, i) => { s = giveResources(s, i, { lumber: 2 }); });
    s = roll(s, 3, 4);
    expect(s.phase).toBe('robberMove');
    expect(Object.keys(s.pendingDiscards)).toHaveLength(0);
  });

  it('one player over the limit discards, then play advances to the robber', () => {
    let s = completeSetup(newGame());
    const p = s.currentPlayer;
    const q = (p + 1) % s.players.length;
    s = giveResources(s, p, { lumber: 2 });
    s = giveResources(s, q, { lumber: 6, brick: 4 }); // 10 cards -> discard 5
    s = roll(s, 3, 4);
    expect(s.phase).toBe('discard');
    expect(s.pendingDiscards[s.players[q].uid]).toBe(5);
    s = apply(s, { type: 'discard', player: q, resources: { ...R0, lumber: 3, brick: 2 } });
    expect(s.phase).toBe('robberMove');
    expect(totalResources(s.players[q].resources)).toBe(5);
  });

  it('multiple players, including the active player, must all discard first', () => {
    let s = completeSetup(newGame());
    const p = s.currentPlayer;
    const q = (p + 1) % s.players.length;
    s = giveResources(s, p, { ore: 8 });   // active player discards 4
    s = giveResources(s, q, { wool: 9 });  // discards 4
    s = roll(s, 3, 4);
    expect(s.phase).toBe('discard');
    expect(Object.keys(s.pendingDiscards)).toHaveLength(2);

    // The robber cannot move until every discard is in.
    expect(() => apply(s, {
      type: 'moveRobber', player: p, hexId: safeRobberHex(s, p), victim: null,
    })).toThrow();

    s = apply(s, { type: 'discard', player: q, resources: { ...R0, wool: 4 } });
    expect(s.phase).toBe('discard'); // active player still owes
    s = apply(s, { type: 'discard', player: p, resources: { ...R0, ore: 4 } });
    expect(s.phase).toBe('robberMove');
  });

  it('end turn is impossible before the robber is resolved, possible after', () => {
    let s = completeSetup(newGame());
    const p = s.currentPlayer;
    s = giveResources(s, p, { grain: 9 });
    s = roll(s, 3, 4);
    expect(() => apply(s, { type: 'endTurn', player: p })).toThrow(); // discard phase
    s = apply(s, { type: 'discard', player: p, resources: { ...R0, grain: 4 } });
    expect(s.phase).toBe('robberMove');
    expect(() => apply(s, { type: 'endTurn', player: p })).toThrow(); // robber pending
    expect(() => apply(s, {
      type: 'maritimeTrade', player: p, give: 'grain', giveCount: 4, get: 'ore',
    })).toThrow(); // no trading during robber resolution either
    s = apply(s, { type: 'moveRobber', player: p, hexId: safeRobberHex(s, p), victim: null });
    expect(s.phase).toBe('main');
    s = apply(s, { type: 'endTurn', player: p });
    expect(s.phase).toBe('roll');
    expect(s.currentPlayer).toBe((p + 1) % s.players.length);
  });
});

describe('advanceAfterDiscards recovery', () => {
  it('rejects the repair while discards are genuinely pending', () => {
    let s = completeSetup(newGame());
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 9 });
    s = roll(s, 3, 4);
    expect(s.phase).toBe('discard');
    expect(() => apply(s, { type: 'advanceAfterDiscards', player: p })).toThrow();
  });

  it('repairs a stuck discard phase with no remaining obligations', () => {
    let s = completeSetup(newGame());
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 9 });
    s = roll(s, 3, 4);
    // Simulate the historical bug: obligations cleared but phase not advanced.
    s.pendingDiscards = {};
    expect(s.phase).toBe('discard');
    const q = (p + 1) % s.players.length;
    s = apply(s, { type: 'advanceAfterDiscards', player: q }); // any seated player
    expect(s.phase).toBe('robberMove');
    expect(s.robber?.via).toBe('seven');
  });

  it('drops orphaned obligations from players who no longer hold a seat', () => {
    let s = completeSetup(newGame());
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 9 });
    s = roll(s, 3, 4);
    s.pendingDiscards = { 'u-ghost': 4 }; // uid not seated in this game
    s = apply(s, { type: 'advanceAfterDiscards', player: p });
    expect(s.phase).toBe('robberMove');
  });

  it('orphaned obligations also clear when the last seated player discards', () => {
    let s = completeSetup(newGame());
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 9 });
    s = roll(s, 3, 4);
    s.pendingDiscards['u-ghost'] = 4; // alongside the real obligation
    s = apply(s, { type: 'discard', player: p, resources: { ...R0, lumber: 4 } });
    expect(s.phase).toBe('robberMove'); // ghost entry did not dead-lock the game
  });

  it('is rejected outside the discard phase', () => {
    const s = completeSetup(newGame());
    expect(() => apply(s, { type: 'advanceAfterDiscards', player: s.currentPlayer })).toThrow();
  });
});

describe('Desert Mercy after discards (house rule cannot get stuck)', () => {
  it('mercy is offered after discards complete and resolves to main phase', () => {
    let s = completeSetup(newGame({ settings: { houseRules: { desertMercyRobber: true } } }));
    const p = s.currentPlayer;
    s = giveResources(s, p, { brick: 9 });
    s = roll(s, 3, 4);
    expect(s.phase).toBe('discard');
    s = apply(s, { type: 'discard', player: p, resources: { ...R0, brick: 4 } });
    expect(s.phase).toBe('robberMove');
    expect(s.robber?.mercyAvailable).toBe(true);
    s = apply(s, { type: 'desertMercy', player: p, resource: 'ore' });
    expect(s.phase).toBe('main');
    s = apply(s, { type: 'endTurn', player: p });
    expect(s.phase).toBe('roll');
  });
});
