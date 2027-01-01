# Parallel work without shared logs

Each PR writes a new `YYYY-MM-DD-short-slug.md` file in `docs/release-notes/` and, for its UX review,
`docs/design-review/`. Keep the existing `## Heading` section format; the heading may include the date,
PR number and review round. Slugs must be lowercase words separated by hyphens. Pick a descriptive slug
so parallel branches create different paths. `pnpm test` validates names, dates, nonempty text and headings.
Set the encoding explicitly to UTF-8 without a BOM when reading and writing reports, especially on Windows.
Screenshots can still live in subdirectories of `docs/design-review/`; they are not fragments.

`pnpm notes` prints all release fragments newest first, then frozen history. `pnpm notes design` does the
same for reviews; `pnpm notes backlog` prints current follow-ups. Same-day entries sort by filename descending.
Redirect stdout if needed (`pnpm --silent notes > notes.md`); never commit a compiled view. The old
RELEASE-NOTES.md and DESIGN-REVIEW.md URLs are small landing pages linking the directories and frozen histories.
Historical anchor links point to the history documents. Offline packages embed the complete release notes,
using the same compiler, rather than copying the landing page.

Independent follow-ups live in `docs/backlog/`, one dated file per finding or related batch. Edit or remove
the affected entry when it lands; don't prepend to BACKLOG.md. Existing items moved intact, including their
resolution status and measurements. Undated entries use their migration date. UX-PRINCIPLES.md remains the
shared contract: its last 30 days of edits refine vocabulary, gestures, default behavior and chrome, rather
than append PR decisions. New reviews belong in fragments; change a principle only when the contract changes.

## Verification without local contention

Agents share one computer, so before a push check only what your change touches: types (`pnpm exec tsc --noEmit`),
ESLint and Prettier on the changed files, the related unit files by name (`pnpm exec vitest run --project unit <files>`),
parity for changed outputs (`pnpm parity:node <area>`), and the size limits if the app or the skill grew (`pnpm size`).
Then `pnpm sync` and push. PR CI runs the rest, with zero retries. Skip the full `pnpm gate quick`: one shared
config file among the changes makes it run nearly every test, heavy ones included. Timing-sensitive UI also needs the affected specs
and neighbours repeated under load (`--linux --repeat 5 --workers N`) before pushing.
Do not start a full local gate for every branch. `pnpm gate full [--linux] --max-wait 1` stays
available for flake hunts, red CI, and optional complete verification of a clean commit.

Gate runs share a CPU/RAM budget across worktrees and clones in the same OS temp directory.
Quick defaults to up to two workers; full defaults to the whole budget. Explicit `--workers N`
and container `--cpus N` declare the resource cost. Small quick runs can overlap within capacity;
FIFO prevents later quick runs from starving a queued full run. Waiters report holders, branch,
worktree, command, start time and elapsed time every 15 seconds. `--max-wait 1` exits 75 after a
busy minute: push and let CI run the full gate, or retry later. Never remove a live socket sidecar.
See [Quality](QUALITY.md) for resource accounting and portable commands.

Browser benchmark comparisons default to the **Compare browser benchmarks** Actions workflow:
select base/head, a title pattern (`--grep`), mode and `BENCH_CPU`. Both revisions run sequentially
in the same job and the comparison appears in its summary. This keeps measurements away from local
gate traffic; local runs are for harness debugging. See [Benchmarks](BENCHMARKS.md).

## Skill release

`skills/` (both plugin folders and `released.json`) is a snapshot of a fresh build. It stays committed because
marketplace installs run straight from git, but feature PRs never touch it: they edit `src/ai/skill/files/` and the
app. Every check of the skill (scripts, viewer, ZIP size, parity, e2e) runs on a fresh build of the branch.

After a batch of merges, at least daily, and before anything is announced to skill users, the coordinator runs:

```sh
git switch -c skill-release origin/master
pnpm skill:release     # builds origin/master's commit and swaps in both folders and the record
git add --all skills && git commit -m "Release the skill" && git push -u origin skill-release
```

