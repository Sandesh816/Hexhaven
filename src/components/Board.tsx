// The centerpiece: a fully SVG island. Terrain art comes from the asset
// manifest (with vector fallbacks), number tokens show probability pips,
// and legal moves glow as clickable hot-spots.

import { motion } from 'framer-motion';
import { useMemo, useState } from 'react';
import {
  buildBoardGraph, hexCenter, ROLL_WAYS,
  type HexState, type PlayerColor, type PortType,
} from '@shared';
import { assetManifest, playerColorHex, type AssetEntry } from '../assets/assetManifest';
import type { GameDoc } from '../hooks/useGame';

const graph = buildBoardGraph();

// --- An <image> that falls back to the manifest placeholder on load error ------

function SvgAsset(props: {
  asset: AssetEntry; x: number; y: number; w: number; h: number; clipPath?: string; opacity?: number;
}) {
  const [failed, setFailed] = useState(false);
  const href = failed ? props.asset.fallback : props.asset.src;
  return (
    <image
      href={href}
      x={props.x}
      y={props.y}
      width={props.w}
      height={props.h}
      clipPath={props.clipPath}
      opacity={props.opacity}
      preserveAspectRatio="xMidYMid slice"
      onError={() => setFailed(true)}
    />
  );
}

// --- Geometry helpers ------------------------------------------------------------

const parseV = (id: string) => {
  const [x, y] = id.slice(1).split(',').map(Number);
  return { x, y };
};

const edgeEnds = (eId: string) => {
  const [a, b] = graph.edgeVertices[eId];
  return [parseV(a), parseV(b)] as const;
};

const hexPoly = (hex: HexState) =>
  graph.hexVertices[hex.id].map((v) => {
    const p = parseV(v);
    return `${p.x},${p.y}`;
  }).join(' ');

// Board bounds (+ margin so port badges fit).
const bounds = (() => {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const v of Object.values(graph.vertexPos)) {
    minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
    minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
  }
  const m = 96;
  return { x: minX - m, y: minY - m, w: maxX - minX + 2 * m, h: maxY - minY + 2 * m };
})();

const centroid = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };

// --- Tokens ----------------------------------------------------------------------

function NumberToken({ hex, hot }: { hex: HexState; hot: boolean }) {
  if (hex.token === null) return null;
  const c = hexCenter(hex);
  const ways = ROLL_WAYS[hex.token] ?? 0;
  const red = hex.token === 6 || hex.token === 8;
  return (
    <g transform={`translate(${c.x}, ${c.y})`} pointerEvents="none">
      <circle r={30} fill="#f3ead6" stroke={hot ? '#e6c87a' : '#171410'} strokeWidth={hot ? 4 : 2} />
      <text
        y={6}
        textAnchor="middle"
        fontFamily="Fraunces, Georgia, serif"
        fontWeight={700}
        fontSize={red ? 30 : 26}
        fill={red ? '#b22a22' : '#171410'}
      >
        {hex.token}
      </text>
      {/* Probability pips: one dot per way to roll this number (x/36). */}
      <g>
        {Array.from({ length: ways }).map((_, i) => (
          <circle
            key={i}
            cx={(i - (ways - 1) / 2) * 7}
            cy={18}
            r={2.4}
            fill={red ? '#b22a22' : '#171410'}
          />
        ))}
      </g>
    </g>
  );
}

// --- Ports -----------------------------------------------------------------------

function PortBadge({ eId, port }: { eId: string; port: PortType }) {
  const [a, b] = edgeEnds(eId);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const dir = { x: mid.x - centroid.x, y: mid.y - centroid.y };
  const len = Math.hypot(dir.x, dir.y) || 1;
  const out = { x: mid.x + (dir.x / len) * 52, y: mid.y + (dir.y / len) * 52 };
  return (
    <g pointerEvents="none">
      <line x1={a.x} y1={a.y} x2={out.x} y2={out.y} stroke="#8a6a35" strokeWidth={5} strokeDasharray="2 8" strokeLinecap="round" />
      <line x1={b.x} y1={b.y} x2={out.x} y2={out.y} stroke="#8a6a35" strokeWidth={5} strokeDasharray="2 8" strokeLinecap="round" />
      <SvgAsset asset={assetManifest.ports[port]} x={out.x - 26} y={out.y - 26} w={52} h={52} />
    </g>
  );
}

