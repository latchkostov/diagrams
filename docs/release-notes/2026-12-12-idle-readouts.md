## Live reuses idle screen reader summaries

On large diagrams, Live reuses an off-screen summary while the node is up, its processed count and
throughput are both zero, and it has no thread meter or extra details to announce. A new fault, a
change in recent losses or the first processed message still updates the summary without moving
focus or panning the canvas. The next refresh also picks up translations loaded for the same language.
