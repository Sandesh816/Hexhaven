import { describe, expect, it } from 'vitest';
import {
  TERRAIN_RESOURCE, buildBoardGraph, produceForRoll, stealCandidates, totalResources,
} from '../shared';
import { apply, completeSetup, giveResources, newGame, roll, toMainPhase } from './helpers';

const g = buildBoardGraph();

/** Find a (hex, vertex) pair where a given player has a building. */
function buildingOnHex(s: ReturnType<typeof newGame>, player?: number) {
  for (const hex of s.hexes) {
    if (hex.token === null) continue;
    for (const v of g.hexVertices[hex.id]) {
      const b = s.buildings[v];
      if (b && (player === undefined || b.player === player)) return { hex, vertexId: v, building: b };
    }
  }
  throw new Error('no building found on a numbered hex');
}

describe('resource production', () => {
  it('pays 1 per settlement and 2 per city on matching tokens', () => {
    const s = completeSetup(newGame());
    const { hex, vertexId, building } = buildingOnHex(s);
    const res = TERRAIN_RESOURCE[hex.terrain]!;
    const before = s.players[building.player].resources[res];

    const sCopy = JSON.parse(JSON.stringify(s));
    produceForRoll(sCopy, hex.token!);
    expect(sCopy.players[building.player].resources[res]).toBe(before + 1);

    const sCity = JSON.parse(JSON.stringify(s));
    sCity.buildings[vertexId] = { player: building.player, type: 'city' };
    produceForRoll(sCity, hex.token!);
    expect(sCity.players[building.player].resources[res]).toBe(before + 2);
  });

  it('a roll through the engine produces resources and moves to the main phase', () => {
    const s0 = completeSetup(newGame());
    const { hex } = buildingOnHex(s0);
    const d1 = Math.min(6, hex.token! - 1);
    const d2 = hex.token! - d1;
    const s = roll(s0, d1, d2);
    expect(s.phase).toBe('main');
    expect(s.dice).toEqual({ d1, d2, total: hex.token });
  });

  it('the robber blocks production on its tile', () => {
    const s = completeSetup(newGame());
    const { hex, building } = buildingOnHex(s);
    const res = TERRAIN_RESOURCE[hex.terrain]!;
    const blocked = JSON.parse(JSON.stringify(s));
    blocked.robberHex = hex.id;
    const before = blocked.players[building.player].resources[res];
    produceForRoll(blocked, hex.token!);
    // Production from THIS hex is blocked; the player may still earn the same
    // resource from a different hex with the same token, so compare against
    // an unblocked run minus this hex's contribution.
    const open = JSON.parse(JSON.stringify(s));
    produceForRoll(open, hex.token!);
    expect(blocked.players[building.player].resources[res]).toBeLessThanOrEqual(
      open.players[building.player].resources[res] - 1,
    );
    expect(blocked.players[building.player].resources[res]).toBeGreaterThanOrEqual(before);
  });
});

describe('rolling a 7', () => {
  it('forces players with more than 7 cards to discard half (rounded down)', () => {
    let s = completeSetup(newGame());
    s = giveResources(s, 0, { lumber: 9 });          // 9 -> discard 4
    s = giveResources(s, 1, { brick: 3, wool: 4 });  // 7 -> safe
    s = giveResources(s, 2, { ore: 8 });             // 8 -> discard 4
    s = roll(s, 3, 4);
    expect(s.phase).toBe('discard');
    expect(s.pendingDiscards[s.players[0].uid]).toBe(4);
    expect(s.pendingDiscards[s.players[1].uid]).toBe(undefined as unknown as number);
    expect(s.pendingDiscards[s.players[2].uid]).toBe(4);

    // Wrong count rejected.
    expect(() => apply(s, { type: 'discard', player: 0, resources: { lumber: 3, brick: 0, wool: 0, grain: 0, ore: 0 } })).toThrow();
    // Cards you do not own rejected.
    expect(() => apply(s, { type: 'discard', player: 0, resources: { lumber: 0, brick: 4, wool: 0, grain: 0, ore: 0 } })).toThrow();

    s = apply(s, { type: 'discard', player: 0, resources: { lumber: 4, brick: 0, wool: 0, grain: 0, ore: 0 } });
    expect(s.phase).toBe('discard'); // still waiting on player 2
    s = apply(s, { type: 'discard', player: 2, resources: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 4 } });
    expect(s.phase).toBe('robberMove');
    expect(s.robber?.via).toBe('seven');
    expect(totalResources(s.players[0].resources)).toBe(5);
  });

  it('skips straight to robberMove when nobody holds more than 7 cards', () => {
    const s = roll(completeSetup(newGame()), 1, 6);
    expect(s.phase).toBe('robberMove');
    expect(s.robber?.via).toBe('seven');
  });
});

describe('moving the robber (standard rules)', () => {
  it('moves the robber, requires a victim when one is eligible, and steals one random card', () => {
    let s = roll(completeSetup(newGame()), 1, 6);
    const mover = s.currentPlayer;
    // Find a hex adjacent to an opponent who has at least one card.
    let target: { hexId: string; victim: number } | null = null;
    for (const hex of s.hexes) {
      if (hex.id === s.robberHex) continue;
      const c = stealCandidates(s, mover, hex.id);
      if (c.length > 0) { target = { hexId: hex.id, victim: c[0] }; break; }
    }
    if (!target) {
      // Ensure an opponent has a card, then retry.
      const opp = (mover + 1) % s.players.length;
      s = giveResources(s, opp, { wool: 1 });
      for (const hex of s.hexes) {
        if (hex.id === s.robberHex) continue;
        const c = stealCandidates(s, mover, hex.id);
        if (c.length > 0) { target = { hexId: hex.id, victim: c[0] }; break; }
      }
    }
    const { hexId, victim } = target!;
    const victimBefore = totalResources(s.players[victim].resources);
    const moverBefore = totalResources(s.players[mover].resources);

    // Refusing to pick a victim when one exists is rejected.
    expect(() => apply(s, { type: 'moveRobber', player: mover, hexId, victim: null })).toThrow();
    // Cannot keep the robber in place under standard rules.
    expect(() => apply(s, { type: 'moveRobber', player: mover, hexId: s.robberHex, victim: null })).toThrow();

    const after = apply(s, { type: 'moveRobber', player: mover, hexId, victim });
    expect(after.robberHex).toBe(hexId);
    expect(after.phase).toBe('main');
    expect(totalResources(after.players[victim].resources)).toBe(victimBefore - 1);
    expect(totalResources(after.players[mover].resources)).toBe(moverBefore + 1);
  });

  it('standard robber behaviour is unchanged when the house rule is disabled', () => {
    const s = roll(completeSetup(newGame()), 1, 6);
    expect(s.settings.houseRules.desertMercyRobber).toBe(false);
    expect(s.robber?.mercyAvailable).toBe(false);
    expect(() => apply(s, { type: 'desertMercy', player: s.currentPlayer, resource: 'wool' })).toThrow();
  });
});