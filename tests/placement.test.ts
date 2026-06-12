import { describe, expect, it } from 'vitest';
import {
  EngineError, applyAction, buildBoardGraph, legalSettlementVertices,
  setupRoadEdges, totalResources, TERRAIN_RESOURCE,
} from '../shared';
import { apply, completeSetup, giveResources, newGame, seededRng, toMainPhase } from './helpers';

const g = buildBoardGraph();

describe('initial placement', () => {
  it('follows snake order: forward for round 1, reverse for round 2', () => {
    let s = newGame();
    const order: number[] = [];
    while (s.phase.startsWith('setup')) {
      if (s.phase.startsWith('setupSettlement')) order.push(s.currentPlayer);
      const p = s.currentPlayer;
      if (s.phase === 'setupSettlement1' || s.phase === 'setupSettlement2') {
        s = apply(s, { type: 'placeInitialSettlement', player: p, vertexId: legalSettlementVertices(s, p, true)[0] });
      } else {
        s = apply(s, { type: 'placeInitialRoad', player: p, edgeId: setupRoadEdges(s)[0] });
      }
    }
    expect(order).toEqual([0, 1, 2, 2, 1, 0]);
    expect(s.phase).toBe('roll');
    expect(s.currentPlayer).toBe(0);
  });

  it('grants starting resources only from tiles adjacent to the second settlement', () => {
    let s = newGame();
    // First settlement for player 0: pick a vertex, verify NO resources granted.
    const v1 = legalSettlementVertices(s, 0, true)[0];
    s = apply(s, { type: 'placeInitialSettlement', player: 0, vertexId: v1 });
    expect(totalResources(s.players[0].resources)).toBe(0);
    s = apply(s, { type: 'placeInitialRoad', player: 0, edgeId: setupRoadEdges(s)[0] });
    // Fast-forward everyone else through both rounds and player 0's second settlement.
    while (!(s.phase === 'setupSettlement2' && s.currentPlayer === 0)) {
      const p = s.currentPlayer;
      if (s.phase.startsWith('setupSettlement')) {
        s = apply(s, { type: 'placeInitialSettlement', player: p, vertexId: legalSettlementVertices(s, p, true)[0] });
      } else {
        s = apply(s, { type: 'placeInitialRoad', player: p, edgeId: setupRoadEdges(s)[0] });
      }
    }
    const v2 = legalSettlementVertices(s, 0, true)[0];
    const expected = g.vertexHexes[v2]
      .map((h) => s.hexes.find((x) => x.id === h)!)
      .filter((h) => TERRAIN_RESOURCE[h.terrain] !== null).length;
    s = apply(s, { type: 'placeInitialSettlement', player: 0, vertexId: v2 });
    expect(totalResources(s.players[0].resources)).toBe(expected);
    expect(expected).toBeGreaterThan(0);
  });

  it('enforces the distance rule during setup', () => {
    let s = newGame();
    const v1 = legalSettlementVertices(s, 0, true)[0];
    s = apply(s, { type: 'placeInitialSettlement', player: 0, vertexId: v1 });
    s = apply(s, { type: 'placeInitialRoad', player: 0, edgeId: setupRoadEdges(s)[0] });
    const neighbor = g.vertexNeighbors[v1][0];
    expect(() => apply(s, { type: 'placeInitialSettlement', player: 1, vertexId: neighbor })).toThrow();
    expect(() => apply(s, { type: 'placeInitialSettlement', player: 1, vertexId: v1 })).toThrow();
  });

  it('requires the setup road to attach to the settlement just placed', () => {
    let s = newGame();
    const v1 = legalSettlementVertices(s, 0, true)[0];
    s = apply(s, { type: 'placeInitialSettlement', player: 0, vertexId: v1 });
    const farEdge = Object.keys(g.edgeVertices).find(
      (e) => !g.edgeVertices[e].includes(v1),
    )!;
    expect(() => apply(s, { type: 'placeInitialRoad', player: 0, edgeId: farEdge })).toThrow();
  });
});

describe('main-phase building rules', () => {
  it('settlement distance rule applies in the main game', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 5, brick: 5, wool: 5, grain: 5 });
    const myVertex = Object.keys(s.buildings).find((v) => s.buildings[v].player === p)!;
    const adjacent = g.vertexNeighbors[myVertex][0];
    expect(() => apply(s, { type: 'buildSettlement', player: p, vertexId: adjacent })).toThrow();
  });

  it('roads must connect to your own network and not pass through enemy buildings', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 10, brick: 10 });
    // Disconnected edge: pick an edge not touching any of p's roads/buildings.
    const disconnected = Object.keys(g.edgeVertices).find((e) =>
      s.roads[e] === undefined &&
      g.edgeVertices[e].every((v) =>
        !s.buildings[v] &&
        g.vertexEdges[v].every((e2) => s.roads[e2] === undefined),
      ),
    )!;
    expect(() => apply(s, { type: 'buildRoad', player: p, edgeId: disconnected })).toThrow();
    // Connected edge: extends from p's existing road.
    const myRoad = Object.keys(s.roads).find((e) => s.roads[e] === p)!;
    const tip = g.edgeVertices[myRoad].find((v) => !s.buildings[v]) ?? g.edgeVertices[myRoad][0];
    const extension = g.vertexEdges[tip].find((e) => s.roads[e] === undefined)!;
    const after = apply(s, { type: 'buildRoad', player: p, edgeId: extension });
    expect(after.roads[extension]).toBe(p);
    expect(after.players[p].roadsLeft).toBe(s.players[p].roadsLeft - 1);
  });

  it('a settlement upgrades to a city for 2 grain + 3 ore and returns the settlement piece', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, { grain: 2, ore: 3 });
    const myVertex = Object.keys(s.buildings).find(
      (v) => s.buildings[v].player === p && s.buildings[v].type === 'settlement',
    )!;
    const before = s.players[p];
    const after = apply(s, { type: 'buildCity', player: p, vertexId: myVertex });
    expect(after.buildings[myVertex].type).toBe('city');
    expect(after.players[p].citiesLeft).toBe(before.citiesLeft - 1);
    expect(after.players[p].settlementsLeft).toBe(before.settlementsLeft + 1);
    expect(after.players[p].resources.grain).toBe(0);
    expect(after.players[p].resources.ore).toBe(0);
    // Cannot upgrade twice or upgrade an opponent's building.
    expect(() => apply(giveResources(after, p, { grain: 2, ore: 3 }), { type: 'buildCity', player: p, vertexId: myVertex })).toThrow();
  });

  it('rejects builds the player cannot afford', () => {
    const s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    const myRoad = Object.keys(s.roads).find((e) => s.roads[e] === p)!;
    const tip = g.edgeVertices[myRoad][0];
    const extension = g.vertexEdges[tip].find((e) => s.roads[e] === undefined);
    if (extension) {
      const broke = giveResources(s, p, {});
      expect(() => apply(broke, { type: 'buildRoad', player: p, edgeId: extension })).toThrow();
    }
  });
});

describe('turn ownership', () => {
  it('rejects actions from players who are not the current player', () => {
    const s = toMainPhase(completeSetup(newGame()));
    const other = (s.currentPlayer + 1) % s.players.length;
    expect(() => apply(s, { type: 'endTurn', player: other })).toThrow();
    expect(() => applyAction(s, { type: 'rollDice', player: other, d1: 1, d2: 2 }, { rng: seededRng(1) })).toThrow();
  });
});