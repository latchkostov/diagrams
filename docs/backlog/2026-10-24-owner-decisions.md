## Owner decisions, settled on 2026-12-31

The six decisions carried forward on 2026-10-24 are made. The owner made the first two and left the rest to the coordinator.

### Still to build

1. **Health in Live: what is happening now** (`src/live/hoverSummary.ts`). Healthy and Needs attention look at the last few
   seconds only. A small queue that doesn't grow is normal. Failures from earlier in the run stay listed under Outcomes
   and no longer decide the verdict. A connection whose requests are failing now can't be called healthy.
2. **Live's fixes: one proven fix** (`src/live/resilienceFixPlan.ts`). Live suggests the one change a replay showed to
   work, with its result. If none is proven, it says so. A public example shows a verified fix.

### Settled, nothing to build

3. **Length of lessons and their summaries.** Lessons keep their timelines: shortening one changes what it measures, and
   people can already play faster or seek. A run's summary states what was measured (`src/live/runEndResult.ts`) and gets
   no authored text, so it says the same on a lesson and on your own diagram.
4. **The `slots / 4` cap on sampling** (`src/sim/scale.ts`) stays. It makes a dot stand for fewer requests where a caller
   has few slots, which costs work and gains accuracy. Changing it would move every sampled result. Look at it again only
   if a benchmark shows a real diagram that is too slow because of it.
5. **`skill-dist`.** Not needed: `release/skill` is the branch the directory installs from, and a release raises the version
   ([how](../PARALLEL-WORK.md#plugin-updates)).
6. **Organization and merge queue.** Not now. GitHub's merge queue needs the repository to belong to an organization, and
   moving it would touch the site's deployment, the plugin directory and every link to the repository. The jobs that can
   run at once are what limits us, and a queue would add runs.
