## Live's headline, cards and deployment stories still call failed attempts lost messages

The drill report, a saved simulation's result in the review report and the `drills` that agents get say "attempts failed".
These still say "lost", from the same engine counter (`dropped`), which also counts an attempt that was made again and
arrived: the line when a run ends ("Lost 26 messages at Checkout API", `runResult.loss`), a component's card
(`hover.lossVerdict`), and what a deployment cost elsewhere (`deploy.storyElsewhere`, and `lostElsewhere` for agents). The
same words would do there. To say how many messages were really lost, Live's engine would have to follow each message: a
counter for failed deliveries that go back to their broker doesn't cover callers that try again, nor callers that waited.

## What breaks first? misses a lost copy where another copy came by later

A component that handled the message after it lost it has made up for that (`handled` in `lostForGood`). That doesn't look
at which way each copy came: in `rag-assistant` with `eval-job-to-llm` cut, the model's later answer to the assistant hides
the copy that the evaluation lost. The row says "4 attempts failed" beside 4% missing, and 4 messages were lost.

## A cut connection from a source without a timeout

The requests fail at the cut, and their caller waits for ever: `optional-reviews` (`views`), `bad-release` (`place`),
`retry-storm` (`checkouts`) and `slow-payment-provider` (`browse`). The row says 100% missing, how many attempts failed and
how many messages are still held up, but nothing will ever come of those.
