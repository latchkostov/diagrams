## Show capacity leaves out how long plain gateways and stores take

`analyzePlanningCapacity` sets the response time of gateways and stores without limits of their own to zero, unless the
diagram caches. A caller that holds a thread while it waits for them is shown with more room than playback gives it.

Example (planning `p3-w1`): 10/s to a Lambda function with 50 ms of work and `maxInFlight: 5`, which calls a store that
takes 500 ms. Show capacity says 10%. Five calls at a time of 550 ms each are 9.1/s, so in playback it falls behind.

Monthly use counts everything from an analysis with the real response times, and takes only instances and warnings from
this one, because those are what the panel shows beside it. So where a timeout depends on how long a gateway or store
takes, its rates differ from Show capacity's. Fixing this here lets both use one analysis. It changes the numbers, fixes
and Checks of existing diagrams, so it needs its own look at the examples and the goldens.

## A call back on a message type that never comes counts as a loop

`compileWaitingPlan` ignores connection `filter`s. A service that is called on type A and calls back on type B only
looks like two components waiting for each other, so from `p3-w1` the analysis says it doesn't settle. Monthly use then
says "Unknown: the diagram has a loop that can't be worked out." Leaving such connections out beforehand isn't the fix:
it breaks cache-aside, whose `onMiss` calls belong to a lookup. The plan is built for each component, not for each type,
and playback's own messages can have any type, so the fix is a plan by component and type.

## Show capacity doesn't follow failures and dead letters

Monthly use sends dead letters on, stops what fails and gives a queue's readers turns, as playback does (`onDelivery`
and `onPass` in `CapacityOptions`, used by `src/cost/traffic.ts`). Show capacity, Checks and headroom don't, so what
reads a dead-letter queue shows no load there. Doing it for them changes goldens and needs words that say so.
