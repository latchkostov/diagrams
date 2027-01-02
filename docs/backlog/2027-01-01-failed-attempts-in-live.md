## Live still calls failed attempts lost messages

What breaks first? tells messages lost for good from attempts that failed (`lostForGood` in `src/checks/outageDamage.ts`).
Live can't yet: its drill report ("184 messages lost"), a saved simulation's result in the review report and the `drills`
that agents get come from the engine's `dropped`, which counts a failed delivery even when the broker delivers it again and
it arrives. So **Play this outage** can say "messages lost" for a row that says "attempts failed". What breaks first? follows
each message, which Live's engine leaves out to stay small; a counter in the engine for failed deliveries that go back to
their broker would tell most of it.

## A lost request counts once more for every caller that waited

With a chain of calls, What breaks first? adds up the request at each component that waited for it: 201 orders into an API
that is down are "402 messages lost", beside 100% of the traffic. "How it's worked out" says so, but the number of orders
would be easier to read. `lost` is also what the ranking goes by when two shares are equal, so that needs a decision.
