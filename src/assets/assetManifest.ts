// =============================================================================
// Asset manifest — the ONLY place the app learns where art lives.
//
// Every image is looked up by key. Each entry has:
//   - src:      the replaceable file under /public/assets/catan/...
//                (drop a file at that path and it is used automatically)
//   - fallback: an inline vector placeholder used when the file is missing,
//                so the game NEVER breaks on absent art.
//
// See ASSET_SETUP.md for the full replacement guide.
// =============================================================================

import type { DevCard, PlayerColor, PortType, Resource, Terrain } from '@shared';

export interface AssetEntry {
  src: string;
  fallback: string; // data: URI (SVG)
}

const svg = (body: string, w = 96, h = 96) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  )}`;

// --- Placeholder palette (kept in one place so placeholders feel coherent) ----

const TERRAIN_FILL: Record<Terrain, [string, string, string]> = {
  forest: ['#1d4d34', '#2e6b47', '🌲'],
  hills: ['#8a4a2b', '#b06436', '🧱'],
  pasture: ['#5d8f3e', '#7fb35a', '🐑'],
  fields: ['#b78c2e', '#d9b049', '🌾'],
  mountains: ['#5c6670', '#7e8a95', '⛰️'],
  desert: ['#c8b078', '#dcc794', '🏜️'],
};

const RESOURCE_FILL: Record<Resource, [string, string]> = {
  lumber: ['#2e6b47', '🪵'],
  brick: ['#b06436', '🧱'],
  wool: ['#cfd8c2', '🐑'],
  grain: ['#d9b049', '🌾'],
  ore: ['#7e8a95', '⛏️'],
};

const DEV_FILL: Record<DevCard, [string, string, string]> = {
  knight: ['#5a2330', 'Knight', '⚔️'],
  vp: ['#34406b', 'Victory Point', '🏛️'],
  roadBuilding: ['#6b4423', 'Road Building', '🛤️'],
  yearOfPlenty: ['#2f6b4f', 'Year of Plenty', '🌽'],
  monopoly: ['#6b2f5c', 'Monopoly', '💰'],
};

const PLAYER_HEX: Record<PlayerColor, string> = {
  red: '#c0392b',
  blue: '#2d6cdf',
  white: '#ece7da',
  orange: '#e07b2a',
};

const terrainTile = (t: Terrain) => {
  const [a, b, glyph] = TERRAIN_FILL[t];
  return svg(
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0" stop-color="${b}"/><stop offset="1" stop-color="${a}"/></linearGradient></defs>` +
      `<rect width="96" height="96" fill="url(#g)"/>` +
      `<text x="48" y="62" font-size="40" text-anchor="middle">${glyph}</text>`,
  );
};

const resourceCard = (r: Resource) => {
  const [color, glyph] = RESOURCE_FILL[r];
  return svg(
    `<rect width="96" height="96" rx="10" fill="${color}"/>` +
      `<rect x="6" y="6" width="84" height="84" rx="7" fill="none" stroke="rgba(255,255,255,0.5)" stroke-width="2"/>` +
      `<text x="48" y="62" font-size="40" text-anchor="middle">${glyph}</text>`,
  );
};

const devCard = (d: DevCard) => {
  const [color, label, glyph] = DEV_FILL[d];
  return svg(
    `<rect width="96" height="128" rx="10" fill="${color}"/>` +
      `<rect x="6" y="6" width="84" height="116" rx="7" fill="none" stroke="rgba(255,255,255,0.5)" stroke-width="2"/>` +
      `<text x="48" y="66" font-size="34" text-anchor="middle">${glyph}</text>` +
      `<text x="48" y="106" font-size="11" text-anchor="middle" fill="#fff" font-family="Georgia">${label}</text>`,
    96,
    128,
  );
};

