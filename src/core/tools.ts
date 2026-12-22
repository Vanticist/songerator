/**
 * Optional helper programs and models, downloaded on first use instead of bundled: yt-dlp
 * for importing from YouTube and other sites, whisper.cpp and a speech model for transcripts,
 * and the beat and chord models for Jam mode. The app asks the user before calling `install`;
 * nothing is fetched otherwise (NFR-08: network use only when the user asks for it).
 *
 * Every download is checked against a SHA-256: pinned here for whisper.cpp and the models,
 * and from the release's own SHA2-256SUMS file for yt-dlp, which has to stay current
 * because the sites it reads keep changing.
 *
 * Each tool is a recipe (RECIPES): the file that marks it installed, and how to install it.
 * A new tool is a new recipe; ToolStore does not change.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export type ToolId = 'yt-dlp' | 'whisper' | 'whisper-model-base' | 'whisper-model-small' | 'beat-model' | 'chord-model' | 'stem-model';

export interface ToolInfo {
  id: ToolId;
  name: string;
  /** What the user is told before downloading. */
  purpose: string;
  /** Where it comes from, shown to the user. */
  source: string;
  /** Approximate download size in bytes. */
  size: number;
}

interface Pinned {
  url: string;
  sha256: string;
}

const WHISPER_BUILD = 'b5907';
const WHISPER: Pinned = {
  url: `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_BUILD}/whisper-bin-x64.zip`,
  sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
};
const MODELS: Record<'base' | 'small', Pinned & { size: number }> = {
  base: {
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
    sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
    size: 147_951_465,
  },
  small: {
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
    sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b',
    size: 487_601_967,
  },
};
const YT_DLP_LATEST = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';

/** Beat This! (CPJKU, MIT), final0 checkpoint exported to ONNX by musetric (MIT). */
const BEAT_REPO = 'https://huggingface.co/musetric/beat-this-onnx/resolve/25308706dda545c0d5950065bb0604ad71bcf1f5';
const BEAT_FILES: Record<string, string> = {
  'config.json': '966f271e9a44c8f1b9e438622b34165ecdf6df9adedc8a9c0a6f7fd9d3458cc2',
  'mel-filterbank.bin': '1ee975d96f44ccf2c3bfe37825c1c1f0b089f5703c7a12a84b1f0a3bce004533',
  // Last: its presence marks the model installed.
  'beat_this.onnx': '1337dc6c21257ed6b803418efc320df42b5d8eb296ef16648ef60457cd4b9e55',
};
/** LV-Chordia (Music X Lab, MIT), ONNX export and DSP tables by OpenMIRLab (MIT; tables ISC). */
const CHORD_REPO = 'https://huggingface.co/openmirlab/lv-chordia-onnx/resolve/6a7c5b3dea415dddea19c80a4ab05fd71d7247d0';
const CHORD_FILES: Record<string, string> = {
  LICENSE: '24fe07e4202d179f2235a1192db8e027dc3e1cd6c321ac59085a78eb2e8e0512',
  'LICENSE.librosa': '1746ca32b53fa31941c38b63a986e4126ab998e81a2f73a566000847a588e2a3',
  'THIRD_PARTY_NOTICES.md': '169d83f92952c14006986558713c7231f96144e47ac1461fa6d51388e2619c62',
  'chords.json': '8f5d25b694fc4e581e6a0d6cd9f07648dae2a2e1926a9d3287baaa4a76b62b0b',
  'dsp/manifest.json': 'a3b8a5b7043c757e8718192ee974d63dd3c458b36b1b7263dbf9f416bb8cad9c',
};
const CHORD_MODEL: [string, string] = ['lv_chordia.onnx', '3ab5f4ca5c2a9434e7acba195ba268b9d6e3c6bd6fe801f3fb5351b42358bfc0'];

