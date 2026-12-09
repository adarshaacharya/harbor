import { defineConfig } from 'vitest/config'

/**
 * Plain tests of our own code against the dev database (`pnpm --filter @harbor/ai test`): no model calls. What the AI
 * says is measured by the evals (evals/, on Mastra), not here.
 */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    // One file at a time: they share the dev database.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