const piece = (kind: 'road' | 'settlement' | 'city', color: PlayerColor) => {
  const c = PLAYER_HEX[color];
  const stroke = color === 'white' ? '#7a7466' : 'rgba(0,0,0,0.4)';
  if (kind === 'road') {
    return svg(`<rect x="8" y="38" width="80" height="20" rx="8" fill="${c}" stroke="${stroke}" stroke-width="3"/>`);
  }
  if (kind === 'settlement') {
    return svg(
      `<path d="M48 14 L78 40 L78 80 L18 80 L18 40 Z" fill="${c}" stroke="${stroke}" stroke-width="4"/>`,
    );
  }
  return svg(
    `<path d="M14 80 L14 46 L34 46 L34 26 L52 12 L70 26 L70 46 L82 46 L82 80 Z" fill="${c}" stroke="${stroke}" stroke-width="4"/>`,
  );
};

const portBadge = (p: PortType) => {
  if (p === 'generic') {
    return svg(
      `<circle cx="48" cy="48" r="42" fill="#1d4249" stroke="#d4af5a" stroke-width="4"/>` +
        `<text x="48" y="58" font-size="26" text-anchor="middle" fill="#f7f2e7" font-family="Georgia">3:1</text>`,
    );
  }
  const [color, glyph] = RESOURCE_FILL[p];
  return svg(
    `<circle cx="48" cy="48" r="42" fill="${color}" stroke="#d4af5a" stroke-width="4"/>` +
      `<text x="48" y="44" font-size="28" text-anchor="middle">${glyph}</text>` +
      `<text x="48" y="74" font-size="20" text-anchor="middle" fill="#fff" font-family="Georgia">2:1</text>`,
  );
};

const robberFallback = svg(
  `<ellipse cx="48" cy="82" rx="26" ry="10" fill="rgba(0,0,0,0.35)"/>` +
    `<path d="M48 12 C32 12 26 30 30 44 C20 52 18 70 24 80 L72 80 C78 70 76 52 66 44 C70 30 64 12 48 12 Z" fill="#2c2c34" stroke="#11111a" stroke-width="3"/>` +
    `<circle cx="48" cy="30" r="11" fill="#3a3a44"/>`,
);

// --- The manifest --------------------------------------------------------------

const TERRAINS: Terrain[] = ['forest', 'hills', 'pasture', 'fields', 'mountains', 'desert'];
const RESOURCES: Resource[] = ['lumber', 'brick', 'wool', 'grain', 'ore'];
const COLORS: PlayerColor[] = ['red', 'blue', 'white', 'orange'];
const PORTS: PortType[] = ['generic', 'lumber', 'brick', 'wool', 'grain', 'ore'];
const DEV_FILES: Record<DevCard, string> = {
  knight: 'knight',
  vp: 'victory-point',
  roadBuilding: 'road-building',
  yearOfPlenty: 'year-of-plenty',
  monopoly: 'monopoly',
};

export const assetManifest = {
  tiles: Object.fromEntries(
    TERRAINS.map((t) => [t, { src: `/assets/catan/tiles/${t}.png`, fallback: terrainTile(t) }]),
  ) as Record<Terrain, AssetEntry>,

  resources: Object.fromEntries(
    RESOURCES.map((r) => [r, { src: `/assets/catan/resources/${r}.png`, fallback: resourceCard(r) }]),
  ) as Record<Resource, AssetEntry>,

  dev: Object.fromEntries(
    (Object.keys(DEV_FILES) as DevCard[]).map((d) => [
      d,
      { src: `/assets/catan/dev/${DEV_FILES[d]}.png`, fallback: devCard(d) },
    ]),
  ) as Record<DevCard, AssetEntry>,

  pieces: Object.fromEntries(
    (['road', 'settlement', 'city'] as const).flatMap((kind) =>
      COLORS.map((c) => [
        `${kind}-${c}`,
        { src: `/assets/catan/pieces/${kind}-${c}.png`, fallback: piece(kind, c) },
      ]),
    ),
  ) as Record<string, AssetEntry>,

  ports: Object.fromEntries(
    PORTS.map((p) => [p, { src: `/assets/catan/ports/${p}.png`, fallback: portBadge(p) }]),
  ) as Record<PortType, AssetEntry>,

  robber: { src: '/assets/catan/robber.png', fallback: robberFallback } as AssetEntry,
};

export const playerColorHex = PLAYER_HEX;