## Skill download: what else could go

Left out of `docs/release-notes/2026-12-24-skill-zip-room.md`, which left 37 kB of room.

- The Flink icon is 25 kB of the zip on its own (62 kB, 147 shapes). Rounding its coordinates would save about 9 kB, but
  changes the app's icon and the browser goldens.
- 173 of the 785 style classes in an exported file are never named in its script (the simulation editor, the Markdown
  editor, menus): roughly 6 kB. Some class names are put together while running, so each needs checking by hand.
