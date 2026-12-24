## Remembered local save files (IndexedDB handle store)

- **Chrome budget (`docs/UX-PRINCIPLES.md` rules 1, 2, 5).** Zero new buttons, toggles, dialogs or menu
  items. Persisted local handles reuse the existing **Save** / **Save as…** rows in the File menu and the
  existing quiet `SaveStatus` readout beside the diagram picker ("Saved to this device · 2 min ago" or
  "Opened from this device", with the filename in its tooltip).
- **No surprise prompts or startup stalls (rules 6, 8).** Startup never awaits IndexedDB, and page load
  never calls `queryPermission` or `requestPermission`. Handle metadata hydrates lazily after mount (and
  refreshes when the File menu opens) with a 3 s bounded timeout and graceful fallback to "no remembered
  handle" on timeout, `blocked`, `versionchange`, `close` or chunk-load failure. Reads and deletes abort
  upgrade on `oldVersion === 0`, so browsers where no local file was ever saved do not create an empty
  database.
- **Clear recovery paths (rule 6).** Permission is checked and requested strictly inside a user-initiated
  **Save**. When permission is denied or the underlying file is missing/moved (`NotFoundError`,
  `InvalidStateError`, `TypeMismatchError`), the handle is cleared in memory and IndexedDB and Save falls
  back directly to Save As. If Save As cannot open (e.g., expired user activation `SecurityError`), a
  stale file shows its own message (`fileDialog.savedFileUnavailable`) rather than the permission-denied
  text.
- **Identity and privacy boundaries.** Handles are bound to each library entry's `sessionId` so replaced
  or duplicated diagrams never inherit another document's file. Deleting a library entry removes its
  handle (Undo restores it when still in memory); binding a cloud destination clears the old local handle;
  **Clear everything on this device…** wipes `livediagrams-handles-v1` and rejects if the wipe fails so
  `ClearDeviceDialog` surfaces Retry rather than silently succeeding.
- **Platform isolation and budgets.** Browsers without the File System Access API, embeds, Confluence
  Forge, collaboration rooms and the read-only HTML viewer are unchanged. `src/lib/fileHandleStore.ts` is
  dynamically imported (excluded from startup and the canvas first-view closure) and listed in `FORBIDDEN`
  in `scripts/interactive-viewer.ts` (with `src/lib/diagramIO.ts` stubbed in `EDITOR_ONLY`).
- **Follow-ups.** Moving library document bodies from `localStorage` to IndexedDB remains tracked in
  `docs/backlog/2026-10-17-your-diagrams.md` and `docs/backlog/2026-12-23-library-idb-documents.md`.
