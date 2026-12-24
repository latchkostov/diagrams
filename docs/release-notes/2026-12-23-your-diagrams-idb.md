## Your diagrams now store document bodies and device file handles in IndexedDB

Saved diagrams in **Your diagrams** now keep their full document bodies and
autosaves in IndexedDB (`livediagrams-library-v1`), leaving only the small
library index (ids, titles, timestamps, node counts, privacy flags and
thumbnails) in `localStorage`. Listing and cross-tab sync stay synchronous and
fast while removing the ~5M-character `localStorage` ceiling on diagram bodies.

On first load, existing `localStorage` diagram documents are migrated once into
IndexedDB, verified by read-back before any `localStorage` copy is removed, and
cleaned up idempotently. Browsers where IndexedDB is unavailable or blocked fall
back to `localStorage` automatically.

On browsers with the File System Access API, device file handles from **File →
Save** and **File → Open…** are also persisted in IndexedDB, so **Save**
(`Ctrl+S`) keeps writing to the same local file across reloads. Permission is
checked and requested (`readwrite`) only from a user save gesture; if permission
is denied or the handle is stale, **Save** clears the handle and falls back to
**Save as**. Browsers without the File System Access API keep their existing
download and file-input behaviour. **Clear everything on this device…** wipes
both documents and file handles in one atomic transaction.
