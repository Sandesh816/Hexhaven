import { describe, expect, it } from 'vitest';
import {
  EngineError,
  claimSeatByName,
  toPrivateHand,
  toPublicState,
  totalResources,
} from '../shared';
import { completeSetup, giveResources, newGame, roll } from './helpers';

describe('reconnect and resume helpers', () => {
  it('rebinds a started-game seat to a new uid without changing hidden hand or board state', () => {
    let s = completeSetup(newGame());
    const player = s.players.findIndex((p) => p.name === 'Bob');
    const oldUid = s.players[player].uid;
    s = giveResources(s, player, { lumber: 2, ore: 1 });
    s.players[player].devCards.vp = 1;
    const publicBefore = toPublicState(s);
    const privateBefore = toPrivateHand(s, player);

    const result = claimSeatByName(s, '  Bob  ', 'u-bob-new-browser');

    expect(result.playerIndex).toBe(player);
    expect(result.oldUid).toBe(oldUid);
    expect(s.players[player].uid).toBe('u-bob-new-browser');
    expect(totalResources(s.players[player].resources)).toBe(totalResources(privateBefore.resources));
    expect(s.players[player].devCards.vp).toBe(privateBefore.devCards.vp);
    expect(Object.keys(s.roads).length).toBe(Object.keys(publicBefore.roads).length);
    expect(toPrivateHand(s, player).uid).toBe('u-bob-new-browser');
    expect(toPublicState(s).players[player].uid).toBe('u-bob-new-browser');
  });

  it('moves pending discard obligations to the reclaimed uid', () => {
    let s = completeSetup(newGame());
    const current = s.currentPlayer;
    const target = (current + 1) % s.players.length;
    s = giveResources(s, target, { lumber: 8 });
    s = roll(s, 3, 4);
    const oldUid = s.players[target].uid;
    expect(s.pendingDiscards[oldUid]).toBe(4);

    claimSeatByName(s, s.players[target].name, 'new-discard-uid');

    expect(s.players[target].uid).toBe('new-discard-uid');
    expect(s.pendingDiscards[oldUid]).toBeUndefined();
    expect(s.pendingDiscards['new-discard-uid']).toBe(4);
  });

  it('rejects unknown, ambiguous, and already-seated reclaim attempts', () => {
    const s = completeSetup(newGame());
    expect(() => claimSeatByName(s, 'Nobody', 'new-uid')).toThrow(EngineError);
    expect(() => claimSeatByName(s, s.players[0].name, s.players[1].uid)).toThrow(/already seated/);

    const ambiguous = completeSetup(newGame());
    ambiguous.players[2].name = ambiguous.players[1].name;
    expect(() => claimSeatByName(ambiguous, ambiguous.players[1].name, 'another-uid')).toThrow(/not unique/);
  });
});
