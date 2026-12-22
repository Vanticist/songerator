/**
 * Minimal MP4 box reader for checking iTunes tags (moov/udta/meta/ilst), notably pgap.
 * Only the moov box is read into memory, never the audio data.
 */
import { open, type FileHandle } from 'node:fs/promises';

interface Box {
  type: string;
  start: number;
  headerSize: number;
  size: number;
}

async function readBoxHeader(fh: FileHandle, pos: number, end: number): Promise<Box | null> {
  if (pos + 8 > end) return null;
  const h = Buffer.alloc(16);
  await fh.read(h, 0, 16, pos);
  let size = h.readUInt32BE(0);
  const type = h.toString('latin1', 4, 8);
  let headerSize = 8;
  if (size === 1) {
    size = Number(h.readBigUInt64BE(8));
    headerSize = 16;
  } else if (size === 0) {
    size = end - pos;
  }
  if (size < headerSize) return null;
  return { type, start: pos, headerSize, size };
}

function* children(buf: Buffer, start: number, end: number): Generator<{ type: string; body: Buffer }> {
  let pos = start;
  while (pos + 8 <= end) {
    let size = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    let header = 8;
    if (size === 1) {
      size = Number(buf.readBigUInt64BE(pos + 8));
      header = 16;
    } else if (size === 0) size = end - pos;
    if (size < header || pos + size > end) return;
    yield { type, body: buf.subarray(pos + header, pos + size) };
    pos += size;
  }
}

function child(buf: Buffer, type: string): Buffer | null {
  for (const c of children(buf, 0, buf.length)) if (c.type === type) return c.body;
  return null;
}

export interface ItunesTag {
  /** Data type from the 'data' atom (1 = UTF-8, 13/14 = JPEG/PNG, 21 = signed int, 0 = implicit). */
  dataType: number;
  value: Buffer;
}

/** Read the iTunes metadata atoms (©nam, aART, trkn, pgap, covr, …) of an .m4a file. */
export async function readItunesTags(path: string): Promise<Map<string, ItunesTag>> {
  const fh = await open(path, 'r');
  try {
    const { size: fileSize } = await fh.stat();
    let pos = 0;
    let moov: Buffer | null = null;
    while (pos < fileSize) {
      const box = await readBoxHeader(fh, pos, fileSize);
      if (!box) break;
      if (box.type === 'moov') {
        moov = Buffer.alloc(box.size - box.headerSize);
        await fh.read(moov, 0, moov.length, box.start + box.headerSize);
        break;
      }
      pos += box.size;
    }
    const tags = new Map<string, ItunesTag>();
    if (!moov) return tags;
    const udta = child(moov, 'udta');
    const meta = udta && child(udta, 'meta');
    if (!meta) return tags;
    // 'meta' is a full box: skip 4 bytes of version/flags (some writers omit them; detect by 'hdlr' position).
    const metaBody = meta.toString('latin1', 4, 8) === 'hdlr' ? meta : meta.subarray(4);
    const ilst = child(metaBody, 'ilst');
    if (!ilst) return tags;
    for (const item of children(ilst, 0, ilst.length)) {
      const data = child(item.body, 'data');
      if (!data || data.length < 8) continue;
      tags.set(item.type, { dataType: data.readUInt32BE(0) & 0xffffff, value: data.subarray(8) });
    }
    return tags;
  } finally {
    await fh.close();
  }
}

/** Whether the iTunes gapless flag (pgap) is set to 1. */
export async function hasGaplessFlag(path: string): Promise<boolean> {
  const pgap = (await readItunesTags(path)).get('pgap');
  return !!pgap && pgap.value.length >= 1 && pgap.value[pgap.value.length - 1] === 1;
}
