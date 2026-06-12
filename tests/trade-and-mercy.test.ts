import { describe, expect, it } from 'vitest';
import {
  applyDesertMercyRobberAction, applyNormalRobberAction, desertHexId,
  getRobberActionOptions, maritimeRate, totalResources,
} from '../shared';
import { apply, completeSetup, giveResources, newGame, roll, seededRng, toMainPhase } from './helpers';

const R0 = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };

describe('player-to-player trading', () => {
  it('executes an accepted trade and moves the right cards both ways', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    const q = (p + 1) % s.players.length;
    s = giveResources(s, p, { lumber: 2 });
    s = giveResources(s, q, { ore: 1 });
    s = apply(s, {
      type: 'proposeTrade', player: p, tradeId: 't1',
      give: { ...R0, lumber: 2 }, get: { ...R0, ore: 1 },
    });
    expect(s.trades[0].status).toBe('open');
    s = apply(s, { type: 'acceptTrade', player: q, tradeId: 't1' });
    expect(s.players[p].resources.lumber).toBe(0);
    expect(s.players[p].resources.ore).toBe(1);
    expect(s.players[q].resources.lumber).toBe(2);
    expect(s.players[q].resources.ore).toBe(0);
    expect(s.trades[0].status).toBe('accepted');
  });

  it('rejects offers the proposer cannot cover and acceptances without the cards', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    const q = (p + 1) % s.players.length;
    s = giveResources(s, p, {});
    expect(() => apply(s, {
      type: 'proposeTrade', player: p, tradeId: 't2',
      give: { ...R0, lumber: 1 }, get: { ...R0, ore: 1 },
    })).toThrow();
    s = giveResources(s, p, { lumber: 1 });
    s = giveResources(s, q, {});
    s = apply(s, {
      type: 'proposeTrade', player: p, tradeId: 't3',
      give: { ...R0, lumber: 1 }, get: { ...R0, ore: 1 },
    });
    expect(() => apply(s, { type: 'acceptTrade', player: q, tradeId: 't3' })).toThrow();
    // Proposer cannot accept their own offer; rejection by all closes it.
    expect(() => apply(s, { type: 'acceptTrade', player: p, tradeId: 't3' })).toThrow();
    s = apply(s, { type: 'rejectTrade', player: q, tradeId: 't3' });
    s = apply(s, { type: 'rejectTrade', player: (p + 2) % 3, tradeId: 't3' });
    expect(s.trades.find((t) => t.id === 't3')!.status).toBe('rejected');
  });

  it('clears open trades at end of turn', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, { wool: 1 });
    s = apply(s, {
      type: 'proposeTrade', player: p, tradeId: 't4',
      give: { ...R0, wool: 1 }, get: { ...R0, grain: 1 },
    });
    s = apply(s, { type: 'endTurn', player: p });
    expect(s.trades).toHaveLength(0);
  });
});

describe('bank and harbor trading', () => {
  it('trades 4:1 with no port and rejects the wrong rate', () => {
    let s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    s = giveResources(s, p, { lumber: 4 });
    const rate = maritimeRate(s, p, 'lumber');
    if (rate === 4) {
      expect(() => apply(s, { type: 'maritimeTrade', player: p, give: 'lumber', giveCount: 3, get: 'ore' })).toThrow();
      const after = apply(s, { type: 'maritimeTrade', player: p, give: 'lumber', giveCount: 4, get: 'ore' });
      expect(after.players[p].resources.lumber).toBe(0);
      expect(after.players[p].resources.ore).toBe(1);
    } else {
      // Player happened to settle on a port in this seed; verify the better rate works.
      s = giveResources(s, p, { lumber: rate });
      const after = apply(s, { type: 'maritimeTrade', player: p, give: 'lumber', giveCount: rate, get: 'ore' });
      expect(after.players[p].resources.ore).toBe(1);
    }
  });

  it('a settlement on a 2:1 port lowers the rate for that resource and a generic port gives 3:1', () => {
    const s = toMainPhase(completeSetup(newGame()));
    const p = s.currentPlayer;
    // Plant a settlement directly on port vertices (test-only mutation).
    const genericEdge = Object.keys(s.ports).find((e) => s.ports[e] === 'generic')!;
    const brickEdge = Object.keys(s.ports).find((e) => s.ports[e] === 'brick')!;
    const sv = JSON.parse(JSON.stringify(s));
    const gv = genericEdge.split('|')[0];
    const bv = brickEdge.split('|')[0];
    sv.buildings[gv] = { player: p, type: 'settlement' };
    expect(maritimeRate(sv, p, 'lumber')).toBe(3);
    sv.buildings[bv] = { player: p, type: 'settlement' };
    expect(maritimeRate(sv, p, 'brick')).toBe(2);
    expect(maritimeRate(sv, p, 'lumber')).toBe(3); // brick port does not help lumber
  });
});

// ---------------------------------------------------------------------------
// Desert Mercy house rule
// ---------------------------------------------------------------------------

const mercyGame = () => newGame({ settings: { houseRules: { desertMercyRobber: true } } });