// HT-Demucs 6-stem (Meta, MIT), ONNX export by StemSplit (MIT); fp16-stored weights, same output.
const STEM_REPO = 'https://huggingface.co/adowu/htdemucs-6s-onnx/resolve/d83893853e32af79f4ddc8d97d7e513eb5058d14';
const STEM_FILES: Record<string, string> = {
  'htdemucs_6s_fp16weights.onnx': '7ce55792e2231c93fbf92de95f5fd5b3a5e6c89f7db690dfd693e8f1dce56869',
};

export const TOOLS: Record<ToolId, ToolInfo> = {
  'yt-dlp': {
    id: 'yt-dlp',
    name: 'yt-dlp',
    purpose: 'Downloads the audio of a YouTube (or other site) link so it can be opened here.',
    source: 'github.com/yt-dlp/yt-dlp (latest release, checked against its SHA2-256SUMS)',
    size: 18_000_000,
  },
  whisper: {
    id: 'whisper',
    name: 'whisper.cpp',
    purpose: 'Turns the singing and talking in the recording into text, on this computer, to help recognise songs.',
    source: `github.com/ggml-org/whisper.cpp (build ${WHISPER_BUILD})`,
    size: 9_168_428,
  },
  'whisper-model-base': {
    id: 'whisper-model-base',
    name: 'Whisper speech model, base (148 MB)',
    purpose: 'The speech model whisper.cpp needs. Base is faster; good for clear vocals.',
    source: 'huggingface.co/ggerganov/whisper.cpp',
    size: MODELS.base.size,
  },
  'whisper-model-small': {
    id: 'whisper-model-small',
    name: 'Whisper speech model, small (488 MB)',
    purpose: 'A larger, more accurate speech model; about 3 times slower than base.',
    source: 'huggingface.co/ggerganov/whisper.cpp',
    size: MODELS.small.size,
  },
  'beat-model': {
    id: 'beat-model',
    name: 'Beat model, Beat This! (191 MB)',
    purpose: 'Finds the beats and the first beat of every bar, for Jam mode. Runs on this computer.',
    source: 'huggingface.co/musetric/beat-this-onnx (Beat This! by JKU Linz, MIT)',
    size: 190_912_694,
  },
  'chord-model': {
    id: 'chord-model',
    name: 'Chord model, LV-Chordia (14 MB)',
    purpose: 'Recognises the chords, for Jam mode. Runs on this computer.',
    source: 'huggingface.co/openmirlab/lv-chordia-onnx (LV-Chordia by Music X Lab, MIT)',
    size: 13_600_000,
  },
  'stem-model': {
    id: 'stem-model',
    name: 'Stems model, HT-Demucs 6-stem (136 MB)',
    purpose: 'Separates vocals, drums, bass, guitar, keys and the rest, so you can mute or solo them. Runs on this computer.',
    source: 'huggingface.co/adowu/htdemucs-6s-onnx (HT-Demucs by Meta, MIT)',
    size: 136_428_532,
  },
};

export interface DownloadProgress {
  tool: ToolId;
  received: number;
  total: number | null;
}

export class DownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DownloadError';
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Download `url` to `dest`, checking its SHA-256. Written to `<dest>.part` and renamed only
 * when complete and verified.
 */
export async function download(
  url: string,
  dest: string,
  sha256: string,
  opts: { onProgress?: (received: number, total: number | null) => void; signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<void> {
  const res = await (opts.fetchImpl ?? fetch)(url, { redirect: 'follow', signal: opts.signal ?? null, headers: { 'user-agent': 'Songerator' } });
  if (!res.ok || !res.body) throw new DownloadError(`Download failed (${res.status} ${res.statusText}): ${url}`);
  const total = Number(res.headers.get('content-length')) || null;
  const hash = createHash('sha256');
  let received = 0;
  const part = `${dest}.part`;
  const body = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream<Uint8Array>);
  body.on('data', (chunk: Buffer) => {
    hash.update(chunk);
    received += chunk.length;
    opts.onProgress?.(received, total);
  });
  try {
    await pipeline(body, createWriteStream(part));
    const got = hash.digest('hex');
    if (got !== sha256.toLowerCase()) throw new DownloadError(`Checksum mismatch for ${url}: expected ${sha256}, got ${got}`);
    await rename(part, dest);
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  }
}

function extractZip(zip: string, dir: string): Promise<void> {
  // Windows 10+ ships bsdtar as tar.exe, which reads zip files.
  const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  return new Promise((resolve, reject) => {
    const p = spawn(tar, ['-xf', zip, '-C', dir], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d: Buffer) => (err += d.toString()));
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new DownloadError(`Could not unpack ${zip}: ${err.trim() || `exit ${code}`}`))));
  });
}

