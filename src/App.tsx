import { useEffect, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { callable } from './firebase';
import { useAuth } from './hooks/useGame';
import { GameScreen } from './components/GameScreen';

function userFacingError(error: unknown): string {
  if (!(error instanceof Error)) return 'Something went wrong.';
  if (error.message.includes('auth/configuration-not-found')) {
    return 'Firebase Anonymous Auth is not enabled for this project. In Firebase Console, open Authentication > Sign-in method and enable Anonymous.';
  }
  if (error.message.includes('auth/admin-restricted-operation')) {
    return 'Anonymous sign-in is disabled or restricted in Firebase Authentication settings.';
  }
  return error.message.replace(/^Firebase: /, '');
}

function useHashGameId(): [string | null, (id: string | null) => void] {
  const read = () => {
    const m = window.location.hash.match(/^#\/g\/([A-Za-z0-9]{4,12})/);
    return m ? m[1].toUpperCase() : null;
  };
  const [gameId, setGameId] = useState<string | null>(read);
  useEffect(() => {
    const onHash = () => setGameId(read());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const navigate = (id: string | null) => {
    window.location.hash = id ? `#/g/${id}` : '';
    setGameId(id);
  };
  return [gameId, navigate];
}

function Home({ name, setName, onEnterGame }: {
  name: string;
  setName: (n: string) => void;
  onEnterGame: (gameId: string) => void;
}) {
  const { signIn } = useAuth();
  const [joinCode, setJoinCode] = useState('');
  const [mercy, setMercy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    if (!name.trim()) { setError('Pick a name first.'); return; }
    setBusy(true); setError(null);
    try { await fn(); } catch (e) {
      setError(userFacingError(e));
    } finally { setBusy(false); }
  };

  const create = () => run(async () => {
    await signIn(name.trim());
    const { gameId } = await callable<{ name: string; desertMercyRobber: boolean }, { gameId: string }>('createGame')({
      name: name.trim(), desertMercyRobber: mercy,
    });
    onEnterGame(gameId);
  });

  const join = () => run(async () => {
    await signIn(name.trim());
    const { gameId } = await callable<{ name: string; gameId: string }, { gameId: string }>('joinGame')({
      name: name.trim(), gameId: joinCode.trim().toUpperCase(),
    });
    onEnterGame(gameId);
  });

  return (
    <div className="min-h-full flex items-center justify-center p-6">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="font-display text-5xl font-black text-brass-300 tracking-tight">Hexhaven</div>
          <p className="text-bone-200/70 mt-2">Settle the island with three of your favorite rivals.</p>
        </div>

        <div className="panel p-5 space-y-4">
          <label className="block">
            <span className="text-sm text-bone-200/70">Your name at the table</span>
            <input
              className="input mt-1" value={name} maxLength={32}
              onChange={(e) => setName(e.target.value)} placeholder="e.g. Brick Baroness"
            />
          </label>

          <div className="border-t border-brass-500/20 pt-4 space-y-3">
            <label className="flex items-center gap-3 text-sm cursor-pointer">
              <input type="checkbox" checked={mercy} onChange={(e) => setMercy(e.target.checked)}
                className="accent-brass-400 w-4 h-4" />
              <span>
                House rule: <span className="text-brass-300 font-semibold">Desert Mercy robber</span>
                <span className="text-bone-200/50"> (optional, off by default)</span>
              </span>
            </label>
            <button className="btn-brass w-full" disabled={busy} onClick={create}>
              Create a new game
            </button>
          </div>

          <div className="border-t border-brass-500/20 pt-4 flex gap-2">
            <input
              className="input uppercase tracking-[0.3em] font-semibold" placeholder="CODE"
              value={joinCode} maxLength={6} onChange={(e) => setJoinCode(e.target.value)}
            />
            <button className="btn-ghost shrink-0" disabled={busy || joinCode.trim().length < 4} onClick={join}>
              Join
            </button>
          </div>

          {error && <p className="text-red-300 text-sm">{error}</p>}
        </div>

        <p className="text-center text-xs text-bone-200/40 mt-6">
          3–4 players · first to 10 victory points · dice are rolled on the server.
        </p>
      </div>
    </div>
  );
}

export default function App() {
  const { user, ready } = useAuth();
  const [gameId, navigate] = useHashGameId();
  const [name, setName] = useState('');

  useEffect(() => {
    if (user?.displayName && !name) setName(user.displayName);
  }, [user, name]);

  // reducedMotion="user" makes every framer-motion animation honor the OS
  // prefers-reduced-motion setting automatically (transforms/opacity are
  // skipped, layout snaps instantly).
  return (
    <MotionConfig reducedMotion="user">
      {!ready ? (
        <div className="min-h-full flex items-center justify-center text-bone-200/60">Setting the table…</div>
      ) : gameId && user ? (
        <GameScreen gameId={gameId} uid={user.uid} onLeave={() => navigate(null)} />
      ) : (
        <Home name={name} setName={setName} onEnterGame={(id) => navigate(id)} />
      )}
    </MotionConfig>
  );
}
