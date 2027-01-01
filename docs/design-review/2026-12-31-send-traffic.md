## Live moves on any diagram

- **No new permanent control.** The offer stands where the sentence stood, in Live's notice and in the What breaks first?
  row, and goes when something sends.
- **From a manual to a button.** The old text explained a right-click, Shift+F10, Inject and sources in one line. The new one
  says what's wrong and what would change it, with the component's own name.
- **Never by itself.** Nothing is added until it's asked for. One press is one undo step: the card, its line, its name and
  its rate. Pressed twice, it still adds one.
- **A made-up number says so**, three times and briefly: in small type after the buttons, in the notification, and for good on the card
  ("Example rate"). The number isn't on the card, where it would be wrong after the first change.
- **At most three**, and the boundary is named only when two components have the same name.
- **The sender stands outside** the boundary its component is in, because traffic comes from outside.
- **Simulations first.** A diagram with saved simulations that have traffic says "Pick a simulation, or send example
  traffic", because those are the author's numbers.
- **Nothing takes a message** (only notes, an empty canvas): "Add a component that takes messages first."
- **What breaks first? goes on by itself** after the press. Ranking the outages is what was asked for.
- **Keyboard and screen readers.** Plain buttons, 44 px for touch, each described by "At an example rate." The sentence is in
  a live region and the buttons aren't, so they aren't read out as part of it. The focus goes on to the canvas in
  Live, and to Stop (then Run again) in Checks, never to the page's start.

## Found while looking at it, and fixed

- **Properties opened over the messages**, on a phone over half the diagram: a new card is selected. It no longer is in Live.
- **On a phone the view went to 25%** to show the new card, and no message could be seen. It now goes to the sender and the
  way to its component at a readable size. Wider screens show the whole diagram, as before.
- **Live's notice covered the notification's Undo.** Notifications now make room for it, as for the other bars.

## Second round, after a review

- **Only what a message can reach is offered.** Prometheus, DNS and 18 others were offered, got a line that carries
  nothing, and were offered again. Now a press makes messages move, or there is no button. This is tested for every
  component in the library.
- **The sender's line is a request**, as one drawn by hand from a person is. It was drawn as a message without a reply.
- **The sender stands clear** of every boundary, note, shape and tall card, and not only of its own boundary.
- **A press does what it says**: it also plays a paused Live, and starts a source that the Inputs hold at zero.
- **Undo takes back the press alone**, not the edit from just before or after it. A name given to the sender later is its
  own step.
- **The hint was a tooltip**, which touch and keyboard never showed. It's visible text now.
- **No "The diagram changed, so the simulation restarted."** in Free play when nothing was
  sending and nothing was on its way. Any other run says so.
- **Presenting** no longer suggests adding a source, which can't be done there.
- **With a collapsed boundary**, one message says why nothing was added, and the focus stays on the button.

## Checked

At 1440 × 900 and 390 × 800, light and dark: one offer and three, before and after the press, and What breaks first? before
and after. In light also a top-to-bottom diagram with a boundary, Arabic, and a presentation (1440 × 900).

## Left as it is

- The new sentences are English in every other language until they are translated. In Arabic, an English sentence with a name in
  it reads in the wrong order until then, as every untranslated one does.
- The rest is in `docs/backlog/2026-12-31-send-traffic.md`.
