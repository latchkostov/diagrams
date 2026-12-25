## Room in the skill's download

The skill's zip shrinks from **828,271 B to 790,962 B** (measured with a fresh viewer, on the monthly cost hints branch).
The test's limit is 828,856 B, so the room grows from 585 B to **37,894 B**. The 835,000 B cap, the compression and every
guard are unchanged. No feature, icon, font, language or documentation was removed.

| Zip entry (bytes)          |  Before |   After |  Change |
| -------------------------- | ------: | ------: | ------: |
| scripts/lib/viewer-0..6.js | 493,629 | 471,274 | −22,355 |
| scripts/lib/app.mjs        |  39,509 |  31,013 |  −8,496 |
| scripts/lib/spec.json      |  12,798 |   6,294 |  −6,504 |
| scripts/lib/check.mjs      |   7,523 |   7,569 |     +46 |
| Everything else            | 274,812 | 274,812 |       0 |

- **Panels are ordinary imports in an exported file** (`scripts/eager-imports.ts`). The app downloads them when they're
  first opened. A file has everything in it already, yet the bundler still wrapped each such panel, and all it reaches, in
  start-up code: 617 wrappers. The entry now names those panels' style sheets, so the styles are byte for byte the same.
- **A file no longer listens to the whole window for the app's image export** (`src/lib/inputHold.ts`), which it never runs.
- **The stencil list carries only what is read** (`scripts/stencil-table.ts`). A file never shows a stencil's
  description, vendor or category; the skill's scripts need ids, names and roles.
- **`spec.json` no longer repeats `app.mjs`.** The stencils' ids, names and roles, and the schemas of the node and
  connection properties, were in both. `check.mjs` reads them from `app.mjs`.

An exported file is about 50 kB smaller too. Two goldens change, `node/skill/files.json` and
`node/skill/corpus-hand-shaped-lines.files.json`: they hold the size and hash of `spec.json`. What `validate.mjs` says is
unchanged.
