## Reuse unchanged fetch estimates within a capacity analysis

A long path can keep the planner iterating after the demand at a cache has
settled. Cache hit estimates already reused stable inputs. Coalesced fetch
estimates still walked the same popularity bands on each iteration.

The planner now remembers one fetch estimate per policy object within one
analysis. Reuse requires the same request rate, fetch duration and allocated
tracking slots. Tracking is shared, so an earlier rule becoming ineligible can
change a later rule’s allocation without changing its traffic. The regression
covers a change from zero to twenty slots.

Every solver pass creates both demand dictionaries with a null prototype.
The fetch estimate is written only to the accumulator the solver created
for that rule. Regression tests exercise rule IDs that would otherwise
collide with properties inherited from Object.prototype and verify the
estimate is an own property of the accumulator.

On the operation-count fixtures, extending an unrelated path from 16 to 128
stages left cache math at 1,074 operations with coalescing and 12,234 with stale
revalidation enabled. These counts measure the cache calculations alone.
The planner still processes the longer path.

There are no changes to controls, stored policies, equations, convergence
criteria or playback. The calculation starts fresh for each new traffic setting.
