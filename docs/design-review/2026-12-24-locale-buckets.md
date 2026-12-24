## Core translations back under their limit

Filling about 1,440 app strings per language took every core catalog, the part that downloads before the first render,
from 25–33 kB to 45–59 kB, over its 38,000 B limit. Text for screens that open later now arrives with those screens.
The limit didn't change.

### Sizes

Gzip bytes per language in the production build, smallest and largest of the 37:

| Catalog               |           Before |            After |
| --------------------- | ---------------: | ---------------: |
| core                  |  45,244 – 58,683 |  27,527 – 36,157 |
| inspector (new)       |                – |    5,654 – 7,383 |
| collab (new)          |                – |    4,006 – 5,147 |
| shortcuts (new)       |                – |    2,563 – 3,476 |
| checks (new)          |                – |    2,398 – 3,107 |
| exports               |    1,670 – 2,262 |    4,051 – 5,491 |
| simulation            |  15,240 – 19,302 |  17,958 – 22,577 |
| stencils              |  10,442 – 13,561 |        unchanged |
| tutorials             |  19,215 – 26,146 |        unchanged |
| tutorialTitles        |    1,424 – 2,095 |        unchanged |
| ai                    |    4,058 – 5,410 |        unchanged |
| selection             |        491 – 684 |        unchanged |
| **complete language** | 97,836 – 127,820 | 99,845 – 130,413 |

A complete language grows by about 2% because smaller files compress less well. Its limit is now 132,500 B: the largest,
Greek, plus about 1.5%.

At startup, a language other than English downloads its core catalog and `load.js`, which lists every catalog. German
goes from 57.6 kB to 42.5 kB; `master`, before the new text, was 36.0 kB. `load.js` itself grew from 8.2 kB to 12.3 kB
with four more files per language to list. English downloads neither.

### What moved

- **inspector:** panels and fields, message types, routes, and the "how it's worked out" lines. The panels already
  waited for the simulation catalog, so this is a second request beside it, not a new wait.
- **simulation:** resilience wording, which the inspector, Live, planning and Checks all show.
- **checks:** resilience, waiting and message-loop findings, for the Checks card and the canvas markers.
- **exports:** every File dialog's text, so they all open the same way.
- **shortcuts** and **collab:** one surface each, and most sessions open neither.
- **Out of the app:** the Confluence app's text (`viewerForge.*`, about 2 kB). It has its own English-only bundle; the
  website was downloading translations nothing showed.

### What stayed in core

- The canvas, menus, toasts, start card and stencil names: on screen before anything opens.
- A node's name, subtitle and stencil fields, although their panel is lazy. The name field takes the first key typed
  after a pick, so it must not wait for a download, or go away if one fails.
- Titles shown while a dialog loads, and commands named after a shortcut ("Undo" in a toast).
- Live's hover cards, imports, cloud storage and the gallery. Core fits without moving them, and each new catalog adds
  about 1 kB to `load.js`. They are the next candidates if core fills up again.

### Behaviour

- A surface's code and catalog download at the same time. The File dialogs, the shortcuts sheet and planning used to
  ask for the catalog only after their code had arrived.
- Each surface keeps its placeholder until both are in, and its Retry covers either. No new control or message.
- A failed Edit together download is now reported in the person's language; it was always in English.
- Tests record every text the page shows while a catalog is held, fails and is retried, and find no English, in German
  and Arabic.

### Fixed on the way

- The build check that finds text rendered without its catalog missed renamed imports (`import { t as tr }`), which the
  canvas and the importers use. It reads them now.
- Two tutorial labels borrow their translation from other text in languages without their own. Moving that text would
  have turned them English; it stays in core, and a test covers every such pair.
- A production build could run out of memory instead of finishing when a startup module was also imported lazily from
  the canvas (`canvasChunks` in `vite.config.ts`).

### When a download fails

A review of the failure paths found these, all fixed with a browser test:

- **One Retry recovers everything that failed.** The Checks card and its markers now wait for the same catalog, so they
  fail together, and only the last one's toast showed. Its Retry left the other missing with no way back. The app keeps
  one list of failed downloads, and any toast's Retry starts them all. A toast goes away once nothing needs it.
- **Retry in a loading dialog keeps the keyboard and the frame.** The buttons used to disappear, so Escape and Tab
  stopped working in the File dialogs, and the second click of a double-click could land outside and close the dialog.
  They now stay, with Retry unavailable while it tries. The shortcuts sheet, Select area and the sequence diagram had
  loading frames of their own; they use the same one now, so the sheet's loses its keyboard icon and the sequence
  diagram's gains Close.
- **Rooms have a Retry, and it repeats what failed last.** A link opens that room, a reloaded tab goes back to its own
  room, and Edit together starts a new one. A link that has since left the address opens nothing.
- **Dismissing the toast gives up a room.** Someone asked for it once, so a Retry for something else later must not open
  a dialog over their work. A part that is still on screen stays listed, because it is still missing.
- **A toast goes when nothing on screen needs it.** Closing Checks, or a dialog that failed, takes its toast along.
  Select area and the sequence diagram offer Retry in their own frame only, not in a toast as well.
- **Lab names follow the language.** They were read once as the Lab loaded, before its catalogs. The build check now
  rejects that pattern anywhere in the app.

An inspector note with its own Retry beside it keeps it; a toast's Retry doesn't press it.
