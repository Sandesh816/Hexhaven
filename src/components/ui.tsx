import type { ReactNode } from 'react';
import { RESOURCES, type Resource, type ResourceCounts } from '@shared';
import { assetManifest } from '../assets/assetManifest';
import { AssetImage } from './AssetImage';

export function Modal({ title, children, onClose }: {
  title: string; children: ReactNode; onClose?: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
      <div className="panel w-full max-w-lg max-h-[88vh] overflow-y-auto scroll-slim">
        <div className="flex items-center justify-between border-b border-brass-500/20 pr-2">
          <h2 className="panel-title text-base">{title}</h2>
          {onClose && (
            <button onClick={onClose} className="text-bone-200/60 hover:text-bone-50 px-2 text-xl" aria-label="Close">
              ×
            </button>
          )}
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function ResourceIcon({ resource, size = 'w-8 h-8' }: { resource: Resource; size?: string }) {
  return (
    <AssetImage
      asset={assetManifest.resources[resource]}
      alt={resource}
      className={`${size} rounded-md object-cover shadow-token`}
    />
  );
}

/** Row of +/- steppers, one per resource, capped per-resource by `max`. */
export function ResourcePicker({ value, onChange, max }: {
  value: ResourceCounts;
  onChange: (next: ResourceCounts) => void;
  max?: Partial<ResourceCounts>;
}) {
  const bump = (r: Resource, delta: number) => {
    const cap = max?.[r] ?? 19;
    const next = Math.max(0, Math.min(cap, value[r] + delta));
    onChange({ ...value, [r]: next });
  };
  return (
    <div className="grid grid-cols-5 gap-2">
      {RESOURCES.map((r) => (
        <div key={r} className="flex flex-col items-center gap-1 bg-felt-950/60 rounded-xl p-2">
          <ResourceIcon resource={r} />
          <div className="flex items-center gap-1.5">
            <button className="btn-ghost !px-2 !py-0.5 text-sm" onClick={() => bump(r, -1)}>−</button>
            <span className="w-5 text-center font-semibold tabular-nums">{value[r]}</span>
            <button className="btn-ghost !px-2 !py-0.5 text-sm" onClick={() => bump(r, 1)}>+</button>
          </div>
          {max && <span className="text-[10px] text-bone-200/50">of {max[r] ?? 0}</span>}
        </div>
      ))}
    </div>
  );
}

export const zeroResources = (): ResourceCounts => ({ lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 });
export const sumResources = (rc: ResourceCounts) => RESOURCES.reduce((a, r) => a + rc[r], 0);