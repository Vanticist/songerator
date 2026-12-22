/** The stems mixer: per instrument, mute (M), solo (S) and volume. Shared by the Stems and Jam panels. */
import { STEMS, STEM_LABELS, defaultMixer, mixerIsNeutral, type Mixer as MixerState, type StemName } from '../../../core/stems/types';

interface Props {
  mixer: MixerState;
  onChange: (m: MixerState) => void;
  /** One line of small buttons (Jam panel) instead of strips with sliders. */
  compact?: boolean;
}

const TIPS: Partial<Record<StemName, string>> = {
  piano: 'Keys: piano and keyboards. The model is weakest here: expect some bleed from other instruments.',
  other: 'Everything the other stems do not cover (synths, horns, strings, crowd…)',
};

export function Mixer({ mixer, onChange, compact }: Props) {
  const set = (s: StemName, patch: Partial<MixerState[StemName]>) => onChange({ ...mixer, [s]: { ...mixer[s], ...patch } });
  const anySolo = STEMS.some((s) => mixer[s].solo);
  const btn = (on: boolean, color: string) =>
    `rounded px-1.5 text-xs font-semibold ${on ? `${color} text-black` : 'bg-white/5 text-gray-400 hover:bg-white/10'}`;

  return (
    <div data-testid="mixer" className={`flex items-center ${compact ? 'gap-2' : 'gap-3'}`}>
      {STEMS.map((s) => {
        const silent = anySolo ? !mixer[s].solo : mixer[s].mute;
        return (
          <div key={s} className={`flex items-center gap-1 ${compact ? '' : 'flex-col rounded bg-white/5 px-2 py-1.5'}`} title={TIPS[s]}>
            <span className={`text-xs ${silent ? 'text-gray-500 line-through' : 'text-gray-200'}`}>{STEM_LABELS[s]}</span>
            <span className="flex gap-0.5">
              <button
                data-testid={`mute-${s}`}
                className={btn(mixer[s].mute, 'bg-red-400')}
                onClick={() => set(s, { mute: !mixer[s].mute })}
                title={`Mute ${STEM_LABELS[s]}`}
              >
                M
              </button>
              <button
                data-testid={`solo-${s}`}
                className={btn(mixer[s].solo, 'bg-amber-300')}
                onClick={() => set(s, { solo: !mixer[s].solo })}
                title={`Solo ${STEM_LABELS[s]}`}
              >
                S
              </button>
            </span>
            {!compact && (
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={mixer[s].volume}
                onChange={(e) => set(s, { volume: Number(e.target.value) })}
                onDoubleClick={() => set(s, { volume: 1 })}
                className="w-20 accent-accent-500"
                title={`${STEM_LABELS[s]} volume ${Math.round(mixer[s].volume * 100)}% (double-click: 100%)`}
              />
            )}
          </div>
        );
      })}
      {!mixerIsNeutral(mixer) && (
        <button
          className="rounded bg-white/5 px-2 py-0.5 text-xs hover:bg-white/10"
          onClick={() => onChange(defaultMixer())}
          title="Back to the original recording"
        >
          Reset
        </button>
      )}
    </div>
  );
}
