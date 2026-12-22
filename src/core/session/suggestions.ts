/**
 * Split suggestions (FR-09): from the silence detector or proposed by an AI (FR-15). They are
 * not markers until the user accepts them.
 */
import { suggestSplits, type SplitSuggestion, type SuggestOptions } from '../analysis.js';
import { addMarker, type Marker, type Suggestion } from '../model.js';
import { formatTime } from '../time.js';
import type { AnalysisCache } from './analysis.js';
import { placeMarker, type EditContext } from './context.js';
import type { SessionState } from './state.js';

export interface Proposal {
  seconds: number;
  title?: string;
  reason?: string;
  confidence?: number;
}

export interface SkippedProposal {
  seconds: number;
  title: string;
  why: string;
}

export class SuggestionEdits {
  constructor(
    private readonly ctx: EditContext,
    private readonly analysis: AnalysisCache,
  ) {}

  /** Suggestions for these settings, without changing the project (for a live preview). */
  async preview(opts?: Partial<SuggestOptions>): Promise<SplitSuggestion[]> {
    return this.detect(await this.analysis.get(), this.options(opts));
  }

  /** Replace the current suggestions with fresh ones from the detector (one undo step). */
  async suggest(opts?: Partial<SuggestOptions>, onProgress?: (fraction: number) => void): Promise<SessionState> {
    const o = this.options(opts);
    const list = this.detect(await this.analysis.get(onProgress), o);
    const p = this.ctx.project;
    const settings = { ...p.settings, suggestThresholdDb: o.thresholdDb, suggestMinSilenceSec: o.minSilenceSec };
    return this.ctx.commit({ ...p, settings, suggestions: list.map((x) => ({ ...x, origin: 'detector' as const })) }, `Suggest splits (${list.length})`);
  }

  /** The suggestion becomes a marker (keeping its origin and title), snapped. `at` = where it was dragged. */
  async accept(sample: number, at?: number): Promise<{ state: SessionState; marker: Marker }> {
    const p = this.ctx.project;
    const sug = p.suggestions.find((x) => x.sample === sample);
    if (!sug) throw new Error('That suggestion no longer exists');
    const s = await placeMarker(this.ctx, at ?? sample);
    const next = { ...addMarker(p, { sample: s, origin: sug.origin, title: sug.title ?? '' }), suggestions: p.suggestions.filter((x) => x !== sug) };
    return { state: this.ctx.commit(next, 'Accept suggestion'), marker: next.markers.find((m) => m.sample === s)! };
  }

  reject(sample: number): SessionState {
    const p = this.ctx.project;
    const list = p.suggestions.filter((x) => x.sample !== sample);
    if (list.length === p.suggestions.length) return this.ctx.state;
    return this.ctx.commit({ ...p, suggestions: list }, 'Reject suggestion');
  }

  /** Accept every suggestion that fits (at least 1 s from markers and each other), as one step. */
  async acceptAll(): Promise<{ state: SessionState; accepted: number }> {
    let p = this.ctx.project;
    let accepted = 0;
    for (const sug of [...p.suggestions].sort((a, b) => a.sample - b.sample)) {
      try {
        p = addMarker(p, { sample: await placeMarker(this.ctx, sug.sample), origin: sug.origin, title: sug.title ?? '' });
        accepted++;
      } catch {
        /* too close to a marker: skip */
      }
    }
    return { state: this.ctx.commit({ ...p, suggestions: [] }, `Accept ${accepted} suggestions`), accepted };
  }

  clear(): SessionState {
    const p = this.ctx.project;
    if (!p.suggestions.length) return this.ctx.state;
    return this.ctx.commit({ ...p, suggestions: [] }, 'Clear suggestions');
  }

  /**
   * AI proposals become suggestions (origin "ai") with their titles. Proposals outside the
   * recording or within 1 s of a marker or another proposal are skipped and reported. One undo step.
   */
  propose(list: Proposal[], opts: { replace: boolean; by?: string }): { state: SessionState; added: Suggestion[]; skipped: SkippedProposal[] } {
    const { project: p, wav } = this.ctx;
    const sr = wav.sampleRate;
    const kept = opts.replace ? [] : [...p.suggestions];
    const added: Suggestion[] = [];
    const skipped: SkippedProposal[] = [];
    for (const x of [...list].sort((a, b) => a.seconds - b.seconds)) {
      const title = (x.title ?? '').trim();
      const sample = Math.round(x.seconds * sr);
      const skip = (why: string) => skipped.push({ seconds: x.seconds, title, why });
      if (!Number.isFinite(sample) || sample < 0 || sample >= wav.totalSamples) {
        skip(`outside the recording (0 to ${formatTime(wav.totalSamples / sr)})`);
        continue;
      }
      const ti = p.markers.findIndex((m) => Math.abs(m.sample - sample) < sr);
      if (ti >= 0) {
        skip(`within 1 s of track ${ti + 1} at ${formatTime(p.markers[ti]!.sample / sr)}; to name an existing track use set_metadata`);
        continue;
      }
      if ([...kept, ...added].some((s) => Math.abs(s.sample - sample) < sr)) {
        skip('within 1 s of another proposal');
        continue;
      }
      added.push({
        sample,
        reason: (x.reason ?? '').trim() || 'proposed',
        confidence: Math.max(0, Math.min(1, x.confidence ?? 0.8)),
        origin: 'ai',
        ...(title ? { title } : {}),
      });
    }
    const suggestions = [...kept, ...added].sort((a, b) => a.sample - b.sample);
    return { state: this.ctx.commit({ ...p, suggestions }, `${opts.by ?? 'AI'}: propose ${added.length} markers`), added, skipped };
  }

  private options(opts?: Partial<SuggestOptions>): SuggestOptions {
    const s = this.ctx.project.settings;
    return { thresholdDb: opts?.thresholdDb ?? s.suggestThresholdDb, minSilenceSec: opts?.minSilenceSec ?? s.suggestMinSilenceSec };
  }

  private detect(a: Awaited<ReturnType<AnalysisCache['get']>>, o: SuggestOptions): SplitSuggestion[] {
    return suggestSplits(
      a,
      o,
      this.ctx.project.markers.map((m) => m.sample),
    );
  }
}
