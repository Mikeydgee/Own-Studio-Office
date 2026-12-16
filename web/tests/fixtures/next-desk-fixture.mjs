import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

export function assertFixtureEnvironment() {
  // Next dev reads these automatically, even with an allowlisted environment.
  for (const name of ['.env', '.env.local', '.env.development', '.env.development.local']) {
    if (existsSync(join(root, name))) throw new Error(`Run browser fixtures in a clean checkout without ${name}.`);
  }
}

export function startFixtureDesk({ port, distDir, settings, onStop = () => {} }) {
  assertFixtureEnvironment();
  const permitted = ['PATH', 'HOME', 'TMPDIR', 'LD_LIBRARY_PATH'];
  const env = Object.fromEntries(permitted.flatMap((key) => process.env[key] ? [[key, process.env[key]]] : []));
  // Keep this ignored scratch config in the same directory as tsconfig.json
  // so Next's generated include paths and the inherited config agree.
  const name = `.e2e-tsconfig-${randomUUID()}.json`;
  const config = join(root, name);
  writeFileSync(config, JSON.stringify({ extends: './tsconfig.json' }), { flag: 'wx' });

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try { rmSync(config, { force: true }); } finally { onStop(); }
  };
  process.once('exit', stop);
  const desk = spawn(process.execPath, [fileURLToPath(import.meta.resolve('next/dist/bin/next')),
    'dev', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: root,
    stdio: 'inherit',
    env: { ...env, ...settings, NEXT_TELEMETRY_DISABLED: '1', NEXT_DIST_DIR: distDir, STUDIO_TEST_NEXT_TSCONFIG: name }
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => desk.kill(signal));
  desk.once('error', (error) => {
    console.error('Could not start the loopback Desk fixture:', error.message);
    process.exitCode = 1;
    stop();
  });
  desk.once('exit', (code) => {
    process.exitCode = code ?? 0;
    stop();
  });
  return desk;
}
