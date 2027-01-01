## Live: one steady verdict, and fixes that show their result

**Health holds still.** A component whose threads are busy on and off, or whose retries hover around the limit, no longer
switches between **Healthy** and **Needs attention**. With hardly any traffic, Live looks back twenty seconds instead of
ten, so one failing request now and then doesn't come and go. Busy threads count only while something waits for one:
a full pool that keeps up is healthy.

**Every place agrees.** Hover cards, the inspector, zoomed-out tiles and collapsed boundaries use the same verdict, so busy
threads, retries and a failover also show on tiles and boundaries. A connection that carries messages to a component that is
down or losing them says so. A boundary is red for whatever its components' tiles are red for, a single failure too. Calls that fail without timing out now look failed on their pill. Once a run is over, the
verdict says it is about how the run ended.

**A suggested fix shows its result.** Beside the button is what the same run measured with the change and without it, and
what the change costs: "Replaying this run with it: 1 fetch for the item at once, not 81." When changes were tried and none
worked, Live says that no fix is proven. Try it in **A cache stampede**, with **TTL only**.

**Run summaries fit your diagram.** They give measured numbers and your own component names. Languages without a translation
yet show these sentences in English.

## Golden inventory

Only `tests/parity/goldens/node/i18n/catalogs.json` changes: new English messages, seven retired ones
(`hover.healthyVerdict`, `fallback.pillTitle`, `fallback.callsVerdict` and the four `runResult.*Lesson`), and the longer `health.window`. Simulation, checks, layout and
export goldens are the same.

## Bundle sizes

| Gzip download     |  Before |   After |   Limit |
| ----------------- | ------: | ------: | ------: |
| Agent skill (zip) | 828,290 | 828,676 | 828,856 |
| Live session      | 120,922 | 121,887 | 126,300 |
| Canvas first view | 361,545 | 361,565 | 363,600 |

An exported file no longer carries what follows a shared run or what is open of the review comments: neither exists there.
**Record video…** stays.
