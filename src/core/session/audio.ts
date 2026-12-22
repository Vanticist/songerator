/** Raw samples for the waveform's sample-level zoom. */
import { getSample, readFrames, type WavInfo } from '../wav.js';

export class AudioReader {
  constructor(private readonly wav: WavInfo) {}

  /** Frames [start, start+count) as one Float32Array per channel in -1..1 (at most 1 Mi frames). */
  async read(start: number, count: number): Promise<{ start: number; channels: Float32Array[] }> {
    const s = Math.max(0, Math.floor(start));
    const n = Math.max(0, Math.min(Math.floor(count), this.wav.totalSamples - s, 1 << 20));
    const buf = await readFrames(this.wav, s, n);
    const { channels, bytesPerSample } = this.wav;
    const scale = bytesPerSample === 2 ? 1 / 32768 : 1 / 8388608;
    const out = Array.from({ length: channels }, () => new Float32Array(n));
    for (let f = 0; f < n; f++) {
      for (let ch = 0; ch < channels; ch++) out[ch]![f] = getSample(buf, f, ch, channels, bytesPerSample) * scale;
    }
    return { start: s, channels: out };
  }
}
