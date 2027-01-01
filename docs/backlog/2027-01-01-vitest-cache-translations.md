## Vitest's saved transforms don't notice a changed translation

Whether a text is looked up by its English or by number depends on every language's catalog (`numberedKeys` in
`scripts/i18n-plugin.ts`). Vitest keeps transformed files in `node_modules/.vitest-cache` and doesn't know that, so after a
change in `src/i18n/locales/`, `src/i18n/index.test.ts` and `load.test.ts` can fail until that folder is removed. CI starts
without it. Make the catalogs part of the cache's key.
