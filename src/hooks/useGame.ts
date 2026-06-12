// React hooks for auth, live game data, and Cloud Function calls.

import {
  onAuthStateChanged, signInAnonymously, updateProfile, type User,
} from 'firebase/auth';
import {
  collection, doc, limit, onSnapshot, orderBy, query, type DocumentData,
} from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PrivateHand, PublicGameState, TradeOffer } from '@shared';
import { auth, callable, db } from '../firebase';

// --- Auth ---------------------------------------------------------------------

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => onAuthStateChanged(auth, (u) => { setUser(u); setReady(true); }), []);

  const signIn = useCallback(async (name: string) => {
    const cred = auth.currentUser ? { user: auth.currentUser } : await signInAnonymously(auth);
    await updateProfile(cred.user, { displayName: name });
    setUser({ ...cred.user, displayName: name } as User);
    return cred.user;
  }, []);

  return { user, ready, signIn };
}

// --- Callables ------------------------------------------------------------------

export interface GameApi {
  busy: boolean;
  error: string | null;
  clearError: () => void;
  call: <T extends Record<string, unknown>>(name: string, data: T) => Promise<boolean>;
}

/** Wraps callables with shared busy/error state for clean UI feedback. */
export function useGameApi(gameId: string | null): GameApi {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const call = useCallback(async (name: string, data: Record<string, unknown>) => {
    if (!gameId) return false;
    setBusy(true);
    setError(null);
    try {
      await callable(name)({ gameId, ...data });
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Firebase: /, '') : 'Something went wrong.');
      return false;
    } finally {
      setBusy(false);
    }
  }, [gameId]);

  return { busy, error, clearError: () => setError(null), call };
}

// --- Live game data --------------------------------------------------------------

export interface GameDoc extends PublicGameState {
  hostUid: string;
  memberUids: string[];
  lobbyPlayers?: { uid: string; name: string }[];
}

export interface ChatMessage {
  id: string;
  system: boolean;
  senderUid: string | null;
  senderName: string;
  text: string;
  createdAt?: { toMillis: () => number };
}

export interface EventDoc {
  id: string;
  type: string;
  text: string;
  player?: number;
  seq: number;
  data?: Record<string, unknown>;
}

export function useGame(gameId: string | null, uid: string | null) {
  const [game, setGame] = useState<GameDoc | null>(null);
  const [hand, setHand] = useState<PrivateHand | null>(null);
  const [events, setEvents] = useState<EventDoc[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!gameId || !uid) return;
    setGame(null); setHand(null); setEvents([]); setChat([]); setMissing(false);

    const unsubs = [
      onSnapshot(doc(db, 'games', gameId), (snap) => {
        if (!snap.exists()) { setMissing(true); return; }
        setGame(snap.data() as GameDoc);
      }, () => setMissing(true)),

      onSnapshot(doc(db, 'games', gameId, 'players', uid), (snap) => {
        setHand(snap.exists() ? (snap.data() as PrivateHand) : null);
      }),

      onSnapshot(
        query(collection(db, 'games', gameId, 'events'), orderBy('seq', 'desc'), limit(60)),
        (snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as DocumentData) })) as EventDoc[];
          setEvents(rows.reverse());
        },
      ),

      onSnapshot(
        query(collection(db, 'games', gameId, 'chat'), orderBy('createdAt', 'asc'), limit(200)),
        (snap) => {
          setChat(snap.docs.map((d) => ({ id: d.id, ...(d.data() as DocumentData) })) as ChatMessage[]);
        },
      ),
    ];
    return () => unsubs.forEach((u) => u());
  }, [gameId, uid]);

  useEffect(() => {
    if (!gameId || !uid) return;
    const ping = () => {
      void callable('heartbeat')({ gameId }).catch(() => {
        // Presence should never interrupt game play; snapshots/callables surface
        // actionable errors elsewhere.
      });
    };
    ping();
    const id = window.setInterval(ping, 30_000);
    const onVisibility = () => { if (document.visibilityState === 'visible') ping(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [gameId, uid]);

  const myIndex = useMemo(
    () => (game?.players && uid ? game.players.findIndex((p) => p.uid === uid) : -1),
    [game, uid],
  );

  const openTrades: TradeOffer[] = useMemo(
    () => (game?.trades ?? []).filter((t) => t.status === 'open'),
    [game],
  );

  return { game, hand, events, chat, missing, myIndex, openTrades };
}

// --- Misc ------------------------------------------------------------------------

/** Auto-scroll a log/chat container as new content arrives. */
export function useStickToBottom(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [dep]);
  return ref;
}
