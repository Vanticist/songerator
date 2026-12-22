/**
 * Cover art (FR-08). The image is copied into the recording's library folder so the album does
 * not depend on where it was dragged from (and the album file embeds it). JPEG and PNG are kept as they are (MP4 cover atoms
 * only support those); anything else ffmpeg can read is converted to JPEG.
 * Each cover gets a content-based name, so undoing a cover change still finds the old file.
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { ffmpegPath, ffprobePath, run } from './ffmpeg.js';

const IMAGE_CODECS = new Set(['mjpeg', 'png', 'bmp', 'gif', 'webp', 'tiff', 'jpeg2000', 'jpegls', 'targa', 'qoi', 'hevc', 'av1', 'pam', 'ppm', 'sgi']);

export async function importCover(imagePath: string, dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const { stdout } = await run(ffprobePath, [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=codec_name,width,height',
    '-of',
    'json',
    imagePath,
  ]).catch(() => {
    throw new Error('That file is not an image Songerator can read');
  });
  const stream = (JSON.parse(stdout) as { streams?: { codec_name?: string; width?: number; height?: number }[] }).streams?.[0];
  // ffprobe also "reads" text files as ANSI art, so only accept real image codecs.
  if (!stream?.width || !stream.height || !IMAGE_CODECS.has(stream.codec_name ?? '')) {
    throw new Error('That file is not an image Songerator can read');
  }

  const hash = createHash('sha256')
    .update(await readFile(imagePath))
    .digest('hex')
    .slice(0, 12);
  const ext = extname(imagePath).toLowerCase();
  if ((stream.codec_name === 'mjpeg' && (ext === '.jpg' || ext === '.jpeg')) || (stream.codec_name === 'png' && ext === '.png')) {
    const dest = join(dir, `cover-${hash}${ext === '.jpeg' ? '.jpg' : ext}`);
    await copyFile(imagePath, dest);
    return dest;
  }
  const dest = join(dir, `cover-${hash}.jpg`);
  await run(ffmpegPath, ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-i', imagePath, '-frames:v', '1', '-q:v', '2', dest]);
  return dest;
}
