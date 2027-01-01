## What would help?: follow-ups

Left out of the [first version](../research/what-would-help.md).

- **Slow and overloaded components.** An outage refuses calls at once and takes every replica down, so timeouts, replicas
  and queue limits seldom show a difference. Replaying a component that is slow would show what they are for.
- **Pairs of changes**, such as a retry with a breaker, and more than one value of a setting.
- **Whole boundaries and cut connections.** A cut connection is where a timeout matters most: nobody is told.
- **Agents.** `rank_outages` could answer the same question with the same words.
- **Translate the new messages** (`whatHelps`, and `whatBreaks.help` and `whatBreaks.helpHint`). They show in English until
  then.
- **A browser test of a view-only guest** in a room. That they get the results without **Try it** is covered by a component
  test only.
