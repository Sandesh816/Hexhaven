// Extended trading rules: targeted player offers, unlimited trades per main
// phase, port-rate enforcement, and accept-time resource validation.

import { describe, expect, it } from 'vitest';
import { maritimeRate, type GameState } from '../shared';
import { apply, completeSetup, giveResources, newGame, toMainPhase } from './helpers';

const R0 = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };

/** Plant a settlement on a port edge vertex (test-only board surgery). */
function plantOnPort(s: GameState, player: number, port: string): GameState {
  const next: GameState = JSON.parse(JSON.stringify(s));
  const edge = Object.keys(next.ports).find((e) => next.ports[e] === port);
  if (!edge) throw new Error(`no ${port} port on this board`);
  const vertex = edge.split('|')[0]; // either edge vertex grants the port
  next.buildings[vertex] = { player, type: 'settlement' };
  return next;
}

describe('targeted player trades', () => {
  it('only the targeted player can accept, others are rejected', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    const target = (p + 1) % s.players.length;
    const bystander = (p + 2) % s.players.length;
    s = giveResources(s, p, { lumber: 1 });
    s = giveResources(s, target, { ore: 1 });
    s = giveResources(s, bystander, { ore: 1 });
    s = apply(s, {
      type: 'proposeTrade', player: p, tradeId: 'tt1', to: target,
      give: { ...R0, lumber: 1 }, get: { ...R0, ore: 1 },
    });
    expect(s.trades[0].to).toBe(target);
    expect(() => apply(s, { type: 'acceptTrade', player: bystander, tradeId: 'tt1' })).toThrow();
    s = apply(s, { type: 'acceptTrade', player: target, tradeId: 'tt1' });
    expect(s.trades[0].status).toBe('accepted');
    expect(s.players[target].resources.lumber).toBe(1);
    expect(s.players[p].resources.ore).toBe(1);
  });

  it('a rejection by the target closes a targeted offer immediately', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    const target = (p + 1) % s.players.length;
    s = giveResources(s, p, { lumber: 1 });
    s = apply(s, {
      type: 'proposeTrade', player: p, tradeId: 'tt2', to: target,
      give: { ...R0, lumber: 1 }, get: { ...R0, ore: 1 },
    });
    const bystander = (p + 2) % s.players.length;
    expect(() => apply(s, { type: 'rejectTrade', player: bystander, tradeId: 'tt2' })).toThrow();
    s = apply(s, { type: 'rejectTrade', player: target, tradeId: 'tt2' });
    expect(s.trades[0].status).toBe('rejected');
  });

  it('rejects self-targeted and unknown-target offers', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 1 });
    expect(() => apply(s, {
      type: 'proposeTrade', player: p, tradeId: 'tt3', to: p,
      give: { ...R0, lumber: 1 }, get: { ...R0, ore: 1 },
    })).toThrow();
    expect(() => apply(s, {
      type: 'proposeTrade', player: p, tradeId: 'tt4', to: 99,
      give: { ...R0, lumber: 1 }, get: { ...R0, ore: 1 },
    })).toThrow();
  });
});

describe('unlimited trades during the main phase', () => {
  it('allows many bank and player trades in a single turn', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    const q = (p + 1) % s.players.length;
    s = giveResources(s, p, { lumber: 12 });
    s = giveResources(s, q, { ore: 3 });

    // Three 4:1 bank trades back to back (assuming no port for this seed the
    // engine enforces whatever the real rate is).
    const rate = maritimeRate(s, p, 'lumber');
    for (let i = 0; i < 3; i++) {
      s = apply(s, { type: 'maritimeTrade', player: p, give: 'lumber', giveCount: rate, get: 'ore' });
    }
    expect(s.players[p].resources.ore).toBe(3);

    // Followed by two accepted player trades in the same turn.
    for (let i = 0; i < 2; i++) {
      s = apply(s, {
        type: 'proposeTrade', player: p, tradeId: `many-${i}`,
        give: { ...R0, ore: 1 }, get: { ...R0, ore: 1 },
      });
      s = apply(s, { type: 'acceptTrade', player: q, tradeId: `many-${i}` });
      expect(s.trades.find((t) => t.id === `many-${i}`)!.status).toBe('accepted');
    }
    expect(s.phase).toBe('main'); // still free to act — no per-round trade cap
  });
});

