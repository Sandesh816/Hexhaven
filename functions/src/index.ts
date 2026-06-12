// =============================================================================
// Authoritative game server.
//
// Every game mutation arrives as an HTTPS callable, is validated and applied by
// the shared rule engine (../../shared) inside a Firestore transaction, and is
// then published as:
//   - games/{gameId}/private/state   full state, server-only (rules deny reads)
//   - games/{gameId}                 public projection (hands hidden)
//   - games/{gameId}/players/{uid}   that player's private hand
//   - games/{gameId}/events/{id}     append-only event log
//   - games/{gameId}/chat/{id}       system messages for major events
//   - games/{gameId}/trades/{id}     mirror of trade offers
//
// All randomness (dice, deck shuffles, steal targets, seating) is generated
// here with Node's crypto module. The client never supplies an outcome.
// =============================================================================

import * as crypto from 'crypto';
import { initializeApp } from 'firebase-admin/app';
import {
  FieldValue, Firestore, getFirestore, Transaction,
} from 'firebase-admin/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { cryptoRng, rollDie } from './random';

import {
  applyAction, claimSeatByName, createInitialGameState, defaultSettings, normalizePlayerName,
  toPrivateHand, toPublicState,
  EngineError, MAX_CHAT_LENGTH, MAX_PLAYERS, MIN_PLAYERS,
  type Action, type GameEvent, type GameSettings, type GameState, type Resource,
  type ResourceCounts, type TradeOffer,
} from '../../shared';

initializeApp();
const db: Firestore = getFirestore();
const callableOptions = { invoker: 'public' } as const;

// --- Small helpers -----------------------------------------------------------

function requireAuth(request: CallableRequest): string {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to play.');
  return uid;
}

function requireString(value: unknown, field: string, maxLen = 256): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLen) {
    throw new HttpsError('invalid-argument', `Missing or invalid ${field}.`);
  }
  return value;
}

function requireName(value: unknown): string {
  const name = requireString(value ?? 'Player', 'name', 32).trim().replace(/\s+/g, ' ');
  if (name.length === 0) throw new HttpsError('invalid-argument', 'Missing or invalid name.');
  return name;
}

const RESOURCE_KEYS: Resource[] = ['lumber', 'brick', 'wool', 'grain', 'ore'];

function sanitizeResourceCounts(value: unknown, field: string): ResourceCounts {
  const out: ResourceCounts = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
  if (typeof value !== 'object' || value === null) {
    throw new HttpsError('invalid-argument', `Missing or invalid ${field}.`);
  }
  for (const key of RESOURCE_KEYS) {
    const n = (value as Record<string, unknown>)[key];
    if (n === undefined) continue;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 50) {
      throw new HttpsError('invalid-argument', `Invalid count for ${key} in ${field}.`);
    }
    out[key] = n;
  }
  return out;
}

function sanitizeResource(value: unknown, field: string): Resource {
  if (typeof value !== 'string' || !RESOURCE_KEYS.includes(value as Resource)) {
    throw new HttpsError('invalid-argument', `Invalid resource for ${field}.`);
  }
  return value as Resource;
}

/** Join codes that are easy to read out loud (no 0/O/1/I). */
function newGameCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += alphabet[crypto.randomInt(0, alphabet.length)];
  return code;
}

// --- Lobby documents (before the engine state exists) -------------------------

interface LobbyDoc {
  phase: 'lobby';
  hostUid: string;
  memberUids: string[];
  lobbyPlayers: { uid: string; name: string }[];
  settings: GameSettings;
  createdAt: unknown;
}

// --- State storage ------------------------------------------------------------

const gameRef = (gameId: string) => db.collection('games').doc(gameId);
const stateRef = (gameId: string) => gameRef(gameId).collection('private').doc('state');

async function loadState(tx: Transaction, gameId: string): Promise<{
  state: GameState;
  memberUids: string[];
  hostUid: string;
}> {
  const [gameSnap, stateSnap] = await Promise.all([
    tx.get(gameRef(gameId)),
    tx.get(stateRef(gameId)),
  ]);
  if (!gameSnap.exists) throw new HttpsError('not-found', 'Game not found.');
  const game = gameSnap.data() as { memberUids?: string[]; hostUid?: string; phase?: string };
  if (!stateSnap.exists) {
    throw new HttpsError('failed-precondition', 'The game has not started yet.');
  }
  const raw = (stateSnap.data() as { json: string }).json;
  return {
    state: JSON.parse(raw) as GameState,
    memberUids: game.memberUids ?? [],
    hostUid: game.hostUid ?? '',
  };
}

