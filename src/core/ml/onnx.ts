/**
 * Running ONNX models with ONNX Runtime, on the CPU or a graphics card through DirectML
 * (Windows' own GPU API, so NVIDIA, AMD and Intel all work without vendor downloads).
 *
 * A GPU is not always faster: on a laptop the integrated GPU can be slower than the CPU, and
 * models with steps DirectML runs poorly can lose to the CPU too. So `pickDevice` times each
 * model on the CPU and every adapter once, and remembers the fastest in a small JSON file.
 */
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import type { InferenceSession, Tensor } from 'onnxruntime-node';

const nodeRequire = createRequire(import.meta.url);
type Ort = typeof import('onnxruntime-node');
let ortModule: Ort | null = null;
/** Loaded on first use: the native runtime is only needed when a model runs. */
export function ort(): Ort {
  return (ortModule ??= nodeRequire('onnxruntime-node') as Ort);
}

/** "cpu", or "dml:<adapter index>". */
export type Device = 'cpu' | `dml:${number}`;

export function createSession(model: string, device: Device): Promise<InferenceSession> {
  const base = { logSeverityLevel: 3 as const, graphOptimizationLevel: 'all' as const };
  if (device === 'cpu') return ort().InferenceSession.create(model, { ...base, executionProviders: ['cpu'] });
  // DirectML wants sequential execution without memory patterns (ONNX Runtime's DirectML notes).
  return ort().InferenceSession.create(model, {
    ...base,
    executionProviders: [{ name: 'dml', deviceId: Number(device.slice(4)) }],
    enableMemPattern: false,
    executionMode: 'sequential',
  });
}

export interface DeviceChoice {
  device: Device;
  /** Milliseconds per sample run, per device tried (failed devices are left out). */
  timings: Partial<Record<Device, number>>;
}

interface DeviceCache {
  ortVersion: string;
  models: Record<string, DeviceChoice>;
}

async function readCache(path: string): Promise<DeviceCache> {
  try {
    const c = JSON.parse(await readFile(path, 'utf8')) as DeviceCache;
    if (c.ortVersion === ort().env.versions.common) return c;
  } catch {
    /* none yet */
  }
  return { ortVersion: ort().env.versions.common, models: {} };
}

async function timeDevice(model: string, device: Device, feeds: () => Record<string, Tensor>, runs: number): Promise<number> {
  const s = await createSession(model, device);
  try {
    await s.run(feeds()); // warm-up: the first run compiles kernels
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) await s.run(feeds());
    return (performance.now() - t0) / runs;
  } finally {
    await s.release();
  }
}

/**
 * The fastest device for `model`. With `gpu` off, or when no adapter works, the CPU.
 * `key` names the model in the cache (its file name is enough: models are pinned).
 */
export async function pickDevice(
  model: string,
  key: string,
  feeds: () => Record<string, Tensor>,
  opts: { cachePath: string; gpu: boolean; maxAdapters?: number; timedRuns?: number; onTesting?: (d: Device) => void },
): Promise<DeviceChoice> {
  if (!opts.gpu) return { device: 'cpu', timings: {} };
  const cache = await readCache(opts.cachePath);
  const known = cache.models[key];
  if (known) return known;
  const timings: Partial<Record<Device, number>> = {};
  const candidates: Device[] = ['cpu', ...Array.from({ length: opts.maxAdapters ?? 4 }, (_, i) => `dml:${i}` as Device)];
  for (const d of candidates) {
    opts.onTesting?.(d);
    try {
      timings[d] = await timeDevice(model, d, feeds, opts.timedRuns ?? 2);
    } catch {
      // No such adapter, or the model does not run on it: skip it (failing is quick).
    }
  }
  const device = (Object.entries(timings) as [Device, number][]).sort((a, b) => a[1] - b[1])[0]?.[0] ?? 'cpu';
  const choice = { device, timings };
  cache.models[key] = choice;
  await writeFile(opts.cachePath, JSON.stringify(cache, null, 2), 'utf8');
  return choice;
}

/** Forget a device that failed during a real run, so the next run tests again. */
export async function forgetDevice(cachePath: string, key: string): Promise<void> {
  const cache = await readCache(cachePath);
  if (!(key in cache.models)) return;
  delete cache.models[key];
  await writeFile(cachePath, JSON.stringify(cache, null, 2), 'utf8');
}
