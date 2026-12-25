import { HEALTH_PATH } from '@quixote/shared';
import { defineConfig, devices } from '@playwright/test';

// Levanta su propia API y web contra el Postgres local del CI (TEST_DATABASE_URL), nunca contra Neon.
const databaseUrl = process.env.TEST_DATABASE_URL ?? '';
const workers = Number(process.env.E2E_WORKERS ?? 1);
// Hash argon2id de E2E_OWNER_PASSWORD (e2e/dueno.ts), solo para el E2E.
const E2E_OWNER_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$G2VPDp/S+p7Byzzj4/SGIw$typorQaCq9hjmpuB8SPMIjPLwBA6RfzZJLbd6FJVBgs';

export default defineConfig({
  testDir: './e2e',
  retries: 1,
  workers,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
  // Animaciones apagadas: los popups de antd quedan quietos y en su lugar.
  use: { baseURL: 'http://localhost:5190', trace: 'retain-on-failure', reducedMotion: 'reduce' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'pnpm --filter @quixote/api start',
      url: `http://localhost:3010${HEALTH_PATH}`,
      env: {
        NODE_ENV: 'test',
        PORT: '3010',
        LOG_LEVEL: 'warn',
        DATABASE_URL: databaseUrl,
        OWNER_PASSWORD_HASH: E2E_OWNER_HASH,
      },
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'pnpm --filter @quixote/web dev',
      url: 'http://localhost:5190',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
