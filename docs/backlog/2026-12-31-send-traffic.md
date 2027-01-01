## The offer to send traffic can name a component by its old name

- While a boundary or a component is being renamed, or a change still waits for Live (up to 200 ms), the button says the
  name from before. It sends to the right component, which it finds by id.

## Traffic's sender in a right-to-left diagram

- The sender stands left of its component, or above it in a top-to-bottom diagram. In a diagram drawn from right to left
  it should stand on the right. The file has no such direction: it would have to be read from where the lines go.

## The sender on a crowded diagram with a very large boundary

- When a very large boundary stands where the sender would go, and the rest is crowded, no free place is found near the
  component and the card goes to the far right of everything (`pastAll` in `src/canvas/placement.ts`). Its line then
  crosses the whole diagram. Searching along the boundary's near edge first would keep it close.

## An exported file whose source is at zero

- The exported viewer says "Nothing is sending traffic yet" also when a source is there and its rate is zero. It could
  name the source and point to its rate. The viewer has very few bytes to spare.

## "Example rate" stays after the rate is changed

- The card keeps the words "Example rate" when someone gives it their own rate, until they edit the text. They could go
  with the first change of the rate.

## Replies from Kafka consumers in pasted Mermaid

- Mermaid's plain arrow into a consumer is read as a request, so reply dots travel back from the consumer over the
  topic. A line out of a Kafka topic could be read as a message that nobody answers.

## Inputs & capacity can offer traffic into what takes none

- "Traffic into X", shown when nothing sends, still offers Prometheus, DNS and others that components only depend on. The
  line then carries nothing. Live's own offer leaves them out with `reachable` in `src/live/trafficOffers.ts`. The panel
  is also in exported files, where the relations that check needs would cost bytes, so it needs a way to get the check
  from the editor.
