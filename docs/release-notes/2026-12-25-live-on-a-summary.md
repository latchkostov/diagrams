## Live runs on collapsed boundaries

Press **Live** while boundaries are collapsed, and your summary stays. Before, Live opened everything.

- **Messages** travel along the lines between the cards. What happens between two components of the same card isn't drawn.
- **A card says when something inside it is in trouble**: a red or amber border, a mark and words, such as
  "RequestShipment is down +1". The worst comes first, and the hover text lists the rest. A card with no trouble says
  nothing. Zoomed out, the card counts instead: "2 failing · 1 stressed".
- **Hover a line that stands for several connections**, or go to it with Ctrl+Alt+] , to see how many messages a second
  they carry. Every attempt counts, so a message that is retried counts more than once.
- **Take down** and **Restore** in a card's menu work on the whole boundary.
- **Collapse, Expand, Collapse all and Expand all** work during a run, also while it's paused. The run carries on: it's the
  same run over the whole diagram, with the same numbers, whatever is collapsed.
- A note, a traced message and slow motion highlight the card and leave the view where it is. **Details** and Ctrl+K open
  the boundary, because you asked for something in it.

It's the same in Present, embeds, Interactive HTML files and recordings. In Watch together you share the run but not the
view while your boundaries are collapsed.