/** Event types that should also appear in chat as system messages. */
const SYSTEM_CHAT_TYPES = new Set([
  'roll', 'turn', 'win', 'largestArmy', 'longestRoad', 'longestRoadLost',
  'desertMercy', 'robberMoved', 'steal', 'tradeDone', 'phase', 'discard', 'reconnect',
]);

function writeGame(
  tx: Transaction,
  gameId: string,
  prev: GameState | null,
  state: GameState,
  events: GameEvent[],
  meta: { memberUids: string[]; hostUid: string },
): void {
  // 1) Full canonical state — server-only document.
  tx.set(stateRef(gameId), { json: JSON.stringify(state), version: state.version });

  // 2) Public projection on the main game doc (memberUids drives security rules).
  tx.set(gameRef(gameId), {
    ...toPublicState(state),
    hostUid: meta.hostUid,
    memberUids: meta.memberUids,
    updatedAt: FieldValue.serverTimestamp(),
  });

  // 3) Per-player private hands.
  state.players.forEach((p, i) => {
    tx.set(gameRef(gameId).collection('players').doc(p.uid), {
      ...toPrivateHand(state, i),
      playerIndex: i,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  // 4) Append-only event log (seq keeps a stable order inside one action).
  // The log is readable by every game member, so hidden information must be
  // stripped: the identity of a bought dev card and of a stolen resource are
  // known only via the players' private hand documents.
  events.forEach((event, i) => {
    const ref = gameRef(gameId).collection('events').doc();
    const data = { ...(event.data ?? {}) };
    if (event.type === 'buyDev') delete data.card;
    if (event.type === 'steal') delete data.resource;
    tx.set(ref, {
      ...event,
      data,
      seq: state.version * 100 + i,
      createdAt: FieldValue.serverTimestamp(),
    });
    if (SYSTEM_CHAT_TYPES.has(event.type)) {
      tx.set(gameRef(gameId).collection('chat').doc(), {
        system: true,
        senderUid: null,
        senderName: 'Game',
        text: event.text,
        createdAt: FieldValue.serverTimestamp(),
        seq: state.version * 100 + i,
      });
    }
  });

  // 5) Mirror trade offers into games/{gameId}/trades.
  const prevTrades = new Map<string, TradeOffer>((prev?.trades ?? []).map((t) => [t.id, t]));
  for (const t of state.trades) {
    tx.set(gameRef(gameId).collection('trades').doc(t.id), {
      ...t,
      updatedAt: FieldValue.serverTimestamp(),
    });
    prevTrades.delete(t.id);
  }
  // Trades that left the state (resolved or cleared at end of turn).
  for (const [id, t] of prevTrades) {
    tx.set(gameRef(gameId).collection('trades').doc(id), {
      ...t,
      status: t.status === 'open' ? 'cancelled' : t.status,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }
}

/**
 * The transaction wrapper every game action goes through:
 * load -> map uid to seat -> run the engine reducer -> publish projections.
 */
async function runAction(
  gameId: string,
  uid: string,
  makeAction: (state: GameState, playerIndex: number) => Action,
): Promise<{ version: number }> {
  try {
    return await db.runTransaction(async (tx) => {
      const { state, memberUids, hostUid } = await loadState(tx, gameId);
      const playerIndex = state.players.findIndex((p) => p.uid === uid);
      if (playerIndex === -1) {
        throw new HttpsError('permission-denied', 'You are not a player in this game.');
      }
      const action = makeAction(state, playerIndex);
      const { state: next, events } = applyAction(state, action, { rng: cryptoRng });
      writeGame(tx, gameId, state, next, events, { memberUids, hostUid });
      return { version: next.version };
    });
  } catch (err) {
    if (err instanceof EngineError) {
      throw new HttpsError('failed-precondition', err.message, { code: err.code });
    }
    throw err;
  }
}

// =============================================================================
// Lobby lifecycle
// =============================================================================

export const createGame = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const name = requireName(request.data?.name);
  const data = request.data ?? {};
  const settings = defaultSettings();
  if (typeof data.desertMercyRobber === 'boolean') {
    settings.houseRules.desertMercyRobber = data.desertMercyRobber;
  }

  // Upsert a lightweight profile.
  await db.collection('users').doc(uid).set({
    name, lastSeenAt: FieldValue.serverTimestamp(),
  }, { merge: true });

  // Find an unused join code (the code IS the game id).
  for (let attempt = 0; attempt < 8; attempt++) {
    const gameId = newGameCode();
    const created = await db.runTransaction(async (tx) => {
      const snap = await tx.get(gameRef(gameId));
      if (snap.exists) return false;
      const lobby: LobbyDoc = {
        phase: 'lobby',
        hostUid: uid,
        memberUids: [uid],
        lobbyPlayers: [{ uid, name }],
        settings,
        createdAt: FieldValue.serverTimestamp(),
      };
      tx.set(gameRef(gameId), lobby);
      return true;
    });
    if (created) return { gameId };
  }
  throw new HttpsError('aborted', 'Could not allocate a game code. Try again.');
});

export const joinGame = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const name = requireName(request.data?.name);

  await db.collection('users').doc(uid).set({
    name, lastSeenAt: FieldValue.serverTimestamp(),
  }, { merge: true });

  try {
    await db.runTransaction(async (tx) => {
    const snap = await tx.get(gameRef(gameId));
    if (!snap.exists) throw new HttpsError('not-found', 'No game with that code.');
    const game = snap.data() as {
      phase?: string;
      hostUid?: string;
      memberUids?: string[];
      lobbyPlayers?: { uid: string; name: string }[];
    };
    const memberUids = game.memberUids ?? [];
    if (memberUids.includes(uid)) return; // same-browser rejoin is idempotent

    if (game.phase === 'lobby') {
      const lobbyPlayers = game.lobbyPlayers ?? [];
      const existing = lobbyPlayers.find(
        (p) => normalizePlayerName(p.name) === normalizePlayerName(name),
      );
      if (existing) {
        const nextPlayers = lobbyPlayers.map((p) =>
          p.uid === existing.uid ? { uid, name: p.name } : p,
        );
        tx.update(gameRef(gameId), {
          hostUid: game.hostUid === existing.uid ? uid : game.hostUid,
          memberUids: [...memberUids.filter((x) => x !== existing.uid), uid],
          lobbyPlayers: nextPlayers,
          updatedAt: FieldValue.serverTimestamp(),
        });
        return;
      }
      if (memberUids.length >= MAX_PLAYERS) {
        throw new HttpsError('failed-precondition', 'That game is full.');
      }
      tx.update(gameRef(gameId), {
        memberUids: FieldValue.arrayUnion(uid),
        lobbyPlayers: FieldValue.arrayUnion({ uid, name }),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    const stateSnap = await tx.get(stateRef(gameId));
    if (!stateSnap.exists) {
      throw new HttpsError('failed-precondition', 'That game is not joinable right now.');
    }
    const state = JSON.parse((stateSnap.data() as { json: string }).json) as GameState;
    const prev = JSON.parse(JSON.stringify(state)) as GameState;
    const { oldUid, playerIndex } = claimSeatByName(state, name, uid);
    state.version += 1;
    const nextMembers = [...memberUids.filter((x) => x !== oldUid && x !== uid), uid];
    const hostUid = game.hostUid === oldUid ? uid : (game.hostUid ?? '');
    const events: GameEvent[] = [{
      type: 'reconnect',
      player: playerIndex,
      text: `${state.players[playerIndex].name} rejoined the game.`,
    }];
    writeGame(tx, gameId, prev, state, events, { memberUids: nextMembers, hostUid });
    if (oldUid !== uid) {
      tx.delete(gameRef(gameId).collection('players').doc(oldUid));
      tx.set(db.collection('users').doc(oldUid), {
        replacedByUid: uid,
        replacedInGameId: gameId,
        replacedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    });
  } catch (err) {
    if (err instanceof EngineError) {
      throw new HttpsError('failed-precondition', err.message, { code: err.code });
    }
    throw err;
  }
  return { gameId };
});

export const startGame = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();

  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(gameRef(gameId));
      if (!snap.exists) throw new HttpsError('not-found', 'Game not found.');
      const game = snap.data() as unknown as LobbyDoc;
      if (game.phase !== 'lobby') {
        throw new HttpsError('failed-precondition', 'The game already started.');
      }
      if (game.hostUid !== uid) {
        throw new HttpsError('permission-denied', 'Only the host can start the game.');
      }
      if (game.lobbyPlayers.length < MIN_PLAYERS || game.lobbyPlayers.length > MAX_PLAYERS) {
        throw new HttpsError(
          'failed-precondition',
          `The game needs ${MIN_PLAYERS}-${MAX_PLAYERS} players (currently ${game.lobbyPlayers.length}).`,
        );
      }
      // Board layout, seating order, and dev deck are all shuffled with crypto RNG.
      const state = createInitialGameState(game.lobbyPlayers, game.settings, cryptoRng);
      const events: GameEvent[] = [{
        type: 'start',
        text: `The game begins! ${state.players[0].name} places the first settlement.`,
        player: 0,
      }];
      writeGame(tx, gameId, null, state, events, {
        memberUids: game.memberUids, hostUid: game.hostUid,
      });
      return { ok: true };
    });
  } catch (err) {
    if (err instanceof EngineError) {
      throw new HttpsError('failed-precondition', err.message, { code: err.code });
    }
    throw err;
  }
});

// =============================================================================
// In-game actions (one callable per spec entry)
// =============================================================================

export const rollDice = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  // The dice are rolled HERE, on the server. The client sends nothing but intent.
  const d1 = rollDie();
  const d2 = rollDie();
  return runAction(gameId, uid, (_state, player) => ({ type: 'rollDice', player, d1, d2 }));
});

export const placeInitialSettlement = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const vertexId = requireString(request.data?.vertexId, 'vertexId', 32);
  return runAction(gameId, uid, (_s, player) => ({ type: 'placeInitialSettlement', player, vertexId }));
});

