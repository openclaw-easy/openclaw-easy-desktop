import { defineConfig } from 'vitest/config'

// Not UTC, so that mistakes with time zones show on every machine.
process.env.TZ = 'Europe/Berlin'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs'],
    exclude: ['installer-resources/**', 'node_modules/**', 'dist/**', 'out/**'],
    setupFiles: ['src/test-utils/setup.ts'],
    environment: 'node',
  },
})
