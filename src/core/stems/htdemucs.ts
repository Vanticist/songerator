/**
 * HT-Demucs 6-stem (Rouard, Massa, Défossez, ICASSP 2023; Meta, MIT), as ONNX: the STFT is
 * inside the graph, so it takes and returns plain stereo audio, 7.8 s at 44.1 kHz at a time.
 */
import { join } from 'node:path';
import type { InferenceSession, Tensor } from 'onnxruntime-node';
import { createSession, ort, type Device } from '../ml/onnx.js';
import type { StemSeparator } from './separator.js';
import type { StemName } from './types.js';

export const HTDEMUCS_FILE = 'htdemucs_6s_fp16weights.onnx';
const SEGMENT = 343_980;

export class HtDemucs implements StemSeparator {
  readonly sampleRate = 44100;
  readonly segment = SEGMENT;
  readonly stems: readonly StemName[] = ['drums', 'bass', 'other', 'vocals', 'guitar', 'piano'];

  private constructor(private readonly session: InferenceSession) {}

  static async load(dir: string, device: Device): Promise<HtDemucs> {
    return new HtDemucs(await createSession(join(dir, HTDEMUCS_FILE), device));
  }

  /** Inputs for timing a device. */
  static sampleFeeds(): Record<string, Tensor> {
    const x = new Float32Array(2 * SEGMENT);
    for (let i = 0; i < x.length; i++) x[i] = Math.sin(i * 0.01) * 0.3;
    return { mix: new (ort().Tensor)('float32', x, [1, 2, SEGMENT]) };
  }

  async separate(mix: Float32Array): Promise<Float32Array> {
    const out = await this.session.run({ mix: new (ort().Tensor)('float32', mix, [1, 2, SEGMENT]) });
    return out.stems!.data as Float32Array;
  }

  async dispose(): Promise<void> {
    await this.session.release();
  }
}