and opens a PR with only that. `pnpm skill:check` says how far the snapshot is behind: days, commits and files. The
record holds every file's hash, and a unit test fails if a file was edited, added or removed by hand, so a snapshot
may be old but never half new: its scripts, validator, viewer and docs always come from one commit.

The release builds the origin/master commit it records, from Git and in a folder of its own, so nothing uncommitted or
ignored gets in, and swaps the result in whole. It stops, changing nothing, if `skills/` holds anything uncommitted or
not as released, if the record is missing or invalid (`--first` makes the first one), or if the build wouldn't install:
a skill path, icon or relative link that leads nowhere, or anything but text in the lite folder. Unit tests hold both
committed folders to the same install and link rules. CI does not rebuild the recorded commit: its checkouts are shallow,
and an old commit needs its own dependencies. If a release is killed, delete its `.skill-release-*` folder, run
`git restore skills`, then look at `git status skills` and remove the files the release added.

## Shared lists

- **`docs/ROADMAP.md`:** feature PRs don't edit it. Say in the PR what it finishes; the coordinator updates it after merging.
- **Lab presets:** add `src/lab/presets/<feature>.tsx` with a default export of `Preset[]`. Move an old entry only when you change it.
- **English messages:** put keys beside their area's keys in `src/i18n/en.ts`, not at the end of the file.
- **Messages golden:** `goldens/node/i18n/catalogs.json` has one line per message, so separate additions merge.
  Record yours with `pnpm parity:update`.

## Regeneration

`pnpm regen` runs schemas and i18n validation; it never writes `skills/`. Runtime translation catalogs are
generated by Vite from authored English/translations; there is no separate committed i18n output. Regen
never translates or stamps messages, and never updates parity goldens. Run `pnpm parity` separately;
use `pnpm parity:update` only for intended output changes and review every changed golden.

