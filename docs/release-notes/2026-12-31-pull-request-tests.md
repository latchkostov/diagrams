## Pull requests answer sooner, and master is always tested in full

- **Pull requests:** run the browser tests that reach the changed code, found with a nightly map of which test runs which
  function. Anything that can't be judged runs everything, and so does the label `full-ci`. The job summary says what was
  chosen and why. All test jobs are split into more parts of equal length.
- **Master:** every push runs the whole suite unless the same code already passed it. A failure opens one issue that names
  the commits since the last green run.
- **Locally:** `pnpm gate quick` without arguments starts with the tests CI would choose.
