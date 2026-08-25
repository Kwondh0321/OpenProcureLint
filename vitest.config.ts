import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['lib/analyzer.ts', 'lib/parsers.ts', 'lib/corpus.ts', 'lib/corpus-evaluation.ts'],
      reporter: ['text', 'json-summary'],
      thresholds: {
        statements: 60,
        branches: 40,
        functions: 75,
        lines: 65,
      },
    },
  },
});
