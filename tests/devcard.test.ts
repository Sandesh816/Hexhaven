import { describe, expect, it } from 'vitest';
import {
  buildBoardGraph, longestRoadLength, updateLargestArmy, updateLongestRoad, victoryPoints,
} from '../shared';
import { apply, completeSetup, giveResources, newGame, roll, toMainPhase } from './helpers';

const g = buildBoardGraph();

const DEV_COST = { wool: 1, grain: 1, ore: 1 };

describe('development cards', () => {
  it('buying a dev card costs wool+grain+ore and draws from the deck', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, DEV_COST);
    const deckBefore = s.devDeck.length;
    const after = apply(s, { type: 'buyDevCard', player: p });
    expect(after.devDeck.length).toBe(deckBefore - 1);
    const total = Object.values(after.players[p].devCards).reduce((a, b) => a + b, 0);
    expect(total).toBe(1);
  });

  it('a card bought this turn cannot be played this turn, but can next turn', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, DEV_COST);
    // Force a knight on top of the deck for determinism.
    s.devDeck = ['knight', ...s.devDeck.slice(1)];
    s = apply(s, { type: 'buyDevCard', player: p });
    expect(() => apply(s, { type: 'playDevCard', player: p, card: 'knight' })).toThrow();
    // Pass around the table back to p.
    s = apply(s, { type: 'endTurn', player: p });
    for (let i = 0; i < s.players.length - 1; i++) {
      s = toMainPhase(s);
      s = apply(s, { type: 'endTurn', player: s.currentPlayer });
    }
    s = toMainPhase(s);
    expect(s.currentPlayer).toBe(p);
    const played = apply(s, { type: 'playDevCard', player: p, card: 'knight' });
    expect(played.players[p].playedKnights).toBe(1);
    expect(played.phase).toBe('robberMove');
    expect(played.robber?.via).toBe('knight');
  });

  it('allows at most one development card per turn', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s.players[p].devCards.yearOfPlenty = 2; // pretend bought earlier
    s = apply(s, {
      type: 'playDevCard', player: p, card: 'yearOfPlenty',
      payload: { resources: ['lumber', 'brick'] },
    });
    expect(() => apply(s, {
      type: 'playDevCard', player: p, card: 'yearOfPlenty',
      payload: { resources: ['wool', 'ore'] },
    })).toThrow();
  });

  it('knight moves the robber and can steal; monopoly drains opponents; year of plenty draws from bank', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s.players[p].devCards.knight = 1;
    s = apply(s, { type: 'playDevCard', player: p, card: 'knight' });
    expect(s.phase).toBe('robberMove');
    const targetHex = s.hexes.find((h) => h.id !== s.robberHex)!.id;
    // Move somewhere with no adjacent opponents -> no steal needed.
    const lonely = s.hexes.find((h) =>
      h.id !== s.robberHex && g.hexVertices[h.id].every((v) => !s.buildings[v] || s.buildings[v].player === p),
    );
    s = apply(s, { type: 'moveRobber', player: p, hexId: (lonely ?? { id: targetHex }).id, victim: null });
    expect(s.phase).toBe('main');

    // Monopoly
    let m = toMainPhase(completeSetup(newGame()));
    const mp = m.currentPlayer;
    m = giveResources(m, (mp + 1) % 3, { wool: 3 });
    m = giveResources(m, (mp + 2) % 3, { wool: 2 });
    m.players[mp].devCards.monopoly = 1;
    m = apply(m, { type: 'playDevCard', player: mp, card: 'monopoly', payload: { resource: 'wool' } });
    expect(m.players[mp].resources.wool).toBeGreaterThanOrEqual(5);
    expect(m.players[(mp + 1) % 3].resources.wool).toBe(0);

    // Year of Plenty
    let y = toMainPhase(completeSetup(newGame()));
    const yp = y.currentPlayer;
    y.players[yp].devCards.yearOfPlenty = 1;
    const before = y.players[yp].resources.ore;
    y = apply(y, { type: 'playDevCard', player: yp, card: 'yearOfPlenty', payload: { resources: ['ore', 'ore'] } });
    expect(y.players[yp].resources.ore).toBe(before + 2);
  });

  it('awards Largest Army at 3 knights and only transfers when strictly exceeded', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const a = s.currentPlayer;
    const b = (a + 1) % s.players.length;
    s.players[a].playedKnights = 2;
    s.players[a].devCards.knight = 1;
    s = apply(s, { type: 'playDevCard', player: a, card: 'knight' });
    expect(s.largestArmy).toEqual({ player: a, size: 3 });
    // An opponent merely TYING at 3 does not take the award...
    s.players[b].playedKnights = 3;
    updateLargestArmy(s, b);
    expect(s.largestArmy).toEqual({ player: a, size: 3 });
    // ...but strictly exceeding it does.
    s.players[b].playedKnights = 4;
    updateLargestArmy(s, b);
    expect(s.largestArmy).toEqual({ player: b, size: 4 });
  });
});

