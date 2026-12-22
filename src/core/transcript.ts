/**
 * Transcripts (milestone 7, spec §9 get_transcript): the words sung and spoken in the
 * recording, with times, from whisper.cpp running locally. Used to recognise songs by their
 * lyrics, by the user (look up a line) or by an AI through the MCP server.
 *
 * The recording is transcribed in 5-minute pieces (16 kHz mono, as whisper wants), so
 * progress is visible and a cancelled run resumes where it stopped: finished pieces are
 * saved in cache/transcript.json, keyed by the source's sha256, the model and the language.
 */
import { spawn } from 'node:child_process';
import { copyFile, link, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { cpus, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { ffmpegPath, run } from './ffmpeg.js';
import type { WavInfo } from './wav.js';
import type { Transcript, TranscriptSegment } from './lyrics.js';

export type { Transcript, TranscriptSegment } from './lyrics.js';
export { guessTitle, searchLine, wordsBetween } from './lyrics.js';

export const CHUNK_SEC = 300;

export interface TranscribeOptions {
  whisper: string;
  model: string;
  /** "auto" detects per piece; or a code such as "en". */
  language?: string;
  threads?: number;
  onProgress?: (fraction: number, t: Transcript) => void;
  signal?: AbortSignal;
  /** Seconds per piece (default CHUNK_SEC). */
  chunkSec?: number;
}

const NON_SPEECH = /^\s*[[(♪*].*[\])♪*]\s*$|^\s*♪+\s*$/;

/** whisper.cpp's JSON output (-oj). */
interface WhisperJson {
  transcription: { offsets: { from: number; to: number }; text: string }[];
}

export function parseWhisperJson(j: WhisperJson, offsetSec: number): TranscriptSegment[] {
  const out: TranscriptSegment[] = [];
  for (const t of j.transcription) {
    const text = t.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    out.push({
      start: Math.round((offsetSec + t.offsets.from / 1000) * 100) / 100,
      end: Math.round((offsetSec + t.offsets.to / 1000) * 100) / 100,
      text,
      ...(NON_SPEECH.test(text) ? { nonSpeech: true } : {}),
    });
  }
  return out;
}

export async function readTranscript(path: string, sha256?: string): Promise<Transcript | null> {
  try {
    const t = JSON.parse(await readFile(path, 'utf8')) as Transcript;
    return t.version === 1 && (!sha256 || t.sha256 === sha256) ? t : null;
  } catch {
    return null;
  }
}

async function writeTranscript(path: string, t: Transcript): Promise<void> {
  await writeFile(`${path}.tmp`, JSON.stringify(t), 'utf8');
  await rename(`${path}.tmp`, path);
}

const ascii = (s: string) => /^[\x20-\x7e]*$/.test(s);

/**
 * whisper.cpp's command line on Windows mangles non-ASCII paths, so it works in an ASCII-only
 * temporary folder with relative file names; the model is linked (or copied) in when its own
 * path is not ASCII.
 */
async function whisperWorkspace(model: string): Promise<{ dir: string; model: string }> {
  let base = tmpdir();
  if (!ascii(base)) base = join(process.env.SystemDrive ?? 'C:', '\\', 'ProgramData');
  const dir = await mkdtemp(join(base, 'songerator-whisper-'));
  let m = relative(dir, model);
  if (!ascii(m)) {
    m = 'model.bin';
    try {
      await link(model, join(dir, m));
    } catch {
      await copyFile(model, join(dir, m));
    }
  }
  return { dir, model: m };
}

function runWhisper(exe: string, args: string[], cwd: string, onPercent: (p: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { windowsHide: true, signal, cwd });
    let err = '';
    p.stderr.on('data', (d: Buffer) => {
      const s = d.toString();
      err = (err + s).slice(-4000);
      for (const m of s.matchAll(/progress\s*=\s*(\d+)%/g)) onPercent(Number(m[1]) / 100);
    });
    p.stdout.resume();
    p.on('error', (e) => reject(e.name === 'AbortError' ? new Error('Cancelled') : e));
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`whisper.cpp failed (exit ${code}): ${err.trim().split(/\r?\n/).slice(-3).join(' ')}`))));
  });
}

/**
 * Transcribe the WAV cache, continuing a saved partial transcript when its source, model and
 * language match. Saves after every piece.
 */
export async function transcribe(wav: WavInfo, sha256: string, cachePath: string, opts: TranscribeOptions): Promise<Transcript> {
  const language = opts.language ?? 'auto';
  const model = opts.model.split(/[\\/]/).pop()!;
  const totalSec = wav.totalSamples / wav.sampleRate;
  const prev = await readTranscript(cachePath, sha256);
  const t: Transcript =
    prev && prev.model === model && prev.language === language ? prev : { version: 1, sha256, model, language, doneSec: 0, totalSec, segments: [] };
  if (t.doneSec >= totalSec) return t;

  const { dir: work, model: modelArg } = await whisperWorkspace(opts.model);
  const threads = opts.threads ?? Math.max(2, Math.min(8, cpus().length - 1));
  try {
    while (t.doneSec < totalSec) {
      if (opts.signal?.aborted) throw new Error('Cancelled');
      const start = t.doneSec;
      const dur = Math.min(opts.chunkSec ?? CHUNK_SEC, totalSec - start);
      const piece = join(work, 'piece.wav');
      const outBase = join(work, 'piece');
      await run(ffmpegPath, [
        '-v',
        'error',
        '-y',
        '-ss',
        start.toFixed(3),
        '-t',
        dur.toFixed(3),
        '-i',
        wav.path,
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'pcm_s16le',
        piece,
      ]);
      await rm(`${outBase}.json`, { force: true });
      await runWhisper(
        opts.whisper,
        ['-m', modelArg, '-f', 'piece.wav', '-l', language, '-t', String(threads), '-oj', '-of', 'piece', '-np', '-pp'],
        work,
        (p) => opts.onProgress?.((start + p * dur) / totalSec, t),
        opts.signal,
      );
      const j = JSON.parse(await readFile(`${outBase}.json`, 'utf8')) as WhisperJson;
      t.segments.push(...parseWhisperJson(j, start));
      t.doneSec = Math.min(totalSec, start + dur);
      await writeTranscript(cachePath, t);
      opts.onProgress?.(t.doneSec / totalSec, t);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return t;
}
