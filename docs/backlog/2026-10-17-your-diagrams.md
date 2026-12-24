## Your diagrams

- **Move library documents to IndexedDB (keep index in `localStorage`).** The library currently
  stores document bodies and autosaves in `localStorage` (about 5M UTF-16 characters per site).
  Device file handles are already persisted in IndexedDB (`livediagrams-handles-v1`). Moving
  documents and autosaves to IndexedDB was attempted in draft PR #516 and deferred after review
  found data-loss risks (full findings in [2026-12-23-library-idb-documents.md](2026-12-23-library-idb-documents.md)).
  Any future implementation must satisfy these requirements:
  - **Commit-acknowledged async saves:** never report success, advance `lastSaved`, publish a
    `localStorage` index entry, or swallow room quiet-write failures before the IndexedDB
    transaction has committed.
  - **Atomic per-key migration:** migrate each `localStorage` document key in a single readwrite
    transaction (`get` + conditional `put`); re-read `localStorage` immediately before `removeItem`
    and remove only if the value is unchanged; never delete or overwrite a newer or unverified
    copy (and coordinate concurrent tabs with Web Locks or transactional compare-and-set).
  - **Hydrate before migrating:** load existing IndexedDB records into memory before deleting any
    `localStorage` copies so a read failure cannot fall back to `localStorage` mode after bodies
    were already removed.
  - **Generation re-seeding:** handle a missing `localStorage` generation when an IndexedDB
    lifecycle marker exists (e.g., if `localStorage.setItem` failed during wipe or the user
    cleared only `localStorage`) instead of permanently aborting every future write.
  - **Connection loss detection:** handle both `db.onversionchange` and `db.onclose`, mark the
    connection closed, reopen lazily, and never leave `isIdbActive()` true over a closed handle.
  - **Per-key write generations for cross-tab refresh:** track per-key write generations and
    pending writes so `refreshKeysFromIdb`, `rename`, `duplicate`, delete+undo, and failed-write
    rollbacks never clobber a newer local or cross-tab commit.
  - **`pagehide` spillover:** flush pending debounced writes on `pagehide` (or keep a synchronous
    fallback spillover) so closing a tab inside the debounce window never loses an edit already
    reflected in the index.
  - **Startup ordering and bounded opens:** complete hydration (with a bounded timeout and safe
    fallback if IndexedDB hangs or chunk loading fails) before room resume (so privacy gates and
    deduplication see existing entries) and before `migrateLegacySlot` (so a pre-library diagram is
    never orphaned), and distinguish an empty `SHARED_SLUG` from a missing load.
