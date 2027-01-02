## Practise an outage on your own diagram: next steps

From [practise your own](../research/practise-your-own.md). None of these is needed for what's there now.

- **Traffic of a saved simulation.** A practice uses the diagram's own steady rates. With a peak in it, "usually" would have to follow
  the clock.
- **Things with the same name.** They aren't offered as the cause. The list could tell them apart by a connection's label or a boundary,
  on call too.
- **A look each second.** The numbers are checked every 3 seconds; a slow component can look normal for a second or two in between.
- **Diagrams where messages only flow one way** have no caller that waits, so nothing is offered. "Work arrives late" would need a rule for
  who is harmed.
- **A moment that only comes sooner.** What happened leaves out every moment that a run without the outage has too, whenever it has it. If the
  outage brings one on at 10 seconds that would otherwise come at 45, it's missing. No example does this. Compare the times as well (`storyOf`).
- **Closing it while what happened is worked out** stops the worker, and the promise in `watchStory` never settles, so its `finally` doesn't
  run. Harmless now: that only cancels the replay's timers. Settle it when the worker is stopped.
- **More kinds:** a component that answers with errors, a release, a whole boundary.
- **Somebody else picks the outage** (a facilitator), and practising together in a shared session.
- **Hints, scores, timers, history:** left out on purpose. Add one only when people ask.
- **Translations** of the `challenge.own` messages and `menu.practise`. A translation may not give away more than the English does.
