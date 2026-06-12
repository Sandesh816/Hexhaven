import { EngineError, type GameState } from './types';

export const normalizePlayerName = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

export interface SeatClaimResult {
  playerIndex: number;
  oldUid: string;
  state: GameState;
}

/**
 * Rebind a started-game seat to a new Firebase Auth uid. This supports private
 * friend games where a player refreshes, switches browsers, or loses anonymous
 * auth storage and rejoins with the same table name.
 */
export function claimSeatByName(state: GameState, name: string, newUid: string): SeatClaimResult {
  const normalizedName = normalizePlayerName(name);
  const matches = state.players
    .map((player, index) => ({ player, index }))
    .filter(({ player }) => normalizePlayerName(player.name) === normalizedName);

  if (matches.length === 0) {
    throw new EngineError('seat-not-found', 'No seat with that player name exists in this game.');
  }
  if (matches.length > 1) {
    throw new EngineError('seat-ambiguous', 'That player name is not unique in this game.');
  }

  const { player, index } = matches[0];
  const oldUid = player.uid;
  if (oldUid === newUid) return { playerIndex: index, oldUid, state };
  if (state.players.some((p) => p.uid === newUid)) {
    throw new EngineError('uid-in-use', 'That user is already seated in this game.');
  }

  player.uid = newUid;
  player.connected = true;

  const owedDiscard = state.pendingDiscards[oldUid];
  if (owedDiscard !== undefined) {
    delete state.pendingDiscards[oldUid];
    state.pendingDiscards[newUid] = owedDiscard;
  }

  return { playerIndex: index, oldUid, state };
}
