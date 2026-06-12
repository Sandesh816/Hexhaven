// Build actions must be atomic: either resources are paid AND the piece is
// placed, or the action throws and the previous state is untouched. The
// engine returns a fresh state object, so a thrown EngineError means the
// Firestore transaction writes nothing.

import { describe, expect, it } from 'vitest';
import {
  applyAction, legalRoadEdges, legalSettlementVertices, totalResources,
  type GameState,
} from '../shared';
import { apply, completeSetup, giveResources, newGame, seededRng, toMainPhase } from './helpers';

const snapshot = (s: GameState) => JSON.stringify(s);

function expectUnchanged(s: GameState, fn: () => void): void {
  const before = snapshot(s);
  expect(fn).toThrow();
  expect(snapshot(s)).toBe(before); // input state must never be mutated
}

describe('build atomicity', () => {
  it('a successful road build pays and places in the same transition', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 1, brick: 1 });
    const edge = legalRoadEdges(s, p)[0];
    const bankLumber = s.bank.lumber;
    const next = apply(s, { type: 'buildRoad', player: p, edgeId: edge });
    expect(next.roads[edge]).toBe(p);
    expect(next.players[p].resources.lumber).toBe(0);
    expect(next.players[p].resources.brick).toBe(0);
    expect(next.bank.lumber).toBe(bankLumber + 1);
    expect(next.players[p].roadsLeft).toBe(s.players[p].roadsLeft - 1);
  });

  it('an unaffordable road build throws and changes nothing', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 1 }); // missing brick
    const edge = legalRoadEdges(s, p)[0];
    expectUnchanged(s, () => apply(s, { type: 'buildRoad', player: p, edgeId: edge }));
  });

  it('an illegal placement throws even when the player can afford it (no resource loss)', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 5, brick: 5, wool: 5, grain: 5, ore: 5 });
    // A disconnected edge: one that is not in the legal set.
    const legal = new Set(legalRoadEdges(s, p));
    const illegalEdge = Object.keys(s.roads).length > 0
      ? Object.keys(s.roads)[0] // occupied edge
      : '';
    expectUnchanged(s, () => apply(s, { type: 'buildRoad', player: p, edgeId: illegalEdge }));
    expect(legal.has(illegalEdge)).toBe(false);

    // Illegal settlement vertex (occupied by someone already).
    const occupied = Object.keys(s.buildings)[0];
    expectUnchanged(s, () => apply(s, { type: 'buildSettlement', player: p, vertexId: occupied }));

    // Illegal city: vertex without an own settlement.
    const enemyVertex = Object.entries(s.buildings).find(([, b]) => b.player !== p)?.[0];
    if (enemyVertex) {
      expectUnchanged(s, () => apply(s, { type: 'buildCity', player: p, vertexId: enemyVertex }));
    }
  });

  it('a settlement build pays the full cost and places the piece together', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 8, brick: 8, wool: 1, grain: 1 });
    // Build roads toward a legal settlement spot if needed.
    let target = legalSettlementVertices(s, p, false)[0];
    let guard = 0;
    while (!target && guard++ < 6) {
      const e = legalRoadEdges(s, p)[0];
      s = apply(s, { type: 'buildRoad', player: p, edgeId: e });
      target = legalSettlementVertices(s, p, false)[0];
    }
    if (!target) return; // board too cramped in this seed; covered elsewhere
    const before = totalResources(s.players[p].resources);
    const next = apply(s, { type: 'buildSettlement', player: p, vertexId: target });
    expect(next.buildings[target]).toEqual({ player: p, type: 'settlement' });
    expect(totalResources(next.players[p].resources)).toBe(before - 4);
  });

  it('applyAction never mutates the previous state object on success either', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 1, brick: 1 });
    const edge = legalRoadEdges(s, p)[0];
    const before = snapshot(s);
    applyAction(s, { type: 'buildRoad', player: p, edgeId: edge }, { rng: seededRng(1) });
    expect(snapshot(s)).toBe(before);
  });
});

describe('no undo of committed/hidden-information actions', () => {
  it('an accepted trade cannot be cancelled or re-rejected afterwards', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    const q = (p + 1) % s.players.length;
    s = giveResources(s, p, { lumber: 1 });
    s = giveResources(s, q, { ore: 1 });
    s = apply(s, {
      type: 'proposeTrade', player: p, tradeId: 'tc1',
      give: { lumber: 1, brick: 0, wool: 0, grain: 0, ore: 0 },
      get: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 1 },
    });
    s = apply(s, { type: 'acceptTrade', player: q, tradeId: 'tc1' });
    expect(() => apply(s, { type: 'cancelTrade', player: p, tradeId: 'tc1' })).toThrow();
    expect(() => apply(s, { type: 'rejectTrade', player: q, tradeId: 'tc1' })).toThrow();
    expect(() => apply(s, { type: 'acceptTrade', player: q, tradeId: 'tc1' })).toThrow();
  });

  it('cancelling an open offer logs an event and frees the slot', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, { wool: 1 });
    s = apply(s, {
      type: 'proposeTrade', player: p, tradeId: 'tc2',
      give: { lumber: 0, brick: 0, wool: 1, grain: 0, ore: 0 },
      get: { lumber: 1, brick: 0, wool: 0, grain: 0, ore: 0 },
    });
    const { state: next, events } = applyAction(
      s, { type: 'cancelTrade', player: p, tradeId: 'tc2' }, { rng: seededRng(1) },
    );
    expect(next.trades.find((t) => t.id === 'tc2')!.status).toBe('cancelled');
    expect(events.some((e) => e.type === 'tradeCancel')).toBe(true);
  });

  it('dice rolls and dev-card purchases have no reverse action', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    // Re-rolling after the roll phase is over must fail (no dice undo/redo).
    expect(() => apply(s, { type: 'rollDice', player: p, d1: 1, d2: 2 })).toThrow();
    // Buying a dev card draws hidden information; the deck never grows back.
    s = giveResources(s, p, { wool: 1, grain: 1, ore: 1 });
    const deckBefore = s.devDeck.length;
    s = apply(s, { type: 'buyDevCard', player: p });
    expect(s.devDeck.length).toBe(deckBefore - 1);
  });
});
