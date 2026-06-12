import { AnimatePresence, motion } from 'framer-motion';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { useEffect, useRef, useState } from 'react';
import { MAX_CHAT_LENGTH, ROLL_WAYS } from '@shared';
import { playerColorHex } from '../assets/assetManifest';
import { db } from '../firebase';
import {
  useStickToBottom, type ChatMessage, type EventDoc, type GameDoc,
} from '../hooks/useGame';
import type { useVoice } from '../hooks/useVoice';
import { usePrefersReducedMotion } from './toasts';

// --- Players ----------------------------------------------------------------------

export function PlayersPanel({ game, myIndex }: { game: GameDoc; myIndex: number }) {
  return (
    <div className="panel">
      <h2 className="panel-title">Players</h2>
      <div className="px-3 pb-3 space-y-2">
        {game.players.map((p, i) => {
          const current = game.phase !== 'finished' && i === game.currentPlayer;
          return (
            <div
              key={p.uid}
              className={`rounded-xl px-3 py-2 border transition-colors ${
                current ? 'border-brass-400 bg-felt-800 turn-glow' : 'border-transparent bg-felt-950/50'
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  className="w-3.5 h-3.5 rounded-full ring-2 ring-black/30 shrink-0"
                  style={{ background: playerColorHex[p.color] }}
                />
                <span className="font-semibold truncate">
                  {p.name}{i === myIndex && <span className="text-bone-200/50"> (you)</span>}
                </span>
                {current && <span className="ml-auto text-brass-300 text-xs font-semibold uppercase tracking-wider">turn</span>}
                {p.mustDiscard > 0 && (
                  <span className="ml-auto text-red-300 text-xs">discarding {p.mustDiscard}…</span>
                )}
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-bone-200/70 mt-1 pl-5">
                <span title="Victory points (visible)">★ {p.publicVictoryPoints} VP</span>
                <span title="Resource cards">🎴 {p.resourceCount}</span>
                <span title="Development cards">🃏 {p.devCardCount}</span>
                <span title="Knights played">⚔️ {p.playedKnights}</span>
                <span title="Longest continuous road">🛤️ {p.longestRoadLength}</span>
                {game.largestArmy?.player === i && <span className="text-brass-300">Largest Army</span>}
                {game.longestRoad?.player === i && <span className="text-brass-300">Longest Road</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// --- Dice -------------------------------------------------------------------------

function Die({ value, rolling }: { value: number; rolling: boolean }) {
  const spots: Record<number, [number, number][]> = {
    1: [[50, 50]],
    2: [[30, 30], [70, 70]],
    3: [[28, 28], [50, 50], [72, 72]],
    4: [[30, 30], [70, 30], [30, 70], [70, 70]],
    5: [[30, 30], [70, 30], [50, 50], [30, 70], [70, 70]],
    6: [[30, 28], [70, 28], [30, 50], [70, 50], [30, 72], [70, 72]],
  };
  return (
    <motion.svg
      viewBox="0 0 100 100"
      className="w-12 h-12"
      animate={rolling
        ? { rotate: [-12, 12, -12], y: [0, -3, 0], scale: 1 }
        : { rotate: 0, y: 0, scale: [1.18, 1] }}
      transition={rolling
        ? { duration: 0.18, repeat: Infinity, ease: 'linear' }
        : { type: 'spring', stiffness: 380, damping: 14 }}
    >
      <rect x="4" y="4" width="92" height="92" rx="18" fill="#f7f2e7" stroke="#171410" strokeWidth="4" />
      {spots[value]?.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="9" fill="#171410" />)}
    </motion.svg>
  );
}

export function DicePanel({ game }: { game: GameDoc }) {
  const [showOdds, setShowOdds] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const d = game.dice;

  // Purely visual: when a server-authoritative roll arrives, briefly show the
  // dice tumbling through random faces before revealing the real result.
  const [tumble, setTumble] = useState<{ d1: number; d2: number } | null>(null);
  const rollKey = d ? `${d.d1}-${d.d2}-${game.turnNumber}` : null;
  const seenKey = useRef<string | null>(rollKey);
  useEffect(() => {
    if (!rollKey || rollKey === seenKey.current) return;
    seenKey.current = rollKey;
    if (reducedMotion) return;
    setTumble({ d1: 1 + Math.floor(Math.random() * 6), d2: 1 + Math.floor(Math.random() * 6) });
    let ticks = 0;
    const id = window.setInterval(() => {
      ticks += 1;
      if (ticks > 6) {
        window.clearInterval(id);
        setTumble(null);
        return;
      }
      setTumble({
        d1: 1 + Math.floor(Math.random() * 6),
        d2: 1 + Math.floor(Math.random() * 6),
      });
    }, 90);
    return () => window.clearInterval(id);
  }, [rollKey, reducedMotion]);

  const shown = tumble ?? d;
  return (
    <div className="panel">
      <div className="flex items-center justify-between pr-3">
        <h2 className="panel-title">Dice</h2>
        <button className="text-xs text-bone-200/60 hover:text-brass-300" onClick={() => setShowOdds((s) => !s)}>
          {showOdds ? 'hide odds' : 'show odds'}
        </button>
      </div>
      <div className="px-4 pb-3">
        {d && shown ? (
          <div className="flex items-center gap-3">
            <Die value={shown.d1} rolling={!!tumble} />
            <Die value={shown.d2} rolling={!!tumble} />
            {tumble ? (
              <div className="font-display text-4xl font-bold text-brass-300/40 ml-1">?</div>
            ) : (
              <>
                <motion.div
                  key={`${d.d1}-${d.d2}-${game.turnNumber}`}
                  className="font-display text-4xl font-bold text-brass-300 ml-1"
                  initial={{ scale: 0.4, opacity: 0 }}
                  animate={{ scale: [1.4, 1], opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 300, damping: 16 }}
                >
                  {d.total}
                </motion.div>
                <div className="text-xs text-bone-200/60 ml-auto text-right">
                  {ROLL_WAYS[d.total]}/36 chance<br />({((ROLL_WAYS[d.total] / 36) * 100).toFixed(1)}%)
                </div>
              </>
            )}
          </div>
        ) : (
          <p className="text-sm text-bone-200/50 py-2">No roll yet this turn.</p>
        )}
        {showOdds && (
          <div className="mt-3 space-y-1">
            {Object.entries(ROLL_WAYS).map(([total, ways]) => (
              <div key={total} className="flex items-center gap-2 text-xs">
                <span className="w-5 text-right tabular-nums text-bone-200/70">{total}</span>
                <div className="flex-1 h-2 bg-felt-950 rounded-full overflow-hidden">
                  <div className="h-full bg-brass-400/80" style={{ width: `${(ways / 6) * 100}%` }} />
                </div>
                <span className="w-10 tabular-nums text-bone-200/50">{ways}/36</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// --- Event log ----------------------------------------------------------------------

export function EventLog({ events }: { events: EventDoc[] }) {
  const ref = useStickToBottom(events.length);
  return (
    <div className="panel flex flex-col min-h-0">
      <h2 className="panel-title">Event log</h2>
      <div ref={ref} className="px-4 pb-3 overflow-y-auto scroll-slim max-h-44 space-y-1 text-sm">
        {events.length === 0 && <p className="text-bone-200/40">The island is quiet…</p>}
        {events.map((e) => (
          <p key={e.id} className="text-bone-200/80 leading-snug">
            <span className="text-brass-400/70 mr-1">›</span>{e.text}
          </p>
        ))}
      </div>
    </div>
  );
}

// --- Chat -----------------------------------------------------------------------------

export function ChatPanel({ game, gameId, uid, chat, myName }: {
  game: GameDoc; gameId: string; uid: string; chat: ChatMessage[]; myName: string;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ref = useStickToBottom(chat.length);

  const sendMessage = async () => {
    const t = text.trim();
    if (!t || t.length > MAX_CHAT_LENGTH) return;
    setText('');
    setError(null);
    try {
      await addDoc(collection(db, 'games', gameId, 'chat'), {
        system: false,
        senderUid: uid,
        senderName: myName,
        text: t,
        createdAt: serverTimestamp(),
      });
    } catch {
      setText(t);
      setError('Message could not be sent. Check your connection and try again.');
    }
  };

  const nameOf = (m: ChatMessage) =>
    game.players.find((p) => p.uid === m.senderUid)?.name
      ?? game.lobbyPlayers?.find((p) => p.uid === m.senderUid)?.name
      ?? m.senderName;

  return (
    <div className="panel flex flex-col min-h-0">
      <h2 className="panel-title">Table talk</h2>
      <div ref={ref} className="px-4 overflow-y-auto scroll-slim flex-1 max-h-56 space-y-1.5 text-sm">
        {chat.map((m) => {
          const ts = m.createdAt ? new Date(m.createdAt.toMillis()) : null;
          const time = ts ? ts.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
          return m.system ? (
            <p key={m.id} className="text-brass-300/70 italic text-xs">{m.text}</p>
          ) : (
            <p key={m.id} className="leading-snug">
              <span className="font-semibold text-brass-300">{nameOf(m)}</span>
              <span className="text-bone-200/40 text-[10px] ml-1.5">{time}</span>
              <br />
              <span className="text-bone-100/90">{m.text}</span>
            </p>
          );
        })}
        {chat.length === 0 && <p className="text-bone-200/40">Say hello!</p>}
      </div>
      <div className="p-3 flex gap-2">
        <input
          className="input !py-1.5 text-sm"
          placeholder={`Message (max ${MAX_CHAT_LENGTH})`}
          value={text}
          maxLength={MAX_CHAT_LENGTH}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void sendMessage(); }}
        />
        <button className="btn-brass !px-3 !py-1.5 text-sm" onClick={() => void sendMessage()} disabled={!text.trim()}>
          Send
        </button>
      </div>
      {error && <p className="px-3 pb-3 text-xs text-red-300">{error}</p>}
    </div>
  );
}

// --- Voice -----------------------------------------------------------------------------

export function VoicePanel({ voice, game }: { voice: ReturnType<typeof useVoice>; game: GameDoc }) {
  const nameOf = (uid: string) =>
    game.players.find((p) => p.uid === uid)?.name
      ?? game.lobbyPlayers?.find((p) => p.uid === uid)?.name
      ?? 'Player';

  return (
    <div className="panel">
      <h2 className="panel-title">Voice</h2>
      <div className="px-4 pb-3 space-y-2">
        {voice.status === 'off' && (
          <button className="btn-ghost w-full text-sm" onClick={() => void voice.join()}>
            🎙️ Join voice chat
          </button>
        )}
        {voice.status === 'connecting' && <p className="text-sm text-bone-200/60">Connecting microphone…</p>}
        {voice.status === 'denied' && (
          <p className="text-sm text-red-300">
            Microphone access was denied. Allow it in your browser settings, then try again.
          </p>
        )}
        {voice.status === 'error' && <p className="text-sm text-red-300">Voice connection failed. Try rejoining.</p>}
        {voice.status === 'on' && (
          <>
            <div className="flex gap-2">
              <button className="btn-ghost flex-1 text-sm" onClick={voice.toggleMute}>
                {voice.muted ? '🔇 Unmute' : '🎙️ Mute'}
              </button>
              <button className="btn-danger flex-1 text-sm" onClick={() => void voice.leave()}>
                Leave
              </button>
            </div>
            <p className="text-xs text-bone-200/60">
              In voice: you{voice.connectedPeers.length > 0 && (
                <> + {voice.connectedPeers.map(nameOf).join(', ')}</>
              )}
            </p>
          </>
        )}
        {(voice.status === 'denied' || voice.status === 'error') && (
          <button className="btn-ghost w-full text-sm" onClick={() => void voice.join()}>Try again</button>
        )}
      </div>
    </div>
  );
}