export const placeInitialRoad = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const edgeId = requireString(request.data?.edgeId, 'edgeId', 64);
  return runAction(gameId, uid, (_s, player) => ({ type: 'placeInitialRoad', player, edgeId }));
});

export const buildRoad = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const edgeId = requireString(request.data?.edgeId, 'edgeId', 64);
  return runAction(gameId, uid, (_s, player) => ({ type: 'buildRoad', player, edgeId }));
});

export const buildSettlement = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const vertexId = requireString(request.data?.vertexId, 'vertexId', 32);
  return runAction(gameId, uid, (_s, player) => ({ type: 'buildSettlement', player, vertexId }));
});

export const buildCity = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const vertexId = requireString(request.data?.vertexId, 'vertexId', 32);
  return runAction(gameId, uid, (_s, player) => ({ type: 'buildCity', player, vertexId }));
});

export const buyDevelopmentCard = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  // The next card comes off a server-side shuffled deck — never chosen by a client.
  return runAction(gameId, uid, (_s, player) => ({ type: 'buyDevCard', player }));
});

const DEV_PLAYABLE = ['knight', 'roadBuilding', 'yearOfPlenty', 'monopoly'] as const;

export const playDevelopmentCard = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const card = requireString(request.data?.card, 'card', 24) as (typeof DEV_PLAYABLE)[number];
  if (!DEV_PLAYABLE.includes(card)) {
    throw new HttpsError('invalid-argument', 'That card cannot be played.');
  }
  const raw = request.data?.payload ?? {};
  const payload: { edges?: string[]; resources?: Resource[]; resource?: Resource } = {};
  if (card === 'roadBuilding') {
    const edges = Array.isArray(raw.edges) ? raw.edges : [];
    if (edges.length > 2 || edges.some((e: unknown) => typeof e !== 'string')) {
      throw new HttpsError('invalid-argument', 'Road Building takes up to 2 edge ids.');
    }
    payload.edges = edges as string[];
  }
  if (card === 'yearOfPlenty') {
    const resources = Array.isArray(raw.resources) ? raw.resources : [];
    if (resources.length !== 2) {
      throw new HttpsError('invalid-argument', 'Year of Plenty takes exactly 2 resources.');
    }
    payload.resources = resources.map((r: unknown) => sanitizeResource(r, 'resources'));
  }
  if (card === 'monopoly') {
    payload.resource = sanitizeResource(raw.resource, 'resource');
  }
  return runAction(gameId, uid, (_s, player) => ({ type: 'playDevCard', player, card, payload }));
});

