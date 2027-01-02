## Live's headline, cards and deployment stories still call failed attempts lost messages

The drill report, a saved simulation's result in the review report and the `drills` that agents get say "attempts failed".
These still say "lost", from the same engine counter (`dropped`), which also counts an attempt that was made again and
arrived: the line when a run ends ("Lost 26 messages at Checkout API", `runResult.loss`), a component's card
(`hover.lossVerdict`), and what a deployment cost elsewhere (`deploy.storyElsewhere`, and `lostElsewhere` for agents). The
same words would do there. To say how many messages were really lost, Live's engine would have to follow each message: a
counter for failed deliveries that go back to their broker doesn't cover callers that try again, nor callers that waited.
