// Run the Playwright e2e tests against the packaged app in release/win-unpacked.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const exe = resolve('release', 'win-unpacked', 'Songerator.exe');
if (!existsSync(exe)) {
  console.error(`${exe} not found; run "npx electron-builder --win --x64 --dir" first`);
  process.exit(1);
}
const r = spawnSync('npx', ['playwright', 'test', '--grep-invert', '@perf'], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, SG_APP_EXE: exe },
});
process.exit(r.status ?? 1);
