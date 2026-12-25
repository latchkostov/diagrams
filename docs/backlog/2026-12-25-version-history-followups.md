## Version history: follow-ups

- **Canvas size.** The feature adds 439 bytes (gzip) to what the canvas loads, most of it the menu, its words and the hook on a save. The
  comparison had left 140, so the canvas is 299 bytes over its limit until room is made.
- **The very first save of a visit.** If the page closes within moments of the first edit, before the recorder has
  downloaded, the version from before that edit isn't kept. The edit itself is.
- **Two tabs taking turns.** While two tabs overwrite each other, at most one version a minute is kept.
- **Private windows.** Where a browser denies storage the dialog says so, but nothing says it before someone looks.
- **A stencil swap in the AI panel** counts as an ordinary edit, not as an AI change.
- **What changed between two old versions.** The comparison is always with now. Picking two rows would do it.
- **Translations.** The `versions` messages are English until the next round.
- **Left out on purpose:** history across devices, branching and merging, a room's history on a server, and who changed
  which component. Each needs a server or an identity the app doesn't have.
