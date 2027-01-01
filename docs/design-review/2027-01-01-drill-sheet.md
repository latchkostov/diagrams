## Drill sheet

The plan, with the rules and their reasons, is in [the research note](../research/drill-sheet.md).

- **One button, where the question comes up.** It is in the open row of an outage, beside **Play this outage**. Nothing was
  added to the bars, the menus or the card itself.
- **The same dialog as the review report**, with the same four buttons in the same places. What is shown is the page that is
  saved.
- **The outage is played again when the dialog opens**, for the times the ranking doesn't keep. That takes well under a
  second for the examples. Until then the buttons are off and the dialog says what it is doing.
- **Empty lines are part of the page.** The dialog says why they are empty, so nobody looks for a form to fill in.
- **Stop before the numbers.** "When to stop" is beside the steps on paper, and above the tables on a screen.

### UX review

Tried at 1440×900 and 390×800, light and dark, in Arabic, on A4 and Letter, with keyboard and axe in the browser tests.

- "Time" stood for the clock time of a step and for seconds from the start of the outage. They are now **Done at** and
  **From the start**.
- On a phone, a line under a long label left no room to write. It now has the height of a line of its own.
- A sheet for a cut connection ran two lines onto a second page on Letter. It now fits, with the same room to write.
- When an outage couldn't be played, a phone showed the border of an empty page. It shows only the reason and **Try again**.
- **Try again** goes away when it is pressed, so focus moves to the sentence that says what happened.
- Somebody else's edit while the dialog is open changes the sentence and the sheet, and Undo takes both back.

After an independent review:

- A boundary with something that keeps running said "Everything in East". It now names exactly what goes down and what to
  leave running, in the first lines and in the step.
- A reason to stop pointed at a list that ended in "and 2 more". The list now has every name, and tells two with one name
  apart.
- When the diagram changed while the dialog was open, closing it left the keyboard nowhere, as the button is off then. The
  row takes the focus.
- On a phone, a 20-letter word reached into the column to write in. Every cell now breaks a word that is too wide for it.

After a second one:

- "50 more than the usual 146" was said of messages that were only lost somewhere else. The sheet now says "no more than the
  usual 146".
- The sheet said when each queue was normal again, and when no more was lost, beside when everything was. Three times for one
  question is two too many: it now has the last, and says of a queue only when it is still longer than usual at the end.
- Where trouble comes and goes, as with a breaker that opens every 12 s, a recovery time was a matter of when the simulation
  happened to end. The sheet now says "Not back to normal in the time simulated".
- "s00, 0 requests" answered from a fallback. That row is left out.

After a third one:

- "Back to normal" came seven seconds before "First trouble". The moments are now always in order, and a sheet on which they
  weren't would give no times.
- "Up to 25" waited beside an expectation that failed at 50. Everything is now measured at every step of the simulation.
  That also finds five messages that waited for a moment beside a hundred somewhere else, which ran the sheet onto a second
  page. What is under a tenth of the longest wait is left out, unless it is still there at the end.
- Answers that came just as the outage ended were missing from "95 of 100". They are measured in a run of their own, as the
  simulation forgets them in the step in which it comes back.
- "Not back to normal" was also said where nothing went wrong any more, only too little happened to be sure. There are three
  answers now: back to normal at a time, not back to normal, and the simulation can't tell. The last asks for a time of your
  own, as the second does. In the ranking it is not among the outages that "caught up by the end".
- "Messages still held up at the end" was an estimate. It is now a count, "still on their way at the end", beside the usual.

After a fourth one:

- "1k/s from Web and Sale" named a sale that starts after the time that was played. The line now says who sent how many in
  that time, as counted in the run, and the range where a rate changes: "600 messages from Web (10/s), in 60 s".

### Where it isn't

Live, Present and read-only views don't have the Checks card, so they don't have this either. Somebody who may only view a
room can make a sheet: it changes nothing. Outages that did no harm have no row to open, so they have no sheet.

### Not done

See [the follow-ups](../backlog/2027-01-01-drill-sheet-followups.md).
