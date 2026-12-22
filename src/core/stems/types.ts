/** Stems (instrument separation): names, the mixer and status. No Node imports (the UI uses it). */

/** The stems, in the order they are stored (channels 2i, 2i+1 of a stems file) and shown. */
export const STEMS = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'] as const;
export type StemName = (typeof STEMS)[number];

export const STEM_LABELS: Record<StemName, string> = {
  vocals: 'Vocals',
  drums: 'Drums',
  bass: 'Bass',
  guitar: 'Guitar',
  piano: 'Keys',
  other: 'Other',
};

/** Stems files are 16-bit, 44.1 kHz (the model's rate), 12 channels: about 1.06 MB a second. */
export const STEMS_SAMPLE_RATE = 44100;
export const STEMS_CHANNELS = STEMS.length * 2;
export const STEMS_BYTES_PER_SECOND = STEMS_SAMPLE_RATE * STEMS_CHANNELS * 2;

export interface StemChannel {
  /** 0–1.5 */
  volume: number;
  mute: boolean;
  solo: boolean;
}

export type Mixer = Record<StemName, StemChannel>;

export const defaultMixer = (): Mixer => Object.fromEntries(STEMS.map((s) => [s, { volume: 1, mute: false, solo: false }])) as Mixer;

/** The gain each stem is played at: soloed stems only, if any; muted ones silent. */
export function stemGains(m: Mixer): number[] {
  const anySolo = STEMS.some((s) => m[s].solo);
  return STEMS.map((s) => (anySolo ? (m[s].solo ? m[s].volume : 0) : m[s].mute ? 0 : m[s].volume));
}

/** True when the mixer changes nothing: then the original recording is played, not the stems. */
export const mixerIsNeutral = (m: Mixer): boolean => stemGains(m).every((g) => g === 1);

/** One separated track. */
export interface StemsTrack {
  trackId: string;
  /** Bytes on disk. */
  bytes: number;
}

export interface StemsStatus {
  running: boolean;
  fraction: number;
  /** What is happening now, for the progress line. */
  stage?: string;
  error?: string;
  done?: boolean;
}
