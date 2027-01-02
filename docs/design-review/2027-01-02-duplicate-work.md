## The same work, done twice

What counts, with its reasons, is in [the research note](../research/duplicate-work.md).

- **No new panel.** The number stands under the component where it happens, next to its rate, and only once there is one. Its card
  has the same number beside what it processed.
- **One switch.** **Idempotent** is a checkbox among a component's Simulation settings. Nothing was added to the bars or the
  menus.
- **Plain words where it happens.** Live says "24 done again" and "24 copies skipped". The word _idempotent_ is only on the switch,
  because it's what people look for, and the line below says what it does.
- **No alarm.** The label is grey. Reading twice counts like paying twice, and playback can't know which one does harm.
- **Nothing instead of a guess.** When nobody can tell, there is no label. A number that is too low would look like good news.
- **What a real one can't do is said once it's on:** it forgets after a while.
- **One step back.** In an older diagram the switch also moves it to the version that plays it. One undo takes both back. Where
  a run would play otherwise, the switch isn't there. Where only Expected counts more, a line under it says so first.

### UX review

Tried at 1440×900, light and dark, in Properties, on the canvas, on the card and in the example.

- The bank in the example is slowed just enough that a second try still gets the first one's answer in time. So the same switch
  visibly saves the order, and doesn't only avoid the second charge.
- The example's last note comes once the red "Lost" labels are gone. They count the last ten seconds, and stood beside the
  note's total with another number.
- Checks names only the payment at the top, which shows what the switch is for before anybody presses play.

### Left as it is

- Ctrl+Z does nothing while the checkbox has the focus, as in every field of Properties.

### Not done

See [the follow-ups](../backlog/2027-01-02-duplicate-work.md).
