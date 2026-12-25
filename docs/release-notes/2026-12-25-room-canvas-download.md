## A smaller download for opening a diagram

Opening a diagram downloads about 7.8 kB less (gzip), of which 2 kB is the app's first load. Nothing looks different.

- What draws the smart guides arrives once the canvas is idle. A card dragged in the first moments before that snaps to
  the grid, and the guides join the same drag as soon as they are there.
- What recognises and reads a file you open, drop or paste comes with the import dialogs, once the app is idle, or with
  the first file.
- Parts of React Flow the app never used are gone: its own edges, arrowheads and reconnect handles, and the methods
  nothing calls.
- The list of icon files takes its names from the stencil catalog, and a part that loads on use no longer lists files
  that are already there.
- Without a connection, one of your own diagram files opens even before the rest of the app has arrived. Of another kind
  of file, the app says why it can't be read yet. Of two files opened quickly, the later one opens.
