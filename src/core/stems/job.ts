/**
 * One stems run: pick the fastest device for the model, separate the chosen tracks one by
 * one, and if a graphics card fails mid-run, carry on with the CPU (finished tracks are kept).
 * Runs in the worker process (src/main/worker.ts).
 */
import { forgetDevice, pickDevice, type Device } from '../ml/onnx.js';
import type { WavInfo } from '../wav.js';
import { HtDemucs, HTDEMUCS_FILE } from './htdemucs.js';
import { readStereo } from './pcm.js';
import { separateTrack } from './separate.js';
import type { StemSeparator } from './separator.js';

export interface StemsJobTrack {
  /** Seconds in the recording. */
  start: number;
  end: number;
  /** The stems file to write. */
  outPath: string;
  title: string;
}

export interface StemsJobRequest {
  wav: WavInfo;
  tracks: StemsJobTrack[];
  modelDir: string;
  devicesPath: string;
  gpu: boolean;
}

export interface JobEvents {
  progress(fraction: number, stage: string): void;
}

const KEY = 'htdemucs-6s';
const deviceName = (d: Device) => (d === 'cpu' ? 'CPU' : `graphics card ${Number(d.slice(4)) + 1}`);

async function load(req: StemsJobRequest, gpu: boolean, events: JobEvents): Promise<{ sep: StemSeparator; device: Device }> {
  const { device } = await pickDevice(`${req.modelDir}/${HTDEMUCS_FILE}`, KEY, () => HtDemucs.sampleFeeds(), {
    cachePath: req.devicesPath,
    gpu,
    timedRuns: 1, // each run takes seconds
    onTesting: (d) => events.progress(0, `Testing the ${deviceName(d)} for the stems model…`),
  });
  return { sep: await HtDemucs.load(req.modelDir, device), device };
}

export async function runStemsJob(req: StemsJobRequest, events: JobEvents): Promise<void> {
  const total = req.tracks.reduce((n, t) => n + (t.end - t.start), 0) || 1;
  let { sep, device } = await load(req, req.gpu, events);
  try {
    let done = 0;
    for (const [i, t] of req.tracks.entries()) {
      const len = t.end - t.start;
      const stage = () => `Separating ${i + 1} of ${req.tracks.length}: ${t.title} (${deviceName(device)})…`;
      events.progress(done / total, stage());
      const { planar, frames } = await readStereo(req.wav, t.start, len);
      const run = () => separateTrack(planar, frames, sep, t.outPath, { onProgress: (f) => events.progress((done + f * len) / total, stage()) });
      try {
        await run();
      } catch (e) {
        if (device === 'cpu') throw e;
        // A graphics card failed: forget it and redo this track on the CPU.
        await forgetDevice(req.devicesPath, KEY);
        await sep.dispose();
        ({ sep, device } = await load(req, false, events));
        await run();
      }
      done += len;
    }
  } finally {
    await sep.dispose();
  }
}
