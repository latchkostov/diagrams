## What would help? for slowdowns and cut connections

**What would help?** replayed an outage with one setting changed at a time. In an outage, timeouts and breakers seldom show
what they are for. Now it also plays the two troubles in which they matter.

- **5× slower.** In the list under a component, choose **Down** or **5× slower**. A line says what ten seconds of being slow
  do with nothing changed, and then what each change does to that.
- **A cut connection.** In the ranking's Connections, a call whose caller waits for the answer has the button too. Only that
  call's own settings are tried.
- **Stricter, for outages too.** Up to eight runs with each change instead of two, and a difference counts only when every run
  with it lies beyond every run without it. Where the runs differ, the lowest and highest of them are shown.
- **Somebody gets more, and nobody less.** Each source that waits for answers is judged by how many it got in the end, and every other
  place by the messages that got there, without the copies from retries: an order and its
  shipment are two notifications, the same one sent twice is one. Where one gains and another loses, the line says so, without a percentage.
- **"Can't tell".** When one consumer of a queue gives up on a message and another gets it, what was done twice isn't known. Then the
  line says so, and nothing else about that change.
- **"Less arrives".** A breaker that stays open after the trouble can cost more answers than the percentage has room for. The line
  then says that less arrives, or more, in words.
- **Every stand-in counts.** The number of answers from a fallback is that of the callers that gave more of them.
- **What made it worse is shown too.** A timeout can turn late answers into none.
- **Not said:** that answers got faster. Giving up sooner isn't an answer, so response times aren't compared.

**What breaks first?** has one repair of the same kind: what arrives further on, such as more copies in a log, no longer makes up for
answers that never came.

Whole boundaries have no such list.
