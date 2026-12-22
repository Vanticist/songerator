/**
 * Playback through an <audio> element streaming the cache WAV over sg-media:// (FR-03, FR-16).
 *
 * The spec suggests Web Audio reading the cache, but an AudioBuffer of a 3-hour file
 * would need ~4 GB of RAM. A media element streams with HTTP Range requests, seeks
 * instantly, and changes speed without changing pitch (preservesPitch).
 *
 * Stems: while the mixer changes something, a song that has been separated plays from its
 * stems file instead (12 channels: six stereo stems) through Web Audio, one gain per stem
 * channel. One element plays one file, so the stems can never drift apart. Positions stay
 * in the recording's samples; the element's time is offset by the song's start.
 */

/** A stretch of the recording that plays from another file (a song's stems). */
export interface StemSource {
  url: string;
  /** Recording samples it covers: [start, end). */
  start: number;
  end: number;
}

export interface StemRouting {
  /** The stems file covering this sample, or null to play the recording there. */
  sourceAt(sample: number): StemSource | null;
  /** One gain per stem, in the stems file's order. */
  gains: readonly number[];
}

interface Graph {
  ctx: AudioContext;
  src: MediaElementAudioSourceNode;
  splitter: ChannelSplitterNode;
  gains: GainNode[];
}

export class Player {
  readonly el: HTMLAudioElement;
  private sampleRate = 48000;
  private totalSamples = 0;
  /** Exact position while paused; currentTime is only a float in seconds. */
  private pausedAt = 0;
  private stopAt: number | null = null;
  private scrubWasPaused = false;
  private listeners = new Set<() => void>();
  private fullUrl: string | null = null;
  /** What the element is playing: the recording (start 0) or a song's stems. */
  private source: { url: string; start: number; end: number; stems: boolean } | null = null;
  private routing: StemRouting | null = null;
  private graph: Graph | null = null;