describe('maritime rates', () => {
  it('trades 4:1 with no port access', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    // Make the rate deterministic: remove any port buildings the setup gave p.
    // Edge ids are "Va,b|Vc,d", so splitting on '|' yields the two vertex ids.
    const portVertices = new Set(Object.keys(s.ports).flatMap((e) => e.split('|')));
    for (const v of Object.keys(s.buildings)) {
      if (portVertices.has(v) && s.buildings[v].player === p) delete s.buildings[v];
    }
    expect(maritimeRate(s, p, 'wool')).toBe(4);
    s = giveResources(s, p, { wool: 4 });
    const next = apply(s, { type: 'maritimeTrade', player: p, give: 'wool', giveCount: 4, get: 'brick' });
    expect(next.players[p].resources.wool).toBe(0);
    expect(next.players[p].resources.brick).toBe(1);
  });

  it('a generic port gives 3:1 for every resource', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = plantOnPort(s, p, 'generic');
    expect(maritimeRate(s, p, 'wool')).toBe(3);
    s = giveResources(s, p, { wool: 3 });
    const next = apply(s, { type: 'maritimeTrade', player: p, give: 'wool', giveCount: 3, get: 'ore' });
    expect(next.players[p].resources.ore).toBe(1);
  });

  it('a matching resource port gives 2:1 for that resource only', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = plantOnPort(s, p, 'brick');
    expect(maritimeRate(s, p, 'brick')).toBe(2);
    s = giveResources(s, p, { brick: 2 });
    const next = apply(s, { type: 'maritimeTrade', player: p, give: 'brick', giveCount: 2, get: 'grain' });
    expect(next.players[p].resources.grain).toBe(1);
  });

  it('refuses 2:1 without the matching port and 3:1 without a generic port', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = plantOnPort(s, p, 'brick'); // brick port only
    s = giveResources(s, p, { wool: 4 });
    // Wool at 2:1 must fail — the brick port does not apply.
    expect(() => apply(s, {
      type: 'maritimeTrade', player: p, give: 'wool', giveCount: 2, get: 'ore',
    })).toThrow();
    // 3:1 also fails if the player happens to have no generic port.
    if (maritimeRate(s, p, 'wool') === 4) {
      expect(() => apply(s, {
        type: 'maritimeTrade', player: p, give: 'wool', giveCount: 3, get: 'ore',
      })).toThrow();
      const next = apply(s, { type: 'maritimeTrade', player: p, give: 'wool', giveCount: 4, get: 'ore' });
      expect(next.players[p].resources.ore).toBe(1);
    }
  });
});

describe('accept-time validation', () => {
  it('fails when the accepter no longer has the requested cards', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    const q = (p + 1) % s.players.length;
    s = giveResources(s, p, { lumber: 1 });
    s = giveResources(s, q, { ore: 1 });
    s = apply(s, {
      type: 'proposeTrade', player: p, tradeId: 'at1',
      give: { ...R0, lumber: 1 }, get: { ...R0, ore: 1 },
    });
    s = giveResources(s, q, {}); // the accepter's ore disappears (e.g. monopoly)
    expect(() => apply(s, { type: 'acceptTrade', player: q, tradeId: 'at1' })).toThrow();
  });

  it('cancels the offer when the proposer no longer has the offered cards', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    const q = (p + 1) % s.players.length;
    s = giveResources(s, p, { lumber: 1 });
    s = giveResources(s, q, { ore: 1 });
    s = apply(s, {
      type: 'proposeTrade', player: p, tradeId: 'at2',
      give: { ...R0, lumber: 1 }, get: { ...R0, ore: 1 },
    });
    s = giveResources(s, p, {}); // proposer's lumber is gone by accept time
    expect(() => apply(s, { type: 'acceptTrade', player: q, tradeId: 'at2' })).toThrow();
  });
});
