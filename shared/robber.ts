// Robber resolution, including the optional "Desert Mercy" house rule.
// These functions are authoritative: Cloud Functions call them inside
// Firestore transactions, so the client can never fake a robber outcome.

import { RESOURCES } from './constants';
import {
  desertHexId, grantFromBank, stealCandidates, stealRandomResource,
} from './rules';
import { EngineError, type GameEvent, type GameState, type Resource } from './types';

export interface RobberActionOptions {
  canAct: boolean;
  via: 'seven' | 'knight' | null;
  /** Hexes the robber may move to under the normal action (any hex but its own). */
  normalTargets: string[];
  /** Whether the Desert Mercy option is currently available. */
  desertMercyAvailable: boolean;
  desertHexId: string;
  /** Resources currently available in the bank (for the mercy picker). */
  bankAvailable: Resource[];
}

/** What robber choices does playerUid have right now? */
export function getRobberActionOptions(state: GameState, playerUid: string): RobberActionOptions {
  const playerIdx = state.players.findIndex((p) => p.uid === playerUid);
  const desert = desertHexId(state);
  const none: RobberActionOptions = {
    canAct: false, via: null, normalTargets: [], desertMercyAvailable: false,
    desertHexId: desert, bankAvailable: [],
  };
  if (playerIdx === -1) return none;
  if (state.phase !== 'robberMove' || state.currentPlayer !== playerIdx || !state.robber) return none;
  return {
    canAct: true,
    via: state.robber.via,
    normalTargets: state.hexes.map((h) => h.id).filter((h) => h !== state.robberHex),
    desertMercyAvailable: state.settings.houseRules.desertMercyRobber && state.robber.mercyAvailable,
    desertHexId: desert,
    bankAvailable: RESOURCES.filter((r) => state.bank[r] > 0),
  };
}

function requireRobberTurn(state: GameState, playerUid: string): number {
  const idx = state.players.findIndex((p) => p.uid === playerUid);
  if (idx === -1) throw new EngineError('not-in-game', 'You are not in this game.');
  if (state.phase !== 'robberMove') throw new EngineError('wrong-phase', 'No robber action is pending.');
  if (state.currentPlayer !== idx) throw new EngineError('not-your-turn', 'It is not your turn.');
  if (!state.robber) throw new EngineError('wrong-phase', 'No robber action is pending.');
  return idx;
}

/**
 * Option A — normal robber: move to any other hex, optionally steal one random
 * resource from an eligible adjacent opponent. Mutates state, returns events.
 */
export function applyNormalRobberAction(
  state: GameState,
  playerUid: string,
  targetHexId: string,
  targetPlayerUid: string | undefined,
  rng: () => number,
): GameEvent[] {
  const player = requireRobberTurn(state, playerUid);
  if (!state.hexes.some((h) => h.id === targetHexId)) {
    throw new EngineError('invalid-hex', 'That hex does not exist.');
  }
  if (targetHexId === state.robberHex) {
    throw new EngineError('invalid-hex', 'The robber must move to a different hex.');
  }
  state.robberHex = targetHexId;
  const events: GameEvent[] = [{
    type: 'robberMoved', player,
    text: `${state.players[player].name} moved the robber.`,
    data: { hexId: targetHexId },
  }];
  const candidates = stealCandidates(state, player, targetHexId);
  if (targetPlayerUid !== undefined) {
    const victim = state.players.findIndex((p) => p.uid === targetPlayerUid);
    if (victim === -1 || !candidates.includes(victim)) {
      throw new EngineError('invalid-victim', 'That player cannot be robbed from this hex.');
    }
    const res = stealRandomResource(state, player, victim, rng);
    if (res) {
      events.push({
        type: 'steal', player,
        text: `${state.players[player].name} stole a resource from ${state.players[victim].name}.`,
        data: { victim, resource: res }, // resource revealed only to the two players
      });
    }
  } else if (candidates.length > 0) {
    throw new EngineError('victim-required', 'You must choose a player to rob.');
  }
  finishRobber(state);
  return events;
}

/**
 * Option B — Desert Mercy (house rule): send/keep the robber on the desert,
 * steal nothing, and take exactly one chosen resource from the bank.
 * `chosenResource` may be null only when the bank is completely empty.
 */
export function applyDesertMercyRobberAction(
  state: GameState,
  playerUid: string,
  chosenResource: Resource | null,
): GameEvent[] {
  const player = requireRobberTurn(state, playerUid);
  if (!state.settings.houseRules.desertMercyRobber || !state.robber!.mercyAvailable) {
    throw new EngineError('house-rule-disabled', 'The Desert Mercy house rule is not enabled.');
  }
  const desert = desertHexId(state);
  state.robberHex = desert; // move to, or keep on, the desert
  const events: GameEvent[] = [];
  const bankEmpty = RESOURCES.every((r) => state.bank[r] === 0);
  if (chosenResource === null) {
    if (!bankEmpty) {
      throw new EngineError('resource-required', 'Choose a resource that is available in the bank.');
    }
    events.push({
      type: 'desertMercy', player,
      text: `${state.players[player].name} sent the robber to the desert, but the bank is empty.`,
      data: { hexId: desert, resource: null },
    });
  } else {
    if (!RESOURCES.includes(chosenResource)) {
      throw new EngineError('invalid-resource', 'Unknown resource.');
    }
    if (state.bank[chosenResource] <= 0) {
      throw new EngineError('bank-empty', `The bank has no ${chosenResource}; choose another resource.`);
    }
    grantFromBank(state, player, chosenResource, 1);
    events.push({
      type: 'desertMercy', player,
      text: `${state.players[player].name} sent the robber to the desert and took 1 ${chosenResource} from the bank.`,
      data: { hexId: desert, resource: chosenResource },
    });
  }
  finishRobber(state);
  return events;
}

function finishRobber(state: GameState): void {
  // Return to wherever the robber resolution began. A 7 and a post-roll Knight
  // resolve to 'main'; a Knight played before rolling resolves back to 'roll'
  // so the active player must still roll the dice.
  const returnPhase = state.robber?.returnPhase ?? 'main';
  state.robber = null;
  state.phase = returnPhase;
}