describe('Desert Mercy house rule', () => {
  it('is off by default', () => {
    expect(newGame().settings.houseRules.desertMercyRobber).toBe(false);
  });

  it('offers the choice after rolling a 7 and grants exactly one chosen bank resource', () => {
    let s = roll(completeSetup(mercyGame()), 3, 4);
    expect(s.phase).toBe('robberMove');
    const p = s.currentPlayer;
    const uid = s.players[p].uid;
    const opts = getRobberActionOptions(s, uid);
    expect(opts.canAct).toBe(true);
    expect(opts.via).toBe('seven');
    expect(opts.desertMercyAvailable).toBe(true);
    expect(opts.bankAvailable.length).toBeGreaterThan(0);

    const before = totalResources(s.players[p].resources);
    const oreBefore = s.players[p].resources.ore;
    const bankOre = s.bank.ore;
    s = apply(s, { type: 'desertMercy', player: p, resource: 'ore' });
    expect(s.robberHex).toBe(desertHexId(s));
    expect(s.players[p].resources.ore).toBe(oreBefore + 1);
    expect(totalResources(s.players[p].resources)).toBe(before + 1); // exactly one
    expect(s.bank.ore).toBe(bankOre - 1);
    expect(s.phase).toBe('main');
  });

  it('works after playing a Knight, and the Knight still counts toward Largest Army', () => {
    let s = toMainPhase(completeSetup(mercyGame()));
    const p = s.currentPlayer;
    s.players[p].playedKnights = 2;
    s.players[p].devCards.knight = 1;
    s = apply(s, { type: 'playDevCard', player: p, card: 'knight' });
    expect(s.phase).toBe('robberMove');
    expect(s.robber?.via).toBe('knight');
    expect(s.players[p].playedKnights).toBe(3);
    expect(s.largestArmy).toEqual({ player: p, size: 3 }); // awarded before robber resolves
    s = apply(s, { type: 'desertMercy', player: p, resource: 'wool' });
    expect(s.robberHex).toBe(desertHexId(s));
    expect(s.largestArmy).toEqual({ player: p, size: 3 });
    // One-dev-card-per-turn still applies after a mercy knight.
    s.players[p].devCards.monopoly = 1;
    expect(() => apply(s, { type: 'playDevCard', player: p, card: 'monopoly', payload: { resource: 'ore' } })).toThrow();
  });

  it('keeps the robber on the desert when it is already there', () => {
    let s = roll(completeSetup(mercyGame()), 3, 4);
    const p = s.currentPlayer;
    expect(s.robberHex).toBe(desertHexId(s)); // robber starts on the desert
    s = apply(s, { type: 'desertMercy', player: p, resource: 'grain' });
    expect(s.robberHex).toBe(desertHexId(s));
    expect(s.phase).toBe('main');
  });

  it('never steals from anyone', () => {
    let s = roll(completeSetup(mercyGame()), 3, 4);
    const p = s.currentPlayer;
    const others = s.players.map((pl, i) => ({ i, total: totalResources(pl.resources) })).filter((x) => x.i !== p);
    s = apply(s, { type: 'desertMercy', player: p, resource: 'lumber' });
    for (const o of others) {
      expect(totalResources(s.players[o.i].resources)).toBe(o.total);
    }
  });

  it('requires another choice when the chosen resource is out, or null only when the whole bank is empty', () => {
    let s = roll(completeSetup(mercyGame()), 3, 4);
    const p = s.currentPlayer;
    s.bank.ore = 0;
    expect(() => apply(s, { type: 'desertMercy', player: p, resource: 'ore' })).toThrow();
    expect(() => apply(s, { type: 'desertMercy', player: p, resource: null })).toThrow(); // bank not empty
    const granted = apply(s, { type: 'desertMercy', player: p, resource: 'brick' });
    expect(granted.phase).toBe('main');

    // Fully empty bank: null is accepted and nothing is granted.
    const empty = JSON.parse(JSON.stringify(s));
    empty.bank = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
    const before = totalResources(empty.players[p].resources);
    const events = applyDesertMercyRobberAction(empty, empty.players[p].uid, null);
    expect(events[0].type).toBe('desertMercy');
    expect(totalResources(empty.players[p].resources)).toBe(before);
    expect(empty.robberHex).toBe(desertHexId(empty));
  });

  it('is rejected outside robber resolution and when the rule is disabled', () => {
    const sMain = toMainPhase(completeSetup(mercyGame()));
    expect(() => apply(sMain, { type: 'desertMercy', player: sMain.currentPlayer, resource: 'wool' })).toThrow();
    expect(getRobberActionOptions(sMain, sMain.players[0].uid).canAct).toBe(false);

    const sOff = roll(completeSetup(newGame()), 3, 4);
    const opts = getRobberActionOptions(sOff, sOff.players[sOff.currentPlayer].uid);
    expect(opts.canAct).toBe(true);
    expect(opts.desertMercyAvailable).toBe(false);
  });

  it('normal robber action remains available alongside mercy', () => {
    const s = roll(completeSetup(mercyGame()), 3, 4);
    const p = s.currentPlayer;
    const lonely = s.hexes.find((h) =>
      h.id !== s.robberHex &&
      !Object.entries(s.buildings).some(([v, b]) => b.player !== p && (s.hexes && true) &&
        // adjacent check done via engine validation below
        false),
    );
    // Use the engine's own validation: pick any hex without eligible victims.
    const events = (() => {
      const copy = JSON.parse(JSON.stringify(s));
      for (const hex of copy.hexes) {
        if (hex.id === copy.robberHex) continue;
        try {
          return applyNormalRobberAction(copy, copy.players[p].uid, hex.id, undefined, seededRng(1));
        } catch { /* victim required here; try next hex */ }
      }
      return null;
    })();
    expect(events === null).toBe(false);
  });
});