## Read-only viewer plugin headroom

The full plugin ZIP is 827,155 bytes: 7,845 bytes under the unchanged 835,000-byte cap,
and 1,701 bytes below its required 6,144-byte headroom threshold. This recovers 1,860
compressed bytes from the merged branch's 829,015-byte ZIP.

Both viewer roots already import the notification renderer statically. Their notification
ingress now calls the shared interaction runtime synchronously, without the editor's lazy
renderer queue or document-history binding. Copy, sequence export, recording recovery,
Retry actions and download-failure messages retain the shared runtime and renderer.

Viewer builds also omit CSS owned only by absent import, storage, sharing and export-authoring
dialogs. Shared menus, dialogs, fields, errors, recording hints and all toast styles remain.
Build guards reject the owning editor components if a future import makes them reachable.

No output parity goldens changed. The directory plugin and every size budget remain unchanged.

The merged branch also exceeded the Arabic catalog budget (97,684 bytes versus 97,500).
Sorting emitted catalog entries by lookup key improves compression without changing messages
or lookup IDs: Arabic now totals 95,311 bytes, with its core at 36,306 bytes. Clean master
was already at 97,495 bytes, leaving only 5 bytes before the merge's additional messages.
