import { generateBoard } from './board';
import {
  BANK_PER_RESOURCE, DEV_DECK_COMPOSITION, MAX_PLAYERS, MIN_PLAYERS, PIECES,
  PLAYER_COLORS, VICTORY_TARGET, emptyDevCounts, emptyResources,
} from './constants';
import { shuffle } from './board';
import { EngineError, type DevCard, type GameSettings, type GameState, type PlayerState } from './types';

export function defaultSettings(): GameSettings {
  return {
    victoryTarget: VICTORY_TARGET,
    maxPlayers: MAX_PLAYERS,
    houseRules: { desertMercyRobber: false },
  };
}

export function buildDevDeck(rng: () => number): DevCard[] {
  const deck: DevCard[] = [];
  for (const [card, n] of Object.entries(DEV_DECK_COMPOSITION) as [DevCard, number][]) {
    for (let i = 0; i < n; i++) deck.push(card);
  }
  return shuffle(deck, rng);
}

export function createInitialGameState(
  players: { uid: string; name: string }[],
  settings: GameSettings,
  rng: () => number,
): GameState {
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
    throw new EngineError('player-count', `The game needs ${MIN_PLAYERS}-${MAX_PLAYERS} players.`);
  }
  const order = shuffle(players, rng); // random seating / turn order
  const board = generateBoard(rng);
  const playerStates: PlayerState[] = order.map((p, i) => ({
    uid: p.uid,
    name: p.name,
    color: PLAYER_COLORS[i],
    resources: emptyResources(),
    devCards: emptyDevCounts(),
    devBoughtThisTurn: emptyDevCounts(),
    playedKnights: 0,
    playedDevThisTurn: false,
    roadsLeft: PIECES.roads,
    settlementsLeft: PIECES.settlements,
    citiesLeft: PIECES.cities,
    longestRoadLength: 0,
    connected: true,
  }));
  return {
    phase: 'setupSettlement1',
    settings,
    players: playerStates,
    currentPlayer: 0,
    turnNumber: 0,
    setupLastSettlement: null,
    hexes: board.hexes,
    robberHex: board.desertHexId, // robber starts on the desert
    roads: {},
    buildings: {},
    ports: board.ports,
    bank: {
      lumber: BANK_PER_RESOURCE, brick: BANK_PER_RESOURCE, wool: BANK_PER_RESOURCE,
      grain: BANK_PER_RESOURCE, ore: BANK_PER_RESOURCE,
    },
    devDeck: buildDevDeck(rng),
    dice: null,
    pendingDiscards: {},
    robber: null,
    trades: [],
    largestArmy: null,
    longestRoad: null,
    winner: null,
    version: 0,
  };
}