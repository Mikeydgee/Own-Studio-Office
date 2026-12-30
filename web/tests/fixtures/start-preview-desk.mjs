import { startFixtureDesk } from './next-desk-fixture.mjs';

const mode = process.argv[2];
if (mode !== 'auth' && mode !== 'demo') throw new Error('Expected the auth or demo browser fixture.');

const auth = mode === 'auth';
startFixtureDesk({
  port: auth ? 3100 : 3101,
  distDir: `.next/e2e-${mode}`,
  settings: auth ? {
    STUDIO_SUPABASE_URL: 'http://127.0.0.1:9',
    STUDIO_SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
    STUDIO_DEMO_ENABLED: 'false'
  } : { STUDIO_DEMO_ENABLED: 'true' }
});
