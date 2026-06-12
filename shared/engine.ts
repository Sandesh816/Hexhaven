// The authoritative reducer. Every game mutation flows through applyAction,
// which validates the action against the current state, mutates a working
// copy, and returns the new state plus a list of human-readable events.
// Cloud Functions run this inside a Firestore transaction; tests run it
// directly with a seeded RNG.

import { buildBoardGraph } from './board';
import {
  COSTS, RESOURCES, TERRAIN_RESOURCE, totalResources,
} from './constants';
import { applyDesertMercyRobberAction, applyNormalRobberAction } from './robber';
import {
  canAfford, canBuildRoadAt, canBuildSettlementAt, checkWin, grantFromBank,
  maritimeRate, pay, produceForRoll, setupRoadEdges, updateLargestArmy,
  updateLongestRoad, vertexOpenForSettlement,
} from './rules';
import {
  EngineError,
  type Action, type ApplyResult, type EngineContext, type GameEvent,
  type GameState, type Resource, type ResourceCounts, type TradeOffer,
} from './types';

const g = () => buildBoardGraph();

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

function requireCurrent(state: GameState, player: number, phases: GameState['phase'][]): void {
  if (player < 0 || player >= state.players.length) {
    throw new EngineError('not-in-game', 'You are not in this game.');
  }
  if (!phases.includes(state.phase)) {
    throw new EngineError('wrong-phase', `You cannot do that during the ${state.phase} phase.`);
  }
  if (state.currentPlayer !== player) {
    throw new EngineError('not-your-turn', 'It is not your turn.');
  }
}

