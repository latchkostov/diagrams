## Vitest's module cache keeps old message numbers

`scripts/i18n-plugin.ts` compiles some `t()` calls to a number that depends on every key in `src/i18n/en.ts` and on the
translations. Vitest caches transformed modules on disk by their own content, so after a branch switch or a rebase that
changes the messages, unchanged files can keep the old numbers. `src/i18n/stencils.test.ts` then fails until
`pnpm exec vitest run --clearCache`. Add the messages to the cache key, or turn the file cache off for those modules.
