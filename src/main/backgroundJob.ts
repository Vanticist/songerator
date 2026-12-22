/**
 * One background job in the worker process (out/main/worker.js) per kind of work, reporting
 * status to the window; it is stopped when its project closes or the user cancels.
 */
import { fork, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import type { Session } from '../core/session.js';
import type { WorkerMessage, WorkerRequest } from './worker.js';

export interface JobStatus {
  running: boolean;
  fraction: number;
  stage?: string;
  error?: string;
  done?: boolean;
}

export class BackgroundJob {
  private job: { session: Session; child: ChildProcess; cancelled: boolean } | null = null;

  constructor(private readonly what: string) {}

  get busy(): boolean {
    return this.job !== null;
  }

  cancel(): void {
    if (!this.job) return;
    this.job.cancelled = true;
    this.job.child.kill();
  }

  /** Stop the job if it belongs to this session (called when the project closes). */
  stopFor(session: Session | null): void {
    if (this.job && this.job.session === session) this.cancel();
  }

  start(session: Session, request: WorkerRequest, send: (s: JobStatus) => void): void {
    const child = fork(join(import.meta.dirname, 'worker.js'), [], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    const current = { session, child, cancelled: false };
    this.job = current;
    let stderr = '';
    let finished = false;
    child.stderr?.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-2000)));
    child.on('message', (m: WorkerMessage) => {
      if (m.type === 'progress') send({ running: true, fraction: m.fraction, stage: m.stage });
      else if (m.type === 'done') {
        finished = true;
        send({ running: false, fraction: 1, done: true });
      } else {
        finished = true;
        send({ running: false, fraction: 0, error: m.message });
      }
    });
    child.on('exit', (code) => {
      if (this.job === current) this.job = null;
      if (finished) return;
      if (current.cancelled) send({ running: false, fraction: 0 });
      else
        send({
          running: false,
          fraction: 0,
          error: `The ${this.what} stopped unexpectedly (exit ${code}). ${stderr.trim().split(/\r?\n/).pop() ?? ''}`.trim(),
        });
    });
    send({ running: true, fraction: 0, stage: 'Starting…' });
    child.send(request);
  }
}
