// Projections: the full GameState contains hidden information (hands, the dev
// deck, unrevealed VP cards). Cloud Functions store the full state in a
// server-only document and publish these projections instead.

import { totalResources } from './constants';
import { publicVictoryPoints, victoryPoints } from './rules';
import type { DevCounts, GameState, PlayerColor, ResourceCounts } from './types';

export interface PublicPlayer {
  uid: string;
  name: string;
  color: PlayerColor;
  resourceCount: number;
  devCardCount: number;
  playedKnights: number;
  playedDevThisTurn: boolean;
  roadsLeft: number;
  settlementsLeft: number;
  citiesLeft: number;
  longestRoadLength: number;
  publicVictoryPoints: number;
  connected: boolean;
  mustDiscard: number;
}

export interface PublicGameState {
  phase: GameState['phase'];
  settings: GameState['settings'];
  players: PublicPlayer[];
  currentPlayer: number;
  turnNumber: number;
  setupLastSettlement: string | null;
  hexes: GameState['hexes'];
  robberHex: string;
  roads: GameState['roads'];
  buildings: GameState['buildings'];
  ports: GameState['ports'];
  bank: ResourceCounts;
  devDeckCount: number;
  dice: GameState['dice'];
  robber: GameState['robber'];
  trades: GameState['trades'];
  largestArmy: GameState['largestArmy'];
  longestRoad: GameState['longestRoad'];
  winner: number | null;
  version: number;
}

export interface PrivateHand {
  uid: string;
  resources: ResourceCounts;
  devCards: DevCounts;
  devBoughtThisTurn: DevCounts;
  victoryPoints: number; // includes hidden VP cards (own eyes only)
  version: number;
}

export function toPublicState(state: GameState): PublicGameState {
  return {
    phase: state.phase,
    settings: state.settings,
    players: state.players.map((p, i) => ({
      uid: p.uid,
      name: p.name,
      color: p.color,
      resourceCount: totalResources(p.resources),
      devCardCount: Object.values(p.devCards).reduce((a, b) => a + b, 0),
      playedKnights: p.playedKnights,
      playedDevThisTurn: p.playedDevThisTurn,
      roadsLeft: p.roadsLeft,
      settlementsLeft: p.settlementsLeft,
      citiesLeft: p.citiesLeft,
      longestRoadLength: p.longestRoadLength,
      publicVictoryPoints: publicVictoryPoints(state, i),
      connected: p.connected,
      mustDiscard: state.pendingDiscards[p.uid] ?? 0,
    })),
    currentPlayer: state.currentPlayer,
    turnNumber: state.turnNumber,
    setupLastSettlement: state.setupLastSettlement,
    hexes: state.hexes,
    robberHex: state.robberHex,
    roads: state.roads,
    buildings: state.buildings,
    ports: state.ports,
    bank: state.bank,
    devDeckCount: state.devDeck.length,
    dice: state.dice,
    robber: state.robber,
    trades: state.trades,
    largestArmy: state.largestArmy,
    longestRoad: state.longestRoad,
    winner: state.winner,
    version: state.version,
  };
}

export function toPrivateHand(state: GameState, playerIndex: number): PrivateHand {
  const p = state.players[playerIndex];
  return {
    uid: p.uid,
    resources: p.resources,
    devCards: p.devCards,
    devBoughtThisTurn: p.devBoughtThisTurn,
    victoryPoints: victoryPoints(state, playerIndex),
    version: state.version,
  };
}
