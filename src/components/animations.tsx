// Event-driven visual effects, built on framer-motion. These components are
// purely decorative — they read from the authoritative event stream (already
// de-duplicated by sequence number in GameScreen) and never drive game state.
// All of them inherit reduced-motion behavior from the app-level MotionConfig.

import { AnimatePresence, motion } from 'framer-motion';
import type { Resource } from '@shared';
import { ResourceIcon } from './ui';

export interface GainBatch {
  id: number;
  gains: { resource: Resource; amount: number }[];
}

/** Resource icons that float up and fade when you produce/receive cards. */
export function FloatingGains({ batches }: { batches: GainBatch[] }) {
  return (
    <div className="pointer-events-none fixed left-1/2 top-24 z-[55] -translate-x-1/2">
      <AnimatePresence>
        {batches.map((batch) => (
          <motion.div
            key={batch.id}
            className="flex gap-3"
            initial={{ y: 24, opacity: 0, scale: 0.7 }}
            animate={{ y: -36, opacity: 1, scale: 1 }}
            exit={{ y: -90, opacity: 0 }}
            transition={{ duration: 1.1, ease: 'easeOut' }}
          >
            {batch.gains.map(({ resource, amount }) => (
              <div key={resource} className="flex flex-col items-center drop-shadow-lg">
                <ResourceIcon resource={resource} size="w-11 h-11" />
                <span className="mt-0.5 rounded-full bg-felt-950/90 px-2 text-sm font-bold text-emerald-300">
                  +{amount}
                </span>
              </div>
            ))}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/** Big "Your turn" / phase flourish that slides in and auto-dismisses. */
export function TurnBanner({ label }: { label: string | null }) {
  return (
    <AnimatePresence>
      {label && (
        <motion.div
          key={label}
          className="pointer-events-none fixed inset-x-0 top-1/3 z-[55] flex justify-center"
          initial={{ opacity: 0, y: -20, scale: 0.85 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, scale: 1.1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 20 }}
        >
          <div className="rounded-2xl border border-brass-400/50 bg-felt-950/90 px-8 py-4 font-display text-3xl font-black text-brass-300 shadow-2xl">
            {label}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
