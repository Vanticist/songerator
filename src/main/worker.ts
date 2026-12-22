/**
 * The background worker process for heavy model work (Jam analysis, stem separation): plain
 * Node (ELECTRON_RUN_AS_NODE), started by backgroundJob.ts with an IPC channel. It receives one
 * request, reports progress, and exits. Cancelling kills it.
 */
import { runJamJob, type JamJobRequest } from '../core/jam/job.js';
import { runStemsJob, type StemsJobRequest } from '../core/stems/job.js';

export type WorkerRequest = { kind: 'jam'; req: JamJobRequest } | { kind: 'stems'; req: StemsJobRequest };
export type WorkerMessage = { type: 'progress'; fraction: number; stage: string } | { type: 'done' } | { type: 'error'; message: string };

const post = (m: WorkerMessage) => process.send?.(m);

process.once('message', (w: WorkerRequest) => {
  const events = { progress: (fraction: number, stage: string) => post({ type: 'progress', fraction, stage }) };
  const job = w.kind === 'jam' ? runJamJob(w.req, events) : runStemsJob(w.req, events);
  job.then(
    () => {
      post({ type: 'done' });
      process.disconnect?.();
    },
    (e: unknown) => {
      post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
      process.disconnect?.();
    },
  );
});