// --- Pieces ----------------------------------------------------------------------

function RoadPiece({ eId, player, game }: { eId: string; player: number; game: GameDoc }) {
  const [a, b] = edgeEnds(eId);
  const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const color = (game.players[player]?.color ?? 'red') as PlayerColor;
  const hex = playerColorHex[color];
  return (
    <g transform={`translate(${mid.x}, ${mid.y}) rotate(${angle})`} pointerEvents="none">
      {/* A road "draws" along its own axis from the network outward. */}
      <motion.rect
        x={-38} y={-8} width={76} height={16} rx={7} fill={hex}
        stroke={color === 'white' ? '#7a7466' : 'rgba(0,0,0,0.45)'} strokeWidth={3.5}
        style={{ transformOrigin: 'center', transformBox: 'fill-box' }}
        initial={{ scaleX: 0.05, opacity: 0.3 }}
        animate={{ scaleX: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 320, damping: 26 }}
      />
    </g>
  );
}

function BuildingPiece({ vId, player, type, game }: {
  vId: string; player: number; type: 'settlement' | 'city'; game: GameDoc;
}) {
  const p = parseV(vId);
  const color = (game.players[player]?.color ?? 'red') as PlayerColor;
  const size = type === 'city' ? 52 : 42;
  return (
    // Keying on type makes a settlement->city upgrade remount and replay the
    // pop, reading as a quick morph/crossfade between the two pieces.
    <motion.g
      key={type}
      pointerEvents="none"
      style={{ transformOrigin: `${p.x}px ${p.y}px` }}
      initial={{ scale: 0.3, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 360, damping: 22 }}
    >
      <SvgAsset
        asset={assetManifest.pieces[`${type}-${color}`]}
        x={p.x - size / 2}
        y={p.y - size / 2}
        w={size}
        h={size}
      />
    </motion.g>
  );
}

// --- Board -----------------------------------------------------------------------

export interface BoardHighlights {
  vertices?: Set<string>;
  edges?: Set<string>;
  hexes?: Set<string>;
  /** Edges already picked in a multi-step action (Road Building); click to unpick. */
  selectedEdges?: Set<string>;
}

