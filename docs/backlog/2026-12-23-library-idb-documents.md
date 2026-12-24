## Library documents in IndexedDB: review findings from draft PR #516

Design input preserved from the review of draft PR #516 (branch `your-diagrams-idb`, commit `e49bf521`),
which attempted to move library documents, autosaves, and the shared slot from `localStorage` into
IndexedDB. Every P0 below was reproduced with Vitest tests during review. Based on these findings,
file-handle persistence shipped on its own (`livediagrams-handles-v1`) while document storage stayed in
`localStorage` until the requirements below are designed and tested end-to-end.

### P0: data loss

1. **Retired-example adoption (`adoptRetired.ts`):** verified adoption by reading the in-memory
   `docCache` instead of IndexedDB, then removed the `localStorage` copy. If the async IndexedDB `put`
   failed (quota, closed DB) or the tab closed first, the edits were lost.
2. **Document migration (`migrateLocalStorageDocuments` in `libraryDb.ts`):**
   - When IndexedDB already had a key, migration unconditionally deleted the `localStorage` copy even
     if `localStorage` held a newer version written by an older-version or fallback tab.
   - TOCTOU race: if `localStorage` changed to `v2` while the `put` and read-back of `v1` were in
     flight, verification passed on `v1` and `v2` was deleted.
   - Without Web Locks, two tabs could both observe a key as missing and the slower tab could overwrite
     newer IndexedDB data with `v1`.
   - **Required fix:** one atomic `readwrite` transaction per key (`get` + conditional `put`); re-read
     `localStorage` right before `removeItem` and remove only if unchanged; never discard a conflicting
     copy.
3. **Unacknowledged write-through cache:** `create`, `duplicate`, `rename`, `delete`-undo,
   `unlockShared`, and `writeAutosave` returned success and updated the `localStorage` index before
   IndexedDB committed. Autosave advanced `lastSaved` so failed writes were never retried; room quiet
   writes swallowed errors so unsaved-copy recovery never triggered; `db.onversionchange` closed the DB
   while `db.onclose` was unhandled, leaving `isIdbActive()` true while later transactions threw
   `InvalidStateError`; `flushLibraryWrites` was not wired to `pagehide`, and `guardWrite` delayed the
   `put` behind an async `lifecycle.get`, so closing a tab within the debounce window lost the edit
   while the index already showed it.
4. **Migration before hydration (`initLibraryStorage`):** deleted `localStorage` copies before
   hydrating IndexedDB into memory. If `getAllDocuments` or `getAllFileHandles` subsequently threw, the
   app fell back to `localStorage` mode where the bodies no longer existed: every diagram opened blank
   and the next edit overwrote it.
5. **Cross-tab races:** the `localStorage` index was published before IndexedDB committed, so another
   tab's delete+undo could capture `doc = null` and permanently drop the body; `rename` and `duplicate`
   read stale `docCache` and overwrote newer IndexedDB data; `refreshKeysFromIdb` overwrote a newer
   local cache write with an older read (no per-key write generation); `setStoredDocAsync` was not
   tracked in `pendingWrites` and its rollback could clobber newer writes.
6. **Clear-device generation lock-out:** if the `localStorage` generation key was missing while the
   IndexedDB `lifecycle` marker existed (for example, `setItem` failed during wipe or the user cleared
   only `localStorage`), `guardWrite` aborted every future write with `LibraryWipedError`, which was
   silently suppressed, losing all subsequent work.

### P1: lifecycle, startup and sync bugs

1. **Room resume ran before hydration:** the library lookup failed, bypassing the privacy gate (a
   Private diagram could be re-shared) and creating a duplicate library entry on every reload.
2. **`migrateLegacySlot` ran before hydration:** wrote an empty library index, orphaning a pre-library
   diagram permanently.
3. **`needsDocumentLoad(SHARED_SLUG)` stayed true forever** when no shared diagram existed, rendering a
   blank "Shared diagram" canvas instead of falling back.
4. **`memoryTargets` shadowed cross-tab handle updates** and handle changes were never re-read or
   broadcast.
5. **`openLibraryDb` had no timeout:** a hung open or held migration lock left the app on `ViewLoading`
   indefinitely, and a chunk-load failure of the persistence module was unhandled (likely cause of the
   CI self-host room-join timeout).

### P2: error reporting and wipe edge cases

1. A stale file handle followed by a `SecurityError` on Save As displayed the "permission wasn't
   granted" message instead of an unavailable-file message.
2. `SHARED_META_KEY = String(Date.now())` could suppress `storage` events for same-millisecond updates.
3. `wipeLibraryDb` treated any open failure when `databases()` was unavailable as "nothing to wipe",
   silently reporting success instead of failing the wipe.

### Verified clean in draft PR #516 (carry forward)

- Read-only viewer and Confluence Forge isolation (`diagramIO.ts` stubbed in `EDITOR_ONLY`, IndexedDB
  modules listed in `FORBIDDEN`).
- Embeds never open IndexedDB.
- File-handle permission is requested only inside user-initiated Save.
- Single-tab `sessionId` binding prevents handles from leaking across replaced or duplicated diagrams.
