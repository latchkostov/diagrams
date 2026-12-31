## More ways to roll out

- **No new permanent control.** The dialog opens with the same four questions. The limit for being slow appears only with a
  slow version, the deadline only with one that never gets ready, and steps wait under More settings.
- **Never ready is an answer, not a switch.** It is the last choice after "The new version is". The two questions about
  failing requests go away with it, because it handles none.
- **A limit that comes with its reason.** Picking a slow version sets "More than 1.5× as long", so pressing Deploy shows
  something. Somebody who picks Never keeps Never when they change the speed.
- **The words say why.** "Rolled back: too slow" on the card, "because it was slow" in the headline, both times in the story.
  When it could not be judged the report says so, instead of nothing.
- **The share is the real one.** The dialog explains in one sentence whether requests are split exactly or by instance, with
  the number. The card showed the wished-for share for a queue's reader. It now shows the real one.
- **A typed list is forgiving.** "5, 25, 50", "5% 25% 50%" and "5 25 50" are the same. A list that can't be used says what one looks
  like, stays in the field, and keeps the dialog from deploying.
- **The Free play report is the drill report**: same component, words and place. It only adds a way to close it, because the
  run goes on. Closed, it stays closed. A restart or another deployment of the component takes it away.
- **The comparison stays small.** "Callers gave up" is a column only when somebody did, and "Canary, one step" a row only when there
  were several.
- **Checked** in the running production build at 1280 × 720 (light, dark, presentation) and 390 × 844 (light, dark), with
  keyboard and axe in the browser tests.

## Found in review, and fixed

- **Deploying something else than what was typed.** With "50, 20" in the list, Enter or **Deploy** went out with the last
  list that could be used. Now neither does anything until the list is right.
- **The keyboard was lost** when × closed the report. It goes back to the canvas, as it does from a trouble callout.
- **A wrong reason.** A version rolled back for its errors was also reported to agents as having had too few requests to judge
  its speed. That is now said only of a version that is out.
- **A share that flickered** on a component fed by a queue and by direct calls. It now shows the router's share.
- **A deadline that disappeared.** Picking another speed dropped the `deadlineMs` a file already had.

## Second round: an independent review

- **A comparison longer than its place** couldn't be scrolled with the keyboard at 1280 × 720. The report is a stop for Tab
  while it scrolls, with a focus ring, and none while it fits.
- **A list of steps that can't be used** went into a saved simulation as the last good one. **Save** and **Run** now wait for a
  good list and say why. In the dialog, **Deploy** opens More settings again and goes to the field, when it had been put away.
- **"-5, 25, 50" and "1.2.3, 50"** were read as lists they aren't. Both are refused.
- **A deployment longer than a minute** was compared only in part. All strategies are now played to the end of the one that was
  seen, at least.
- **A closed report came back** after slow motion or a recording. It stays closed for as long as the run lasts.
- **Rolling back a version that had been fine** brought its old report back, saying the new version was out. It doesn't.
- **Never ready** left the questions it hides in the file. They are set aside, and are back with another answer.

## Known limits

- On a phone the report waits behind the open Properties sheet, as every note does. It is there once the sheet is closed.
- In a presentation the report lies over the middle of the diagram, as a finished drill's does, while the run goes on under it.
  × puts it away.
- Which step a canary is at is in the hover text and the event log. On the card only the share changes.