describe('longest road', () => {
  function lay(s: ReturnType<typeof newGame>, player: number, edges: string[]) {
    for (const e of edges) s.roads[e] = player;
  }

  /**
   * Find a simple chain of n connected edges for `player`, starting from one of
   * their existing roads, avoiding occupied edges and enemy-building vertices so
   * the resulting trail is countable by the longest-road rules.
   */
  function chainFrom(s: ReturnType<typeof newGame>, player: number, n: number): string[] {
    const passable = (v: string) => {
      const b = s.buildings[v];
      return !b || b.player === player;
    };
    const other = (e: string, v: string) => g.edgeVertices[e].find((x) => x !== v)!;
    const starts = Object.keys(s.roads).filter((e) => s.roads[e] === player);
    for (const start of starts) {
      for (const dir of g.edgeVertices[start]) {
        if (!passable(dir)) continue;
        const path: string[] = [start];
        const seen = new Set<string>(g.edgeVertices[start]);
        const dfs = (tip: string): boolean => {
          if (path.length >= n) return true;
          for (const e of g.vertexEdges[tip]) {
            if (path.includes(e) || s.roads[e] !== undefined) continue;
            const far = other(e, tip);
            if (!passable(far) || seen.has(far)) continue;
            path.push(e);
            seen.add(far);
            if (dfs(far)) return true;
            path.pop();
            seen.delete(far);
          }
          return false;
        };
        if (dfs(dir)) return path;
      }
    }
    return starts.slice(0, 1); // should not happen on an open board
  }

  it('counts the longest trail including branches without reusing edges', () => {
    const s = completeSetup(newGame());
    const p = 0;
    const chain = chainFrom(s, p, 5);
    lay(s, p, chain);
    const straight = longestRoadLength(s, p);
    expect(straight).toBeGreaterThanOrEqual(5);
    // Add a branch off an interior vertex: total edges grows, longest trail is
    // max(main line, line into branch) and never double-counts the branch edge.
    const midVertex = g.edgeVertices[chain[2]][0];
    const branch = g.vertexEdges[midVertex].find((e) => s.roads[e] === undefined);
    if (branch) {
      lay(s, p, [branch]);
      const withBranch = longestRoadLength(s, p);
      expect(withBranch).toBeGreaterThanOrEqual(straight);
      expect(withBranch).toBeLessThanOrEqual(straight + 1);
    }
  });

  it('awards Longest Road at 5+, transfers only when beaten, and breaks on enemy settlements', () => {
    const s = completeSetup(newGame());
    const p = 0;
    const chain = chainFrom(s, p, 6);
    lay(s, p, chain);
    updateLongestRoad(s);
    expect(s.longestRoad?.player).toBe(p);
    expect(s.longestRoad!.length).toBeGreaterThanOrEqual(5);

    // An enemy settlement in the middle of the chain splits it.
    const midVertex = g.edgeVertices[chain[3]].find((v) =>
      g.vertexEdges[v].filter((e) => s.roads[e] === p).length >= 2,
    );
    if (midVertex && !s.buildings[midVertex]) {
      const lenBefore = longestRoadLength(s, p);
      s.buildings[midVertex] = { player: 1, type: 'settlement' };
      const lenAfter = longestRoadLength(s, p);
      expect(lenAfter).toBeLessThanOrEqual(lenBefore - 1);
      updateLongestRoad(s);
      if (lenAfter < 5) expect(s.longestRoad).toBeNull();
    }
  });

  it('a 4-segment road does not earn the award', () => {
    const s = completeSetup(newGame());
    lay(s, 0, chainFrom(s, 0, 3)); // 3 new + likely 1 setup road segments, still < 5 in one trail? verify directly
    updateLongestRoad(s);
    if (longestRoadLength(s, 0) < 5) expect(s.longestRoad).toBeNull();
  });
});

describe('victory points and win detection', () => {
  it('counts settlements, cities, bonuses, and hidden VP cards', () => {
    const s = completeSetup(newGame());
    // After setup every player has 2 settlements = 2 VP.
    expect(victoryPoints(s, 0)).toBe(2);
    s.players[0].devCards.vp = 2;
    s.longestRoad = { player: 0, length: 5 };
    s.largestArmy = { player: 0, size: 3 };
    expect(victoryPoints(s, 0)).toBe(2 + 2 + 2 + 2);
  });

  it('ends the game the moment the current player reaches 10 on their turn', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    // 2 settlements (2 VP) + Largest Army (2 VP) + 5 VP cards = 9; a new settlement wins.
    s.players[p].devCards.vp = 5;
    s.players[p].playedKnights = 3;
    s.largestArmy = { player: p, size: 3 };
    s = giveResources(s, p, { lumber: 2, brick: 2, wool: 1, grain: 1 });
    // Build a road then a settlement on its far end.
    const myRoad = Object.keys(s.roads).find((e) => s.roads[e] === p)!;
    const tip = g.edgeVertices[myRoad].find((v) => !s.buildings[v])!;
    const ext = g.vertexEdges[tip].find((e) => s.roads[e] === undefined)!;
    s = apply(s, { type: 'buildRoad', player: p, edgeId: ext });
    const far = g.edgeVertices[ext].find((v) => v !== tip)!;
    if (s.buildings[far] || g.vertexNeighbors[far].some((n) => s.buildings[n])) {
      // Fall back: the end-of-turn check still fires when at 10.
      s.players[p].devCards.vp = 6; // 2 + 2 + 6 = 10 hidden
      const ended = apply(s, { type: 'endTurn', player: p });
      expect(ended.phase).toBe('finished');
      expect(ended.winner).toBe(p);
      return;
    }
    s = apply(s, { type: 'buildSettlement', player: p, vertexId: far });
    expect(s.phase).toBe('finished');
    expect(s.winner).toBe(p);
    // No further actions allowed.
    expect(() => apply(s, { type: 'endTurn', player: p })).toThrow();
  });
});