export function applyAction(prev: GameState, action: Action, ctx: EngineContext): ApplyResult {
  if (prev.phase === 'finished') {
    throw new EngineError('game-over', 'The game is finished.');
  }
  const state = clone(prev);
  const events: GameEvent[] = [];
  const name = (i: number) => state.players[i]?.name ?? 'Player';

  switch (action.type) {
    // ----------------------------------------------------------- setup phase
    case 'placeInitialSettlement': {
      requireCurrent(state, action.player, ['setupSettlement1', 'setupSettlement2']);
      if (!vertexOpenForSettlement(state, action.vertexId)) {
        throw new EngineError('invalid-vertex', 'You cannot settle there (distance rule).');
      }
      state.buildings[action.vertexId] = { player: action.player, type: 'settlement' };
      state.players[action.player].settlementsLeft -= 1;
      state.setupLastSettlement = action.vertexId;
      events.push({
        type: 'build', player: action.player,
        text: `${name(action.player)} placed a settlement.`,
        data: { kind: 'settlement', vertexId: action.vertexId },
      });
      // Second settlement: collect starting resources from adjacent tiles.
      if (state.phase === 'setupSettlement2') {
        for (const hexId of g().vertexHexes[action.vertexId]) {
          const hex = state.hexes.find((h) => h.id === hexId)!;
          const res = TERRAIN_RESOURCE[hex.terrain];
          if (res) {
            grantFromBank(state, action.player, res, 1);
            events.push({
              type: 'produce', player: action.player,
              text: `${name(action.player)} receives 1 ${res} (starting resources).`,
              data: { resource: res, amount: 1 },
            });
          }
        }
        state.phase = 'setupRoad2';
      } else {
        state.phase = 'setupRoad1';
      }
      break;
    }

    case 'placeInitialRoad': {
      requireCurrent(state, action.player, ['setupRoad1', 'setupRoad2']);
      if (!setupRoadEdges(state).includes(action.edgeId)) {
        throw new EngineError('invalid-edge', 'The road must connect to the settlement you just placed.');
      }
      state.roads[action.edgeId] = action.player;
      state.players[action.player].roadsLeft -= 1;
      events.push({
        type: 'build', player: action.player,
        text: `${name(action.player)} placed a road.`,
        data: { kind: 'road', edgeId: action.edgeId },
      });
      state.setupLastSettlement = null;
      const last = state.players.length - 1;
      if (state.phase === 'setupRoad1') {
        if (action.player === last) {
          state.phase = 'setupSettlement2'; // same player starts the reverse pass
        } else {
          state.currentPlayer += 1;
          state.phase = 'setupSettlement1';
        }
      } else {
        if (action.player === 0) {
          state.phase = 'roll';
          state.turnNumber = 1;
          events.push({ type: 'phase', text: `Setup complete. ${name(0)} rolls first.` });
        } else {
          state.currentPlayer -= 1;
          state.phase = 'setupSettlement2';
        }
      }
      updateLongestRoad(state);
      break;
    }

    // ------------------------------------------------------------------ dice
    case 'rollDice': {
      requireCurrent(state, action.player, ['roll']);
      const { d1, d2 } = action;
      if (![1, 2, 3, 4, 5, 6].includes(d1) || ![1, 2, 3, 4, 5, 6].includes(d2)) {
        throw new EngineError('invalid-dice', 'Dice must be 1-6.'); // server bug guard
      }
      const total = d1 + d2;
      state.dice = { d1, d2, total };
      events.push({
        type: 'roll', player: action.player,
        text: `${name(action.player)} rolled ${d1} + ${d2} = ${total}.`,
        data: { d1, d2, total },
      });
      if (total === 7) {
        state.pendingDiscards = {};
        for (const p of state.players) {
          const n = totalResources(p.resources);
          if (n > 7) state.pendingDiscards[p.uid] = Math.floor(n / 2);
        }
        if (Object.keys(state.pendingDiscards).length > 0) {
          state.phase = 'discard';
          events.push({ type: 'phase', text: 'A 7! Players with more than 7 cards must discard half.' });
        } else {
          state.phase = 'robberMove';
          state.robber = {
            via: 'seven', returnPhase: 'main',
            mercyAvailable: state.settings.houseRules.desertMercyRobber,
          };
        }
      } else {
        events.push(...produceForRoll(state, total));
        state.phase = 'main';
      }
      break;
    }

    case 'discard': {
      const idx = action.player;
      if (state.phase !== 'discard') throw new EngineError('wrong-phase', 'No discard is pending.');
      const p = state.players[idx];
      if (!p) throw new EngineError('not-in-game', 'You are not in this game.');
      const owed = state.pendingDiscards[p.uid];
      if (!owed) throw new EngineError('no-discard', 'You do not need to discard.');
      const giving = action.resources;
      const sum = totalResources(giving);
      if (sum !== owed) throw new EngineError('discard-count', `You must discard exactly ${owed} cards.`);
      if (!canAfford(p.resources, giving)) {
        throw new EngineError('insufficient', 'You do not have those cards.');
      }
      pay(state, idx, giving);
      delete state.pendingDiscards[p.uid];
      events.push({
        type: 'discard', player: idx,
        text: `${name(idx)} discarded ${owed} cards.`,
        data: { count: owed },
      });
      // Drop obligations for uids that no longer hold a seat so the phase
      // cannot dead-lock on a player who was replaced mid-discard.
      const seatedUids = new Set(state.players.map((pl) => pl.uid));
      for (const pendingUid of Object.keys(state.pendingDiscards)) {
        if (!seatedUids.has(pendingUid)) delete state.pendingDiscards[pendingUid];
      }
      if (Object.keys(state.pendingDiscards).length === 0) {
        state.phase = 'robberMove';
        state.robber = {
          via: 'seven', returnPhase: 'main',
          mercyAvailable: state.settings.houseRules.desertMercyRobber,
        };
        events.push({ type: 'phase', text: `${name(state.currentPlayer)} moves the robber.` });
      }
      break;
    }

    case 'advanceAfterDiscards': {
      // Safety valve: if the state says everyone has discarded (or owing seats
      // no longer exist) but the phase is still 'discard', any seated player
      // may push the game forward instead of being stuck.
      if (!state.players[action.player]) {
        throw new EngineError('not-in-game', 'You are not in this game.');
      }
      if (state.phase !== 'discard') {
        throw new EngineError('wrong-phase', 'No discard phase is active.');
      }
      const seated = new Set(state.players.map((p) => p.uid));
      for (const uid of Object.keys(state.pendingDiscards)) {
        if (!seated.has(uid)) delete state.pendingDiscards[uid]; // orphaned obligation
      }
      if (Object.keys(state.pendingDiscards).length > 0) {
        throw new EngineError('discards-pending', 'Some players still need to discard.');
      }
      state.phase = 'robberMove';
      state.robber = {
        via: 'seven', returnPhase: 'main',
        mercyAvailable: state.settings.houseRules.desertMercyRobber,
      };
      events.push({
        type: 'phase',
        text: `Discards complete. ${name(state.currentPlayer)} moves the robber.`,
      });
      break;
    }

    // ---------------------------------------------------------------- robber
    case 'moveRobber': {
      const uid = state.players[action.player]?.uid;
      if (!uid) throw new EngineError('not-in-game', 'You are not in this game.');
      const victimUid = action.victim === null ? undefined : state.players[action.victim]?.uid;
      events.push(...applyNormalRobberAction(state, uid, action.hexId, victimUid, ctx.rng));
      break;
    }

    case 'desertMercy': {
      const uid = state.players[action.player]?.uid;
      if (!uid) throw new EngineError('not-in-game', 'You are not in this game.');
      events.push(...applyDesertMercyRobberAction(state, uid, action.resource));
      break;
    }

    // -------------------------------------------------------------- building
    case 'buildRoad': {
      requireCurrent(state, action.player, ['main']);
      const p = state.players[action.player];
      if (p.roadsLeft <= 0) throw new EngineError('no-pieces', 'You have no road pieces left.');
      if (!canAfford(p.resources, COSTS.road)) throw new EngineError('insufficient', 'A road costs 1 lumber + 1 brick.');
      if (!canBuildRoadAt(state, action.player, action.edgeId)) {
        throw new EngineError('invalid-edge', 'A road must connect to your roads or buildings.');
      }
      pay(state, action.player, COSTS.road);
      state.roads[action.edgeId] = action.player;
      p.roadsLeft -= 1;
      events.push({
        type: 'build', player: action.player,
        text: `${name(action.player)} built a road.`,
        data: { kind: 'road', edgeId: action.edgeId },
      });
      events.push(...updateLongestRoad(state));
      break;
    }

    case 'buildSettlement': {
      requireCurrent(state, action.player, ['main']);
      const p = state.players[action.player];
      if (p.settlementsLeft <= 0) throw new EngineError('no-pieces', 'You have no settlement pieces left.');
      if (!canAfford(p.resources, COSTS.settlement)) {
        throw new EngineError('insufficient', 'A settlement costs 1 lumber + 1 brick + 1 wool + 1 grain.');
      }
      if (!canBuildSettlementAt(state, action.player, action.vertexId)) {
        throw new EngineError('invalid-vertex', 'Settlements need an open spot on your road network (distance rule applies).');
      }
      pay(state, action.player, COSTS.settlement);
      state.buildings[action.vertexId] = { player: action.player, type: 'settlement' };
      p.settlementsLeft -= 1;
      events.push({
        type: 'build', player: action.player,
        text: `${name(action.player)} built a settlement.`,
        data: { kind: 'settlement', vertexId: action.vertexId },
      });
      events.push(...updateLongestRoad(state)); // a settlement can break an opponent's road
      break;
    }

    case 'buildCity': {
      requireCurrent(state, action.player, ['main']);
      const p = state.players[action.player];
      if (p.citiesLeft <= 0) throw new EngineError('no-pieces', 'You have no city pieces left.');
      if (!canAfford(p.resources, COSTS.city)) throw new EngineError('insufficient', 'A city costs 2 grain + 3 ore.');
      const b = state.buildings[action.vertexId];
      if (!b || b.player !== action.player || b.type !== 'settlement') {
        throw new EngineError('invalid-vertex', 'You can only upgrade one of your own settlements.');
      }
      pay(state, action.player, COSTS.city);
      state.buildings[action.vertexId] = { player: action.player, type: 'city' };
      p.citiesLeft -= 1;
      p.settlementsLeft += 1; // the settlement piece returns to the player
      events.push({
        type: 'build', player: action.player,
        text: `${name(action.player)} upgraded a settlement to a city.`,
        data: { kind: 'city', vertexId: action.vertexId },
      });
      break;
    }

    // ----------------------------------------------------- development cards
    case 'buyDevCard': {
      requireCurrent(state, action.player, ['main']);
      const p = state.players[action.player];
      if (state.devDeck.length === 0) throw new EngineError('deck-empty', 'The development deck is empty.');
      if (!canAfford(p.resources, COSTS.devCard)) {
        throw new EngineError('insufficient', 'A development card costs 1 wool + 1 grain + 1 ore.');
      }
      pay(state, action.player, COSTS.devCard);
      const card = state.devDeck.shift()!; // deck was shuffled server-side at game start
      p.devCards[card] += 1;
      p.devBoughtThisTurn[card] += 1;
      events.push({
        type: 'buyDev', player: action.player,
        text: `${name(action.player)} bought a development card.`,
        data: { card }, // revealed only to the buyer by the projection layer
      });
      events.push(...checkWin(state)); // a hidden VP card can win on your turn
      break;
    }

    case 'playDevCard': {
      // Standard rule: one non-VP dev card at any point during your own turn,
      // including before the dice roll.
      requireCurrent(state, action.player, ['roll', 'main']);
      const playedFromPhase: 'roll' | 'main' = state.phase === 'roll' ? 'roll' : 'main';
      const p = state.players[action.player];
      const card = action.card;
      if (p.playedDevThisTurn) {
        throw new EngineError('dev-limit', 'You may play only one development card per turn.');
      }
      if (p.devCards[card] - p.devBoughtThisTurn[card] <= 0) {
        throw new EngineError('dev-unavailable', 'You cannot play a card you bought this turn.');
      }
      p.devCards[card] -= 1;
      p.playedDevThisTurn = true;

      if (card === 'knight') {
        p.playedKnights += 1;
        events.push({
          type: 'playDev', player: action.player,
          text: `${name(action.player)} played a Knight.`,
          data: { card },
        });
        events.push(...updateLargestArmy(state, action.player));
        events.push(...checkWin(state)); // Largest Army can win immediately
        if (state.phase !== 'finished') {
          state.phase = 'robberMove';
          state.robber = {
            via: 'knight', returnPhase: playedFromPhase,
            mercyAvailable: state.settings.houseRules.desertMercyRobber,
          };
        }
      } else if (card === 'roadBuilding') {
        const edges = action.payload?.edges ?? [];
        const maxRoads = Math.min(2, p.roadsLeft);
        if (edges.length > maxRoads) throw new EngineError('invalid-edges', 'Road Building places at most two roads.');
        if (edges.length < maxRoads) {
          // Allow fewer only when no further legal placement exists.
          const tmp = clone(state);
          for (const e of edges) {
            if (!canBuildRoadAt(tmp, action.player, e)) throw new EngineError('invalid-edge', 'Illegal road placement.');
            tmp.roads[e] = action.player;
          }
          const anyLeft = Object.keys(g().edgeVertices).some((e) => canBuildRoadAt(tmp, action.player, e));
          if (anyLeft) throw new EngineError('invalid-edges', `You can place ${maxRoads} roads.`);
        }
        for (const e of edges) {
          if (!canBuildRoadAt(state, action.player, e)) throw new EngineError('invalid-edge', 'Illegal road placement.');
          state.roads[e] = action.player;
          p.roadsLeft -= 1;
        }
        events.push({
          type: 'playDev', player: action.player,
          text: `${name(action.player)} played Road Building (${edges.length} roads).`,
          data: { card, edges },
        });
        events.push(...updateLongestRoad(state));
        events.push(...checkWin(state));
      } else if (card === 'yearOfPlenty') {
        const picks = action.payload?.resources ?? [];
        if (picks.length !== 2) throw new EngineError('invalid-picks', 'Year of Plenty takes exactly two resources.');
        const need: Partial<Record<Resource, number>> = {};
        for (const r of picks) {
          if (!RESOURCES.includes(r)) throw new EngineError('invalid-resource', 'Unknown resource.');
          need[r] = (need[r] ?? 0) + 1;
        }
        for (const [r, n] of Object.entries(need) as [Resource, number][]) {
          if (state.bank[r] < n) throw new EngineError('bank-empty', `The bank has no ${r}.`);
        }
        for (const r of picks) grantFromBank(state, action.player, r, 1);
        events.push({
          type: 'playDev', player: action.player,
          text: `${name(action.player)} played Year of Plenty and took ${picks.join(' + ')}.`,
          data: { card, resources: picks },
        });
      } else if (card === 'monopoly') {
        const res = action.payload?.resource;
        if (!res || !RESOURCES.includes(res)) throw new EngineError('invalid-resource', 'Choose a resource to monopolize.');
        let taken = 0;
        state.players.forEach((opp, i) => {
          if (i === action.player) return;
          taken += opp.resources[res];
          state.players[action.player].resources[res] += opp.resources[res];
          opp.resources[res] = 0;
        });
        events.push({
          type: 'playDev', player: action.player,
          text: `${name(action.player)} played Monopoly on ${res} and collected ${taken} cards.`,
          data: { card, resource: res, taken },
        });
      } else {
        throw new EngineError('invalid-card', 'Victory point cards are never played.');
      }
      break;
    }

    // --------------------------------------------------------------- trading
    case 'proposeTrade': {
      requireCurrent(state, action.player, ['main']);
      const p = state.players[action.player];
      if (totalResources(action.give) === 0 || totalResources(action.get) === 0) {
        throw new EngineError('invalid-trade', 'A trade must offer and request at least one card.');
      }
      if (!canAfford(p.resources, action.give)) {
        throw new EngineError('insufficient', 'You do not have the cards you are offering.');
      }
      if (state.trades.filter((t) => t.status === 'open').length >= 3) {
        throw new EngineError('trade-limit', 'You already have three open offers.');
      }
      let to: number | null = null;
      if (action.to !== undefined && action.to !== null) {
        if (action.to === action.player) {
          throw new EngineError('invalid-trade', 'You cannot trade with yourself.');
        }
        if (!state.players[action.to]) {
          throw new EngineError('invalid-trade', 'Unknown trade target.');
        }
        to = action.to;
      }
      const offer: TradeOffer = {
        id: action.tradeId, from: action.player, to,
        give: action.give, get: action.get,
        rejectedBy: [], status: 'open',
      };
      state.trades.push(offer);
      events.push({
        type: 'tradeOffer', player: action.player,
        text: to === null
          ? `${name(action.player)} offered a trade.`
          : `${name(action.player)} offered a trade to ${name(to)}.`,
        data: { tradeId: offer.id, give: offer.give, get: offer.get, to },
      });
      break;
    }

    case 'acceptTrade': {
      const t = state.trades.find((x) => x.id === action.tradeId);
      if (!t || t.status !== 'open') throw new EngineError('trade-gone', 'That offer is no longer open.');
      if (state.phase !== 'main') throw new EngineError('wrong-phase', 'Trading is only allowed in the main phase.');
      if (action.player === t.from) throw new EngineError('invalid-trade', 'You cannot accept your own offer.');
      if (t.to !== undefined && t.to !== null && t.to !== action.player) {
        throw new EngineError('not-target', 'That offer was made to another player.');
      }
      const accepter = state.players[action.player];
      const proposer = state.players[t.from];
      if (!accepter) throw new EngineError('not-in-game', 'You are not in this game.');
      if (!canAfford(accepter.resources, t.get)) {
        throw new EngineError('insufficient', 'You do not have the requested cards.');
      }
      if (!canAfford(proposer.resources, t.give)) {
        t.status = 'cancelled';
        throw new EngineError('trade-stale', 'The proposer no longer has those cards.');
      }
      for (const r of RESOURCES) {
        proposer.resources[r] = proposer.resources[r] - t.give[r] + t.get[r];
        accepter.resources[r] = accepter.resources[r] + t.give[r] - t.get[r];
      }
      t.status = 'accepted';
      t.acceptedBy = action.player;
      events.push({
        type: 'tradeDone', player: t.from,
        text: `${name(t.from)} traded with ${name(action.player)}.`,
        data: { tradeId: t.id, with: action.player },
      });
      break;
    }

    case 'rejectTrade': {
      const t = state.trades.find((x) => x.id === action.tradeId);
      if (!t || t.status !== 'open') throw new EngineError('trade-gone', 'That offer is no longer open.');
      if (action.player === t.from) throw new EngineError('invalid-trade', 'Use cancel to withdraw your own offer.');
      if (t.to !== undefined && t.to !== null && t.to !== action.player) {
        throw new EngineError('not-target', 'That offer was made to another player.');
      }
      if (!t.rejectedBy.includes(action.player)) t.rejectedBy.push(action.player);
      const needed = t.to !== undefined && t.to !== null ? 1 : state.players.length - 1;
      if (t.rejectedBy.length >= needed) t.status = 'rejected';
      events.push({
        type: 'tradeReject', player: action.player,
        text: `${name(action.player)} declined the trade.`,
        data: { tradeId: t.id },
      });
      break;
    }

    case 'cancelTrade': {
      const t = state.trades.find((x) => x.id === action.tradeId);
      if (!t || t.status !== 'open') throw new EngineError('trade-gone', 'That offer is no longer open.');
      if (action.player !== t.from) throw new EngineError('invalid-trade', 'Only the proposer can cancel.');
      t.status = 'cancelled';
      events.push({ type: 'tradeCancel', player: action.player, text: `${name(action.player)} withdrew a trade offer.` });
      break;
    }

    case 'maritimeTrade': {
      requireCurrent(state, action.player, ['main']);
      const p = state.players[action.player];
      if (action.give === action.get) throw new EngineError('invalid-trade', 'Choose two different resources.');
      const rate = maritimeRate(state, action.player, action.give);
      if (action.giveCount !== rate) {
        throw new EngineError('invalid-rate', `Your rate for ${action.give} is ${rate}:1.`);
      }
      if (p.resources[action.give] < rate) {
        throw new EngineError('insufficient', `You need ${rate} ${action.give}.`);
      }
      if (state.bank[action.get] < 1) throw new EngineError('bank-empty', `The bank has no ${action.get}.`);
      p.resources[action.give] -= rate;
      state.bank[action.give] += rate;
      grantFromBank(state, action.player, action.get, 1);
      events.push({
        type: 'maritime', player: action.player,
        text: `${name(action.player)} traded ${rate} ${action.give} for 1 ${action.get} (${rate}:1).`,
        data: { give: action.give, giveCount: rate, get: action.get },
      });
      break;
    }

    // ------------------------------------------------------------------ turn
    case 'endTurn': {
      requireCurrent(state, action.player, ['main']);
      events.push(...checkWin(state));
      if (state.phase === 'finished') break;
      const p = state.players[action.player];
      p.playedDevThisTurn = false;
      p.devBoughtThisTurn = { knight: 0, vp: 0, roadBuilding: 0, yearOfPlenty: 0, monopoly: 0 };
      state.trades = [];
      state.dice = null;
      state.currentPlayer = (state.currentPlayer + 1) % state.players.length;
      state.turnNumber += 1;
      state.phase = 'roll';
      events.push({
        type: 'turn', player: state.currentPlayer,
        text: `It is ${name(state.currentPlayer)}'s turn.`,
      });
      break;
    }

    default: {
      const never: never = action;
      throw new EngineError('unknown-action', `Unknown action ${(never as { type: string }).type}.`);
    }
  }

  // Win can occur on the current player's turn after VP-changing actions.
  if (state.phase !== 'finished' &&
      ['buildSettlement', 'buildCity', 'buildRoad', 'placeInitialRoad'].includes(action.type)) {
    events.push(...checkWin(state));
  }

  state.version = prev.version + 1;
  return { state, events };
}