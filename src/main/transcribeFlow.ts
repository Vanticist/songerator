/**
 * "Lyrics…" (milestone 7): run whisper.cpp over the open recording in the background.
 * One job at a time; it stops when the project closes.
 */
import type { Session } from '../core/session.js';
import type { ToolId } from '../core/tools.js';
import { tools } from './toolsFlow.js';

export interface TranscribeStatus {
  running: boolean;
  fraction: number;
  error?: string;
  /** Set when the run finished. */
  done?: boolean;
}

export type WhisperModel = 'base' | 'small';

let job: { session: Session; abort: AbortController } | null = null;

export function cancelTranscribe(): void {
  job?.abort.abort();
}

/** Stop the job if it belongs to this session (called when the project closes). */
export function stopFor(session: Session | null): void {
  if (job && job.session === session) job.abort.abort();
}

export async function startTranscribe(
  session: Session,
  opts: { model: WhisperModel; language: string },
  send: (s: TranscribeStatus) => void,
  onDone: () => void,
): Promise<{ ok: true } | { ok: false; error: string; needsTools?: ToolId[] }> {
  const modelId: ToolId = opts.model === 'small' ? 'whisper-model-small' : 'whisper-model-base';
  const [whisper, model] = await Promise.all([tools().path('whisper'), tools().path(modelId)]);
  const missing = [...(whisper ? [] : ['whisper' as const]), ...(model ? [] : [modelId])];
  if (missing.length) return { ok: false, error: 'whisper.cpp is needed', needsTools: missing };
  if (job) return { ok: false, error: 'A transcript is already being made' };

  const abort = new AbortController();
  job = { session, abort };
  send({ running: true, fraction: 0 });
  void session.lyrics
    .transcribe({
      whisper: whisper!,
      model: model!,
      language: opts.language,
      signal: abort.signal,
      onProgress: (fraction) => send({ running: true, fraction }),
    })
    .then(
      () => {
        send({ running: false, fraction: 1, done: true });
        onDone();
      },
      (e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        send({ running: false, fraction: 0, ...(msg === 'Cancelled' ? {} : { error: msg }) });
        onDone();
      },
    )
    .finally(() => {
      if (job?.abort === abort) job = null;
    });
  return { ok: true };
}
