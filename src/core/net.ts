/**
 * Polite JSON requests to free web services (lrclib.net, MusicBrainz, setlist.fm): requests
 * are spaced out, answers cached for the session, and "too many requests" or server errors
 * retried with backoff (honouring Retry-After). Only ever called after the user asked.
 */

export class ServiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ServiceError';
  }
}

export interface ServiceOptions {
  /** Named in error messages, e.g. "MusicBrainz". */
  service: string;
  /** Minimum time between requests. */
  spacingMs: number;
  userAgent: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new Error('Cancelled'));
    });
  });

export class ThrottledJson {
  private last = 0;
  private readonly cache = new Map<string, unknown>();

  constructor(private readonly o: ServiceOptions) {}

  /** GET a JSON document; with `notFound`, a 404 returns that value instead of failing. */
  async get<T>(url: string, opts: { notFound?: T } = {}): Promise<T> {
    if (this.cache.has(url)) return this.cache.get(url) as T;
    const f = this.o.fetchImpl ?? fetch;
    for (let attempt = 0; ; attempt++) {
      const wait = this.last + this.o.spacingMs - Date.now();
      if (wait > 0) await sleep(wait, this.o.signal);
      this.last = Date.now();
      const r = await f(url, {
        headers: { 'User-Agent': this.o.userAgent, Accept: 'application/json', ...this.o.headers },
        signal: this.o.signal ?? null,
      });
      if ((r.status === 429 || r.status === 503 || r.status >= 500) && attempt < 4) {
        const after = Number(r.headers.get('retry-after'));
        await sleep(after > 0 ? after * 1000 : 2000 * 2 ** attempt, this.o.signal);
        continue;
      }
      if (r.status === 404 && 'notFound' in opts) return opts.notFound as T;
      if (!r.ok) throw new ServiceError(`${this.o.service} answered ${r.status}${r.status === 403 ? ' (is the API key right?)' : ''}`, r.status);
      const body = (await r.json()) as T;
      this.cache.set(url, body);
      return body;
    }
  }
}
