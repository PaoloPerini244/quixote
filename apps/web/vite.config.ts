import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const apiUrl = process.env.API_URL ?? 'http://localhost:3010';

export default defineConfig({
  plugins: [react()],
  test: { include: ['src/**/*.test.{ts,tsx}'] },
  // La API publica todo bajo /api (igual que el Worker en producción): el proxy no reescribe.
  server: { port: 5190, strictPort: true, proxy: { '/api': apiUrl } },
});
