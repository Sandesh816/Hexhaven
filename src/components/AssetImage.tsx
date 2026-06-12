import { useEffect, useState } from 'react';
import type { AssetEntry } from '../assets/assetManifest';

/** An <img> that swaps to the manifest's vector placeholder if the file at
 *  /public/assets/catan/... is missing. The game never breaks on absent art. */
export function AssetImage({ asset, alt, className }: {
  asset: AssetEntry; alt: string; className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [asset.src]);
  return (
    <img
      src={failed ? asset.fallback : asset.src}
      alt={alt}
      className={className}
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}