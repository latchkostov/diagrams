## What breaks first?, for zones and connections too

**Checks ▸ What breaks first?** now also takes down whole boundaries (a zone, a cluster, a region) and cuts connections.
Switch between **Components**, **Boundaries** and **Connections** above the ranking. A cut is not an outage: nothing gets
across and nobody is told, so a caller waits until its own time limit. Every row still plays its outage live.

- **On the canvas.** While the result is open, the diagram shows it: the more an outage stops, the stronger the band, with
  the row's number and percentage. Select a row to see its component, or a component to open its row.
- **Ask about one.** Right-click a component or boundary and choose **What breaks if this goes down?** If the component
  has a **Simulation** submenu, look there. For a connection, choose **Simulation ▸ What breaks if this is cut?**
  To open the full ranking, type "What breaks" in Ctrl+K.
- **Try the rest** goes on after a run that was stopped or ran out of time, and keeps what it found.
- **Fairer numbers.** A call that a limit turned away but the caller's fallback answered no longer counts as harm.
- **AI agents** have a new read-only tool, `rank_outages`, with the same ranking and the same limits.

Up to 12 boundaries and 12 connections are tried, the busiest ones, after every component. The list says when there are more.

In Live and in saved simulations, any connection that carries messages can be cut now, not only one between two boundaries.
**Convert to zone** moved from a boundary's menu to Ctrl+K and Properties.
