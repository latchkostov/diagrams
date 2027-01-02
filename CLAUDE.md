# Diagrams

Free, open tool for distributed-systems diagrams with a live message-flow simulation.
Vite + React 19 + TypeScript + React Flow. Design docs: `docs/PLAN.md`, `docs/SIMULATION.md`,
`docs/SIMULATIONS.md`; contracts: `src/model/types.ts`, `src/sim/types.ts`.

## Private work diagrams: never commit, publish, or bundle

`src/examples/private/` holds local-only diagrams of the owner's employer's real systems. They are the
owner's working reference and stay on this machine.

- Never commit them, copy them elsewhere in the repo, quote their names in code, tests, docs, commit
  messages or screenshots, or include them in a production build.
- They load only in dev (`import.meta.env.DEV` in `src/examples/index.ts`). Code that needs them must glob
  `../examples/private/*.json` generically, never by file name.
- Guards: `.gitignore`, a production build check in `vite.config.ts` (`noPrivateExamples`), and a local
  pre-commit hook. If a guard blocks you, remove the private content. Never bypass the guard.

## Commands

- Before a push, check only what your change touches: types, lint and format of changed files, related unit files by
  name, parity for changed outputs, size limits. Skip the full `pnpm gate quick` (a shared config file makes it run
  nearly everything); PR CI runs the rest.
  For timing-sensitive UI, also run affected specs and neighbours under load (`--linux --repeat 5 --workers N`).
  `pnpm gate full [--linux] --max-wait 1` remains optional for flake hunts, red CI, or extra pre-push confidence;
  it requires a clean commit. Do not queue full gates by default. See `docs/QUALITY.md`.
- Gates share a CPU/RAM worker budget across local worktrees. Declare `--workers N`; Linux containers also
  declare `--cpus N`. Full defaults reserve the whole budget. A waiting gate reports holders every 15 seconds;
  exit 75 means busy: push and let CI run the full gate, or retry later. Never remove a live lock/sidecar.
- On the shared Mac mini (when `~/mac-mini/run` exists), start heavy commands (test suites, Playwright, whole-package
  type checks, builds, gates, containers) through `~/mac-mini/run diagrams <command>`, with at most 3 workers, no
  WebKit, and without nesting it; see [docs/QUALITY.md](docs/QUALITY.md#shared-mac-mini-limits).
- Compare browser benchmarks with the **Compare browser benchmarks** Actions workflow (base/head in one job),
  selecting `--grep`, mode and `BENCH_CPU`; see `docs/BENCHMARKS.md`. Avoid local heavy benchmark comparisons.
- `pnpm dev`, `pnpm build`, `pnpm test` (Vitest), `pnpm test:e2e` (Playwright), `pnpm check` (all)
- Output parity (`docs/PARITY.md`): `pnpm parity` checks every output against committed goldens. A feature PR that
  changes output on purpose runs `pnpm parity:update` and explains the goldens' diff in its description. The browser
  tier runs in Playwright's Linux image, so Docker must be running; `pnpm parity:node` needs no Docker.

## UX

Follow `docs/UX-PRINCIPLES.md`: simple by default, customizable on demand. Before adding a control,
check the chrome budget and prefer context menus and the inspector. Every feature batch ends with a UX review.

## Conventions

- UI tests select only by `data-testid`; give every interactive element one.
- The browser context menu is never shown; use the action registry in `src/editor/actions.ts`.
- The production build runs under a strict Content-Security-Policy (`scripts/security-headers.ts`, which generates
  `vercel.json` and is served by `vite preview`): no inline scripts or `eval`, and a new outside endpoint goes in
  its connect-src. `tests/e2e/csp.spec.ts` fails on any violation.
- New previews and test fixtures go in the Lab (`?view=lab`): a new file in `src/lab/presets/`, which finds it by itself.
- The agent skill's sources are `src/ai/skill/files/` and the app. Never edit or commit `skills/` in a feature PR: it is
  a release snapshot that only the coordinator refreshes (`pnpm skill:release`). Tests use a fresh build;
  `pnpm skill:check` says how far the snapshot is behind.

## Parallel changes

- Add release notes to `docs/release-notes/YYYY-MM-DD-short-slug.md` and UX reviews to
  `docs/design-review/YYYY-MM-DD-short-slug.md`, using `## Heading` sections. Never prepend to the
  shared indexes or frozen histories. `pnpm notes [release|design|backlog]` prints a combined view.
- Put independent follow-ups in `docs/backlog/YYYY-MM-DD-short-slug.md`; edit/remove that entry when resolved.
  Keep UX principles as shared behavior contracts, not a log of each PR.
- Don't edit `docs/ROADMAP.md` in a feature PR; say in its description what it finishes. The coordinator updates it.
- Add English messages beside their area's keys in `src/i18n/en.ts`, never at the end of the file.
- Run `pnpm regen` for the other generated artifacts (no parity updates or translation stamping). Plugin
  versions go up by themselves in `pnpm skill:release`: don't edit one in a feature PR.
- Use `pnpm sync` to fetch/rebase onto origin/master and settle safe conflicts; it signs only if git is set up to.
  For real conflicts, resolve and stage them, then `pnpm sync --continue`; abort with `git rebase --abort`. It never
  records parity goldens. Review intended output changes with `pnpm parity:update`. Details: [parallel work](docs/PARALLEL-WORK.md).
