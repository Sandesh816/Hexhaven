// Pure rule helpers shared by the action reducer.

import { buildBoardGraph, otherVertex } from './board';
import {
  LARGEST_ARMY_MIN, LONGEST_ROAD_MIN, RESOURCES, TERRAIN_RESOURCE,
  emptyResources, totalResources,
} from './constants';
import type { GameEvent, GameState, PortType, Resource, ResourceCounts } from './types';

const g = () => buildBoardGraph();

// --- Resource arithmetic -----------------------------------------------------

export function canAfford(have: ResourceCounts, cost: ResourceCounts): boolean {
  return RESOURCES.every((r) => have[r] >= cost[r]);
}

export function pay(state: GameState, player: number, cost: ResourceCounts): void {
  const p = state.players[player];
  for (const r of RESOURCES) {
    p.resources[r] -= cost[r];
    state.bank[r] += cost[r];
  }
}

export function grantFromBank(state: GameState, player: number, res: Resource, n: number): number {
  const give = Math.min(n, state.bank[res]);
  state.bank[res] -= give;
  state.players[player].resources[res] += give;
  return give;
}

// --- Placement legality ------------------------------------------------------

/** Distance rule: vertex empty and no building on any neighbouring vertex. */
export function vertexOpenForSettlement(state: GameState, vertexId: string): boolean {
  if (!g().vertexPos[vertexId]) return false;
  if (state.buildings[vertexId]) return false;
  return g().vertexNeighbors[vertexId].every((n) => !state.buildings[n]);
}

/** During the main game a settlement must also touch one of the player's roads. */
export function canBuildSettlementAt(state: GameState, player: number, vertexId: string): boolean {
  if (!vertexOpenForSettlement(state, vertexId)) return false;
  return g().vertexEdges[vertexId].some((e) => state.roads[e] === player);
}

/**
 * A road must be empty and connect, at one endpoint, to the player's own
 * building, or to one of their roads through a vertex not occupied by an
 * opponent's building (roads cannot pass through enemy settlements).
 */
export function canBuildRoadAt(state: GameState, player: number, eId: string): boolean {
  if (!g().edgeVertices[eId]) return false;
  if (state.roads[eId] !== undefined) return false;
  for (const v of g().edgeVertices[eId]) {
    const b = state.buildings[v];
    if (b && b.player === player) return true;
    if (b && b.player !== player) continue; // blocked through this vertex
    if (g().vertexEdges[v].some((e2) => e2 !== eId && state.roads[e2] === player)) return true;
  }
  return false;
}

export function legalSettlementVertices(state: GameState, player: number, setup: boolean): string[] {
  return Object.keys(g().vertexPos).filter((v) =>
    setup ? vertexOpenForSettlement(state, v) : canBuildSettlementAt(state, player, v),
  );
}

export function legalRoadEdges(state: GameState, player: number): string[] {
  return Object.keys(g().edgeVertices).filter((e) => canBuildRoadAt(state, player, e));
}

/** Setup road must touch the settlement just placed. */
export function setupRoadEdges(state: GameState): string[] {
  const v = state.setupLastSettlement;
  if (!v) return [];
  return g().vertexEdges[v].filter((e) => state.roads[e] === undefined);
}

// --- Production ----------------------------------------------------------------

/**
 * Distribute production for a roll. Official bank-shortage rule: if the bank
 * cannot fully supply a resource and more than one player would receive it,
 * nobody receives that resource; if a single player, they take what remains.
 */
export function produceForRoll(state: GameState, total: number): GameEvent[] {
  const wants: Record<Resource, number[]> = {
    lumber: [], brick: [], wool: [], grain: [], ore: [],
  };
  state.players.forEach(() => RESOURCES.forEach((r) => wants[r].push(0)));
  for (const hex of state.hexes) {
    if (hex.token !== total || hex.id === state.robberHex) continue;
    const res = TERRAIN_RESOURCE[hex.terrain];
    if (!res) continue;
    for (const v of g().hexVertices[hex.id]) {
      const b = state.buildings[v];
      if (!b) continue;
      wants[res][b.player] += b.type === 'city' ? 2 : 1;
    }
  }
  const events: GameEvent[] = [];
  for (const res of RESOURCES) {
    const demand = wants[res].reduce((a, b) => a + b, 0);
    if (demand === 0) continue;
    const receivers = wants[res].filter((n) => n > 0).length;
    if (demand > state.bank[res] && receivers > 1) {
      events.push({ type: 'bankShort', text: `Bank cannot supply ${res}; no one receives ${res}.` });
      continue;
    }
    wants[res].forEach((n, player) => {
      if (n <= 0) return;
      const got = grantFromBank(state, player, res, n);
      if (got > 0) {
        events.push({
          type: 'produce', player,
          text: `${state.players[player].name} receives ${got} ${res}.`,
          data: { resource: res, amount: got },
        });
      }
    });
  }
  return events;
}

// --- Robber helpers ------------------------------------------------------------

/** Opponents with a building adjacent to hexId and at least one resource card. */
export function stealCandidates(state: GameState, player: number, hexId: string): number[] {
  const set = new Set<number>();
  for (const v of g().hexVertices[hexId] ?? []) {
    const b = state.buildings[v];
    if (b && b.player !== player && totalResources(state.players[b.player].resources) > 0) {
      set.add(b.player);
    }
  }
  return [...set];
}

