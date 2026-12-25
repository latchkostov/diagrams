## Failed messages waiting at their queue

- **Two numbers, side by side.** "0 queued" and "↺ Waiting to retry · 4" sit under the queue. The second appears only while
  something waits. Adding them up would have been one badge fewer, but a queue whose messages are all held back looks
  stuck when it says "4 queued" and its worker is idle.
- **"Waiting to retry" everywhere.** The badge, Live's details and the inspector use one label. Redelivery and visibility
  timeout are words for those who know them; the tooltip explains the rest: "Their delivery failed. After a wait, they are
  delivered again."
- **The trace says it on the line that failed**: "attempt 1 failed · waits 5.00 s at Orders". A longer sentence was cut off
  in the card at 1280×720, so the line stays short; the next line says "redelivered, attempt 2".
- **Slow motion stops at the queue** with the real time in its caption. The bar's total counts the wait.
- **Nothing for a log.** Kafka's reader keeps a failed order in hand, so its topic shows lag instead. The example puts the
  two next to each other.
- **No new control.** Event Hubs, Kinesis and Lambda follow their vendors in new diagrams. Older ones use the upgrade people
  know, which now says "read again by Lambda until it expires, while the rest of its partition waits".

## One bad order, five queues

- **One lane for each queue**, all with the same worker, so the only difference is the queue. Each queue's second line says
  what it does with a failing order.
- **Lanes are 104 px apart.** At 140 the first and last lane left the screen at 1280×720 once a note opened.
- **The archive answers with an error** instead of losing the call. Otherwise it would carry the biggest red number in the
  picture, for messages nobody lost.
- On a phone the camera follows the note, and the neighbouring lanes stay in view.
