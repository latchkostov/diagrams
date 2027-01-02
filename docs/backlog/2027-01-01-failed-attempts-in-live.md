## Live's headline, cards and deployment stories still call failed attempts lost messages

The drill report, a saved simulation's result in the review report and the `drills` that agents get say "attempts failed".
These still say "lost", from the same engine counter (`dropped`), which also counts an attempt that was made again and
arrived: the line when a run ends ("Lost 26 messages at Checkout API", `runResult.loss`), a component's card
(`hover.lossVerdict`), and what a deployment cost elsewhere (`deploy.storyElsewhere`, and `lostElsewhere` for agents). The
same words would do there. To say how many messages were really lost, Live's engine would have to follow each message: a
counter for failed deliveries that go back to their broker doesn't cover callers that try again, nor callers that waited.

## What breaks first? says "attempts failed" where nothing is missing, also for messages that are gone

With nothing missing it never says that messages were lost, because others can get through in the place of those that
failed (`shared-api-quotas`). But a dead-letter queue that is down loses what would be parked in it (`orders-dlq` in
`black-friday-commerce`), and a broken order that would end in one is lost before it gets there (`commands` in the `poison`
simulation of `azure-service-bus-integration`). Nothing of those is missing, as they never arrive, and the row says how many
attempts failed.

## A cut connection from a source without a timeout

The requests fail at the cut, and their caller waits for ever: `optional-reviews` (`views`), `bad-release` (`place`),
`retry-storm` (`checkouts`) and `slow-payment-provider` (`browse`). The row says 100% missing, how many attempts failed and
how many messages are still held up, but nothing will ever come of those.
