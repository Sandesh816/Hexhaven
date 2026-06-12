import type { DevCard, Resource, ResourceCounts, Terrain } from './types';

export const RESOURCES: Resource[] = ['lumber', 'brick', 'wool', 'grain', 'ore'];

export const TERRAIN_RESOURCE: Record<Terrain, Resource | null> = {
  forest: 'lumber',
  hills: 'brick',
  pasture: 'wool',
  fields: 'grain',
  mountains: 'ore',
  desert: null,
};

/** Standard base-game terrain pool: 19 hexes. */
export const TERRAIN_POOL: Terrain[] = [
  ...Array<Terrain>(4).fill('forest'),
  ...Array<Terrain>(3).fill('hills'),
  ...Array<Terrain>(4).fill('pasture'),
  ...Array<Terrain>(4).fill('fields'),
  ...Array<Terrain>(3).fill('mountains'),
  'desert',
];

/** Standard number tokens (no 7). */
export const NUMBER_TOKENS: number[] = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];

/** Ways to roll each total with 2d6, out of 36. Drives the pips on tokens. */
export const ROLL_WAYS: Record<number, number> = {
  2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1,
};

export const COSTS = {
  road: { lumber: 1, brick: 1, wool: 0, grain: 0, ore: 0 } as ResourceCounts,
  settlement: { lumber: 1, brick: 1, wool: 1, grain: 1, ore: 0 } as ResourceCounts,
  city: { lumber: 0, brick: 0, wool: 0, grain: 2, ore: 3 } as ResourceCounts,
  devCard: { lumber: 0, brick: 0, wool: 1, grain: 1, ore: 1 } as ResourceCounts,
};

/** 25-card development deck. */
export const DEV_DECK_COMPOSITION: Record<DevCard, number> = {
  knight: 14,
  vp: 5,
  roadBuilding: 2,
  yearOfPlenty: 2,
  monopoly: 2,
};

export const BANK_PER_RESOURCE = 19;
export const PIECES = { roads: 15, settlements: 5, cities: 4 };
export const VICTORY_TARGET = 10;
export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 4;
export const DISCARD_THRESHOLD = 7; // discard when holding MORE than 7
export const LARGEST_ARMY_MIN = 3;
export const LONGEST_ROAD_MIN = 5;
export const MAX_CHAT_LENGTH = 500;

export const PLAYER_COLORS = ['red', 'blue', 'white', 'orange'] as const;

export const emptyResources = (): ResourceCounts => ({
  lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0,
});

export const emptyDevCounts = () => ({
  knight: 0, vp: 0, roadBuilding: 0, yearOfPlenty: 0, monopoly: 0,
});

export const totalResources = (r: ResourceCounts): number =>
  RESOURCES.reduce((s, k) => s + r[k], 0);