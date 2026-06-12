// Trading UI: maritime trades with dynamic port rates (4:1 / 3:1 / 2:1) and
// custom player-to-player offers with a clear give/receive layout. All trades
// execute server-side; this panel only expresses intent and explains why a
// trade is unavailable.

import { AnimatePresence, motion } from 'framer-motion';
import { useMemo, useState } from 'react';
import {
  RESOURCES,
  maritimeRate,
  totalResources,
  type GameState,
  type Resource,
  type ResourceCounts,
  type TradeOffer,
} from '@shared';
import { Modal, ResourceIcon, zeroResources } from './ui';

export type RuntimePlayer = GameState['players'][number] & {
  mustDiscard?: number;
  resourceCount?: number;
};
export type RuntimeGame = GameState & { players: RuntimePlayer[]; devDeckCount?: number };

type CallFn = (name: string, data?: Record<string, unknown>) => Promise<boolean>;

/** Compact icon+count listing of a resource bundle. */
function ResourceList({ counts, empty = '—' }: { counts: ResourceCounts; empty?: string }) {
  const entries = RESOURCES.filter((r) => counts[r] > 0);
  if (entries.length === 0) return <span className="text-bone-200/40">{empty}</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {entries.map((r) => (
        <span key={r} className="inline-flex items-center gap-1">
          <ResourceIcon resource={r} size="w-5 h-5" />
          <span className="font-semibold tabular-nums">{counts[r]}</span>
        </span>
      ))}
    </span>
  );
}

/** Two-column give/receive summary from the viewer's perspective. */
function GiveReceive({ give, receive }: { give: ResourceCounts; receive: ResourceCounts }) {
  return (
    <div className="grid grid-cols-2 gap-2 text-sm">
      <div className="rounded-md bg-red-950/30 border border-red-400/20 p-2">
        <div className="text-[11px] uppercase tracking-wider text-red-300/80 mb-1">You give</div>
        <ResourceList counts={give} />
      </div>
      <div className="rounded-md bg-emerald-950/30 border border-emerald-400/20 p-2">
        <div className="text-[11px] uppercase tracking-wider text-emerald-300/80 mb-1">You receive</div>
        <ResourceList counts={receive} />
      </div>
    </div>
  );
}

/** Per-resource stepper rows, compact enough for the side panel. */
function MiniPicker({ value, onChange, max }: {
  value: ResourceCounts;
  onChange: (next: ResourceCounts) => void;
  max?: ResourceCounts;
}) {
  const bump = (r: Resource, delta: number) => {
    const cap = max ? max[r] : 19;
    onChange({ ...value, [r]: Math.max(0, Math.min(cap, value[r] + delta)) });
  };
  return (
    <div className="space-y-1">
      {RESOURCES.map((r) => (
        <div key={r} className="flex items-center gap-1.5">
          <ResourceIcon resource={r} size="w-5 h-5" />
          <button type="button" className="btn-ghost !px-1.5 !py-0 text-sm" onClick={() => bump(r, -1)}>−</button>
          <span className="w-4 text-center text-sm font-semibold tabular-nums">{value[r]}</span>
          <button type="button" className="btn-ghost !px-1.5 !py-0 text-sm" onClick={() => bump(r, 1)}>+</button>
          {max && <span className="text-[10px] text-bone-200/40 ml-auto">of {max[r]}</span>}
        </div>
      ))}
    </div>
  );
}

