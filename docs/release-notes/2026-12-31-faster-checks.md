## Checks on a change finish sooner

- **Pull requests:** every browser test still runs, now on 18 machines instead of 6, and unit tests on seven, all dealt
  out by measured time. The browser builds start at once.
- **After a merge:** each merge to `master` gets its own full run. None is skipped or replaced by the next one.
- **Stricter:** a group of browser tests passes only when every file planned for it ran, and only documentation that
  nothing ships or tests reads goes without them.