  constructor() {
    this.el = new Audio();
    this.el.preload = 'auto';
    this.el.preservesPitch = true;
    const notify = () => this.listeners.forEach((l) => l());
    this.el.addEventListener('play', notify);
    this.el.addEventListener('pause', notify);
    this.el.addEventListener('ratechange', notify);
    this.el.addEventListener('ended', () => {
      // The end of a song's stems: carry on from there.
      if (this.source?.stems && this.source.end < this.totalSamples) {
        const at = this.source.end;
        this.pausedAt = at;
        this.useSourceFor(at);
        this.el.currentTime = this.toTime(at);
        void this.el.play();
        return;
      }
      this.pausedAt = this.totalSamples;
      notify();
    });
    this.el.addEventListener('timeupdate', () => this.checkStop());
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  // ---- the frame clock --------------------------------------------------------------
  //
  // One requestAnimationFrame loop for everything that follows the playhead (playhead line,
  // time, lyric line, Jam). The position is read once per frame and handed to each
  // subscriber, so the UI never runs a loop of its own. It runs only while subscribed.

  private frameSubs = new Set<(position: number, playing: boolean) => void>();
  private frameId = 0;

  /** Call `cb(position, playing)` on every animation frame. Returns an unsubscribe function. */
  onFrame(cb: (position: number, playing: boolean) => void): () => void {
    this.frameSubs.add(cb);
    if (!this.frameId) this.frameId = requestAnimationFrame(this.frame);
    return () => {
      this.frameSubs.delete(cb);
      if (!this.frameSubs.size && this.frameId) {
        cancelAnimationFrame(this.frameId);
        this.frameId = 0;
      }
    };
  }

  private frame = () => {
    this.frameId = this.frameSubs.size ? requestAnimationFrame(this.frame) : 0;
    const pos = this.position;
    const playing = this.playing;
    for (const cb of this.frameSubs) cb(pos, playing);
  };

  load(url: string | null, sampleRate: number, totalSamples: number): void {
    this.el.pause();
    this.sampleRate = sampleRate;
    this.totalSamples = totalSamples;
    this.pausedAt = 0;
    this.stopAt = null;
    this.fullUrl = url;
    this.source = null;
    this.routing = null;
    if (url) {
      this.useSourceFor(0);
      this.warmUp();
    } else this.el.removeAttribute('src');
  }

  /** Play separated songs through the mixer (or, with null, always the recording). */
  setStemRouting(routing: StemRouting | null): void {
    this.routing = routing;
    if (routing && this.graph) routing.gains.forEach((g, k) => this.setStemGain(k, g));
    if (!this.fullUrl) return;
    const was = this.playing;
    const at = this.position;
    if (this.useSourceFor(at)) {
      this.el.currentTime = this.toTime(at);
      if (was) void this.el.play();
    }
  }

  /** Which file is playing: for tests and the UI. */
  get playingStems(): boolean {
    return !!this.source?.stems;
  }

  private setStemGain(k: number, g: number): void {
    const graph = this.graph!;
    for (const c of [0, 1]) graph.gains[k * 2 + c]?.gain.setTargetAtTime(g, graph.ctx.currentTime, 0.01);
  }

  private ensureGraph(): Graph {
    if (this.graph) return this.graph;
    const ctx = new AudioContext();
    const src = ctx.createMediaElementSource(this.el);
    const splitter = ctx.createChannelSplitter(12);
    const merger = ctx.createChannelMerger(2);
    const gains = Array.from({ length: 12 }, (_, j) => {
      const g = ctx.createGain();
      splitter.connect(g, j);
      g.connect(merger, 0, j % 2);
      return g;
    });
    merger.connect(ctx.destination);
    this.graph = { ctx, src, splitter, gains };
    this.routing?.gains.forEach((g, k) => this.setStemGain(k, g));
    return this.graph;
  }

  /** Point the element at the right file for `sample`; true if it changed. */
  private useSourceFor(sample: number): boolean {
    if (!this.fullUrl) return false;
    const stem = this.routing?.sourceAt(sample) ?? null;
    const next = stem ? { ...stem, stems: true } : { url: this.fullUrl, start: 0, end: this.totalSamples, stems: false };
    if (this.source?.url === next.url && this.source.start === next.start) return false;
    const wasStems = !!this.source?.stems;
    this.source = next;
    if (next.stems || this.graph) {
      const g = this.ensureGraph();
      if (next.stems !== wasStems || next.stems) {
        g.src.disconnect();
        g.src.connect(next.stems ? g.splitter : g.ctx.destination);
      }
      void g.ctx.resume();
    }
    this.el.src = next.url;
    // Original or stems: the panels say which is playing.
    if (next.stems !== wasStems) this.listeners.forEach((l) => l());
    return true;
  }

  /** Element time (seconds) for a recording sample, and back. */
  private toTime(sample: number): number {
    return (sample - (this.source?.start ?? 0)) / this.sampleRate;
  }

  private fromTime(t: number): number {
    return Math.round((this.source?.start ?? 0) + t * this.sampleRate);
  }

  /** Before playing from `sample`: switch file if it lies in another song (or outside stems). */
  private place(sample: number): void {
    this.useSourceFor(sample);
    this.el.currentTime = this.toTime(sample);
  }

  /**
   * The first play() after load waits ~1 s for the audio output to start. Start it once,
   * muted, right after loading, so the user's first Space press plays immediately.
   */
  private warming = false;
  private warmUp(): void {
    this.warming = true;
    this.el.muted = true;
    this.el.play().then(
      () => {
        if (!this.warming) return; // the user pressed play meanwhile: keep playing
        this.warming = false;
        this.el.pause();
        this.el.currentTime = this.toTime(this.pausedAt);
        this.el.muted = false;
      },
      () => {
        this.warming = false;
        this.el.muted = false;
      },
    );
  }

  private endWarmUp(): void {
    if (!this.warming) return;
    this.warming = false;
    this.el.muted = false;
  }

  get playing(): boolean {
    return !this.el.paused && !this.warming;
  }

  get rate(): number {
    return this.el.playbackRate;
  }

  /** Same as assigning rate; for callers (React props) that must not assign to an object they were given. */
  setRate(r: number): void {
    this.rate = r;
  }

  set rate(r: number) {
    this.el.playbackRate = Math.min(2, Math.max(0.5, r));
  }

  /** Current position in samples. */
  get position(): number {
    if (this.el.paused || this.warming) return this.pausedAt;
    this.checkStop();
    return Math.min(this.totalSamples, this.fromTime(this.el.currentTime));
  }

  seek(sample: number): void {
    const s = Math.max(0, Math.min(this.totalSamples, Math.round(sample)));
    this.pausedAt = s;
    this.stopAt = null;
    const was = !this.el.paused && !this.warming;
    this.place(s);
    if (was) void this.el.play();
    this.listeners.forEach((l) => l());
  }

  play(): void {
    this.endWarmUp();
    if (this.pausedAt >= this.totalSamples) this.seek(0);
    else this.place(this.pausedAt);
    if (this.graph) void this.graph.ctx.resume();
    void this.el.play();
  }

  pause(): void {
    if (this.el.paused || this.warming) return;
    this.pausedAt = this.fromTime(this.el.currentTime);
    this.el.pause();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else {
      this.stopAt = null;
      this.play();
    }
  }

  /** FR-16: play 3 s before to 3 s after a marker. */
  previewBoundary(sample: number, seconds = 3): void {
    const pad = seconds * this.sampleRate;
    this.endWarmUp();
    this.seek(sample - pad);
    this.stopAt = Math.min(this.totalSamples, sample + pad);
    void this.el.play();
  }

  private checkStop(): void {
    if (this.stopAt === null || this.el.paused) return;
    if (this.fromTime(this.el.currentTime) >= this.stopAt) {
      const at = this.stopAt;
      this.stopAt = null;
      this.el.pause();
      this.pausedAt = at;
    }
  }

  // Audible scrubbing: play while the playhead is being dragged.
  beginScrub(): void {
    this.scrubWasPaused = this.el.paused || this.warming;
    this.endWarmUp();
    this.stopAt = null;
    if (this.el.paused) void this.el.play();
  }

  scrubTo(sample: number): void {
    const s = Math.max(0, Math.min(this.totalSamples, Math.round(sample)));
    this.pausedAt = s;
    const was = !this.el.paused;
    if (this.useSourceFor(s) && was) void this.el.play();
    this.el.currentTime = this.toTime(s);
  }

  endScrub(): void {
    if (this.scrubWasPaused) {
      const at = this.pausedAt;
      this.el.pause();
      this.pausedAt = at;
      this.el.currentTime = this.toTime(at);
    }
  }
}
