import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  COSTS,
  RESOURCES,
  buildBoardGraph,
  legalRoadEdges,
  legalSettlementVertices,
  setupRoadEdges,
  type DevCard,
  type GameState,
  type Resource,
  type ResourceCounts,
} from '@shared';
import { Board, type BoardHighlights } from './Board';
import {
  ChatPanel,
  DicePanel,
  EventLog,
  PlayersPanel,
  VoicePanel,
} from './panels';
import { TradePanel, type RuntimeGame, type RuntimePlayer } from './TradePanel';
import { ToastStack, useToasts } from './toasts';
import { FloatingGains, TurnBanner, type GainBatch } from './animations';
import {
  Modal,
  ResourceIcon,
  ResourcePicker,
  sumResources,
  zeroResources,
} from './ui';
import { useGame, useGameApi } from '../hooks/useGame';
import { useVoice } from '../hooks/useVoice';

type BuildTool = 'road' | 'settlement' | 'city';

const graph = buildBoardGraph();

const devLabels: Record<DevCard, string> = {
  knight: 'Knight',
  vp: 'Victory Point',
  roadBuilding: 'Road Building',
  yearOfPlenty: 'Year of Plenty',
  monopoly: 'Monopoly',
};

const toolCostText: Record<BuildTool, string> = {
  road: '1 lumber + 1 brick',
  settlement: '1 lumber + 1 brick + 1 wool + 1 grain',
  city: '2 grain + 3 ore',
};

const stateView = (game: unknown) => game as RuntimeGame;

