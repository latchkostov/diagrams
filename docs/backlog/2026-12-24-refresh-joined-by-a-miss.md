## A miss that joins a failing background refresh is answered, but the connection says it wasn't

With cache-aside, `coalesce` and `staleWhileRevalidateMs`, a miss can join a background refresh that is already under
way, when a hard purge or an expired stale window removes the item meanwhile. If the refresh then fails, the reader is
answered from its fallback and counted right at the node (`degraded`, `fallbackCalls()`), but the connection says 1
unanswered and 0 from the fallback: the refresh's call had no reader when it was sent, and `answers` in
`src/sim/engine/fallbacks.ts` judges it by that.

To reproduce: `cacheAsideFixture()` with `ttlMs: 1000, keys: 1, coalesce: true, staleWhileRevalidateMs: 60000` and
`fetch.caller.fallback = {}`. Inject 1 and step 3000 so the item is stale. Inject 1 (its hit starts the refresh), step
30, hard purge the cache, inject 1, step 50, take the database down, step 5000. `service` says 1 degraded and
`fetch` says 1 failed, 0 fallback, 1 unanswered.

To fix: count the refresh's call as answered when a reader that joined it answers from its fallback.
