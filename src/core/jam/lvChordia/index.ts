/**
 * Chord recognition with LV-Chordia (Jiang, Chen, Li, Xia: "Large-Vocabulary Chord
 * Transcription via Chord Structure Decomposition", ISMIR 2019; MIT, Music X Lab), from
 * OpenMIRLab's ONNX export of the five-model ensemble. The pipeline follows LV-Chordia's
 * JavaScript entry: tuning → hybrid CQT → model → decoder, with the default dictionary of
 * 301 chords (major, minor, 7ths, 9ths, 11ths, 13ths, sus, dim, aug, and bass notes).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { InferenceSession } from 'onnxruntime-node';
import type { ChordRecognizer, ChordResult } from '../engines.js';
import { createSession, ort, type Device } from '../../ml/onnx.js';
import { hybridCqt, hydratePlan, type Plan, type PlanMeta } from './cqt.js';
import { decodeChords, type DictionaryEntry } from './decoder.js';
import { createHalver } from './soxr.js';
import { estimateTuning } from './tuning.js';

const HEADS: [string, number][] = [
  ['triad', 73],
  ['bass', 13],
  ['seventh', 4],
  ['ninth', 4],
  ['eleventh', 3],
  ['thirteenth', 3],
];

export class LvChordia implements ChordRecognizer {
  readonly id = 'lv-chordia-submission';
  private readonly plans = new Map<number, Plan>();

  private constructor(
    private readonly dir: string,
    private readonly session: InferenceSession,
    private readonly dictionary: DictionaryEntry[],
    private readonly halve: (x: Float32Array) => Float32Array,
  ) {}

  static async load(dir: string, device: Device): Promise<LvChordia> {
    const dictionary = JSON.parse(await readFile(join(dir, 'chords.json'), 'utf8')) as DictionaryEntry[];
    if (dictionary.length !== 301) throw new Error('Unexpected chord dictionary');
    const [session, halve] = await Promise.all([createSession(join(dir, 'lv_chordia.onnx'), device), createHalver()]);
    return new LvChordia(dir, session, dictionary, halve);
  }

  /** A sample input for timing devices: 60 s of features. */
  static sampleFeeds() {
    const frames = 2584;
    return { cqt: new (ort().Tensor)('float32', new Float32Array(frames * 288).fill(0.01), [frames, 288]) };
  }

  private async plan(binIndex: number): Promise<Plan> {
    const cached = this.plans.get(binIndex);
    if (cached) return cached;
    const name = `plan-${String(binIndex).padStart(2, '0')}`;
    const meta = JSON.parse(await readFile(join(this.dir, 'dsp', `${name}.json`), 'utf8')) as PlanMeta;
    const bin = await readFile(join(this.dir, 'dsp', `${name}.bin`));
    if (meta.binIndex !== binIndex || bin.byteLength !== meta.dataBytes) throw new Error(`Chord table ${name} does not match`);
    const plan = hydratePlan(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
    this.plans.set(binIndex, plan);
    return plan;
  }

  async recognise(pcm: Float32Array): Promise<ChordResult> {
    if (pcm.length < 2) return { chords: [], tuning: 0 };
    const tuning = estimateTuning(pcm);
    const features = hybridCqt(pcm, await this.plan(tuning.binIndex), this.halve);
    const out = await this.session.run({ cqt: new (ort().Tensor)('float32', features.data, [features.frames, 288]) });
    const probs = HEADS.map(([name]) => out[name]!.data as Float32Array);
    return {
      chords: decodeChords(
        probs,
        HEADS.map(([, w]) => w),
        features.frames,
        this.dictionary,
      ),
      tuning: tuning.tuning,
    };
  }

  dispose(): Promise<void> {
    return this.session.release();
  }
}
