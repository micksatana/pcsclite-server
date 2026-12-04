import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: {
    target: 'esnext',
  },
  test: {
    // Vitest 5 clears mock history before each test by default, which breaks
    // suites that exercise code in beforeAll and assert call counts in tests.
    clearMocks: false,
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['src/**/index.ts', 'src/dev.ts', 'src/entities/**/*.ts'],
      reporter: ['lcov', 'json', 'json-summary'],
    },
  },
  resolve: {
    conditions: ['development', 'module'],
  },
});
