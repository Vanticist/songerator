/** The recording's transcript (milestone 7) and titles taken from it. */
import { dirname, join } from 'node:path';
import { guessTitle, wordsBetween } from '../lyrics.js';
import { readTranscript, transcribe, type TranscribeOptions, type Transcript } from '../transcript.js';
import type { AlbumEdits } from './album.js';
import type { EditContext } from './context.js';
import type { SessionState } from './state.js';

export class LyricsFeature {
  constructor(
    private readonly ctx: EditContext,
    private readonly album: AlbumEdits,
  ) {}

  /** Kept with the cache: it belongs to the recording, not to the edits. */
  get path(): string {
    return join(dirname(this.ctx.project.cache.analysis), 'transcript.json');
  }

  get(): Promise<Transcript | null> {
    return readTranscript(this.path, this.ctx.project.source.sha256);
  }

  transcribe(opts: TranscribeOptions): Promise<Transcript> {
    return transcribe(this.ctx.wav, this.ctx.project.source.sha256, this.path, opts);
  }

  /**
   * Fill untitled tracks with their most-repeated sung line (usually the chorus), as one undo
   * step. Tracks with a title, excluded tracks and tracks without repeats are left alone.
   */
  async titlesFromChorus(): Promise<{ state: SessionState; filled: { id: string; title: string }[] }> {
    const t = await this.get();
    if (!t) throw new Error('There is no transcript yet');
    const { sampleRate: sr, totalSamples: total } = this.ctx.wav;
    const ms = this.ctx.project.markers;
    const filled: { id: string; title: string }[] = [];
    ms.forEach((m, i) => {
      if (m.title.trim() || m.excluded) return;
      const title = guessTitle(wordsBetween(t, m.sample / sr, (ms[i + 1]?.sample ?? total) / sr));
      if (title) filled.push({ id: m.id, title });
    });
    return { state: this.album.updateMetadata(undefined, filled, `Titles from lyrics (${filled.length})`), filled };
  }
}
