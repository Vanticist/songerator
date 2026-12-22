/**
 * The UI (src/renderer) runs in a sandboxed browser page: it may use core modules only when
 * they, and everything they import, are free of Node built-ins. A violation crashes the
 * window at startup, so it is checked here.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

/** Runtime (non type-only) imports of a file, resolved to .ts paths, plus bare specifiers. */
function imports(file: string): { local: string[]; bare: string[] } {
  const src = readFileSync(file, 'utf8');
  const local: string[] = [];
  const bare: string[] = [];
  for (const m of src.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
    const spec = m[1]!;
    if (spec.startsWith('.')) local.push(resolve(dirname(file), spec.replace(/\.js$/, '')) + (spec.endsWith('.tsx') ? '' : '.ts'));
    else bare.push(spec);
  }
  return { local, bare };
}

describe('architecture', () => {
  it('the UI imports no core module that depends on Node', () => {
    const problems: string[] = [];
    const seen = new Map<string, string | null>();
    const nodeDep = (file: string): string | null => {
      if (seen.has(file)) return seen.get(file)!;
      seen.set(file, null);
      const { local, bare } = imports(file);
      const bad = bare.find((b) => b.startsWith('node:') || ['fs', 'path', 'child_process', 'electron'].includes(b));
      const res = bad ? `${file} imports ${bad}` : (local.map(nodeDep).find(Boolean) ?? null);
      seen.set(file, res);
      return res;
    };
    for (const f of files(join(root, 'src', 'renderer'))) {
      for (const dep of imports(f).local.filter((d) => d.includes(`${join('src', 'core')}`))) {
        const why = nodeDep(dep);
        if (why) problems.push(`${f.slice(root.length + 1)} → ${why.slice(root.length + 1)}`);
      }
    }
    expect(problems).toEqual([]);
  });

  // Milestone 12: per-frame work kept the window at ~5 frames a second while playing.
  it('only the player runs a frame loop; the UI follows its clock (player.onFrame)', () => {
    const loops = files(join(root, 'src', 'renderer'))
      .filter((f) => !f.endsWith(join('lib', 'player.ts')))
      .filter((f) => /requestAnimationFrame|setInterval\(/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(root.length + 1));
    expect(loops).toEqual([]);
  });

  it('waveforms are drawn as filled columns, not stroked paths (slow on the GPU with display scaling)', () => {
    const paint = readFileSync(join(root, 'src', 'renderer', 'src', 'lib', 'waveformPaint.ts'), 'utf8');
    const wave = paint.slice(paint.indexOf('function paintWave'), paint.indexOf('function column'));
    // Only the sample-level line (one short path through individual samples) may stroke.
    expect(wave.match(/\.stroke\(\)/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });
});
