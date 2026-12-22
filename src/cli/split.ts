#!/usr/bin/env node
/**
 * Milestone 1 command line: split a recording into a gapless ALAC album.
 *
 *   node dist/cli/split.js <source> --markers 10.0,33.3 --out <dir> [options]
 */
import { parseArgs } from 'node:util';
import { formatTime, parseTime } from '../core/time.js';
import { splitSource } from '../core/split.js';

const usage = `Usage: split <source> --markers <t1,t2,...> --out <dir> [options]

  --markers <list>   Track start times after the first (seconds, m:ss or h:mm:ss), comma-separated
  --out <dir>        Output folder (the album goes in <dir>/<Album Artist>/<Album Title>/)
  --titles <list>    Track titles, separated by "|"
  --album <text>     Album title
  --artist <text>    Album artist
  --year <n>         Year
  --genre <text>     Genre
  --cover <file>     Cover art (JPEG or PNG)
  --cache <dir>      WAV cache folder (default: <out>/<source>.cache)
  --no-snap          Do not snap markers to zero crossings
  --overwrite        Replace tracks that already exist
`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      markers: { type: 'string', default: '' },
      out: { type: 'string' },
      titles: { type: 'string' },
      album: { type: 'string' },
      artist: { type: 'string' },
      year: { type: 'string' },
      genre: { type: 'string' },
      cover: { type: 'string' },
      cache: { type: 'string' },
      'no-snap': { type: 'boolean', default: false },
      overwrite: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const source = positionals[0];
  if (values.help || !source || !values.out) {
    process.stdout.write(usage);
    return values.help ? 0 : 2;
  }
  const markers = values.markers
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(parseTime);
  const year = values.year ? Number(values.year) : null;
  if (year !== null && !Number.isInteger(year)) throw new Error(`Invalid year "${values.year}"`);

  const result = await splitSource({
    source,
    outDir: values.out,
    cacheDir: values.cache,
    markers,
    titles: values.titles?.split('|').map((t) => t.trim()),
    album: {
      title: values.album ?? '',
      albumArtist: values.artist ?? '',
      year,
      genre: values.genre ?? '',
      coverArt: values.cover ?? null,
    },
    snap: !values['no-snap'],
    overwrite: values.overwrite,
    onProgress: (e) => {
      if (e.phase === 'encoded') process.stdout.write(`  encoded  ${e.track.fileName}\n`);
      if (e.phase === 'verified') process.stdout.write(`  verified ${e.track.fileName}\n`);
    },
  });

  const sr = result.project.source.sampleRate;
  for (const p of result.placed) {
    const moved = p.sample - p.requested;
    process.stdout.write(
      `marker ${formatTime(p.requested / sr)} → sample ${p.sample}` +
        (p.snapped ? ` (snapped ${moved >= 0 ? '+' : ''}${moved})` : ' (not snapped: no zero crossing within the window)') +
        '\n',
    );
  }
  const v = result.export.verification;
  if (v) process.stdout.write(`verified: ${v.decodedTotal} of ${v.expectedTotal} samples identical to the source (sha256 ${v.decodedSha256.slice(0, 16)}…)\n`);
  process.stdout.write(`album:   ${result.export.plan.albumDir}\nproject: ${result.projectPath}\n`);
  process.stdout.write('note: syncing to an iPhone with "Convert higher bit rate songs to AAC" turned on can reintroduce gaps.\n');
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  },
);
