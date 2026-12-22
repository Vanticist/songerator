/**
 * One Jam mode run: choose the fastest device for each model, load them, analyse the pieces,
 * and if a graphics card fails mid-run, carry on with the CPU (finished pieces are kept).
 * Runs in the worker process (src/main/worker.ts) so the window stays responsive.
 */
import type { WavInfo } from '../wav.js';
import { analyseJam, type JamEngines, type Range } from './analyze.js';
import { BeatThis } from './beatThis.js';
import { LvChordia } from './lvChordia/index.js';
import { forgetDevice, pickDevice, type Device } from '../ml/onnx.js';

export interface JamJobRequest {
  wav: WavInfo;
  sha256: string;
  cachePath: string;
  /** The pieces to analyse now (the chosen songs). */
  pieces: Range[];
  /** Every track's pieces: finished ones still in here are kept. */
  valid: Range[];
  beatModelDir: string;
  chordModelDir: string;
  /** Where the fastest device per model is remembered. */
  devicesPath: string;
  /** Try graphics cards (DirectML); false = CPU only. */
  gpu: boolean;
}

export interface JamJobEvents {
  progress(fraction: number, stage: string): void;
}

const deviceName = (d: Device) => (d === 'cpu' ? 'CPU' : `graphics card ${Number(d.slice(4)) + 1}`);

async function load(req: JamJobRequest, gpu: boolean, events: JamJobEvents): Promise<{ engines: JamEngines; devices: [Device, Device] }> {
  const pickOpts = (what: string) => ({
    cachePath: req.devicesPath,
    gpu,
    onTesting: (d: Device) => events.progress(0, `Testing the ${deviceName(d)} for the ${what} model…`),
  });
  const beatDevice = (await pickDevice(`${req.beatModelDir}/beat_this.onnx`, 'beat-this-final0', () => BeatThis.sampleFeeds(), pickOpts('beat'))).device;
  const chordDevice = (await pickDevice(`${req.chordModelDir}/lv_chordia.onnx`, 'lv-chordia', () => LvChordia.sampleFeeds(), pickOpts('chord'))).device;
  const [beats, chords] = await Promise.all([BeatThis.load(req.beatModelDir, beatDevice), LvChordia.load(req.chordModelDir, chordDevice)]);
  return { engines: { beats, chords }, devices: [beatDevice, chordDevice] };
}

export async function runJamJob(req: JamJobRequest, events: JamJobEvents): Promise<void> {
  let { engines, devices } = await load(req, req.gpu, events);
  const run = () =>
    analyseJam(req.wav, req.sha256, req.cachePath, req.pieces, engines, {
      valid: req.valid,
      onProgress: (f) => events.progress(f, `Finding beats (${deviceName(devices[0])}) and chords (${deviceName(devices[1])})…`),
    });
  try {
    await run();
  } catch (e) {
    if (devices.every((d) => d === 'cpu')) throw e;
    // A graphics card failed: forget it and finish on the CPU.
    await Promise.all([forgetDevice(req.devicesPath, 'beat-this-final0'), forgetDevice(req.devicesPath, 'lv-chordia')]);
    await Promise.all([engines.beats.dispose(), engines.chords.dispose()]);
    ({ engines, devices } = await load(req, false, events));
    await run();
  } finally {
    await Promise.all([engines.beats.dispose(), engines.chords.dispose()]);
  }
}
