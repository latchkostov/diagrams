## Failed messages waiting at their queue

- **Two numbers, side by side.** "0 queued" and "↺ 4 waiting to retry" sit under the queue. The second appears only while
  something waits. Adding them up would have been one badge fewer, but a queue whose messages are all held back looks
  stuck when it says "4 queued" and its worker is idle.
- **"Waiting to retry" everywhere.** The badge, Live's details and the inspector use the same words; a screen reader hears
  them without the arrow. The card on hover has room for four short numbers, so there it says "To retry", in the place of
  "In flight": a queue works on nothing itself. Redelivery and visibility
  timeout are words for those who know them; the tooltip explains the rest: "Their delivery failed. After a wait, they are
  delivered again."
- **The trace says it on the line that failed**: "attempt 1 failed · waits 5.00 s at Orders". A longer sentence was cut off
  in the card at 1280×720, so the line stays short; the next line says "redelivered, attempt 2".
- **Slow motion stops at the queue** with the real time in its caption. The bar's total counts the wait.
- **Nothing for a log.** Kafka's reader keeps a failed order in hand, so its topic shows lag instead. The example puts the
  two next to each other.
- **No new control.** Event Hubs, Kinesis and Lambda follow their vendors in new diagrams. Older ones use the upgrade people
  know, which now says "read again by Lambda until it expires, while the rest of its partition waits". It is only offered
  while something in the diagram would change; adding a Kinesis stream later brings it back.

## One bad order, five queues

- **One lane for each queue**, all with the same worker, so the only difference is the queue. Each queue's second line says
  what it does with a failing order.
- **All five lanes stay in view at 1280×720**, also with a story note open. At first the last lane fell off the screen, or
  shrank to a marker at its edge. The lanes are 104 px apart, as close as their badges allow, and the caption below them
  ("Each queue has the settings its product starts with…") keeps them clear of the note.
- **The archive answers with an error** instead of losing the call. Otherwise it would carry the biggest red number in the
  picture, for messages nobody lost.
- On a phone the camera follows the note, and the neighbouring lanes stay in view.
