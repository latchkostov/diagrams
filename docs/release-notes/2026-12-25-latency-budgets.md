## Latency budgets

Say how long something may take, and see where the time went when it takes longer.

**Set a budget where you see the time.** Right-click a component or a connection and choose **Latency budget…**, or
type "Latency" or "p95" in Ctrl+K. In Live, a component's Latency has the same button. Choose p95 or p50, the limit and the simulation that checks it. While Live runs, the limit starts a little above what is measured now. No
simulation yet? Saving makes one from the diagram's own traffic. If there is a budget already, you change that one.

**See where the time went, there and back.** When a run ends, each budget says what the slow requests spent their time on:
"Most of the time: Waiting for a turn at Product page (4,160 of 6,200 ms)". **Where the time went** lists every part:
waiting for a turn, the work, waiting for a free connection, the way there and back, each call further down, retries and
fallbacks. The parts are from real simulated requests near the percentile, not from averages, and they add up to the time
those requests took. That holds through a pause, a deployment or a fallback too.

**A page without its reviews**, in the example gallery, shows it: one slow service costs two seconds, and the queue it
causes costs four more.

**The Inspector holds still.** When findings arrive above the field you are typing in or pressing, the field stays where
it is. Live's details no longer jump to the chart by themselves either.
