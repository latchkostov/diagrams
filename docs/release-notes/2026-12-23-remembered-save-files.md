## Remembered local save files across sessions

In browsers that support the File System Access API (Chrome and Edge), **File ▸ Save**
(`Ctrl+S`) now remembers the local file a diagram in **Your diagrams** was opened from or
saved to across reloads and sessions. File handles are stored lazily in IndexedDB
(`livediagrams-handles-v1`), bound to each diagram's document session, while diagrams and
autosaves themselves remain in `localStorage`.

No file permission prompt ever runs on page load. On the first user-initiated Save after a
reload, the browser confirms read/write access and writes directly to the same file without
re-opening the Save As picker. If permission is denied or the file was moved or deleted,
Live Diagrams clears the stale destination and falls back to Save As (with distinct wording
for permission denial vs. an unavailable file). Deleting a diagram from **Your diagrams**
removes its remembered handle, and **File ▸ Privacy ▸ Clear everything on this device…**
wipes the handles database and reports any failure instead of silently succeeding.