/**
 * Robber resolution after a 7 or a Knight.
 *   mode 'normal'      -> { hexId, victimUid? }   (Option A)
 *   mode 'desertMercy' -> { resource? }           (Option B, house rule)
 * The engine validates the house rule is enabled, that no steal happens during
 * mercy, that the robber ends on the desert, and that the bank has the card.
 */
export const moveRobber = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const mode = request.data?.mode === 'desertMercy' ? 'desertMercy' : 'normal';

  if (mode === 'desertMercy') {
    const resource = request.data?.resource === null
      ? null
      : sanitizeResource(request.data?.resource, 'resource');
    return runAction(gameId, uid, (_s, player) => ({ type: 'desertMercy', player, resource }));
  }

  const hexId = requireString(request.data?.hexId, 'hexId', 24);
  const victimUid = request.data?.victimUid;
  return runAction(gameId, uid, (state, player) => {
    let victim: number | null = null;
    if (victimUid !== undefined && victimUid !== null) {
      victim = state.players.findIndex((p) => p.uid === victimUid);
      if (victim === -1) throw new HttpsError('invalid-argument', 'Unknown victim.');
    }
    return { type: 'moveRobber', player, hexId, victim };
  });
});

export const discardForSeven = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const resources = sanitizeResourceCounts(request.data?.resources, 'resources');
  return runAction(gameId, uid, (_s, player) => ({ type: 'discard', player, resources }));
});

