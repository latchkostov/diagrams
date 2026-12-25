## Review comments: follow-ups

Left out of the first version ([plan](../research/review-comments.md)).

- **Collapsed boundaries.** When they land, pass `CommentsHost` (`src/canvas/comments/CommentsHost.tsx`) its `drawnAs`: the
  flow id that stands for a hidden thing (`summary.cardOf`, `summary.drawnAs`). Markers then count on the card, and
  opening it lists the threads inside. Add a browser test.
- Merge the comments of two copies: all threads and messages by id, the later edit and status, a deletion wins. Belongs
  with Compare two versions.
- Version history, the second half of the feature.
- What was typed and not sent is lost when the page reloads.
- The first M after opening the app loads the comments' code. Keys typed in that moment go to the canvas.
- Translations of the `comments` text and the few new menu, share and export texts (English until then).
