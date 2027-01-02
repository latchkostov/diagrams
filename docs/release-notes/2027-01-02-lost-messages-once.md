## Lost messages are counted once

**What breaks first?** counted a lost request again for every caller that waited for it: 201 orders into an API that is
down could read "402 messages lost". Each message now counts once, however many of its copies or callers lost it, and one
that ended in a dead-letter queue isn't lost. Equal shares are ranked by that number too, so some rows change places. The
drill sheet, the review report and agents (`rank_outages`) say the same number. "Attempts failed" is now only for outages in
which no message was lost in the end.

Live's drill report, and a saved simulation's result in the review report, now say "attempts failed" instead of "messages
lost". They count every attempt, also of a message that a queue delivered again and that arrived. Agents get that number as
`failedAttempts` in `drills`, in the place of `lost`.
