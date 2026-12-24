## Engine split 4: readouts and metric queries

This internal extraction adds no controls, terminology, inspector fields, UI messages or examples.
The chrome budget, progressive disclosure and Live interaction paths remain unchanged. A showcase
example would imply a user-visible simulation feature; this change intentionally has none.

### What moved

Extracted the read-only metric and query surface from `src/sim/engine.ts` into
`src/sim/engine/readouts.ts`, reducing `src/sim/engine.ts` from 4,382 to 4,288 lines (-94 lines;
154 lines in `src/sim/engine/readouts.ts`).

| Original `src/sim/engine.ts` lines (`39bc8441`) | Destination                                       | Responsibility                                                                                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 226–228                                         | `responseLatency` in `src/sim/engine/readouts.ts` | Authoritative response-latency recorder lookup (shared by `measure` and `frame`)                                                                                                      |
| 829–833                                         | `queueBacklog` in `src/sim/engine/readouts.ts`    | Rounded node/group queue backlog calculation (shared by `measure` and `frame`)                                                                                                        |
| 3824, 3829–3906, 4211–4228, 4338–4341           | `createReadouts` in `src/sim/engine/readouts.ts`  | Public read-only engine queries: `effectiveProps`, `fleet`, `threadUsage`, `replicaPage`, `lostTotal`, `measure`, `timeoutLosses`, `queuedCalls`, `replicaBounds`, `observeCacheItem` |

`scripts/interactive-viewer.ts` updates its drill-report `lostTotal()` strip path from
`/src/sim/engine.ts` to `/src/sim/engine/readouts.ts` so the Interactive HTML viewer continues to
omit the unreachable drill-report helper identically.

### Why this boundary

An AST free-variable audit of the remaining cohesive areas in `src/sim/engine.ts` showed that the
read-only metric/query surface has the lowest coupling of all candidates:

- **9 positional inputs** (`nodes`, `faultEdges`, shared `getTime`/`getScale`/`getCapacityMultiplier`
  accessors, `waits`, `threadOccupancy`, `() => inSystem`, `() => cacheRuntime`), zero mutable state
  writes, and zero callbacks back into engine phases.
- Positional adapter parameters let the minifier rename every internal port; the returned object
  carries only the existing public `SimEngine` method names, keeping internal port names out of
  shipped bundles (pinned in `src/lib/bundleSplit.build.heavy.test.ts`).
- Replaceable/restorable roots (`time`, `scale`, `capacityMultiplier`, `inSystem`, `cacheRuntime`)
  are read through accessors on every call, so checkpoint restores and live edits take effect
  immediately (`src/sim/readouts.boundary.test.ts`).
- `src/sim/engine/readouts.ts` depends only on `./model` and non-facade modules, verified
  transitively by `src/sim/engineBoundaries.test.ts`.

### Rejected alternatives

- **Including `frame()` in `readouts.ts`:** prototyped and rejected. Moving `frame()` required 8
  additional facade inputs (`memoryRequests`, `slots`, `held`, `drawnTrips`, `sinceFault`, `faults`,
  `routes`, `routeCounts`) and moved 120 lines of node-field projection strings outside the 32 KiB
  DEFLATE window shared with `load()` and `reset()`, growing `livediagrams-skill.zip` by +263 B
  (829,054 B, 198 B over the 828,856 B cap). This matches the earlier finding in
  `2026-10-25-engine-split-size-neutral.md` that `frame()` belongs on the facade.
- **Fault application (`setFault` + outage bookkeeping):** 17 free variables even without
  `changeStatus` (31 with `changeStatus`/`shutdownOwner`), mutating five facade roots (`faults`,
  `faultIndex`, `latencySinceFault`, `latencyBudget`, `sinceFault`) and calling back into call
  settlement, ledger shutdown and resource scheduling.
- **Sync call/request lifecycle (`beginCall`..`drainLogical`):** 53–62 free variables across 729–840
  lines, tightly coupled to ledger reservations, admission, cache-aside flights, retries, breakers
  and logical event draining. Extracting it without a dedicated state-ownership pass would exceed
  the remaining 65 B skill-ZIP headroom, as seen in the earlier parked split-4 attempt.
- **Named port objects, shared mutable engine contexts, budget increases or golden updates:**
  rejected to preserve minification, strict size budgets and mechanical behavioral equivalence.

### Output parity and bundle sizes

- **Node parity (`node scripts/parity.mjs --tier node`):** 18 test files, 2,021 tests passed;
  **3,280 goldens, 0 changed, 0 added, 0 missing, 0 stale.**
- **Bundle sizes** (production builds, gzip level 9, measured against `39bc8441`):

| Payload                                           |      Before (raw / gzip) |       After (raw / gzip) | Delta (raw / gzip) | Budget / cap                |
| ------------------------------------------------- | -----------------------: | -----------------------: | -----------------: | --------------------------- |
| Entry chunk (`index-*.js`)                        |              706 / 419 B |              706 / 416 B |           0 / -3 B | 123,500 B gzip              |
| `LiveSession` implementation chunk                |       161,284 / 53,942 B |       161,284 / 53,936 B |           0 / -6 B | (within Live 135 kB)        |
| `live-shared` chunk                               |       214,214 / 70,588 B |       213,976 / 70,702 B |      -238 / +114 B | (within Live 135 kB)        |
| Simulation `worker` chunk                         |      441,900 / 146,283 B |      441,711 / 146,425 B |      -189 / +142 B | —                           |
| `evidenceWorker` chunk                            |      446,125 / 148,336 B |      445,941 / 148,520 B |      -184 / +184 B | —                           |
| All app JS (`dist/assets/*.js`)                   | 14,022,750 / 4,523,675 B | 14,022,139 / 4,524,033 B |      -611 / +358 B | —                           |
| Viewer JS (`dist-viewer/*.js`)                    |    1,568,371 / 516,401 B |    1,568,209 / 516,492 B |       -162 / +91 B | —                           |
| Viewer total (`js+css+woff2`)                     |                613,522 B |                613,613 B |              +91 B | 805,000 B gzip              |
| Confluence Forge resources                        |    2,576,366 / 900,978 B |    2,576,204 / 901,072 B |       -162 / +94 B | 5,000,000 / 1,020,000 B     |
| Downloadable skill ZIP (`livediagrams-skill.zip`) |                828,791 B |                828,840 B |              +49 B | < 828,856 B (16 B headroom) |