| Artifact                                                                                    | Policy and reason                                                                                                                                                 |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public/schema/*.json`                                                                      | Untracked build/dev output. Vite serves/emits them directly, including standalone Vite builds; contracts are tested in memory.                                    |
| `skills/`                                                                                   | Release snapshot, committed for marketplace installs. Written only by `pnpm skill:release`, in a PR of its own.                                                   |
| Skill sources `src/ai/skill/files/reference/{format,simulation}.md`                         | Authored prose. Generated regions stay empty; the build fills them.                                                                                               |
| `vercel.json`                                                                               | Committed: Vercel reads deployment configuration before the build.                                                                                                |
| Generated `deploy/self-host/` server configs/policies                                       | Committed: people copy these directly and images consume them; no local build should be required. README files and Helm/Kubernetes source templates are authored. |
| `dist/`, skill zip, standalone page scripts, generated example metadata and locale catalogs | Already untracked build output; remain so.                                                                                                                        |
| Locale catalogs, glossaries and translation source hashes                                   | Authored/reviewed translation inputs, even when initially machine-translated. Never mechanically overwrite them during sync.                                      |
| Parity goldens, benchmark baselines, lockfile                                               | Deliberate review artifacts or dependency state; never treat them as disposable generated conflicts.                                                              |

`scripts/generated-files.json` is the explicit allowlist used by sync. Committed generated files carry `linguist-generated` attributes. There are no merge drivers or hooks
to install. When introducing another generated output, update the generator, allowlist and attributes together.
Staleness checks direct contributors to `pnpm regen`.

## Plugin updates

Each plugin manifest declares a `version`. Claude Code compares that string,
[not commits](https://code.claude.com/docs/en/plugins/host-marketplace#release-a-new-version), so an existing install
takes a release only when its version has changed.

`pnpm skill:release` sees to that: a plugin whose files changed goes up one minor version from what was last published
(1.0.0 → 1.1.0), and one that didn't change keeps its version. To choose a version yourself, such as 2.0.0, put a higher
one in the sources (`src/ai/skill/files/.claude-plugin/plugin.json` for the full plugin, `scripts/skill-lite.ts` for the
lite one) and the release uses it. Feature PRs don't edit versions.

Installs from before this rule have 1.0.0 (full) or 1.1.0 (lite), and take the first release after it. The site's
`/skill/` folder and ZIP are built from master and don't depend on either version.

On 2026-10-17, the branch-protection endpoint reported master unprotected, and the rulesets endpoint returned
no rulesets. We still keep signed contributor commits. The release step needs no bot signing key, repository write
permission or action that pushes to master.

## Sync

Start with a clean, committed branch, then run `pnpm sync`. It saves the branch's head as `refs/sync-backup/<branch>`
(with `%2F` for `/`) and prints the command that brings it back; `git reflog show <ref>` lists earlier saves. Then it rebases
onto origin/master, signing only if git is set up to (`commit.gpgsign`). At a conflict it:

1. Takes master's copy of generated files.
2. Joins English keys and messages-golden lines by key. Separate additions and identical edits merge; competing edits,
   deletion versus edit, unknown syntax and duplicate keys stop for review. It parses data without executing it.
3. Lists the other conflicts and stops. Resolve and `git add` each file, then `pnpm sync --continue`, or
   `git rebase --abort` to return to the starting point.

After the rebase it runs `pnpm regen`. Changes to generated files go into a commit of their own on top of the branch.

Sync stops before it changes anything when:

- **The branch changes `skills/`.** It lists the paths and how to move the change to `src/ai/skill/files/`. Only an
  ordinary content change of a generated file, which older branches committed, is dropped, and named. A release branch
  isn't synced: release again from a new branch.
- **A file it would write isn't committed**: untracked, ignored, unstaged, or marked assume-unchanged or
  skip-worktree, also with `--continue`.

**Branches from before the skill release (2026-12-31)** start with their own, older sync, which doesn't know the new
layout. **Always run `pnpm sync` a second time on such a branch, before pushing:** the first run leaves its changes to
`skills/` in place, and only the second, with the new sync, drops or reports them. `"regions": []` in
`scripts/generated-files.json` is there for that older sync; remove it once no such branch is open.

Review the rewritten branch before pushing. There is no implicit stash or push.

Sync never records goldens. Joining the messages golden only keeps lines each branch already recorded; every other
golden conflict stops for review. After any rebase run i18n/skill checks, tests and parity; a clean merge is not
proof of output parity.

GitHub ignores local merge drivers and `pnpm sync`, so the aim is that additions never conflict in a plain merge.
`node scripts/merge-conflicts.mjs` measures historical overlap: how many neighbouring commits of master would have
conflicted had they been open together. They were often written one after the other, so it isn't a count of real PR
conflicts. `--without <path>` ignores a path's conflicts and is an optimistic estimate: it assumes that moving those edits
elsewhere causes none there.

## Remaining hotspots

| Before (last 30 days)                      | After                                                                                    |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| RELEASE-NOTES.md: 66 edits at the top      | Unique release fragments; frozen history and stable landing page                         |
| DESIGN-REVIEW.md: 70 edits at the top      | Unique review fragments; existing screenshot directories preserved                       |
| BACKLOG.md: 26 edits                       | Independent entries; resolve the affected file                                           |
| UX-PRINCIPLES.md: 47 edits                 | Retained shared behavior contract; per-PR findings go to review fragments                |
| marketplace.json: 39 version edits         | No edits by hand; a release raises the version of what changed                           |
| Viewer/app/schemas/references: 18–38 edits | Schemas untracked; the skill is a release snapshot that feature PRs never touch          |
| en.ts: 21 edits                            | Retained catalog; keys beside their area, and a conservative three-way key union in sync |
| bundleSplit.build.test.ts: 22 edits        | Retained bundle contract; do not regenerate or weaken it                                 |

Splitting English now would touch 37 translation/stamp workflows, type inference, catalog ordering and the
build compiler for little benefit beyond the key union. A future split can use area modules with a generated,
typed aggregator, retaining sorted lookup IDs and current exports; prove identical catalogs, bundle startup
chunks and parity before adopting it. Translations remain flat unless their workflow is redesigned separately.

The best code splits for a separate task are CanvasView's interaction controllers (keyboard, pointer/selection,
menus and overlays), canvas.css by those same surfaces, Lab presets into domain modules with an index, and
useEditor's document/history versus selection/gesture commands. Preserve lazy boundaries and public APIs.
Those shared implementation contracts and their tests are untouched here.

## Local proof (2026-10-17)

Windows, Node 24.22.0. The isolated scratch master contained origin/master at `391857e7` plus the proposed
workflow commits through `71d363c6`. Its origin was itself (`.`), so fetching could not contact or update the
real remote. Dependencies were installed offline with the frozen lockfile in the ignored scratch repository.
No other worktree was used.

Two branches, `proof-a` and `proof-b`, started from that scratch master. Each added a release note, design
review, backlog entry and English key at the same insertion point; changed a different skill-generator note;
appended authored skill-reference prose; and changed a different CSS source with an unused fixture variable
to force a conflict in the generated minified viewer. All fixture changes stayed in the scratch repository.

```text
scratch master> git merge --no-ff -S proof-a
proof-b> pnpm sync
regenerate: skills/livediagrams-full/scripts/lib/viewer-template.html
merged: src/i18n/en.ts
Synced with origin/master; generated artifacts refreshed.
proof-b> pnpm i18n check          # 0 errors; two fixture keys use English fallback
proof-b> pnpm skill:check         # committed copy matches a fresh build
proof-b> pnpm test --maxWorkers=2 # CI=1: 8,706 passed, 4 skipped, no type errors
scratch master> git branch -D proof-a proof-b
```

No manual resolution or intermediate editing followed `pnpm sync`. Assertions verified both keys, all six
new fragments, both authored paragraphs and both generated reference changes, plus a clean index/worktree.
The replayed commit and merge had valid GPG signatures. Both proof branches were deleted; tracked scratch
sources were then removed individually, retaining ignored diagnostic metadata and dependency caches.

Eight deliberate unit regressions were rejected: disabling fragment validation, reversing ordering, dropping
generated conflict classification, dropping one side's English keys, copying the old offline note index,
restoring a plugin version, amending an upstream commit, and reverting the fixed Windows launcher. Disabling
the Vite schema emitter also failed the new browser test (HTML instead of JSON); restoring it passed.

The consumer audit found offline packaging as the direct file reader; its regression now checks both new
notes and history. Documentation links, historical anchors, agent/contributor instructions and the review
runner's triage handoff were updated. Review reports still stay in `.reviews/`; app code, the site, skill and
CI have no direct imports of the old logs. Shared landing pages remain readable for historical references.

Validation of the final implementation:

- Normal local `pnpm test --maxWorkers=2`: 8,706 passed, 4 skipped, no type errors. The same totals passed with
  the repository's CI timeout setting and in the rebased scratch branch. An earlier normal run hit the
  existing Compose-import test's five-second hang backstop under load; the final normal run passed without
  changing its assertions or timeout.
- Lint, typecheck, formatting, build, entry size, i18n and skill freshness checks passed. Lint retains one
  existing Fast Refresh warning in RoutingFields.tsx; i18n retains the existing missing translations/glossary
  warnings, with zero errors. The entry is 107.0 kB gzip against a 123.5 kB budget.
- Production-build `skill-html.spec.ts`, ports 6520–6524, two workers and no retries: 7 passed, 0 failed,
  0 flaky. Disabling the emitter was a separate intentional failure, followed by this passing restored run.
- `pnpm parity`: 2,196 goldens, 0 changed, 0 added, 0 missing, 0 stale; all 76 Linux browser cases passed with
  two workers. No goldens were recorded. Playwright stopped its servers.
- The task's override leaves full e2e and the full push gate to CI; benchmarks were not run. The protected
  gate files and four code hotspots were not edited. No macOS host run was available; unit tests exercise
  both Windows and macOS invocation paths without depending on host-specific Git setup.
