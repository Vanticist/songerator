import { useEffect, useRef } from 'react';
import { formatSample } from '../lib/format';
import type { Player } from '../lib/player';

/** Playhead time, updated every frame from the player's clock without re-rendering React. */
export function TimeDisplay({ player, sampleRate }: { player: Player; sampleRate: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let last = -1;
    return player.onFrame((pos) => {
      if (pos === last || !ref.current) return;
      last = pos;
      ref.current.textContent = formatSample(pos, sampleRate);
      ref.current.dataset.sample = String(pos);
    });
  }, [player, sampleRate]);
  return <span ref={ref} data-testid="playhead-time" className="w-28 px-2 text-center text-sm tabular text-gray-200" />;
}
