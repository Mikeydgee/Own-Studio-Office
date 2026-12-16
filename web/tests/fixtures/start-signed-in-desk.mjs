import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { providerEnvironment, startProvider } from './signed-in-provider.mjs';
import data from './signed-in-data.json' with { type: 'json' };
const { appOrigin } = data;

const root = fileURLToPath(new URL('../../', import.meta.url));
// Next would load these automatically. Refuse to start from a checkout with
// copied credentials even though the child's environment is already allowlisted.
for (const name of ['.env', '.env.local', '.env.development', '.env.development.local']) {
  if (existsSync(new URL(`../../${name}`, import.meta.url))) {
    throw new Error(`Run the signed-in browser fixture in a clean checkout without ${name}.`);
  }
}
const provider = await startProvider();
const permitted = ['PATH', 'HOME', 'TMPDIR', 'LD_LIBRARY_PATH'];
const env = Object.fromEntries(permitted.flatMap((key) => process.env[key] ? [[key, process.env[key]]] : []));
const desk = spawn(process.execPath, [fileURLToPath(import.meta.resolve('next/dist/bin/next')),
  'dev', '--hostname', '127.0.0.1', '--port', new URL(appOrigin).port], {
  cwd: root,
  stdio: 'inherit',
  env: { ...env, ...providerEnvironment, NEXT_TELEMETRY_DISABLED: '1', NEXT_DIST_DIR: '.next/signed-in-fixture',
    RESEND_API_KEY: 'fixture-render-settings-only',
    STUDIO_CLIENT_VIEWER_ENABLED: 'true', STUDIO_CLIENT_VIEWER_OTP_ENABLED: 'true' }
});
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => desk.kill(signal));
desk.once('exit', (code) => {
  provider.close();
  process.exitCode = code ?? 0;
});
