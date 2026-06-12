// Development-card timing: a player may play one non-VP dev card at any point
// during their own turn, including before rolling. Knight robber resolution
// returns the player to the phase the card was played from.

import { describe, expect, it } from 'vitest';
import { legalRoadEdges, stealCandidates, type GameState } from '../shared';
import { apply, completeSetup, giveResources, newGame, toMainPhase } from './helpers';

/** A hex the robber can move to with no adjacent opponent to rob. */
function safeRobberHex(s: GameState, player: number): string {
  const hex = s.hexes.find(
    (h) => h.id !== s.robberHex && stealCandidates(s, player, h.id).length === 0,
  );
  if (!hex) throw new Error('no victim-free hex in this seed');
  return hex.id;
}

/** Put an already-owned (not bought this turn) knight in the player's hand. */
function withKnight(s: GameState, player: number, n = 1): GameState {
  const next: GameState = JSON.parse(JSON.stringify(s));
  next.players[player].devCards.knight = n;
  next.players[player].devBoughtThisTurn.knight = 0;
  return next;
}

describe('playing a Knight before rolling', () => {
  it('can play Knight during the roll phase, before the dice', () => {
    let s = withKnight(completeSetup(newGame()), 0);
    expect(s.phase).toBe('roll');
    s = apply(s, { type: 'playDevCard', player: 0, card: 'knight', payload: {} });
    expect(s.phase).toBe('robberMove');
    expect(s.robber?.via).toBe('knight');
    expect(s.robber?.returnPhase).toBe('roll');
    expect(s.players[0].playedKnights).toBe(1);
  });

  it('after pre-roll Knight resolution the phase returns to roll and the player must still roll', () => {
    let s = withKnight(completeSetup(newGame()), 0);
    s = apply(s, { type: 'playDevCard', player: 0, card: 'knight', payload: {} });
    s = apply(s, { type: 'moveRobber', player: 0, hexId: safeRobberHex(s, 0), victim: null });
    expect(s.phase).toBe('roll');
    expect(s.dice).toBeNull();
    // The player can now roll and proceed normally.
    s = apply(s, { type: 'rollDice', player: 0, d1: 2, d2: 3 });
    expect(s.phase).toBe('main');
  });

  it('after post-roll Knight resolution the phase returns to main', () => {
    let s = withKnight(toMainPhase(completeSetup(newGame())), 0);
    s = apply(s, { type: 'playDevCard', player: 0, card: 'knight', payload: {} });
    expect(s.robber?.returnPhase).toBe('main');
    s = apply(s, { type: 'moveRobber', player: 0, hexId: safeRobberHex(s, 0), victim: null });
    expect(s.phase).toBe('main');
  });

  it('cannot end turn while a pre-roll Knight robber is unresolved', () => {
    let s = withKnight(completeSetup(newGame()), 0);
    s = apply(s, { type: 'playDevCard', player: 0, card: 'knight', payload: {} });
    expect(() => apply(s, { type: 'endTurn', player: 0 })).toThrow();
  });
});

describe('one non-VP development card per turn', () => {
  it('cannot play two Knights in the same turn', () => {
    let s = withKnight(toMainPhase(completeSetup(newGame())), 0, 2);
    s = apply(s, { type: 'playDevCard', player: 0, card: 'knight', payload: {} });
    s = apply(s, { type: 'moveRobber', player: 0, hexId: safeRobberHex(s, 0), victim: null });
    expect(() => apply(s, { type: 'playDevCard', player: 0, card: 'knight', payload: {} })).toThrow();
  });

  it('cannot play Knight then Road Building in the same turn', () => {
    let s = withKnight(toMainPhase(completeSetup(newGame())), 0);
    s.players[0].devCards.roadBuilding = 1;
    s = apply(s, { type: 'playDevCard', player: 0, card: 'knight', payload: {} });
    s = apply(s, { type: 'moveRobber', player: 0, hexId: safeRobberHex(s, 0), victim: null });
    expect(() => apply(s, {
      type: 'playDevCard', player: 0, card: 'roadBuilding', payload: { edges: [] },
    })).toThrow();
  });

  it('cannot play Road Building then Monopoly in the same turn', () => {
    let s = toMainPhase(completeSetup(newGame()));
    s.players[0].devCards.roadBuilding = 1;
    s.players[0].devCards.monopoly = 1;
    s.players[0].roadsLeft = 1; // a single road is the whole allotment now
    const edge = legalRoadEdges(s, 0)[0];
    s = apply(s, { type: 'playDevCard', player: 0, card: 'roadBuilding', payload: { edges: [edge] } });
    expect(s.players[0].playedDevThisTurn).toBe(true);
    expect(s.roads[edge]).toBe(0);
    expect(() => apply(s, {
      type: 'playDevCard', player: 0, card: 'monopoly', payload: { resource: 'ore' },
    })).toThrow();
  });

  it('can buy a development card after playing an older one', () => {
    let s = withKnight(toMainPhase(completeSetup(newGame())), 0);
    s = apply(s, { type: 'playDevCard', player: 0, card: 'knight', payload: {} });
    s = apply(s, { type: 'moveRobber', player: 0, hexId: safeRobberHex(s, 0), victim: null });
    expect(s.phase).toBe('main');
    s = giveResources(s, 0, { wool: 1, grain: 1, ore: 1 });
    const deckBefore = s.devDeck.length;
    s = apply(s, { type: 'buyDevCard', player: 0 });
    expect(s.devDeck.length).toBe(deckBefore - 1); // buying still works after playing
  });

  it('cannot play a card bought this turn', () => {
    let s = toMainPhase(completeSetup(newGame()));
    s = giveResources(s, 0, { wool: 1, grain: 1, ore: 1 });
    // Force the next deck card to be a Knight so we can attempt to play it.
    s.devDeck.unshift('knight');
    s = apply(s, { type: 'buyDevCard', player: 0 });
    expect(s.players[0].devCards.knight).toBeGreaterThan(0);
    expect(s.players[0].devBoughtThisTurn.knight).toBe(1);
    expect(() => apply(s, { type: 'playDevCard', player: 0, card: 'knight', payload: {} })).toThrow();
  });

  it('a Victory Point card neither consumes the limit nor is playable', () => {
    let s = withKnight(toMainPhase(completeSetup(newGame())), 0);
    s.players[0].devCards.vp = 2;
    // Holding VP cards does not block playing a Knight.
    s = apply(s, { type: 'playDevCard', player: 0, card: 'knight', payload: {} });
    expect(s.players[0].playedDevThisTurn).toBe(true);
    // VP cards are never "played" (typed out of the action; engine rejects it).
    expect(() => apply(s, {
      type: 'playDevCard', player: 0, card: 'vp' as 'knight', payload: {},
    })).toThrow();
  });

  it('playedDevThisTurn resets at the end of the turn', () => {
    let s = withKnight(toMainPhase(completeSetup(newGame())), 0);
    s = apply(s, { type: 'playDevCard', player: 0, card: 'knight', payload: {} });
    s = apply(s, { type: 'moveRobber', player: 0, hexId: safeRobberHex(s, 0), victim: null });
    expect(s.players[0].playedDevThisTurn).toBe(true);
    s = apply(s, { type: 'endTurn', player: 0 });
    expect(s.players[0].playedDevThisTurn).toBe(false);
    expect(s.players[0].devBoughtThisTurn.knight).toBe(0);
  });
});
