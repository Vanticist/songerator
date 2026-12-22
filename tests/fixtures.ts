/** Test fixtures generated with the bundled ffmpeg, in a temp folder whose path has spaces and non-English characters. */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegPath } from '../src/core/ffmpeg.js';
import { run } from '../src/core/ffmpeg.js';

export async function makeTempDir(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'songerator tést 日本 '));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/**
 * Stereo logarithmic-ish sine sweep 20 Hz → 2 kHz, identical on both channels.
 * `codec` picks the container: pcm_s16le / pcm_s24le write WAV.
 */
export async function makeSweep(path: string, opts: { seconds?: number; sampleRate?: number; codec?: 'pcm_s16le' | 'pcm_s24le' } = {}): Promise<void> {
  const seconds = opts.seconds ?? 60;
  const sr = opts.sampleRate ?? 48000;
  // Linear chirp: phase = 2π(f0·t + (f1−f0)/(2T)·t²)
  const expr = `0.5*sin(2*PI*(20*t+(2000-20)/(2*${seconds})*t*t))`;
  await run(ffmpegPath, [
    '-hide_banner',
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `aevalsrc=exprs=${expr}|${expr}:s=${sr}:d=${seconds}`,
    '-c:a',
    opts.codec ?? 'pcm_s16le',
    path,
  ]);
}

export async function makeMp3(wavPath: string, mp3Path: string): Promise<void> {
  await run(ffmpegPath, ['-hide_banner', '-v', 'error', '-y', '-i', wavPath, '-c:a', 'libmp3lame', '-b:a', '192k', mp3Path]);
}

/** A tiny solid-colour JPEG for cover art. */
export async function makeCover(path: string): Promise<void> {
  await run(ffmpegPath, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=300x300', '-frames:v', '1', path]);
}

/**
 * "Songs" separated by silence: a 440 Hz tone (plus a little noise floor of `floorDb`)
 * that stops for `gap` seconds at the end of every `period` seconds.
 */
export async function makeGapped(path: string, opts: { seconds?: number; period?: number; gap?: number; sampleRate?: number } = {}): Promise<void> {
  const seconds = opts.seconds ?? 60;
  const period = opts.period ?? 20;
  const gap = opts.gap ?? 2;
  const sr = opts.sampleRate ?? 48000;
  const expr = `0.5*sin(2*PI*440*t)*lt(mod(t\\,${period})\\,${period - gap})`;
  await run(ffmpegPath, [
    '-hide_banner',
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `aevalsrc=exprs=${expr}|${expr}:s=${sr}:d=${seconds}`,
    '-c:a',
    'pcm_s16le',
    path,
  ]);
}

/**
 * A mock concert: every 30 s a "song" (a chord, 1–24 s), "applause" (noise, 24–29 s) and
 * 2 s of silence around each boundary (29–31 s). Songs start at 30, 60, 90 … s.
 */
export async function makeShow(path: string, seconds = 120, sampleRate = 48000): Promise<void> {
  const m = 'mod(t\\,30)';
  const song = `(0.3*sin(2*PI*220*t)+0.2*sin(2*PI*330*t)+0.1*sin(2*PI*440*t))*gte(${m}\\,1)*lt(${m}\\,24)`;
  const clap = (i: number) => `0.25*(2*random(${i})-1)*gte(${m}\\,24)*lt(${m}\\,29)`;
  await run(ffmpegPath, [
    '-hide_banner',
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `aevalsrc=exprs=${song}+${clap(0)}|${song}+${clap(1)}:s=${sampleRate}:d=${seconds}`,
    '-c:a',
    'pcm_s16le',
    path,
  ]);
}

/**
 * Spoken words with the built-in Windows voice (System.Speech), as 48 kHz stereo, with
 * `padBefore` seconds of silence first. For transcript tests.
 */
export async function makeSpeech(path: string, text: string, padBefore = 0): Promise<void> {
  const raw = `${path}.voice.wav`;
  const ps = [
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    `$s.SetOutputToWaveFile($env:SG_SPEECH_OUT)`,
    `$s.Speak($env:SG_SPEECH_TEXT)`,
    '$s.Dispose()',
  ].join('; ');
  await new Promise<void>((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      env: { ...process.env, SG_SPEECH_OUT: raw, SG_SPEECH_TEXT: text },
      windowsHide: true,
    });
    p.on('error', reject);
    p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`speech synthesis failed (${c})`))));
  });
  await run(ffmpegPath, [
    '-hide_banner',
    '-v',
    'error',
    '-y',
    '-i',
    raw,
    '-af',
    `adelay=${Math.round(padBefore * 1000)}:all=1,apad=pad_dur=2`,
    '-ar',
    '48000',
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    path,
  ]);
  await rm(raw, { force: true });
}

/**
 * A synthetic band in 4/4: kick on 1 and 3, snare on 2 and 4, hi-hats on eighths, a bass on
 * the root, and the chords as soft sawtooth triads, one chord per bar (44.1 kHz stereo).
 */
export async function makeBand(path: string, opts: { bpm?: number; bars?: number; chords?: number[][]; lead?: number } = {}): Promise<void> {
  const sr = 44100;
  const bpm = opts.bpm ?? 120;
  const chords = opts.chords ?? [
    [48, 52, 55], // C
    [43, 47, 50], // G
    [45, 48, 52], // Am
    [41, 45, 48], // F
  ];
  const bars = opts.bars ?? 16;
  const lead = opts.lead ?? 0;
  const beat = 60 / bpm;
  const total = Math.ceil((lead + bars * 4 * beat + 1) * sr);
  const out = new Float32Array(total);
  const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let bar = 0; bar < bars; bar++) {
    const notes = chords[bar % chords.length]!;
    for (let b = 0; b < 4; b++) {
      const t0 = Math.round((lead + (bar * 4 + b) * beat) * sr);
      const len = Math.round(beat * sr);
      for (let i = 0; i < len && t0 + i < total; i++) {
        const t = i / sr;
        let v = 0;
        if (b % 2 === 0) v += Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-t * 30)) * t) * Math.exp(-t * 12) * (b === 0 ? 0.9 : 0.7);
        else v += noise() * Math.exp(-t * 25) * 0.35 + Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 20) * 0.2;
        const ht = (i % Math.round(len / 2)) / sr;
        v += noise() * Math.exp(-ht * 90) * 0.08;
        v += Math.sin(2 * Math.PI * hz(notes[0]! - 12) * t) * 0.25 * Math.min(1, t * 50);
        for (const n of notes) for (let h = 1; h <= 6; h++) v += (Math.sin(2 * Math.PI * hz(n + 12) * h * t) / h) * 0.05;
        out[t0 + i] = out[t0 + i]! + v;
      }
    }
  }
  const pcm = Buffer.alloc(total * 4);
  for (let i = 0; i < total; i++) {
    const s = Math.max(-1, Math.min(1, out[i]! * 0.6));
    pcm.writeInt16LE(Math.round(s * 32767), i * 4);
    pcm.writeInt16LE(Math.round(s * 32767), i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 4, 28);
  h.writeUInt16LE(4, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  await writeFile(path, Buffer.concat([h, pcm]));
}

/**
 * Open a recording as an album, as Make an album does (milestone 13), with its library in
 * `dir`/library. Nothing is saved until the test saves it.
 */
export async function openAlbum(src: string, dir: string, opts: { onProgress?: (p: { phase: string }) => void } = {}) {
  const { Session } = await import('../src/core/session.js');
  const s = await Session.openRecording(src, { library: join(dir, 'library'), ...opts });
  s.makeAlbum({});
  return s;
}
