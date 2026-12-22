/** The line being sung at the playhead, shown over the waveform while a transcript exists. */
import { useEffect, useState } from 'react';
import type { Transcript } from '../../../shared/api';
import type { Player } from '../lib/player';

export function LyricLine({ transcript, player, sampleRate }: { transcript: Transcript; player: Player; sampleRate: number }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let last: string | null = null;
    const words = transcript.segments.filter((s) => !s.nonSpeech);
    return player.onFrame((pos) => {
      const t = pos / sampleRate;
      // Segments are sorted by time: find the one around t.
      let lo = 0;
      let hi = words.length - 1;
      let hit: string | null = null;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const s = words[mid]!;
        if (t < s.start) hi = mid - 1;
        else if (t >= s.end) lo = mid + 1;
        else {
          hit = s.text;
          break;
        }
      }
      if (hit !== last) {
        last = hit;
        setText(hit);
      }
    });
  }, [transcript, player, sampleRate]);
  if (!text) return null;
  return (
    <div
      data-testid="lyric-line"
      className="pointer-events-none absolute bottom-2 left-1/2 max-w-[80%] -translate-x-1/2 truncate rounded bg-black/60 px-3 py-1 text-sm text-gray-100"
    >
      ♪ {text}
    </div>
  );
}
