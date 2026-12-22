/** Parse "10", "10.5", "4:32", "1:02:03.25" into seconds. */
export function parseTime(text: string): number {
  const t = text.trim();
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(t)) throw new Error(`Invalid time "${text}" (use seconds, m:ss or h:mm:ss)`);
  const parts = t.split(':');
  const nums = parts.map(Number);
  if (parts.length > 1 && nums.slice(1).some((n) => n >= 60)) throw new Error(`Invalid time "${text}"`);
  return nums.reduce((acc, n) => acc * 60 + n, 0);
}

/** Format seconds as m:ss.mmm or h:mm:ss.mmm. */
export function formatTime(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = ((ms % 60_000) / 1000).toFixed(3).padStart(6, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
