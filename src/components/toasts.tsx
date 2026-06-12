// Lightweight toast notifications + reduced-motion helper.
// Toasts are purely visual feedback; game state always comes from Firestore.

import { useCallback, useEffect, useRef, useState } from 'react';

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
}

export function useToasts(limit = 4) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const push = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = nextId.current++;
    setToasts((prev) => [...prev.slice(-(limit - 1)), { id, kind, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, [limit]);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return { toasts, push, dismiss };
}

const kindStyles: Record<Toast['kind'], string> = {
  info: 'border-brass-500/40 bg-felt-900/95 text-bone-100',
  success: 'border-emerald-400/50 bg-emerald-950/90 text-emerald-100',
  error: 'border-red-400/50 bg-red-950/90 text-red-100',
};

export function ToastStack({ toasts, dismiss }: {
  toasts: Toast[];
  dismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2">
      {toasts.map((t) => (
        <button
          key={t.id}
          onClick={() => dismiss(t.id)}
          className={`toast-in pointer-events-auto rounded-lg border px-3 py-2 text-left text-sm shadow-xl ${kindStyles[t.kind]}`}
        >
          {t.text}
        </button>
      ))}
    </div>
  );
}

/** Respect the user's prefers-reduced-motion setting for JS-driven animation. */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}
