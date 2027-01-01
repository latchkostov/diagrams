## What would help?

**What breaks first?** says which outage costs the most. Open a component in that list and press **What would help?**: the
app plays the same outage again with one setting changed at a time, and says what each one did. It tries up to six: a
timeout, retries with a limit, a circuit breaker and a fallback on the calls to the component, and one more replica and a
queue limit on the component itself.

- **Every result is listed**, also the changes that did nothing or made it worse, and each says what it gives up.
- **Answers from a fallback are counted apart.** A fallback can bring the missing traffic to 0%, and the line beside it says
  how many of those answers were stand-ins.
- **A difference needs two runs.** Each change is played twice with different luck. If only one run shows a difference, it
  says "no clear difference".
- **Try it** makes the change in the diagram, as one step you can undo.

These are measurements of the simulation, not advice. It plays in the background for a minute at most, and Stop or Esc ends
it. A whole boundary or a cut connection doesn't have it yet.
