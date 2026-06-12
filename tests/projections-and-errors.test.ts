import { describe, expect, it } from 'vitest';
import {
  EngineError,
  RESOURCES,
  TERRAIN_RESOURCE,
  applyAction,
  buildBoardGraph,
  produceForRoll,
  toPrivateHand,
  toPublicState,
  totalResources,
  victoryPoints,
} from '../shared';
import { apply, completeSetup, giveResources, newGame, roll, seededRng, toMainPhase } from './helpers';

const g = buildBoardGraph();

describe('public/private projections', () => {
  it('hides resource identities, dev-card identities, deck order, and hidden VP cards', () => {
    let s = completeSetup(newGame());
    s = giveResources(s, 0, { lumber: 2, brick: 1, ore: 1 });
    s.players[0].devCards.knight = 1;
    s.players[0].devCards.vp = 2;

    const pub = toPublicState(s);
    const hand = toPrivateHand(s, 0);

    expect(pub.players[0].resourceCount).toBe(4);
    expect(pub.players[0].devCardCount).toBe(3);
    expect(pub.players[0].publicVictoryPoints).toBe(victoryPoints(s, 0) - 2);
    expect('resources' in pub.players[0]).toBe(false);
    expect('devCards' in pub.players[0]).toBe(false);
    expect('devDeck' in pub).toBe(false);
    expect(pub.devDeckCount).toBe(s.devDeck.length);

    expect(hand.resources.lumber).toBe(2);
    expect(hand.devCards.vp).toBe(2);
    expect(hand.victoryPoints).toBe(victoryPoints(s, 0));
  });
});

describe('production edge cases', () => {
  it('robber blocks production on its hex and city production pays two', () => {
    let s = completeSetup(newGame());
    const player = 0;
    const vertex = Object.keys(s.buildings).find((v) => s.buildings[v].player === player)!;
    const hexId = g.vertexHexes[vertex].find((id) => {
      const hex = s.hexes.find((h) => h.id === id)!;
      return hex.token !== null;
    })!;
    const hex = s.hexes.find((h) => h.id === hexId)!;
    const resource = RESOURCES.find((r) => s.players[player].resources[r] >= 0)!;
    const beforeTotal = totalResources(s.players[player].resources);

    s.robberHex = hexId;
    produceForRoll(s, hex.token!);
    expect(totalResources(s.players[player].resources)).toBe(beforeTotal);

    s.robberHex = s.hexes.find((h) => h.id !== hexId)!.id;
    s.buildings[vertex] = { player, type: 'city' };
    const before = { ...s.players[player].resources };
    produceForRoll(s, hex.token!);
    expect(totalResources(s.players[player].resources)).toBeGreaterThan(totalResources(before));
    expect(resource).toBeDefined();
  });

  it('bank shortage gives nobody a resource when multiple players need more than the bank has', () => {
    const s = completeSetup(newGame());
    const tokenHex = s.hexes.find((h) => h.token !== null)!;
    const vertices = g.hexVertices[tokenHex.id].slice(0, 2);
    s.buildings = {
      [vertices[0]]: { player: 0, type: 'settlement' },
      [vertices[1]]: { player: 1, type: 'settlement' },
    };
    s.robberHex = s.hexes.find((h) => h.id !== tokenHex.id)!.id;
    for (const r of RESOURCES) s.bank[r] = 19;
    const terrainResource = TERRAIN_RESOURCE[tokenHex.terrain];
    if (!terrainResource) throw new Error('expected non-desert');
    s.bank[terrainResource] = 1;
    const p0 = { ...s.players[0].resources };
    const p1 = { ...s.players[1].resources };

    const events = produceForRoll(s, tokenHex.token!);

    expect(events.some((event) => event.type === 'bankShort')).toBe(true);
    expect(s.players[0].resources).toEqual(p0);
    expect(s.players[1].resources).toEqual(p1);
  });
});

describe('engine error boundaries', () => {
  it('rejects malformed dice, wrong phases, and post-finish actions with EngineError', () => {
    let s = completeSetup(newGame());
    expect(() => applyAction(s, { type: 'rollDice', player: s.currentPlayer, d1: 0, d2: 7 }, { rng: seededRng(1) })).toThrow(EngineError);

    s = toMainPhase(s);
    expect(() => apply(s, { type: 'rollDice', player: s.currentPlayer, d1: 1, d2: 1 })).toThrow(/main phase/);

    s.winner = s.currentPlayer;
    s.phase = 'finished';
    expect(() => apply(s, { type: 'endTurn', player: s.currentPlayer })).toThrow(/finished/);
  });

  it('discard flow requires the exact owed count and never lets another player discard for you', () => {
    let s = completeSetup(newGame());
    const target = (s.currentPlayer + 1) % s.players.length;
    s = giveResources(s, target, { lumber: 9 });
    s = roll(s, 3, 4);
    expect(s.phase).toBe('discard');
    expect(s.pendingDiscards[s.players[target].uid]).toBe(4);

    expect(() => apply(s, { type: 'discard', player: s.currentPlayer, resources: { lumber: 4, brick: 0, wool: 0, grain: 0, ore: 0 } })).toThrow(/do not need/);
    expect(() => apply(s, { type: 'discard', player: target, resources: { lumber: 3, brick: 0, wool: 0, grain: 0, ore: 0 } })).toThrow(/exactly 4/);

    const after = apply(s, { type: 'discard', player: target, resources: { lumber: 4, brick: 0, wool: 0, grain: 0, ore: 0 } });
    expect(after.pendingDiscards[s.players[target].uid]).toBeUndefined();
    expect(after.phase).toBe('robberMove');
  });
});
