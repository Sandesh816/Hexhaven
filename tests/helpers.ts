import {
  applyAction, buildBoardGraph, createInitialGameState, defaultSettings,
  emptyResources, legalSettlementVertices, setupRoadEdges,
  type Action, type GameSettings, type GameState, type ResourceCounts,
} from '../shared';

/** Deterministic mulberry32 PRNG for reproducible tests. */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const g = buildBoardGraph();

export const PLAYERS = [
  { uid: 'u-alice', name: 'Alice' },
  { uid: 'u-bob', name: 'Bob' },
  { uid: 'u-cara', name: 'Cara' },
];

export function newGame(opts?: { seed?: number; settings?: Partial<GameSettings> }): GameState {
  const settings = { ...defaultSettings(), ...opts?.settings };
  return createInitialGameState(PLAYERS, settings, seededRng(opts?.seed ?? 42));
}

export function apply(state: GameState, action: Action, seed = 7): GameState {
  return applyAction(state, action, { rng: seededRng(seed) }).state;
}

/** Run the full snake-draft setup with legal (deterministic) placements. */
export function completeSetup(state: GameState): GameState {
  let s = state;
  let guard = 0;
  while (s.phase.startsWith('setup')) {
    if (guard++ > 50) throw new Error('setup did not converge');
    const p = s.currentPlayer;
    if (s.phase === 'setupSettlement1' || s.phase === 'setupSettlement2') {
      const v = legalSettlementVertices(s, p, true)[0];
      s = apply(s, { type: 'placeInitialSettlement', player: p, vertexId: v });
    } else {
      const e = setupRoadEdges(s)[0];
      s = apply(s, { type: 'placeInitialRoad', player: p, edgeId: e });
    }
  }
  return s;
}

/** Force a player's hand (test-only shortcut; the engine never does this). */
export function giveResources(state: GameState, player: number, res: Partial<ResourceCounts>): GameState {
  const s: GameState = JSON.parse(JSON.stringify(state));
  const full = { ...emptyResources(), ...res };
  for (const [k, v] of Object.entries(full)) {
    const r = k as keyof ResourceCounts;
    s.bank[r] += s.players[player].resources[r]; // return old hand to bank
    s.players[player].resources[r] = v;
    s.bank[r] -= v;
  }
  return s;
}

/** Roll a specific total by injecting the two dice (server-style). */
export function roll(state: GameState, d1: number, d2: number, seed = 7): GameState {
  return apply(state, { type: 'rollDice', player: state.currentPlayer, d1, d2 }, seed);
}

/** Advance to the given player's main phase with a non-7 roll. */
export function toMainPhase(state: GameState): GameState {
  let s = state;
  if (s.phase === 'roll') s = roll(s, 2, 3); // 5: produces, no robber
  if (s.phase !== 'main') throw new Error(`expected main phase, got ${s.phase}`);
  return s;
}