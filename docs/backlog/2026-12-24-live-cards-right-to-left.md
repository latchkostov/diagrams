## Live's cards over the canvas in Arabic and Hebrew

The canvas is left to right in every language, and what lies over it inherits that: a traced message's card, the trouble
and bottleneck notices, the narration and slow motion's captions. Their words are translated, but the layout isn't
mirrored. The event log is done (`[dir="rtl"] .lv-events` in `src/styles/live.css`).

Setting `direction: rtl` on all of `.lv-hud` isn't enough: in the traced message's card the line between the hops keeps
its place on the left, and times read "s 2.37". Convert the card's offsets to logical properties and wrap its numbers in
`<bdi dir="ltr">` as the hover card does, then set the direction card by card.
