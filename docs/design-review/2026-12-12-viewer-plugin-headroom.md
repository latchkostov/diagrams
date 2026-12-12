## Read-only viewer reachability review

No controls or visible behavior change. ViewerApp and BundleApp both statically import
Toaster, so the shared toast runtime installs before any interaction. The viewer ingress
therefore needs neither a renderer-download queue nor lazy-renderer failure recovery.
Read-only history has no document Undo; recording discard recovery is an ordinary action
and remains supported, including its resource cleanup. The shared runtime and Toaster
retain modal feedback, focus/press engagement, expiry, Retry and recording actions.

The excluded CSS belongs to DropOverlay, menus' sharing/status chips, StorageDialog,
PasswordField/passwordDialogs, ImportReportDialog/ImportPickSection, the app's EmbedView,
HtmlExportDialog and the import/share/export dialogs. None is in either viewer's module
graph; explicit build guards prevent their reintroduction without revisiting the trim.
The collaboration room's shared chip is also guarded out. The locked exported-file screen
uses xv-lock styles and retains ix-input and ix-error. Recorder still uses ix-muted.

Preserved surfaces include the live bar's menus, sequence dialog copy/export and failure
feedback, recording preview/discard recovery and lazy playback download Retry. CSS and
module assertions cover both viewer builds; targeted runtime tests cover synchronous
recording recovery and a dialog error returning to the page with Retry intact.

Rejected removing the shared toast runtime, action handling or progress styles: viewer
users can trigger feedback and recovery actions. No size assertion or budget was relaxed.

The required size check also exposed a catalog overage after the merge. Sorting generated
entries groups related lookup strings for compression; it preserves lookup IDs, translations,
fallbacks and duplicate-key values. Node parity verifies every message remains unchanged.
The existing production locale-budget regression rejects the original unsorted emission.
