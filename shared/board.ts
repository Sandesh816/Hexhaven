// Board geometry for the standard 19-hex layout.
// Pointy-top hexes on axial coordinates. Vertices and edges get stable string
// ids derived from rounded pixel positions so corners shared between hexes
// collapse to a single id. The same geometry drives rules and SVG rendering.

import { NUMBER_TOKENS, TERRAIN_POOL } from './constants';
import type { HexState, PortType, Terrain } from './types';

export const HEX_SIZE = 100;
const SQRT3 = Math.sqrt(3);

export interface AxialCoord { q: number; r: number }

export const hexId = (q: number, r: number) => `H${q},${r}`;

/** All 19 axial coordinates of a radius-2 hexagon. */
export const HEX_COORDS: AxialCoord[] = (() => {
  const out: AxialCoord[] = [];
  for (let q = -2; q <= 2; q++) {
    for (let r = -2; r <= 2; r++) {
      if (Math.abs(q + r) <= 2) out.push({ q, r });
    }
  }
  return out;
})();

export const hexCenter = ({ q, r }: AxialCoord) => ({
  x: HEX_SIZE * SQRT3 * (q + r / 2),
  y: HEX_SIZE * 1.5 * r,
});

/** Corner k = 0..5 of a pointy-top hex. */
export const hexCorner = (coord: AxialCoord, k: number) => {
  const c = hexCenter(coord);
  const angle = (Math.PI / 180) * (60 * k - 30);
  return { x: c.x + HEX_SIZE * Math.cos(angle), y: c.y + HEX_SIZE * Math.sin(angle) };
};

export const vertexIdAt = (p: { x: number; y: number }) =>
  `V${Math.round(p.x)},${Math.round(p.y)}`;

export const edgeId = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export interface BoardGraph {
  hexIds: string[];
  hexCoord: Record<string, AxialCoord>;
  /** hexId -> its 6 vertex ids (corner order 0..5). */
  hexVertices: Record<string, string[]>;
  /** hexId -> its 6 edge ids. */
  hexEdges: Record<string, string[]>;
  /** vertexId -> adjacent hex ids (1-3). */
  vertexHexes: Record<string, string[]>;
  /** vertexId -> incident edge ids (2-3). */
  vertexEdges: Record<string, string[]>;
  /** vertexId -> neighbouring vertex ids. */
  vertexNeighbors: Record<string, string[]>;
  /** edgeId -> its two vertex ids. */
  edgeVertices: Record<string, [string, string]>;
  /** edgeId -> hex ids that border it (1 = coast, 2 = interior). */
  edgeHexes: Record<string, string[]>;
  /** vertexId -> position for rendering. */
  vertexPos: Record<string, { x: number; y: number }>;
  /** Coastal edges ordered around the perimeter (30 edges). */
  coastalEdges: string[];
  /** hexId list of neighbours for token-adjacency checks. */
  hexNeighbors: Record<string, string[]>;
}

let cachedGraph: BoardGraph | null = null;

export function buildBoardGraph(): BoardGraph {
  if (cachedGraph) return cachedGraph;
  const g: BoardGraph = {
    hexIds: [], hexCoord: {}, hexVertices: {}, hexEdges: {}, vertexHexes: {},
    vertexEdges: {}, vertexNeighbors: {}, edgeVertices: {}, edgeHexes: {},
    vertexPos: {}, coastalEdges: [], hexNeighbors: {},
  };
  for (const coord of HEX_COORDS) {
    const h = hexId(coord.q, coord.r);
    g.hexIds.push(h);
    g.hexCoord[h] = coord;
    const verts: string[] = [];
    for (let k = 0; k < 6; k++) {
      const p = hexCorner(coord, k);
      const v = vertexIdAt(p);
      verts.push(v);
      g.vertexPos[v] = p;
      (g.vertexHexes[v] ||= []).includes(h) || g.vertexHexes[v].push(h);
    }
    g.hexVertices[h] = verts;
    const hexEdgeIds: string[] = [];
    for (let k = 0; k < 6; k++) {
      const a = verts[k];
      const b = verts[(k + 1) % 6];
      const e = edgeId(a, b);
      hexEdgeIds.push(e);
      g.edgeVertices[e] = [a, b].sort() as [string, string];
      (g.edgeHexes[e] ||= []).includes(h) || g.edgeHexes[e].push(h);
    }
    g.hexEdges[h] = hexEdgeIds;
  }
  for (const [e, [a, b]] of Object.entries(g.edgeVertices)) {
    (g.vertexEdges[a] ||= []).push(e);
    (g.vertexEdges[b] ||= []).push(e);
    (g.vertexNeighbors[a] ||= []).push(b);
    (g.vertexNeighbors[b] ||= []).push(a);
  }
  // Hex neighbours (axial directions).
  const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  for (const h of g.hexIds) {
    const { q, r } = g.hexCoord[h];
    g.hexNeighbors[h] = DIRS
      .map(([dq, dr]) => hexId(q + dq, r + dr))
      .filter((n) => g.hexCoord[n]);
  }
  // Coastal edges: border exactly one hex; order by angle around origin.
  g.coastalEdges = Object.keys(g.edgeHexes)
    .filter((e) => g.edgeHexes[e].length === 1)
    .sort((e1, e2) => edgeAngle(g, e1) - edgeAngle(g, e2));
  cachedGraph = g;
  return g;
}

