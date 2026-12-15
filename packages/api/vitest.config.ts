import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

const maxForks = Math.max(1, Math.min(os.availableParallelism() - 1, 6));

export default defineConfig({
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    poolOptions: {
      forks: {
        minForks: 1,
        maxForks,
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@taskora/shared': path.resolve(__dirname, '../shared/src'),
    },
  },
});
