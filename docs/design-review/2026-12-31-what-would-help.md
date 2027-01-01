## What would help?

The plan, with the rules and their reasons, is in [the research note](../research/what-would-help.md).

- **One button, where the question comes up.** It is in the open row of an outage, after **Play this outage**. Nothing was
  added to the bars, the menus or the card itself.
- **Not a ranking.** The changes are always in the order a request meets them. The best one isn't first, marked or coloured.
- **The cost is beside the result.** What a change gives up is on its line, not behind a click. Notes on how it's measured
  are folded away.
- **The result in words too.** "33% → 20%" is for the eye; a screen reader hears "20% of the traffic didn't arrive, down from
  33%". Each **Try it** is named after its change.
- **Nothing that did nothing is hidden.** In an outage most changes make no difference. That is the answer for them, and the
  line says why.

### UX review

Tried at 1440×900 and 390×800, light and dark, and in Arabic at 390×800, with keyboard and axe in the browser tests.

- Each line named the callers, which the row above already does. Now a change that isn't for
  all of the calls says which it leaves out, and why.
- "33% → 20%" could swap sides in a right-to-left language while the arrow stayed, and read as a change for the worse. It is
  now shown from left to right in every language.
- **Stop** goes away when everything has been tried. Focus that was on it moves to the sentence that says so.
- **Try it** stays in place, switched off, once it has been pressed: the results are then of the diagram before. Focus stays
  on it, and Undo switches it on again.
- On a phone the list is a long scroll in the half-height panel. At full height most of it fits.

### Where it isn't

Live, Present and read-only views don't have the Checks card, so they don't have this either. Somebody who may only view a
room gets the results without **Try it**.

### Not done

See [the follow-ups](../backlog/2026-12-31-what-would-help-followups.md).
