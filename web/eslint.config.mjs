// ESLint flat config for the web app (ESLint 10, TypeScript 7, Vue 3).
// Strict rules: JS recommended, typescript-eslint strict + stylistic, plugin-vue recommended.
// Type-aware promise rules run on the Nuxt app files; typescript-eslint and plugin-vue use TypeScript 6.
// The suppressions baseline is checked empty; `pnpm lint` fails on any warning or new violation.

import js from '@eslint/js'
import globals from 'globals'
import pluginVue from 'eslint-plugin-vue'
import noCommentSlop from 'eslint-plugin-no-comment-slop'
import vueParser from 'vue-eslint-parser'
import tseslint from '@libellus/eslint-tooling'

const tsFiles = ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts']
const vueFiles = ['**/*.vue']
const tsAndVueFiles = [...tsFiles, ...vueFiles]

// typescript-eslint's eslint-recommended overrides (core rules TypeScript already
// checks) and its typed file globs must reach Vue SFCs too, since <script setup lang="ts">
// is TypeScript parsed through vue-eslint-parser.
const withVue = (configs) =>
  configs.map((config) => (config.files ? { ...config, files: [...config.files, ...vueFiles] } : config))

export default tseslint.config(
  {
    name: 'libellus/ignores',
    ignores: [
      // Generated and installed output.
      '**/node_modules/**',
      '**/.nuxt/**',
      '**/.output/**',
      '**/.output-e2e/**',
      '**/.output-e2e-update-a/**',
      '**/dist/**',
      '**/test-results/**',
      '**/playwright-report/**',
      '**/sentry-maps/**',
      '**/.eslintcache',
      // Perf harness scratch data (gitignored).
      'perf/.data/**',
      // Vendored third-party reader engine (docs/THIRD-PARTY.md): upstream code, not ours.
      'app/reader/foliate-js/**',
    ],
  },

  js.configs.recommended,
  ...withVue(tseslint.configs.strict),
  ...withVue(tseslint.configs.stylistic),

  ...pluginVue.configs['flat/recommended-error'],

  // Comment length: only `max-comment-lines` with the plugin's defaults (3 lines, 5 for
  // a header or JSDoc section, 10 for an export description, 7 for export tags); its
  // full preset is not used because it forbids em dashes and trailing comments.
  {
    name: 'libellus/comment-length',
    plugins: {
      'no-comment-slop': noCommentSlop,
    },
    rules: {
      'no-comment-slop/max-comment-lines': 'error',
    },
  },

  {
    name: 'libellus/linter-options',
    linterOptions: {
      // A disable directive that no longer suppresses anything must not sit in the tree.
      reportUnusedDisableDirectives: 'error',
    },
  },

  // Vue SFCs: vue-eslint-parser for the template + <script setup lang="ts"> parser.
  {
    name: 'libellus/vue-parser',
    files: vueFiles,
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        parser: tseslint.parser,
        extraFileExtensions: ['.vue'],
        sourceType: 'module',
        ecmaVersion: 'latest',
      },
    },
  },

  // TypeScript and Vue code: TypeScript and Nuxt's auto-imports do the name checking.
  // `no-undef` cannot see Nuxt auto-imports (`ref`, `useRoute`, `definePageMeta`, …),
  // browser globals, or TypeScript's own global types.
  {
    name: 'libellus/ts-globals',
    files: tsAndVueFiles,
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      // False positives on Nuxt auto-imports and DOM globals; TypeScript reports unknown names.
      'no-undef': 'off',
    },
  },

  // Node-side scripts, tests and configs.
  {
    name: 'libellus/node-globals',
    files: [
      'scripts/**',
      'perf/**',
      'e2e/**',
      'e2e-assets/**',
      'e2e-update/**',
      'tests/**',
      'packages/**',
      '*.config.ts',
      '*.mjs',
    ],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser, // Playwright tests (e2e/) run in Node and page code.
      },
    },
  },

  // Service workers and Cloudflare Pages Functions.
  {
    name: 'libellus/worker-globals',
    files: ['sw/**', 'public/sw-*.js', 'functions/**'],
    languageOptions: {
      globals: {
        ...globals.serviceworker,
        ...globals.worker,
        ...globals.node,
        importScripts: 'readonly',
      },
    },
  },

  // Vue SFCs in this Nuxt app.
  {
    name: 'libellus/vue-rules',
    files: vueFiles,
    rules: {
      // Nuxt's file-based routing and auto-imports name components and pages with
      // single words throughout this app (`Link.vue`, `Frame.vue`, `Frame`, `Ebook`,
      // `index.vue`, `tabs.vue`); the rule is for globally registered components.
      'vue/multi-word-component-names': 'off',
      // Vue 3 `<script setup lang="ts">` types an optional prop with `?`; an unset
      // optional prop is `undefined` unless `withDefaults` gives it a default. The
      // rule predates type-only props and wrongly requires a default for each `?`.
      'vue/require-default-prop': 'off',
    },
  },

  // TypeScript and Vue code.
  {
    name: 'libellus/type-rules',
    files: tsAndVueFiles,
    rules: {
      // Type definitions in this codebase are `type Foo = { … }` throughout; enforce
      // that, rather than typescript-eslint's default `interface`.
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      // Unused stubs, callbacks and placeholder destructures are named `_…` on purpose
      // (`app/data/realtimeStub.ts`'s ignored `_endpoint`/`_token` parameters). Under
      // `strict` typescript-eslint reports every one of them; ignore the `_` convention.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          varsIgnorePattern: '^_',
        },
      ],
    },
  },
  // Type-aware promise rules: the app's TypeScript/Vue files, which the generated Nuxt
  // tsconfigs include. Tests, scripts, e2e and packages stay on the non-typed strict
  // config (their projects are outside the Nuxt project service).
  {
    name: 'libellus/type-aware-ts',
    files: ['app/**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
    },
  },
  {
    name: 'libellus/type-aware-vue',
    files: ['app/**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        parser: tseslint.parser,
        extraFileExtensions: ['.vue'],
        sourceType: 'module',
        ecmaVersion: 'latest',
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
    },
  },
)