/** What a recipe may use while installing into its own folder. */
interface InstallContext {
  dir: string;
  /** Download one file, verified; progress is reported for this file alone. */
  dl: (url: string, dest: string, sha256: string) => Promise<void>;
  /** Download several files one after another, verified, with progress over all of them. */
  dlAll: (files: { url: string; dest: string; sha256: string; size?: number }[]) => Promise<void>;
  fetch: typeof fetch;
  signal?: AbortSignal;
}

interface Recipe {
  /** The file to run or load; it exists only once the install finished. */
  main: string;
  install(ctx: InstallContext): Promise<void>;
}

const pinnedFiles = (repo: string, files: Record<string, string>, dir: string) =>
  Object.entries(files).map(([name, sha256]) => ({ url: `${repo}/${name}`, dest: join(dir, ...name.split('/')), sha256 }));

const RECIPES: Record<ToolId, Recipe> = {
  'yt-dlp': {
    main: 'yt-dlp.exe',
    async install({ dir, dl, fetch, signal }) {
      const sums = await fetch(`${YT_DLP_LATEST}/SHA2-256SUMS`, { redirect: 'follow', signal: signal ?? null });
      if (!sums.ok) throw new DownloadError(`Could not read yt-dlp's checksums (${sums.status})`);
      const line = (await sums.text()).split(/\r?\n/).find((l) => /\s\*?yt-dlp\.exe$/.test(l.trim()));
      const sha = line?.trim().split(/\s+/)[0];
      if (!sha || !/^[0-9a-f]{64}$/i.test(sha)) throw new DownloadError("yt-dlp.exe is not listed in the release's SHA2-256SUMS");
      const tmp = join(dir, 'yt-dlp.exe.new');
      await dl(`${YT_DLP_LATEST}/yt-dlp.exe`, tmp, sha);
      await rename(tmp, join(dir, 'yt-dlp.exe'));
    },
  },
  whisper: {
    main: 'whisper-cli.exe',
    async install({ dir, dl }) {
      const zip = join(dir, 'whisper-bin-x64.zip');
      await dl(WHISPER.url, zip, WHISPER.sha256);
      const unpack = join(dir, 'unpack');
      await rm(unpack, { recursive: true, force: true });
      await mkdir(unpack, { recursive: true });
      await extractZip(zip, unpack);
      // The zip has everything under Release/; keep the CLI and the libraries it loads.
      const src = join(unpack, 'Release');
      for (const f of await readdir(src)) {
        if (f === 'whisper-cli.exe' || f.toLowerCase().endsWith('.dll')) await rename(join(src, f), join(dir, f));
      }
      await rm(unpack, { recursive: true, force: true });
      await rm(zip, { force: true });
      if (!(await exists(join(dir, 'whisper-cli.exe')))) throw new DownloadError('whisper-cli.exe was not in the download');
    },
  },
  'whisper-model-base': {
    main: 'ggml-base.bin',
    install: ({ dir, dl }) => dl(MODELS.base.url, join(dir, 'ggml-base.bin'), MODELS.base.sha256),
  },
  'whisper-model-small': {
    main: 'ggml-small.bin',
    install: ({ dir, dl }) => dl(MODELS.small.url, join(dir, 'ggml-small.bin'), MODELS.small.sha256),
  },
  'beat-model': {
    main: 'beat_this.onnx',
    install: ({ dir, dlAll }) => dlAll(pinnedFiles(BEAT_REPO, BEAT_FILES, dir)),
  },
  'stem-model': {
    main: 'htdemucs_6s_fp16weights.onnx',
    install: ({ dir, dlAll }) => dlAll(pinnedFiles(STEM_REPO, STEM_FILES, dir)),
  },
  'chord-model': {
    main: 'lv_chordia.onnx',
    async install({ dir, dlAll }) {
      await mkdir(join(dir, 'dsp'), { recursive: true });
      await dlAll(pinnedFiles(CHORD_REPO, CHORD_FILES, dir));
      // The 100 tuning-specific DSP tables are listed, with their hashes, in the (pinned) manifest.
      const manifest = JSON.parse(await readFile(join(dir, 'dsp', 'manifest.json'), 'utf8')) as {
        entries: { file: string; sha256: string; metadataSha256: string; dataBytes: number; metadataBytes: number }[];
      };
      const tables = manifest.entries.flatMap((e) => [
        { url: `${CHORD_REPO}/dsp/${e.file}`, dest: join(dir, 'dsp', e.file), sha256: e.metadataSha256, size: e.metadataBytes },
        {
          url: `${CHORD_REPO}/dsp/${e.file.replace(/\.json$/, '.bin')}`,
          dest: join(dir, 'dsp', e.file.replace(/\.json$/, '.bin')),
          sha256: e.sha256,
          size: e.dataBytes,
        },
      ]);
      await dlAll([...tables, { url: `${CHORD_REPO}/${CHORD_MODEL[0]}`, dest: join(dir, CHORD_MODEL[0]), sha256: CHORD_MODEL[1] }]);
    },
  },
};

