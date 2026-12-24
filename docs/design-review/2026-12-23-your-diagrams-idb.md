## Your diagrams: IndexedDB storage and persistent file handles

- **No new chrome (`docs/UX-PRINCIPLES.md` rules 2, 5, 6).** Zero new toolbar
  controls, menu entries, badges or dialogs. **Your diagrams**, the diagram
  picker, the start card, the **File** menu and the save-status indicator keep
  their exact layout and vocabulary.
- **Synchronous listing and cross-tab sync.** Only the lightweight per-diagram
  index records (`diagrams.library-entry.v1:*`) remain in `localStorage`, so
  listing stays synchronous, **Your diagrams** opens without waiting, and
  cross-tab `storage` events keep the picker and dialog synchronized while
  refreshing changed documents from IndexedDB.
- **No surprise permission prompts.** Persisted `FileSystemFileHandle` records
  are restored silently from IndexedDB so the save status still shows the bound
  file after a reload, while `queryPermission`/`requestPermission({ mode:
"readwrite" })` runs strictly inside a user-initiated **Save** (`Ctrl+S` or
  **File → Save**).
- **No dead ends on denied or stale handles.** If read/write permission is
  denied or the file was moved or deleted (`NotFoundError` / `InvalidStateError`),
  the stale handle is cleared and **Save** falls back to **Save as** using the
  existing file picker and toast feedback. Browsers without the File System
  Access API retain their existing download behaviour unchanged.
- **Safe, invisible migration and fallback.** Legacy `localStorage` documents
  migrate automatically on startup; no copy is deleted before read-back
  verification confirms it in IndexedDB, and blocked/private-mode IndexedDB
  falls back cleanly to `localStorage`. Storage quota failures reuse the
  existing toast and inline library error notice.
- **Privacy and device wipe.** **File → Privacy → Clear everything on this
  device…** empties both `documents` and `fileHandles` and records the new
  storage generation in `lifecycle` in one readwrite transaction, preventing
  stale tabs from resurrecting cleared diagrams or handles.
- **Viewer and skill bundle isolation.** `src/lib/diagramIO.ts` is stubbed out
  of the read-only viewer bundle in `scripts/interactive-viewer.ts` and
  `libraryDb.ts` / `libraryPersistence.ts` are forbidden, keeping IndexedDB code
  out of the interactive HTML export, platform viewer and agent skill zip.