export function TradePanel({ game, myIndex, hand, openTrades, busy, call, notify }: {
  game: RuntimeGame;
  myIndex: number;
  hand: { resources: ResourceCounts } | null;
  openTrades: TradeOffer[];
  busy: boolean;
  call: CallFn;
  notify: (text: string, kind?: 'info' | 'success' | 'error') => void;
}) {
  const mine = hand?.resources ?? zeroResources();
  const isCurrent = game.currentPlayer === myIndex;
  const inMain = game.phase === 'main';

  // --- maritime state ---
  const [give, setGive] = useState<Resource>('lumber');
  const [get, setGet] = useState<Resource>('brick');

  // --- player-offer builder state ---
  const [offerGive, setOfferGive] = useState<ResourceCounts>(zeroResources());
  const [offerGet, setOfferGet] = useState<ResourceCounts>(zeroResources());
  const [target, setTarget] = useState<string>('all');
  const [confirming, setConfirming] = useState<TradeOffer | null>(null);

  const rates = useMemo(() => {
    const out = {} as Record<Resource, number>;
    for (const r of RESOURCES) out[r] = myIndex >= 0 ? maritimeRate(game, myIndex, r) : 4;
    return out;
  }, [game, myIndex]);

  /** Common reason the current player cannot initiate any trade right now. */
  const phaseReason = !isCurrent
    ? 'Only the active player can propose trades'
    : game.phase === 'roll'
      ? 'Trades are allowed only after rolling'
      : !inMain
        ? 'Trading is only allowed in the main phase'
        : null;

  const maritimeReason = phaseReason
    ?? (give === get ? 'Pick two different resources'
      : mine[give] < rates[give] ? `You need ${rates[give]} ${give} (you have ${mine[give]})`
        : game.bank[get] < 1 ? `The bank has no ${get}`
          : null);

  const lacking = RESOURCES.find((r) => mine[r] < offerGive[r]);
  const offerReason = phaseReason
    ?? (totalResources(offerGive) === 0 || totalResources(offerGet) === 0
      ? 'Choose what you give and what you receive'
      : lacking ? `You do not have enough ${lacking}`
        : openTrades.filter((t) => t.from === myIndex).length >= 3
          ? 'You already have three open offers'
          : null);

  const doMaritime = async () => {
    const ok = await call('maritimeTrade', { give, giveCount: rates[give], get });
    if (ok) notify(`Traded ${rates[give]} ${give} for 1 ${get}.`, 'success');
  };

  const doPropose = async () => {
    const data: Record<string, unknown> = { give: offerGive, get: offerGet };
    if (target !== 'all') data.toUid = target;
    const ok = await call('proposeTrade', data);
    if (ok) {
      notify('Trade offer sent.', 'success');
      setOfferGive(zeroResources());
      setOfferGet(zeroResources());
    }
  };

  const doAccept = async (t: TradeOffer) => {
    setConfirming(null);
    const ok = await call('acceptTrade', { tradeId: t.id });
    if (ok) notify(`Trade with ${game.players[t.from]?.name} complete.`, 'success');
  };

  /** Why the viewer cannot accept offer t (null = can accept). */
  const acceptReason = (t: TradeOffer): string | null => {
    if (!inMain) return 'Trading is only allowed in the main phase';
    if (t.to !== undefined && t.to !== null && t.to !== myIndex) {
      return `Offered to ${game.players[t.to]?.name ?? 'another player'}`;
    }
    const short = RESOURCES.find((r) => mine[r] < t.get[r]);
    return short ? `You do not have enough ${short}` : null;
  };

  return (
    <motion.div
      className="panel"
      initial={{ x: 24, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 240, damping: 26 }}
    >
      <h2 className="panel-title">Trade</h2>
      <div className="px-4 pb-3 space-y-4 text-sm">

        {/* ---- Bank / ports ---- */}
        <div className="space-y-2">
          <div className="text-[11px] uppercase tracking-wider text-bone-200/50">Bank &amp; ports</div>
          <div className="grid grid-cols-5 gap-1">
            {RESOURCES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setGive(r)}
                title={`Give ${r} at ${rates[r]}:1${rates[r] === 2 ? ' (resource port)' : rates[r] === 3 ? ' (3:1 port)' : ''}`}
                className={`flex flex-col items-center gap-0.5 rounded-md p-1.5 border transition ${
                  give === r ? 'border-brass-300 bg-felt-800' : 'border-transparent bg-felt-950/55 hover:border-brass-500/40'
                }`}
              >
                <ResourceIcon resource={r} size="w-6 h-6" />
                <span className={`text-[10px] font-bold ${rates[r] < 4 ? 'text-brass-300' : 'text-bone-200/60'}`}>
                  {rates[r]}:1
                </span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-bone-200/60 shrink-0">for 1</span>
            <select className="input !py-1" value={get} onChange={(e) => setGet(e.target.value as Resource)}>
              {RESOURCES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <button
              className="btn-brass !px-3 !py-1.5 shrink-0"
              disabled={busy || maritimeReason !== null}
              onClick={() => void doMaritime()}
            >
              Trade {rates[give]}:1
            </button>
          </div>
          {maritimeReason && isCurrent && <p className="text-xs text-bone-200/45">{maritimeReason}</p>}
        </div>

        {/* ---- Offer to players ---- */}
        {isCurrent && inMain && (
          <div className="space-y-2 border-t border-brass-500/15 pt-3">
            <div className="text-[11px] uppercase tracking-wider text-bone-200/50">Offer players</div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-red-300/80 mb-1">You give</div>
                <MiniPicker value={offerGive} onChange={setOfferGive} max={mine} />
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wider text-emerald-300/80 mb-1">You receive</div>
                <MiniPicker value={offerGet} onChange={setOfferGet} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <select className="input !py-1" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="all">Everyone</option>
                {game.players.map((p, i) => i !== myIndex && (
                  <option key={p.uid} value={p.uid}>{p.name}</option>
                ))}
              </select>
              <button
                className="btn-brass !px-3 !py-1.5 shrink-0"
                disabled={busy || offerReason !== null}
                onClick={() => void doPropose()}
              >
                Propose
              </button>
            </div>
            {offerReason && <p className="text-xs text-bone-200/45">{offerReason}</p>}
          </div>
        )}

        {/* ---- Open offers ---- */}
        <div className="space-y-2 border-t border-brass-500/15 pt-3">
          <div className="text-[11px] uppercase tracking-wider text-bone-200/50">Open offers</div>
          {openTrades.length === 0 && <p className="text-bone-200/45">No open offers.</p>}
          <AnimatePresence initial={false}>
            {openTrades.map((t) => {
              const proposer = game.players[t.from]?.name ?? 'Player';
              const targetName = t.to !== undefined && t.to !== null ? game.players[t.to]?.name : null;
              const motionProps = {
                layout: true,
                initial: { opacity: 0, height: 0, scale: 0.96 },
                animate: { opacity: 1, height: 'auto' as const, scale: 1 },
                exit: { opacity: 0, height: 0, scale: 0.96 },
                transition: { duration: 0.22 },
              };
              if (t.from === myIndex) {
                return (
                  <motion.div key={t.id} {...motionProps} className="overflow-hidden rounded-md bg-felt-950/55 p-2 space-y-2">
                    <div className="text-xs text-bone-200/60">
                      Your offer{targetName ? ` to ${targetName}` : ' to everyone'} — waiting…
                    </div>
                    <GiveReceive give={t.give} receive={t.get} />
                    <button
                      className="btn-ghost !px-2 !py-1 text-xs"
                      disabled={busy}
                      onClick={() => void call('cancelTrade', { tradeId: t.id })}
                    >
                      Cancel offer
                    </button>
                  </motion.div>
                );
              }
              const reason = acceptReason(t);
              const rejected = t.rejectedBy.includes(myIndex);
              const canAct = !rejected && reason === null;
              return (
                <motion.div
                  key={t.id}
                  {...motionProps}
                  // A pending offer you can act on pulses gently to draw the eye.
                  animate={canAct
                    ? { opacity: 1, height: 'auto', scale: 1, boxShadow: ['0 0 0 0 rgba(212,175,90,0)', '0 0 0 3px rgba(212,175,90,0.4)', '0 0 0 0 rgba(212,175,90,0)'] }
                    : motionProps.animate}
                  transition={canAct ? { boxShadow: { duration: 1.8, repeat: Infinity }, duration: 0.22 } : motionProps.transition}
                  className="overflow-hidden rounded-md bg-felt-950/55 p-2 space-y-2"
                >
                  <div className="text-xs text-bone-200/60">
                    {proposer} offers{targetName ? ` ${targetName === game.players[myIndex]?.name ? 'you' : targetName}` : ''}:
                  </div>
                  {/* invert the proposer's give/get into the viewer's perspective */}
                  <GiveReceive give={t.get} receive={t.give} />
                  <div className="flex items-center gap-2">
                    <button
                      className="btn-brass !px-2 !py-1 text-xs"
                      disabled={busy || reason !== null}
                      onClick={() => setConfirming(t)}
                    >
                      Accept
                    </button>
                    <button
                      className="btn-ghost !px-2 !py-1 text-xs"
                      disabled={busy || rejected || (t.to !== undefined && t.to !== null && t.to !== myIndex)}
                      onClick={() => void call('rejectTrade', { tradeId: t.id })}
                    >
                      {rejected ? 'Declined' : 'Reject'}
                    </button>
                  </div>
                  {reason && <p className="text-xs text-bone-200/45">{reason}</p>}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      </div>

      {confirming && (
        <Modal title={`Accept trade with ${game.players[confirming.from]?.name}?`} onClose={() => setConfirming(null)}>
          <div className="space-y-4">
            <GiveReceive give={confirming.get} receive={confirming.give} />
            <div className="flex justify-end gap-2">
              <button className="btn-ghost" onClick={() => setConfirming(null)}>Back</button>
              <button className="btn-brass" disabled={busy} onClick={() => void doAccept(confirming)}>
                Confirm trade
              </button>
            </div>
          </div>
        </Modal>
      )}
    </motion.div>
  );
}
