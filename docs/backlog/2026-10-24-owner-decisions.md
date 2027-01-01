## Owner decisions, settled on 2026-12-31

The six decisions carried forward on 2026-10-24 are made. The owner made the first two; the coordinator made the rest.
Most of the work had already shipped.

1. **Health in Live is what is happening now.** Shipped in October ([how](../release-notes/2026-10-24-health-current.md)):
   the last ten seconds decide, a small steady queue is normal, and earlier failures stay under Outcomes.
2. **Live suggests one proven fix.** `confirmedResilienceFix` already returns only a step that a replay proved. Left:
   show its result beside it, say so when nothing was proven, and show a verified fix in a public example.
3. **Lessons keep their length, and a run's summary stays neutral.** A retry storm kept its 60 seconds and says early what
   to watch. Left: `src/live/runEndResult.ts` recognises the slow payment lesson by the diagram's shape and shows its words
   on any diagram of that shape. It should state what was measured, with the diagram's own names.
4. **The `slots / 4` cap on sampling** (`src/sim/scale.ts`) stays. It makes a dot stand for fewer requests where a caller
   has few slots, which costs work and gains accuracy. Changing it would move the sampled results of the diagrams it
   applies to. Look at it again only if a benchmark shows a real diagram that is too slow because of it.
5. **`skill-dist`** isn't needed: `release/skill` is the branch the directory installs from, and a release raises the version
   ([how](../PARALLEL-WORK.md#plugin-updates)).
6. **Organization and merge queue:** not now. GitHub's merge queue needs the repository to belong to an organization, and
   moving it would touch the site's deployment, the plugin directory and every link to the repository. The jobs that can
   run at once are what limits us, and a queue would add runs.
