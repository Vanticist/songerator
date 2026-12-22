/**
 * The live link between the MCP process and the running app (spec §4): a WebSocket on
 * 127.0.0.1 with a random port, written with a random token to a lock file in the app's
 * user data folder. Messages are JSON: {id, method, params} → {id, result} | {id, error}.
 */
import { randomBytes } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OP_NAMES, type ProjectOps } from './service.js';
import { startWsServer, type WsServer } from './ws.js';

export const LOCK_FILE = 'mcp-link.json';

interface Lock {
  port: number;
  token: string;
  pid: number;
}

export interface AppLink {
  port: number;
  close(): Promise<void>;
}

/** App side: serve `ops` and write the lock file. */
export async function startAppLink(ops: ProjectOps, userDataDir: string): Promise<AppLink> {
  const token = randomBytes(24).toString('hex');
  const server: WsServer = await startWsServer(
    (req) => new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('token') === token,
    (conn) => {
      const answer = async (text: string) => {
        let id: unknown = null;
        try {
          const msg = JSON.parse(text) as { id: unknown; method: string; params: unknown };
          id = msg.id;
          if (!(OP_NAMES as readonly string[]).includes(msg.method)) throw new Error(`Unknown method ${msg.method}`);
          // Called with ops as `this` just below.
          // eslint-disable-next-line @typescript-eslint/unbound-method
          const fn = ops[msg.method as keyof ProjectOps] as (p: unknown) => Promise<unknown>;
          const result = await fn.call(ops, msg.params ?? {});
          conn.send(JSON.stringify({ id, result }));
        } catch (e) {
          conn.send(JSON.stringify({ id, error: e instanceof Error ? e.message : String(e) }));
        }
      };
      conn.onMessage((text) => void answer(text));
    },
  );
  const path = join(userDataDir, LOCK_FILE);
  const lock: Lock = { port: server.port, token, pid: process.pid };
  await writeFile(`${path}.tmp`, JSON.stringify(lock), 'utf8');
  await rename(`${path}.tmp`, path);
  return {
    port: server.port,
    close: async () => {
      await server.close();
      // Only remove the lock if it is still ours (another app instance may have replaced it).
      try {
        const cur = JSON.parse(await readFile(path, 'utf8')) as Lock;
        if (cur.token === token) await rm(path, { force: true });
      } catch {
        /* gone */
      }
    },
  };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export interface RemoteOps extends ProjectOps {
  close(): void;
  readonly closed: boolean;
}

/** MCP side: connect to the running app, or resolve null when it is not running. */
export async function connectToApp(userDataDir: string, timeoutMs = 1500): Promise<RemoteOps | null> {
  let lock: Lock;
  try {
    lock = JSON.parse(await readFile(join(userDataDir, LOCK_FILE), 'utf8')) as Lock;
  } catch {
    return null;
  }
  if (!alive(lock.pid)) return null;

  const ws = new WebSocket(`ws://127.0.0.1:${lock.port}/?token=${lock.token}`);
  const opened = await new Promise<boolean>((resolve) => {
    const t = setTimeout(() => resolve(false), timeoutMs);
    ws.addEventListener('open', () => (clearTimeout(t), resolve(true)), { once: true });
    ws.addEventListener('error', () => (clearTimeout(t), resolve(false)), { once: true });
  });
  if (!opened) {
    try {
      ws.close();
    } catch {
      /* never opened */
    }
    return null;
  }

  let nextId = 1;
  let closed = false;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data)) as { id: number; result?: unknown; error?: string };
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error !== undefined) p.reject(new Error(msg.error));
    else p.resolve(msg.result);
  });
  ws.addEventListener('close', () => {
    closed = true;
    for (const p of pending.values()) p.reject(new Error('The app closed the connection'));
    pending.clear();
  });

  const call = (method: string, params: unknown) =>
    new Promise<unknown>((resolve, reject) => {
      if (closed) return reject(new Error('The app closed the connection'));
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const ops = Object.fromEntries(OP_NAMES.map((m) => [m, (p: unknown) => call(m, p)])) as unknown as ProjectOps;
  return {
    ...ops,
    close: () => ws.close(),
    get closed() {
      return closed;
    },
  };
}