/** Where downloaded tools live: `<root>/<tool>/…`. */
export class ToolStore {
  constructor(
    readonly root: string,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  /** The tool's folder (models keep several files there). */
  dir(id: ToolId): string {
    return join(this.root, id);
  }

  async path(id: ToolId): Promise<string | null> {
    const f = join(this.dir(id), RECIPES[id].main);
    return (await exists(f)) ? f : null;
  }

  async status(): Promise<Record<ToolId, boolean>> {
    const ids = Object.keys(TOOLS) as ToolId[];
    const found = await Promise.all(ids.map((id) => this.path(id)));
    return Object.fromEntries(ids.map((id, i) => [id, !!found[i]])) as Record<ToolId, boolean>;
  }

  /** Download (or re-download, for updates) a tool. */
  async install(id: ToolId, opts: { onProgress?: (p: DownloadProgress) => void; signal?: AbortSignal } = {}): Promise<string> {
    const dir = this.dir(id);
    await mkdir(dir, { recursive: true });
    const fetchImpl = this.fetchImpl ?? fetch;
    const report = (received: number, total: number | null) => opts.onProgress?.({ tool: id, received, total });
    const ctx: InstallContext = {
      dir,
      fetch: fetchImpl,
      signal: opts.signal,
      dl: (url, dest, sha) => download(url, dest, sha, { onProgress: report, signal: opts.signal, fetchImpl }),
      dlAll: async (files) => {
        const total = TOOLS[id].size;
        let before = 0;
        for (const f of files) {
          if (opts.signal?.aborted) throw new DownloadError('Cancelled');
          let got = 0;
          await download(f.url, f.dest, f.sha256, {
            signal: opts.signal,
            fetchImpl,
            onProgress: (r) => {
              got = r;
              report(Math.min(before + r, total), total);
            },
          });
          before += f.size ?? got;
        }
      },
    };
    await RECIPES[id].install(ctx);
    const main = await this.path(id);
    if (!main) throw new DownloadError(`${TOOLS[id].name} did not install completely`);
    return main;
  }

  async remove(id: ToolId): Promise<void> {
    await rm(this.dir(id), { recursive: true, force: true });
  }

  async sizeOnDisk(id: ToolId): Promise<number> {
    const walk = async (d: string): Promise<number> => {
      let n = 0;
      for (const e of await readdir(d, { withFileTypes: true })) n += e.isDirectory() ? await walk(join(d, e.name)) : (await stat(join(d, e.name))).size;
      return n;
    };
    try {
      return await walk(this.dir(id));
    } catch {
      return 0;
    }
  }
}
