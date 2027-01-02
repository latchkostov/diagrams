## What breaks first? no longer calls failed attempts lost messages

When a queue delivers a message again, or a caller tries again, every attempt that failed was counted as a message lost: a
row could say "184 messages lost" beside 0% of the traffic missing. Where attempts were made again and fewer messages were
lost in the end, or none, the row now says "184 attempts failed". The same goes for the review report and for agents (`rank_outages` returns
`failedAttempts` instead of `lost`). The drill sheet calls them "Attempts that failed", and the note "This traffic loses messages
even with nothing down" only shows when messages are lost for good.
