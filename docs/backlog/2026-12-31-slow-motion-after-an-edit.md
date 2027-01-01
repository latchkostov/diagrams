## Slow motion offered again together with an edit

- **The edit's change can arrive just after slow motion starts.** One Retry stands for every download that failed. When
  it brings an edit and slow motion, and the edit's code is already here, the edit is made at once and slow motion
  starts at once. The simulation hears of a changed diagram up to 200 ms later (`src/live/useLiveDiagramChanges.ts`), so
  slow motion can start on the diagram from before the edit. When the edit's code still has to download, slow motion
  isn't started. A way for Live to apply a waiting diagram change at once, called before slow motion starts, would fix it.