function Lobby({ gameId, game, uid, busy, error, onStart, onLeave }: {
  gameId: string;
  game: { hostUid?: string; lobbyPlayers?: { uid: string; name: string }[]; settings?: GameState['settings'] };
  uid: string;
  busy: boolean;
  error: string | null;
  onStart: () => void;
  onLeave: () => void;
}) {
  const players = game.lobbyPlayers ?? [];
  const isHost = game.hostUid === uid;
  const canStart = isHost && players.length >= 3 && players.length <= 4;

  return (
    <div className="min-h-full p-4 md:p-8">
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-display text-4xl font-black text-brass-300">Hexhaven</div>
            <div className="text-bone-200/60">Game code: <span className="font-semibold text-bone-50">{gameId}</span></div>
          </div>
          <button className="btn-ghost" onClick={onLeave}>Leave</button>
        </div>

        <div className="panel p-4">
          <h1 className="panel-title !px-0 !pt-0">Lobby</h1>
          <div className="grid gap-2 sm:grid-cols-2">
            {players.map((p) => (
              <div key={p.uid} className="rounded-md bg-felt-950/60 px-3 py-2">
                <span className="font-semibold">{p.name}</span>
                {p.uid === game.hostUid && <span className="ml-2 text-xs text-brass-300">host</span>}
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button className="btn-brass" disabled={!canStart || busy} onClick={onStart}>
              Start game
            </button>
            <span className="text-sm text-bone-200/60">
              {players.length < 3 ? 'Waiting for at least 3 players.' : 'Ready for the host.'}
            </span>
          </div>
          {game.settings?.houseRules.desertMercyRobber && (
            <p className="mt-3 text-sm text-brass-300">Desert Mercy robber is enabled.</p>
          )}
          {error && <p className="mt-3 text-sm text-red-300">{error}</p>}
        </div>
      </div>
    </div>
  );
}

function HandPanel({ hand }: { hand: { resources: ResourceCounts; devCards: Record<DevCard, number>; victoryPoints: number } | null }) {
  return (
    <div className="panel">
      <h2 className="panel-title">Your hand</h2>
      <div className="px-4 pb-3 space-y-3">
        {!hand ? (
          <p className="text-sm text-bone-200/50">Private hand appears after the game starts.</p>
        ) : (
          <>
            <div className="grid grid-cols-5 gap-2">
              {RESOURCES.map((r) => (
                <div key={r} className="rounded-md bg-felt-950/55 p-2 text-center">
                  <ResourceIcon resource={r} size="mx-auto h-9 w-9" />
                  <motion.div
                    key={hand.resources[r]}
                    className="mt-1 text-sm font-semibold tabular-nums"
                    initial={{ scale: 1.5, color: '#e6c87a' }}
                    animate={{ scale: 1, color: '#f7f2e7' }}
                    transition={{ type: 'spring', stiffness: 400, damping: 18 }}
                  >
                    {hand.resources[r]}
                  </motion.div>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm text-bone-200/75">
              {(Object.keys(devLabels) as DevCard[]).map((card) => (
                <span key={card}>{devLabels[card]}: <b>{hand.devCards[card]}</b></span>
              ))}
              <span className="text-brass-300">Actual VP: <b>{hand.victoryPoints}</b></span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function DiscardModal({ owed, max, busy, onDiscard }: {
  owed: number;
  max: ResourceCounts;
  busy: boolean;
  onDiscard: (resources: ResourceCounts) => void;
}) {
  const [value, setValue] = useState<ResourceCounts>(zeroResources());
  return (
    <Modal title={`Discard ${owed} cards`}>
      <div className="space-y-4">
        <ResourcePicker value={value} onChange={setValue} max={max} />
        <div className="flex items-center justify-between">
          <span className="text-sm text-bone-200/65">{sumResources(value)} / {owed} selected</span>
          <button className="btn-brass" disabled={busy || sumResources(value) !== owed} onClick={() => onDiscard(value)}>
            Discard
          </button>
        </div>
      </div>
    </Modal>
  );
}

function YearOfPlentyModal({ bank, busy, onPlay, onClose }: {
  bank: ResourceCounts;
  busy: boolean;
  onPlay: (resources: Resource[]) => void;
  onClose: () => void;
}) {
  const [picks, setPicks] = useState<ResourceCounts>(zeroResources());
  const total = sumResources(picks);
  const expand = (): Resource[] =>
    RESOURCES.flatMap((r) => Array<Resource>(picks[r]).fill(r));
  return (
    <Modal title="Year of Plenty — take 2 resources" onClose={onClose}>
      <div className="space-y-4">
        <ResourcePicker value={picks} onChange={setPicks} max={bank} />
        <div className="flex items-center justify-between">
          <span className="text-sm text-bone-200/65">{total} / 2 selected (from the bank)</span>
          <button className="btn-brass" disabled={busy || total !== 2} onClick={() => onPlay(expand())}>
            Take resources
          </button>
        </div>
      </div>
    </Modal>
  );
}

function MonopolyModal({ busy, onPlay, onClose }: {
  busy: boolean;
  onPlay: (resource: Resource) => void;
  onClose: () => void;
}) {
  return (
    <Modal title="Monopoly — choose a resource" onClose={onClose}>
      <p className="mb-3 text-sm text-bone-200/65">
        Every other player gives you all their cards of the chosen resource.
      </p>
      <div className="grid grid-cols-5 gap-2">
        {RESOURCES.map((r) => (
          <button
            key={r}
            className="btn-ghost flex flex-col items-center gap-1 !px-2"
            disabled={busy}
            onClick={() => onPlay(r)}
          >
            <ResourceIcon resource={r} />
            <span className="text-xs">{r}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

function MercyModal({ bank, busy, onPick, onClose }: {
  bank: ResourceCounts;
  busy: boolean;
  onPick: (resource: Resource | null) => void;
  onClose: () => void;
}) {
  const bankEmpty = RESOURCES.every((r) => bank[r] <= 0);
  return (
    <Modal title="Desert Mercy (house rule)" onClose={onClose}>
      <p className="mb-3 text-sm text-bone-200/65">
        Send the robber to the desert (no one is robbed) and take one resource from the bank.
      </p>
      <div className="grid grid-cols-5 gap-2">
        {RESOURCES.map((r) => (
          <button
            key={r}
            className="btn-ghost flex flex-col items-center gap-1 !px-2"
            disabled={busy || bank[r] <= 0}
            title={bank[r] <= 0 ? `The bank has no ${r}` : `Bank has ${bank[r]}`}
            onClick={() => onPick(r)}
          >
            <ResourceIcon resource={r} />
            <span className="text-xs">{bank[r]}</span>
          </button>
        ))}
      </div>
      {bankEmpty && (
        <button className="btn-ghost mt-3 w-full" disabled={busy} onClick={() => onPick(null)}>
          The bank is empty — send the robber anyway
        </button>
      )}
    </Modal>
  );
}

function ActionBar({ full, myIndex, hand, busy, call, tool, onToolToggle, canUseTool, onYearOfPlenty, onMonopoly, onRoadBuilding }: {
  full: RuntimeGame;
  myIndex: number;
  hand: { resources: ResourceCounts; devCards: Record<DevCard, number>; devBoughtThisTurn: Record<DevCard, number> } | null;
  busy: boolean;
  call: (name: string, data?: Record<string, unknown>) => Promise<boolean>;
  tool: BuildTool | null;
  onToolToggle: (tool: BuildTool) => void;
  canUseTool: (tool: BuildTool) => boolean;
  onYearOfPlenty: () => void;
  onMonopoly: () => void;
  onRoadBuilding: () => void;
}) {
  const me = full.players[myIndex];
  const isCurrent = myIndex === full.currentPlayer;
  const inMain = isCurrent && full.phase === 'main';
  // Standard rule: one non-VP dev card any time on your turn, including pre-roll.
  const canPlayDev = isCurrent && (full.phase === 'roll' || full.phase === 'main');
  const resources = hand?.resources ?? zeroResources();
  const canPay = (cost: ResourceCounts) => RESOURCES.every((r) => resources[r] >= cost[r]);

  const toolTitle = (t: BuildTool): string => {
    const pieces = t === 'road' ? me?.roadsLeft : t === 'settlement' ? me?.settlementsLeft : me?.citiesLeft;
    if ((pieces ?? 0) <= 0) return `No ${t} pieces left`;
    if (!canPay(COSTS[t])) return `Not enough resources — a ${t} costs ${toolCostText[t]}`;
    return tool === t ? 'Click again to cancel' : `Costs ${toolCostText[t]}`;
  };

  const playable = (card: Exclude<DevCard, 'vp'>): boolean => {
    if (!hand || !me) return false;
    if (me.playedDevThisTurn) return false;
    return hand.devCards[card] - hand.devBoughtThisTurn[card] > 0;
  };
  const devTitle = (card: Exclude<DevCard, 'vp'>): string => {
    if (me?.playedDevThisTurn) return 'You already played a development card this turn';
    if (hand && hand.devCards[card] > 0 && !playable(card)) return 'Cards bought this turn cannot be played yet';
    return '';
  };
  const ownedNow = (card: Exclude<DevCard, 'vp'>) => (hand?.devCards[card] ?? 0) > 0;

  return (
    <div className="panel p-3">
      <div className="flex flex-wrap gap-2">
        {full.phase === 'roll' && isCurrent && (
          <button className="btn-brass" disabled={busy} onClick={() => void call('rollDice')}>Roll dice</button>
        )}
        {inMain && (
          <>
            {(['road', 'settlement', 'city'] as BuildTool[]).map((t) => (
              <button
                key={t}
                className={tool === t ? 'btn-brass' : 'btn-ghost'}
                disabled={!canUseTool(t) && tool !== t}
                title={toolTitle(t)}
                onClick={() => onToolToggle(t)}
              >
                {t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
            {tool !== null && (
              <button className="btn-ghost" onClick={() => onToolToggle(tool)}>
                Cancel ✕
              </button>
            )}
            <button
              className="btn-ghost"
              disabled={!canPay(COSTS.devCard) || (full.devDeckCount ?? 0) <= 0 || busy}
              title={(full.devDeckCount ?? 0) <= 0
                ? 'The development deck is empty'
                : canPay(COSTS.devCard)
                  ? 'Costs 1 wool + 1 grain + 1 ore'
                  : 'Not enough resources — a development card costs 1 wool + 1 grain + 1 ore'}
              onClick={() => void call('buyDevelopmentCard')}
            >
              Buy dev
            </button>
            <button className="btn-brass ml-auto" disabled={busy} onClick={() => void call('endTurn')}>End turn</button>
          </>
        )}
      </div>

      {canPlayDev && hand && (ownedNow('knight') || ownedNow('roadBuilding') || ownedNow('yearOfPlenty') || ownedNow('monopoly')) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          {full.phase === 'roll' && (
            <span className="text-xs text-bone-200/50">Play a card before rolling:</span>
          )}
          {ownedNow('knight') && (
            <button
              className="btn-ghost !py-1.5"
              disabled={busy || !playable('knight')}
              title={devTitle('knight')}
              onClick={() => void call('playDevelopmentCard', { card: 'knight', payload: {} })}
            >
              Play Knight
            </button>
          )}
          {ownedNow('roadBuilding') && (
            <button
              className="btn-ghost !py-1.5"
              disabled={busy || !playable('roadBuilding')}
              title={devTitle('roadBuilding')}
              onClick={onRoadBuilding}
            >
              Play Road Building
            </button>
          )}
          {ownedNow('yearOfPlenty') && (
            <button
              className="btn-ghost !py-1.5"
              disabled={busy || !playable('yearOfPlenty')}
              title={devTitle('yearOfPlenty')}
              onClick={onYearOfPlenty}
            >
              Year of Plenty
            </button>
          )}
          {ownedNow('monopoly') && (
            <button
              className="btn-ghost !py-1.5"
              disabled={busy || !playable('monopoly')}
              title={devTitle('monopoly')}
              onClick={onMonopoly}
            >
              Monopoly
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function StatusBanner({ full, myIndex, isCurrent, tool, rbEdges, maxRB, canConfirmRB, busy, mercyAvailable, onCancelTool, onConfirmRB, onCancelRB, onOpenMercy, onAdvanceDiscards }: {
  full: RuntimeGame;
  myIndex: number;
  isCurrent: boolean;
  tool: BuildTool | null;
  rbEdges: string[] | null;
  maxRB: number;
  canConfirmRB: boolean;
  busy: boolean;
  mercyAvailable: boolean;
  onCancelTool: () => void;
  onConfirmRB: () => void;
  onCancelRB: () => void;
  onOpenMercy: () => void;
  onAdvanceDiscards: () => void;
}) {
  const name = (i: number) => full.players[i]?.name ?? 'Player';
  const current = name(full.currentPlayer);

  let text = '';
  let actions: React.ReactNode = null;

  // Road Building selection can be in progress before or after the roll.
  if (isCurrent && rbEdges !== null && (full.phase === 'roll' || full.phase === 'main')) {
    text = `Road Building: choose ${maxRB} road${maxRB === 1 ? '' : 's'} (${rbEdges.length}/${maxRB} selected).`;
    actions = (
      <>
        <button className="btn-brass !py-1.5" disabled={busy || !canConfirmRB} onClick={onConfirmRB}>
          Place roads
        </button>
        <button className="btn-ghost !py-1.5" onClick={onCancelRB}>Cancel</button>
      </>
    );
  } else if (full.phase === 'finished') {
    text = full.winner !== null ? `🏆 ${name(full.winner)} wins the game!` : 'The game is over.';
  } else if (full.phase === 'setupSettlement1' || full.phase === 'setupSettlement2') {
    text = isCurrent ? 'Place a settlement on a highlighted corner.' : `${current} is placing a settlement.`;
  } else if (full.phase === 'setupRoad1' || full.phase === 'setupRoad2') {
    text = isCurrent ? 'Place a road connected to your new settlement.' : `${current} is placing a road.`;
  } else if (full.phase === 'roll') {
    text = isCurrent ? 'Roll the dice to start your turn.' : `Waiting for ${current} to roll.`;
  } else if (full.phase === 'discard') {
    const owing = full.players.filter((p: RuntimePlayer) => (p.mustDiscard ?? 0) > 0);
    const meOwed = full.players[myIndex]?.mustDiscard ?? 0;
    if (meOwed > 0) {
      text = `A 7 was rolled — you must discard ${meOwed} cards.`;
    } else if (owing.length > 0) {
      text = `Waiting for ${owing.map((p) => p.name).join(', ')} to discard.`;
    } else {
      // Repair path: state says nobody owes cards but the phase is stuck.
      text = 'Discards are complete.';
      actions = (
        <button className="btn-brass !py-1.5" disabled={busy} onClick={onAdvanceDiscards}>
          Continue to robber
        </button>
      );
    }
  } else if (full.phase === 'robberMove') {
    if (isCurrent) {
      text = 'Move the robber: click a highlighted hex.';
      if (mercyAvailable) {
        actions = (
          <button className="btn-ghost !py-1.5" disabled={busy} onClick={onOpenMercy}>
            Use Desert Mercy instead
          </button>
        );
      }
    } else {
      text = `${current} is moving the robber.`;
    }
  } else if (full.phase === 'main') {
    if (!isCurrent) {
      text = `${current}'s turn.`;
    } else if (tool !== null) {
      text = `Click a highlighted spot to place your ${tool}.`;
      actions = (
        <button className="btn-ghost !py-1.5" onClick={onCancelTool}>Cancel (Esc)</button>
      );
    } else {
      text = 'Your turn: build, trade, play a development card, or end your turn.';
    }
  }

  if (!text) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-brass-500/25 bg-felt-900/80 px-3 py-2 text-sm">
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={text}
          className="text-bone-100/90"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2 }}
        >
          {text}
        </motion.span>
      </AnimatePresence>
      <span className="ml-auto flex gap-2">{actions}</span>
    </div>
  );
}

function hexVictims(game: RuntimeGame, hexId: string, myIndex: number): string[] {
  const victims = new Set<string>();
  for (const v of graph.hexVertices[hexId] ?? []) {
    const building = game.buildings[v];
    if (!building || building.player === myIndex) continue;
    const player = game.players[building.player];
    if (player && 'resourceCount' in player && Number(player.resourceCount) > 0) victims.add(player.uid);
  }
  return [...victims];
}

export function GameScreen({ gameId, uid, onLeave }: {
  gameId: string;
  uid: string;
  onLeave: () => void;
}) {
  const { game, hand, events, chat, missing, myIndex, openTrades } = useGame(gameId, uid);
  const api = useGameApi(gameId);
  const voice = useVoice(gameId, uid);
  const { toasts, push, dismiss } = useToasts();

  const [tool, setTool] = useState<BuildTool | null>(null);
  const [rbEdges, setRbEdges] = useState<string[] | null>(null); // Road Building selection
  const [devModal, setDevModal] = useState<'yearOfPlenty' | 'monopoly' | null>(null);
  const [robberPick, setRobberPick] = useState<string | null>(null); // hex awaiting victim choice
  const [mercyOpen, setMercyOpen] = useState(false);
  const [gainBatches, setGainBatches] = useState<GainBatch[]>([]); // floating resource effects
  const [turnFlash, setTurnFlash] = useState<string | null>(null); // "Your turn" banner
  const batchId = useRef(1);

  const call = (name: string, data: Record<string, unknown> = {}) => api.call(name, data);

  const full = game && game.phase !== 'lobby' ? stateView(game) : null;
  const isCurrent = full ? myIndex === full.currentPlayer : false;
  const me = full?.players[myIndex];
  const resources = hand?.resources ?? zeroResources();
  const canPay = (cost: ResourceCounts) => RESOURCES.every((r) => resources[r] >= cost[r]);

  const canUseTool = (t: BuildTool): boolean => {
    if (!me || !hand) return false;
    if (t === 'road') return canPay(COSTS.road) && me.roadsLeft > 0;
    if (t === 'settlement') return canPay(COSTS.settlement) && me.settlementsLeft > 0;
    return canPay(COSTS.city) && me.citiesLeft > 0;
  };

  // Leave placement mode automatically when it stops being legal: the phase
  // moved on, the turn changed, or resources were lost to another event.
  const inMain = !!full && full.phase === 'main' && isCurrent;
  // Dev cards (incl. Road Building selection) may be played pre-roll too.
  const canActOnTurn = !!full && isCurrent && (full.phase === 'roll' || full.phase === 'main');
  const toolAffordable = tool === null || canUseTool(tool);
  useEffect(() => {
    if (tool === null) return;
    if (!inMain) { setTool(null); return; }
    if (!toolAffordable) {
      setTool(null);
      push('You no longer have the resources for that — placement cancelled.');
    }
  }, [tool, inMain, toolAffordable, push]);
  useEffect(() => {
    if (rbEdges !== null && !canActOnTurn) setRbEdges(null);
  }, [rbEdges, canActOnTurn]);

  // Escape cancels the innermost pending UI action.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (devModal) setDevModal(null);
      else if (mercyOpen) setMercyOpen(false);
      else if (robberPick) setRobberPick(null);
      else if (rbEdges !== null) setRbEdges(null);
      else if (tool !== null) setTool(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [devModal, mercyOpen, robberPick, rbEdges, tool]);

  // Toasts from new server events (skip history on first load).
  const lastSeq = useRef<number | null>(null);
  useEffect(() => {
    if (events.length === 0) return;
    const maxSeq = Math.max(...events.map((e) => e.seq ?? 0));
    if (lastSeq.current === null) { lastSeq.current = maxSeq; return; }
    if (maxSeq <= lastSeq.current) return;
    const fresh = events.filter((e) => (e.seq ?? 0) > (lastSeq.current ?? 0));
    lastSeq.current = maxSeq;

    const gains: Partial<Record<Resource, number>> = {};
    for (const e of fresh) {
      if (e.type === 'produce' && e.player === myIndex && e.data) {
        const r = e.data.resource as Resource;
        gains[r] = (gains[r] ?? 0) + Number(e.data.amount ?? 0);
      } else if (e.type === 'tradeDone') {
        push(e.text, 'success');
      } else if (e.type === 'steal' && (e.player === myIndex || e.data?.victim === myIndex)) {
        push(e.text, e.player === myIndex ? 'success' : 'info');
      } else if (e.type === 'turn' && e.player === myIndex) {
        setTurnFlash('Your turn');
        window.setTimeout(() => setTurnFlash(null), 1600);
      } else if (e.type === 'bankShort') {
        push(e.text, 'info');
      } else if (e.type === 'win') {
        push(e.text, 'success');
      }
    }
    const gained = RESOURCES.filter((r) => (gains[r] ?? 0) > 0);
    if (gained.length > 0) {
      push(`You received ${gained.map((r) => `${gains[r]} ${r}`).join(', ')}.`, 'success');
      const id = batchId.current++;
      const batch: GainBatch = { id, gains: gained.map((r) => ({ resource: r, amount: gains[r]! })) };
      setGainBatches((prev) => [...prev, batch]);
      window.setTimeout(() => setGainBatches((prev) => prev.filter((b) => b.id !== id)), 1200);
    }
  }, [events, myIndex, push]);

  // Road Building: legal next edges given the edges already selected.
  const maxRB = Math.min(2, me?.roadsLeft ?? 0);
  const rbLegal = useMemo(() => {
    if (!full || rbEdges === null || myIndex < 0) return new Set<string>();
    if (rbEdges.length >= maxRB) return new Set<string>();
    const sim = { ...full, roads: { ...full.roads } };
    for (const e of rbEdges) sim.roads[e] = myIndex;
    return new Set(legalRoadEdges(sim, myIndex));
  }, [full, rbEdges, myIndex, maxRB]);
  const canConfirmRB = rbEdges !== null && (rbEdges.length === maxRB || rbLegal.size === 0);

  const highlights = useMemo<BoardHighlights>(() => {
    if (!full || myIndex < 0 || !isCurrent) return {};
    if (full.phase === 'setupSettlement1' || full.phase === 'setupSettlement2') {
      return { vertices: new Set(legalSettlementVertices(full, myIndex, true)) };
    }
    if (full.phase === 'setupRoad1' || full.phase === 'setupRoad2') {
      return { edges: new Set(setupRoadEdges(full)) };
    }
    if (full.phase === 'robberMove') {
      return { hexes: new Set(full.hexes.map((h) => h.id).filter((h) => h !== full.robberHex)) };
    }
    // Road Building selection can be active before or after rolling.
    if (rbEdges !== null && (full.phase === 'roll' || full.phase === 'main')) {
      return { edges: rbLegal, selectedEdges: new Set(rbEdges) };
    }
    if (full.phase === 'main') {
      if (tool === null || !canUseTool(tool)) return {};
      if (tool === 'road') return { edges: new Set(legalRoadEdges(full, myIndex)) };
      if (tool === 'settlement') return { vertices: new Set(legalSettlementVertices(full, myIndex, false)) };
      const cities = Object.entries(full.buildings)
        .filter(([, b]) => b.player === myIndex && b.type === 'settlement')
        .map(([v]) => v);
      return { vertices: new Set(cities) };
    }
    return {};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full, isCurrent, myIndex, tool, rbEdges, rbLegal, hand]);

  if (missing) {
    return (
      <div className="min-h-full flex items-center justify-center p-6">
        <div className="panel max-w-md p-5 text-center">
          <h1 className="panel-title !px-0 !pt-0">Game not found</h1>
          <button className="btn-brass" onClick={onLeave}>Back</button>
        </div>
      </div>
    );
  }

  if (!game) {
    return <div className="min-h-full flex items-center justify-center text-bone-200/60">Loading game…</div>;
  }

  if (game.phase === 'lobby' || !full) {
    return (
      <Lobby
        gameId={gameId}
        game={game}
        uid={uid}
        busy={api.busy}
        error={api.error}
        onStart={() => void call('startGame')}
        onLeave={onLeave}
      />
    );
  }

  const discardOwed = me?.mustDiscard ?? 0;
  const showDiscard = full.phase === 'discard' && discardOwed > 0 && hand;

  const onHex = (hexId: string) => {
    if (full.phase !== 'robberMove' || !isCurrent) return;
    const victims = hexVictims(full, hexId, myIndex);
    if (victims.length === 0) {
      void call('moveRobber', { mode: 'normal', hexId }).then((ok) => {
        if (ok) push('No eligible steal target on that hex.');
      });
    } else {
      setRobberPick(hexId);
    }
  };

  const onVertex = (vertexId: string) => {
    if (!isCurrent) return;
    if (full.phase === 'setupSettlement1' || full.phase === 'setupSettlement2') {
      void call('placeInitialSettlement', { vertexId });
      return;
    }
    if (full.phase !== 'main' || tool === null) return;
    if (tool === 'settlement') {
      void call('buildSettlement', { vertexId }).then((ok) => { if (ok) setTool(null); });
    } else if (tool === 'city') {
      void call('buildCity', { vertexId }).then((ok) => { if (ok) setTool(null); });
    }
  };

  const onEdge = (edgeId: string) => {
    if (!isCurrent) return;
    if (full.phase === 'setupRoad1' || full.phase === 'setupRoad2') {
      void call('placeInitialRoad', { edgeId });
      return;
    }
    // Road Building edge selection works pre-roll and in the main phase.
    if (rbEdges !== null && (full.phase === 'roll' || full.phase === 'main')) {
      if (rbEdges.includes(edgeId)) setRbEdges(rbEdges.filter((e) => e !== edgeId));
      else if (rbLegal.has(edgeId)) setRbEdges([...rbEdges, edgeId]);
      return;
    }
    if (full.phase !== 'main') return;
    // Keep road mode active after building: roads are often placed in chains.
    if (tool === 'road') void call('buildRoad', { edgeId });
  };

  const confirmRoadBuilding = () => {
    if (rbEdges === null) return;
    void call('playDevelopmentCard', { card: 'roadBuilding', payload: { edges: rbEdges } })
      .then((ok) => { if (ok) setRbEdges(null); });
  };

  return (
    <div className="grid min-h-full grid-cols-1 gap-3 p-3 lg:grid-cols-[280px_minmax(0,1fr)_330px]">
      <aside className="space-y-3 min-h-0">
        <div className="flex gap-2">
          <button className="btn-ghost flex-1" onClick={onLeave}>Leave</button>
          <div className="rounded-md border border-brass-500/25 px-3 py-2 text-sm text-bone-200/70">{gameId}</div>
        </div>
        <PlayersPanel game={game} myIndex={myIndex} />
        <HandPanel hand={hand} />
        <DicePanel game={game} />
      </aside>

      <main className="flex min-h-[62vh] flex-col gap-3 lg:min-h-0">
        <ActionBar
          full={full}
          myIndex={myIndex}
          hand={hand}
          busy={api.busy}
          call={call}
          tool={tool}
          canUseTool={canUseTool}
          onToolToggle={(t) => { setRbEdges(null); setTool(tool === t ? null : t); }}
          onYearOfPlenty={() => setDevModal('yearOfPlenty')}
          onMonopoly={() => setDevModal('monopoly')}
          onRoadBuilding={() => { setTool(null); setRbEdges([]); }}
        />
        <StatusBanner
          full={full}
          myIndex={myIndex}
          isCurrent={isCurrent}
          tool={tool}
          rbEdges={rbEdges}
          maxRB={maxRB}
          canConfirmRB={canConfirmRB}
          busy={api.busy}
          mercyAvailable={!!full.robber?.mercyAvailable}
          onCancelTool={() => setTool(null)}
          onConfirmRB={confirmRoadBuilding}
          onCancelRB={() => setRbEdges(null)}
          onOpenMercy={() => setMercyOpen(true)}
          onAdvanceDiscards={() => void call('advanceAfterDiscards')}
        />
        {api.error && (
          <div className="rounded-md border border-red-400/40 bg-red-950/40 px-3 py-2 text-sm text-red-200">
            {api.error}
            <button className="ml-3 underline" onClick={api.clearError}>dismiss</button>
          </div>
        )}
        <div className="panel flex-1 overflow-hidden">
          <Board
            game={game}
            highlights={highlights}
            lastRoll={full.dice?.total ?? null}
            onVertex={onVertex}
            onEdge={onEdge}
            onHex={onHex}
          />
        </div>
      </main>

      <aside className="space-y-3 min-h-0">
        <TradePanel
          game={full}
          myIndex={myIndex}
          hand={hand}
          openTrades={openTrades}
          busy={api.busy}
          call={call}
          notify={push}
        />
        <VoicePanel voice={voice} game={game} />
        <ChatPanel game={game} gameId={gameId} uid={uid} chat={chat} myName={me?.name ?? 'Player'} />
        <EventLog events={events} />
      </aside>

      {showDiscard && (
        <DiscardModal
          owed={discardOwed}
          max={hand.resources}
          busy={api.busy}
          onDiscard={(res) => void call('discardForSeven', { resources: res })}
        />
      )}

      {robberPick && (
        <Modal title="Choose a player to steal from" onClose={() => setRobberPick(null)}>
          <p className="mb-3 text-sm text-bone-200/65">
            You steal one random card from the player you choose.
          </p>
          <div className="space-y-2">
            {hexVictims(full, robberPick, myIndex).map((victimUid) => (
              <button
                key={victimUid}
                className="btn-ghost w-full"
                disabled={api.busy}
                onClick={() => {
                  void call('moveRobber', { mode: 'normal', hexId: robberPick, victimUid });
                  setRobberPick(null);
                }}
              >
                {full.players.find((p) => p.uid === victimUid)?.name}
              </button>
            ))}
          </div>
        </Modal>
      )}

      {mercyOpen && full.phase === 'robberMove' && isCurrent && (
        <MercyModal
          bank={full.bank}
          busy={api.busy}
          onClose={() => setMercyOpen(false)}
          onPick={(resource) => {
            void call('moveRobber', { mode: 'desertMercy', resource });
            setMercyOpen(false);
          }}
        />
      )}

      {devModal === 'yearOfPlenty' && (
        <YearOfPlentyModal
          bank={full.bank}
          busy={api.busy}
          onClose={() => setDevModal(null)}
          onPlay={(picked) => {
            void call('playDevelopmentCard', { card: 'yearOfPlenty', payload: { resources: picked } })
              .then((ok) => { if (ok) setDevModal(null); });
          }}
        />
      )}

      {devModal === 'monopoly' && (
        <MonopolyModal
          busy={api.busy}
          onClose={() => setDevModal(null)}
          onPlay={(resource) => {
            void call('playDevelopmentCard', { card: 'monopoly', payload: { resource } })
              .then((ok) => { if (ok) setDevModal(null); });
          }}
        />
      )}

      <ToastStack toasts={toasts} dismiss={dismiss} />
      <FloatingGains batches={gainBatches} />
      <TurnBanner label={turnFlash} />
    </div>
  );
}
