// Shared canonical types for the Catan-style game engine.
// This module is pure TypeScript with no Firebase or DOM dependencies so it can
// run identically in Cloud Functions, the browser, and Vitest.

export type Resource = 'lumber' | 'brick' | 'wool' | 'grain' | 'ore';
export type Terrain = 'forest' | 'hills' | 'pasture' | 'fields' | 'mountains' | 'desert';
export type DevCard = 'knight' | 'vp' | 'roadBuilding' | 'yearOfPlenty' | 'monopoly';
export type PortType = 'generic' | Resource;
export type PlayerColor = 'red' | 'blue' | 'white' | 'orange';

export type ResourceCounts = Record<Resource, number>;
export type DevCounts = Record<DevCard, number>;

export type Phase =
  | 'lobby'
  | 'setupSettlement1'
  | 'setupRoad1'
  | 'setupSettlement2'
  | 'setupRoad2'
  | 'roll'
  | 'discard'
  | 'robberMove'
  | 'main'
  | 'finished';

export interface HouseRules {
  desertMercyRobber: boolean;
}

export interface GameSettings {
  victoryTarget: number; // 10
  maxPlayers: number; // 3-4
  houseRules: HouseRules;
}

export interface PlayerState {
  uid: string;
  name: string;
  color: PlayerColor;
  resources: ResourceCounts;
  devCards: DevCounts;
  /** Dev cards bought this turn (cannot be played this turn). */
  devBoughtThisTurn: DevCounts;
  playedKnights: number;
  playedDevThisTurn: boolean;
  roadsLeft: number; // 15
  settlementsLeft: number; // 5
  citiesLeft: number; // 4
  longestRoadLength: number;
  connected: boolean;
}

export interface Building {
  player: number; // index into players
  type: 'settlement' | 'city';
}

export interface TradeOffer {
  id: string;
  from: number; // player index (must be current player)
  /** Target player index, or null/undefined for an offer open to everyone. */
  to?: number | null;
  give: ResourceCounts;
  get: ResourceCounts;
  rejectedBy: number[];
  status: 'open' | 'accepted' | 'rejected' | 'cancelled';
  acceptedBy?: number;
}

export interface RobberContext {
  /** What triggered the robber resolution. */
  via: 'seven' | 'knight';
  /** True when the Desert Mercy house rule lets the player choose option B. */
  mercyAvailable: boolean;
  /**
   * Phase to return to once the robber is resolved. A 7 always returns to
   * 'main'. A Knight returns to wherever it was played from: 'roll' (pre-roll
   * knight — the player must still roll) or 'main' (post-roll knight).
   */
  returnPhase: 'roll' | 'main';
}

export interface DiceRoll {
  d1: number;
  d2: number;
  total: number;
}

export interface GameState {
  phase: Phase;
  settings: GameSettings;
  players: PlayerState[];
  /** Index into players of whose turn it is (also who acts during setup). */
  currentPlayer: number;
  turnNumber: number;
  /** During setup, the vertex of the settlement just placed (road must attach). */
  setupLastSettlement: string | null;
  hexes: HexState[];
  /** Hex id where the robber sits. */
  robberHex: string;
  /** edgeId -> player index */
  roads: Record<string, number>;
  /** vertexId -> building */
  buildings: Record<string, Building>;
  /** Ports: edgeId -> port type. Both edge vertices grant the port. */
  ports: Record<string, PortType>;
  bank: ResourceCounts;
  /** Remaining shuffled development deck (hidden from clients). */
  devDeck: DevCard[];
  dice: DiceRoll | null;
  /** uid -> number of cards that player must still discard (phase 'discard'). */
  pendingDiscards: Record<string, number>;
  /** Set while phase === 'robberMove'. */
  robber: RobberContext | null;
  /** Open player-to-player trade offers. */
  trades: TradeOffer[];
  largestArmy: { player: number; size: number } | null;
  longestRoad: { player: number; length: number } | null;
  winner: number | null;
  /** Monotonic version for optimistic concurrency / event ordering. */
  version: number;
}

export interface HexState {
  id: string;
  q: number;
  r: number;
  terrain: Terrain;
  token: number | null; // null on desert
}

export interface GameEvent {
  type: string;
  text: string;
  player?: number;
  data?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Actions: every state transition flows through engine.applyAction.
// Randomness (dice, shuffles, steal targets) is injected by the server so the
// client can never choose outcomes.
// ---------------------------------------------------------------------------

export type Action =
  | { type: 'placeInitialSettlement'; player: number; vertexId: string }
  | { type: 'placeInitialRoad'; player: number; edgeId: string }
  | { type: 'rollDice'; player: number; d1: number; d2: number }
  | { type: 'discard'; player: number; resources: ResourceCounts }
  | { type: 'moveRobber'; player: number; hexId: string; victim: number | null }
  | { type: 'desertMercy'; player: number; resource: Resource | null }
  | { type: 'buildRoad'; player: number; edgeId: string }
  | { type: 'buildSettlement'; player: number; vertexId: string }
  | { type: 'buildCity'; player: number; vertexId: string }
  | { type: 'buyDevCard'; player: number }
  | {
      type: 'playDevCard';
      player: number;
      card: Exclude<DevCard, 'vp'>;
      payload?: {
        edges?: string[]; // roadBuilding (up to 2)
        resources?: Resource[]; // yearOfPlenty (exactly 2 picks)
        resource?: Resource; // monopoly
      };
    }
  | { type: 'proposeTrade'; player: number; give: ResourceCounts; get: ResourceCounts; tradeId: string; to?: number | null }
  | { type: 'acceptTrade'; player: number; tradeId: string }
  | { type: 'rejectTrade'; player: number; tradeId: string }
  | { type: 'cancelTrade'; player: number; tradeId: string }
  | { type: 'maritimeTrade'; player: number; give: Resource; giveCount: number; get: Resource }
  | { type: 'endTurn'; player: number }
  /** Repair/safety valve: advance out of the discard phase when no discards remain owed. */
  | { type: 'advanceAfterDiscards'; player: number };

export interface EngineContext {
  /** Uniform random in [0,1). Server supplies crypto randomness; tests seed it. */
  rng: () => number;
}

export class EngineError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface ApplyResult {
  state: GameState;
  events: GameEvent[];
}