## Engine split 5: building, compiling and resetting the graph

This internal extraction adds no controls, terminology, inspector fields, UI messages or examples. The chrome
budget, progressive disclosure and Live interaction paths are unchanged.

### What moved

`src/sim/engine/graph.ts` now builds the runtime nodes, edges and consumer groups, compiles their settings, and
empties them on reset. `src/sim/engine.ts` goes from 4,288 to 3,957 lines.

| From `src/sim/engine.ts` (`e2ba9932`)                   | In `graph.ts`                                     |
| ------------------------------------------------------- | ------------------------------------------------- |
| `compileCaches`, `initializeCall`, `emptyRetryCounts`   | Same names; cache, cache-aside, retry and breaker |
| `compileNodeRouting`                                    | Same name; route tables, mixes and quotas         |
| Node construction in `load()`                           | `buildNodes`                                      |
| Edge, route and group construction in `load()`          | `connectNodes`                                    |
| The per-node, per-group and per-edge loops in `reset()` | `resetNodes`, `resetEdges`                        |
| `callSettings`, `cacheRates`                            | Private state: only this configuration reads them |

`load()` and `reset()` stay in the facade and call these in the original order. Clocks, counters, queues, faults,
compiled routes and everything a checkpoint captures also stay there.

### Why this boundary

A free-variable audit of the closure compared the remaining clusters:

| Cluster                                            | Lines | Free variables | Shared roots written |
| -------------------------------------------------- | ----: | -------------: | -------------------: |
| Routing, cache and call compilation                |    82 |             16 |                    2 |
| Per-node and per-edge reset loops                  |    78 |              6 |                    0 |
| `setFault` with its helpers                        |    86 |             14 |                    2 |
| `setFault` with `changeStatus` and `shutdownOwner` |   154 |             29 |                    3 |
| `setNodePropsBatch`                                |   185 |             30 |                    4 |
| Whole `reset()`                                    |   124 |             44 |                   25 |
| `reset()`, `load()` and compilation, moved whole   |   390 |             63 |                   40 |
| `tick()`                                           |   241 |             52 |                    8 |

Moving `load()` and `reset()` whole would export most of the facade's scalars. Taking only the graph work out of
them leaves 17 positional inputs. The module assigns no facade variable: it fills the shared node and edge
collections, and asks for the two remaining changes through `classify` and `loadCacheRuntime`. None of it runs in a tick.

### Rejected alternatives

- **Unit recounting (`recountUnits`, `onTheWay`, `recountWorking`):** these walk messages in flight, need the trip
  and logical queues, and `recountWorking` runs in the tick. They stay with the facade.
- **`frame()`:** it fits the readouts, but `2026-10-25-engine-split-size-neutral.md` keeps the projection on the facade.
- **Sharing field lists between construction and reset:** it would change code during a move.

### Guards

- `graph.boundary.test.ts` replays nine fixtures and a round-robin gateway after reset and after loading over other
  diagrams, and checks route, cache, mix and scale edits across restore.
- `engineBoundaries.test.ts` covers the module's imports; `bundleSplit.build.heavy.test.ts` checks that its internal
  names are minified.
- Node parity: 3,280 goldens, 0 changed.

### Sizes and speed

Gzip changes against `e2ba9932`: `live-shared` +172 B, simulation worker +259 B, all app JS +518 B, viewer JS +156 B.
The skill ZIP goes from 804,414 to 804,631 B, under its 835,000 B cap. In a minified build, stepping the public
blocking-call and Black Friday examples took 0.5–1.0% longer, inside the ±3% spread of an identical-code control.
