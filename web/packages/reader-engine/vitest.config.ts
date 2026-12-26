import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Package-local config: pure reader-engine tests only, no app/Supabase global setup.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