export function stealRandomResource(
  state: GameState, thief: number, victim: number, rng: () => number,
): Resource | null {
  const hand: Resource[] = [];
  for (const r of RESOURCES) {
    for (let i = 0; i < state.players[victim].resources[r]; i++) hand.push(r);
  }
  if (hand.length === 0) return null;
  const r = hand[Math.floor(rng() * hand.length)];
  state.players[victim].resources[r] -= 1;
  state.players[thief].resources[r] += 1;
  return r;
}

export function desertHexId(state: GameState): string {
  return state.hexes.find((h) => h.terrain === 'desert')!.id;
}

// --- Ports / maritime trade ----------------------------------------------------

export function playerPorts(state: GameState, player: number): Set<PortType> {
  const out = new Set<PortType>();
  for (const [eId, port] of Object.entries(state.ports)) {
    for (const v of g().edgeVertices[eId]) {
      const b = state.buildings[v];
      if (b && b.player === player) out.add(port);
    }
  }
  return out;
}

/** Best maritime rate for giving away `res`: 4, 3 (generic port) or 2 (resource port). */
export function maritimeRate(state: GameState, player: number, res: Resource): number {
  const ports = playerPorts(state, player);
  if (ports.has(res)) return 2;
  if (ports.has('generic')) return 3;
  return 4;
}

// --- Longest road ----------------------------------------------------------------

/**
 * Longest trail (no edge reused) through the player's roads. A trail may not
 * continue through a vertex occupied by an opponent's building, but may end
 * there. Exhaustive DFS is fine: a player owns at most 15 road segments.
 */
export function longestRoadLength(state: GameState, player: number): number {
  const graph = g();
  const mine = Object.keys(state.roads).filter((e) => state.roads[e] === player);
  if (mine.length === 0) return 0;
  const mineSet = new Set(mine);
  const blocked = (v: string) => {
    const b = state.buildings[v];
    return !!b && b.player !== player;
  };
  const walk = (v: string, used: Set<string>): number => {
    if (used.size > 0 && blocked(v)) return 0; // cannot pass through enemy building
    let best = 0;
    for (const e of graph.vertexEdges[v]) {
      if (!mineSet.has(e) || used.has(e)) continue;
      used.add(e);
      best = Math.max(best, 1 + walk(otherVertex(graph, e, v), used));
      used.delete(e);
    }
    return best;
  };
  const startVertices = new Set<string>();
  for (const e of mine) graph.edgeVertices[e].forEach((v) => startVertices.add(v));
  let best = 0;
  for (const v of startVertices) best = Math.max(best, walk(v, new Set()));
  return best;
}

/** Recompute longest-road lengths and re-award the bonus. Ties keep the holder. */
export function updateLongestRoad(state: GameState): GameEvent[] {
  const events: GameEvent[] = [];
  state.players.forEach((p, i) => { p.longestRoadLength = longestRoadLength(state, i); });
  const holder = state.longestRoad;
  let bestPlayer = -1;
  let bestLen = LONGEST_ROAD_MIN - 1;
  state.players.forEach((p, i) => {
    if (p.longestRoadLength > bestLen) { bestLen = p.longestRoadLength; bestPlayer = i; }
  });
  if (holder && state.players[holder.player].longestRoadLength >= LONGEST_ROAD_MIN &&
      state.players[holder.player].longestRoadLength >= bestLen) {
    state.longestRoad = { player: holder.player, length: state.players[holder.player].longestRoadLength };
    return events;
  }
  if (bestPlayer === -1) {
    if (holder) events.push({ type: 'longestRoadLost', text: `Longest Road is unclaimed.` });
    state.longestRoad = null;
    return events;
  }
  if (!holder || holder.player !== bestPlayer) {
    events.push({
      type: 'longestRoad', player: bestPlayer,
      text: `${state.players[bestPlayer].name} takes Longest Road (${bestLen}).`,
    });
  }
  state.longestRoad = { player: bestPlayer, length: bestLen };
  return events;
}

/** Re-award Largest Army after a knight is played. Must strictly exceed holder. */
export function updateLargestArmy(state: GameState, player: number): GameEvent[] {
  const knights = state.players[player].playedKnights;
  if (knights < LARGEST_ARMY_MIN) return [];
  const holder = state.largestArmy;
  if (!holder || (holder.player !== player && knights > holder.size)) {
    state.largestArmy = { player, size: knights };
    return [{
      type: 'largestArmy', player,
      text: `${state.players[player].name} takes Largest Army (${knights} knights).`,
    }];
  }
  if (holder.player === player) state.largestArmy = { player, size: knights };
  return [];
}

// --- Victory ----------------------------------------------------------------------

export function victoryPoints(state: GameState, player: number): number {
  let vp = 0;
  for (const b of Object.values(state.buildings)) {
    if (b.player === player) vp += b.type === 'city' ? 2 : 1;
  }
  if (state.longestRoad?.player === player) vp += 2;
  if (state.largestArmy?.player === player) vp += 2;
  vp += state.players[player].devCards.vp; // hidden VP cards count toward winning
  return vp;
}

/** Public VP (what other players can see): excludes unrevealed VP cards. */
export function publicVictoryPoints(state: GameState, player: number): number {
  return victoryPoints(state, player) - state.players[player].devCards.vp;
}

/** A player wins only on their own turn. */
export function checkWin(state: GameState): GameEvent[] {
  if (state.phase === 'finished' || state.winner !== null) return [];
  const p = state.currentPlayer;
  if (victoryPoints(state, p) >= state.settings.victoryTarget) {
    state.winner = p;
    state.phase = 'finished';
    return [{
      type: 'win', player: p,
      text: `${state.players[p].name} wins with ${victoryPoints(state, p)} victory points!`,
    }];
  }
  return [];
}

export { emptyResources, totalResources };