export const proposeTrade = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const give = sanitizeResourceCounts(request.data?.give, 'give');
  const get = sanitizeResourceCounts(request.data?.get, 'get');
  const toUid = request.data?.toUid; // optional: target one player instead of everyone
  const tradeId = crypto.randomUUID();
  return runAction(gameId, uid, (state, player) => {
    let to: number | null = null;
    if (toUid !== undefined && toUid !== null) {
      to = state.players.findIndex((p) => p.uid === toUid);
      if (to === -1) throw new HttpsError('invalid-argument', 'Unknown trade target.');
    }
    return { type: 'proposeTrade', player, give, get, tradeId, to };
  });
});

export const acceptTrade = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const tradeId = requireString(request.data?.tradeId, 'tradeId', 64);
  return runAction(gameId, uid, (_s, player) => ({ type: 'acceptTrade', player, tradeId }));
});

export const rejectTrade = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const tradeId = requireString(request.data?.tradeId, 'tradeId', 64);
  return runAction(gameId, uid, (_s, player) => ({ type: 'rejectTrade', player, tradeId }));
});

export const cancelTrade = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const tradeId = requireString(request.data?.tradeId, 'tradeId', 64);
  return runAction(gameId, uid, (_s, player) => ({ type: 'cancelTrade', player, tradeId }));
});

export const maritimeTrade = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const give = sanitizeResource(request.data?.give, 'give');
  const get = sanitizeResource(request.data?.get, 'get');
  const giveCount = request.data?.giveCount;
  if (typeof giveCount !== 'number' || !Number.isInteger(giveCount) || giveCount < 2 || giveCount > 4) {
    throw new HttpsError('invalid-argument', 'giveCount must be 2, 3, or 4.');
  }
  return runAction(gameId, uid, (_s, player) => ({ type: 'maritimeTrade', player, give, giveCount, get }));
});

export const endTurn = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  return runAction(gameId, uid, (_s, player) => ({ type: 'endTurn', player }));
});

/**
 * Recovery: if the phase is stuck on 'discard' although nobody owes cards
 * (e.g. an obligation orphaned by a seat replacement), any seated player can
 * push the game into robber resolution. The engine validates everything.
 */
export const advanceAfterDiscards = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  return runAction(gameId, uid, (_s, player) => ({ type: 'advanceAfterDiscards', player }));
});

// =============================================================================
// Presence + housekeeping
// =============================================================================

/** Lightweight presence ping (client calls it on connect / visibility change). */
export const heartbeat = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request);
  const gameId = requireString(request.data?.gameId, 'gameId', 12).toUpperCase();
  const snap = await gameRef(gameId).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Game not found.');
  const memberUids = (snap.data() as { memberUids?: string[] }).memberUids ?? [];
  if (!memberUids.includes(uid)) {
    throw new HttpsError('permission-denied', 'You are not in this game.');
  }
  await gameRef(gameId).collection('players').doc(uid).set({
    lastSeenAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { ok: true };
});

/** Sanity guard mirrored from the security rules (rules enforce it too). */
export const _chatLimits = { MAX_CHAT_LENGTH };
