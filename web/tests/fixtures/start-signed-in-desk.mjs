import { assertFixtureEnvironment, startFixtureDesk } from './next-desk-fixture.mjs';
import { providerEnvironment, startProvider } from './signed-in-provider.mjs';
import data from './signed-in-data.json' with { type: 'json' };

assertFixtureEnvironment();
const provider = await startProvider();
try {
  startFixtureDesk({
    port: new URL(data.appOrigin).port,
    distDir: '.next/signed-in-fixture',
    settings: {
      ...providerEnvironment,
      // The owner/staff browser fixture renders email controls. The setting is
      // synthetic and the fixture never approves, retries or sends delivery.
      RESEND_API_KEY: 'fixture-render-settings-only',
      STUDIO_ROBIN_HOME_ENABLED: 'true',
      STUDIO_ROBIN_INTAKE_ENABLED: 'true',
      STUDIO_PROJECT_CONTEXT_ENABLED: 'true',
      STUDIO_ROBIN_CLIENT_EMAIL_CHANGE_ENABLED: 'true',
      STUDIO_CLIENT_VIEWER_ENABLED: 'true',
      STUDIO_CLIENT_VIEWER_OTP_ENABLED: 'true'
    },
    onStop: () => provider.close()
  });
} catch (error) {
  provider.close();
  throw error;
}
