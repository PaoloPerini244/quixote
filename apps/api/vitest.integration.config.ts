import { defineConfig } from 'vitest/config';

// Tests contra Postgres: solo en el CI (servicio local al runner) o con TEST_DATABASE_URL local.
export default defineConfig({
  test: {
    include: ['test/**/*.int.test.ts'],
    retry: 1,
    fileParallelism: false,
  },
});
