/** The loudness/flatness analysis of the recording: computed once, cached in analysis.json. */
import { computeEnvelope, readAnalysis, writeAnalysis, type Analysis } from '../analysis.js';
import type { Project } from '../model.js';
import type { WavInfo } from '../wav.js';

export class AnalysisCache {
  private analysis: Analysis | null = null;
  private running: Promise<Analysis> | null = null;

  constructor(
    private readonly wav: WavInfo,
    private readonly project: () => Project,
  ) {}

  get(onProgress?: (fraction: number) => void): Promise<Analysis> {
    if (this.analysis) return Promise.resolve(this.analysis);
    this.running ??= (async () => {
      const { source, cache } = this.project();
      let a = await readAnalysis(cache.analysis, source.sha256);
      if (!a || a.totalSamples !== this.wav.totalSamples) {
        a = await computeEnvelope(this.wav, source.sha256, onProgress);
        await writeAnalysis(cache.analysis, a);
      }
      this.analysis = a;
      return a;
    })().finally(() => (this.running = null));
    return this.running;
  }
}
