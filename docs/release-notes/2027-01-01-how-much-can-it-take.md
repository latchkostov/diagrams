## How much can it take?

**Inputs & capacity** in Live has **Try it in the simulation** beside **Check traffic limits**. The check calculates. This
one plays your diagram with more and more traffic and says what it measured: for example that it holds at 2× and not at 2.5×, that Payments
gave way first, and that what waited there kept growing.

- **What counts:** the simulation's own expectations. Without any, it holds if every message gets done. It doesn't if a component
  loses more than 1% because of the traffic, or if work keeps piling up.
- **Only what was played:** the answer names settings of the Traffic slider that were run, never a limit between two of them.
  Both sides of the answer are played twice, with other luck. If the two disagree, you get the range.
- **Or it says that it couldn't tell, and why:** the traffic is too big to play here, a small source or a small rate limit
  hardly shows beside a lot of traffic, an expectation had nothing to measure or is too close to its limit, or too few messages were lost to put it down to
  the traffic. If something did go wrong in such a run, it says what.
- **What fails anyway isn't the traffic's doing.** An API that always fails, or a deadline that some answers miss by chance,
  loses as much with one message at a time. It tries that with up to 400, and then says which component fails by itself. It
  only says that it holds if enough messages were sent to show such a loss.
- **A simulation that takes something down itself** needs an expectation that says what should still work. Without one, what
  goes wrong may not be the traffic's doing, so all it can say is that everything still got done.
- **Play 2.5×** opens the very run whose numbers you read. Nothing is added to the diagram.
- **What it doesn't tell you** is said too: how long the runs lasted, which expectations were left out because they are about an
  exact amount, and where very short work makes the simulation slower than the real thing.

It runs in the background, for a minute at most. **Stop trying** or Esc ends it and keeps what it found. After a change to the
diagram or its inputs the answer stays, marked as old. In a shared Live, trying changes nothing for the others.