function edgeAngle(g: BoardGraph, e: string): number {
  const [a, b] = g.edgeVertices[e];
  const pa = g.vertexPos[a];
  const pb = g.vertexPos[b];
  return Math.atan2((pa.y + pb.y) / 2, (pa.x + pb.x) / 2);
}

export const otherVertex = (g: BoardGraph, e: string, v: string): string => {
  const [a, b] = g.edgeVertices[e];
  return a === v ? b : a;
};

// ---------------------------------------------------------------------------
// Board generation
// ---------------------------------------------------------------------------

export function shuffle<T>(arr: T[], rng: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Port positions: 9 coastal edges spaced 3-4-3 around the 30-edge perimeter. */
const PORT_EDGE_INDICES = [0, 3, 7, 10, 13, 17, 20, 23, 27];
const PORT_TYPES: PortType[] = ['generic', 'generic', 'generic', 'generic', 'lumber', 'brick', 'wool', 'grain', 'ore'];

export interface GeneratedBoard {
  hexes: HexState[];
  ports: Record<string, PortType>; // edgeId -> port
  desertHexId: string;
}

/**
 * Generate a standard board: shuffled terrain, shuffled number tokens over the
 * 18 non-desert hexes, re-rolled until no 6 is adjacent to another 6 or 8.
 */
export function generateBoard(rng: () => number): GeneratedBoard {
  const g = buildBoardGraph();
  const terrains = shuffle(TERRAIN_POOL, rng);
  const terrainByHex: Record<string, Terrain> = {};
  g.hexIds.forEach((h, i) => { terrainByHex[h] = terrains[i]; });
  const nonDesert = g.hexIds.filter((h) => terrainByHex[h] !== 'desert');
  const desertHexId = g.hexIds.find((h) => terrainByHex[h] === 'desert')!;

  let tokenByHex: Record<string, number> = {};
  for (let attempt = 0; attempt < 5000; attempt++) {
    const tokens = shuffle(NUMBER_TOKENS, rng);
    tokenByHex = {};
    nonDesert.forEach((h, i) => { tokenByHex[h] = tokens[i]; });
    if (!hasAdjacentRedTokens(g, tokenByHex)) break;
    if (attempt === 4999) throw new Error('Board generation failed');
  }

  const hexes: HexState[] = g.hexIds.map((h) => ({
    id: h,
    q: g.hexCoord[h].q,
    r: g.hexCoord[h].r,
    terrain: terrainByHex[h],
    token: terrainByHex[h] === 'desert' ? null : tokenByHex[h],
  }));

  const ports: Record<string, PortType> = {};
  const types = shuffle(PORT_TYPES, rng);
  PORT_EDGE_INDICES.forEach((idx, i) => { ports[g.coastalEdges[idx]] = types[i]; });

  return { hexes, ports, desertHexId };
}

export function hasAdjacentRedTokens(g: BoardGraph, tokenByHex: Record<string, number>): boolean {
  for (const h of Object.keys(tokenByHex)) {
    if (tokenByHex[h] !== 6 && tokenByHex[h] !== 8) continue;
    for (const n of g.hexNeighbors[h]) {
      if (tokenByHex[n] === 6 || tokenByHex[n] === 8) return true;
    }
  }
  return false;
}