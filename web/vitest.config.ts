import { randomUUID } from 'node:crypto'
import { defineConfig } from 'vitest/config'
import { plugins, resolve } from './vitest.shared.ts'

// One tag per run, decided here because this file is evaluated once, in the
// process that also runs the global setup and spawns the workers: all of them
// see the same value (tests/support/stack.ts, runTag).
process.env.LIBELLUS_TEST_RUN ??= randomUUID().slice(0, 8)

// Data-layer suite against the real local Supabase stack (SPEC.md, Testing).
// Plain Node, no Nuxt runtime: the data layer is framework-free on purpose.
export default defineConfig({
  plugins,
  resolve,
  test: {
    // Node loads supabase-js from node_modules as it is, past the alias above: inlined, its import of Realtime resolves to the stub.
    server: { deps: { inline: [/@supabase\/supabase-js/] } },
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    env: { LIBELLUS_TEST_RUN: process.env.LIBELLUS_TEST_RUN },
    globalSetup: ['./tests/support/global-setup.ts'],
    // Every test talks to one shared stack and one shared mailbox, and GoTrue
    // rate-limits sign-ins per IP. Running the files in sequence keeps the
    // suite well under those limits and the failures readable.
    fileParallelism: false,
    // Mail delivery and a handful of round trips per test; the default 5s is
    // tight on a cold stack.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
