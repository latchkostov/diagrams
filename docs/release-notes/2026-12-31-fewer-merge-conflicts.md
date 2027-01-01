## Fewer merge conflicts between parallel PRs · 2026-12-31

For contributors; the app doesn't change.

- **The skill is released, not regenerated.** Its sources moved to `src/ai/skill/files/`. The committed `skills/` folder is
  a snapshot that only `pnpm skill:release` writes, all files together, in a PR of its own. Every skill check now runs
  on a fresh build, and a test fails if the snapshot is edited by hand. `pnpm skill:check` says how far it is behind.
- **Translation golden:** one line per message instead of totals, so PRs that add different messages merge.
- **`pnpm sync`** signs only when git is set up to sign, keeps master's `skills/`, moves edits made there to the sources,
  and joins the translation golden by message. It stops, discarding nothing, at published files it can't place and at
  unstaged edits.
- **Lab presets** can be added as files in `src/lab/presets/`. Feature PRs no longer edit `docs/ROADMAP.md`.
