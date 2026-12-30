// The flat configs and parser of typescript-eslint, resolved from this package's
// node_modules so its `typescript` import is TypeScript 6.0.3 — the API
// typescript-eslint 8.79 accepts (it throws on import under the app's 7.1.2).
// The app's own `typescript` (^7.1.2) is untouched: only lint tooling loads this.
export { default } from 'typescript-eslint'
export { default as tseslint } from 'typescript-eslint'