export function Board({ game, highlights, onVertex, onEdge, onHex, lastRoll }: {
  game: GameDoc;
  highlights: BoardHighlights;
  onVertex?: (vId: string) => void;
  onEdge?: (eId: string) => void;
  onHex?: (hId: string) => void;
  lastRoll: number | null;
}) {
  const robberCenter = useMemo(() => {
    const hex = game.hexes.find((h) => h.id === game.robberHex);
    return hex ? hexCenter(hex) : null;
  }, [game.hexes, game.robberHex]);

  return (
    <svg
      viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`}
      className="w-full h-full select-none"
      role="img"
      aria-label="Game board"
    >
      <defs>
        <radialGradient id="sea" cx="50%" cy="42%" r="75%">
          <stop offset="0%" stopColor="#1d4a55" />
          <stop offset="70%" stopColor="#11313a" />
          <stop offset="100%" stopColor="#0b2229" />
        </radialGradient>
        {game.hexes.map((hex) => (
          <clipPath id={`clip-${hex.id}`} key={hex.id}>
            <polygon points={hexPoly(hex)} />
          </clipPath>
        ))}
      </defs>

      {/* Sea */}
      <rect x={bounds.x} y={bounds.y} width={bounds.w} height={bounds.h} rx={36} fill="url(#sea)" />
      <rect
        x={bounds.x + 8} y={bounds.y + 8} width={bounds.w - 16} height={bounds.h - 16} rx={30}
        fill="none" stroke="rgba(212,175,90,0.35)" strokeWidth={2.5}
      />

      {/* Ports (under tiles' edges, badges outside) */}
      {Object.entries(game.ports).map(([eId, port]) => (
        <PortBadge key={eId} eId={eId} port={port} />
      ))}

      {/* Terrain */}
      {game.hexes.map((hex) => {
        const c = hexCenter(hex);
        const hot = lastRoll !== null && hex.token === lastRoll && game.robberHex !== hex.id;
        // The robber's hex is blocked when the roll would otherwise pay it.
        const blocked = lastRoll !== null && hex.token === lastRoll && game.robberHex === hex.id;
        return (
          <g key={hex.id}>
            <SvgAsset
              asset={assetManifest.tiles[hex.terrain]}
              x={c.x - 100} y={c.y - 100} w={200} h={200}
              clipPath={`url(#clip-${hex.id})`}
            />
            <polygon
              points={hexPoly(hex)}
              fill="none"
              stroke={hot ? '#e6c87a' : '#0e2227'}
              strokeWidth={hot ? 6 : 5}
              strokeLinejoin="round"
            />
            <NumberToken hex={hex} hot={hot} />
            {blocked && (
              <motion.g
                pointerEvents="none"
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.25 }}
                transform={`translate(${c.x}, ${c.y})`}
              >
                <circle r={20} fill="rgba(178,42,34,0.85)" stroke="#f3ead6" strokeWidth={3} />
                <line x1={-11} y1={0} x2={11} y2={0} stroke="#f3ead6" strokeWidth={4} transform="rotate(45)" />
                <title>Robber blocks production here</title>
              </motion.g>
            )}
          </g>
        );
      })}

      {/* Roads */}
      {Object.entries(game.roads).map(([eId, player]) => (
        <RoadPiece key={eId} eId={eId} player={player} game={game} />
      ))}

      {/* Robber glides from its old hex to the new one. */}
      {robberCenter && (
        <motion.g
          pointerEvents="none"
          initial={false}
          animate={{ x: robberCenter.x, y: robberCenter.y }}
          transition={{ type: 'spring', stiffness: 180, damping: 22 }}
        >
          <SvgAsset asset={assetManifest.robber} x={-26} y={-64} w={52} h={62} />
        </motion.g>
      )}

      {/* Buildings (drawn over roads) */}
      {Object.entries(game.buildings).map(([vId, b]) => (
        <BuildingPiece key={vId} vId={vId} player={b.player} type={b.type} game={game} />
      ))}

      {/* Highlights: hexes (robber placement) */}
      {onHex && game.hexes.map((hex) => (
        highlights.hexes?.has(hex.id) ? (
          <polygon
            key={`hl-${hex.id}`}
            points={hexPoly(hex)}
            fill="rgba(230,200,122,0.18)"
            stroke="#e6c87a"
            strokeWidth={5}
            strokeLinejoin="round"
            className="spot-pulse cursor-pointer"
            onClick={() => onHex(hex.id)}
          />
        ) : null
      ))}

      {/* Selected edges (pending Road Building placements, numbered 1/2) */}
      {onEdge && [...(highlights.selectedEdges ?? [])].map((eId, i) => {
        const [a, b] = edgeEnds(eId);
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        return (
          <g key={`se-${eId}`} className="cursor-pointer" onClick={() => onEdge(eId)}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="rgba(0,0,0,0)" strokeWidth={30} />
            <line
              x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              stroke="#34d399" strokeWidth={12} strokeLinecap="round"
            />
            <circle cx={mid.x} cy={mid.y} r={11} fill="#0e2227" stroke="#34d399" strokeWidth={2.5} />
            <text x={mid.x} y={mid.y + 4} textAnchor="middle" fontSize={13} fontWeight={700} fill="#34d399">
              {i + 1}
            </text>
          </g>
        );
      })}

      {/* Highlights: edges (roads) */}
      {onEdge && [...(highlights.edges ?? [])].map((eId) => {
        const [a, b] = edgeEnds(eId);
        return (
          <g key={`he-${eId}`} className="cursor-pointer" onClick={() => onEdge(eId)}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="rgba(0,0,0,0)" strokeWidth={30} />
            <line
              x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              stroke="#e6c87a" strokeWidth={11} strokeLinecap="round"
              className="spot-pulse"
            />
          </g>
        );
      })}

      {/* Highlights: vertices (settlements / cities) */}
      {onVertex && [...(highlights.vertices ?? [])].map((vId) => {
        const p = parseV(vId);
        return (
          <g key={`hv-${vId}`} className="cursor-pointer" onClick={() => onVertex(vId)}>
            <circle cx={p.x} cy={p.y} r={26} fill="rgba(0,0,0,0)" />
            <circle
              cx={p.x} cy={p.y} r={16}
              fill="rgba(230,200,122,0.3)" stroke="#e6c87a" strokeWidth={4}
              className="spot-pulse"
            />
          </g>
        );
      })}
    </svg>
  );
}
