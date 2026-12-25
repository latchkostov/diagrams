## CI: a tree that passed isn't tested in browsers twice

A pull request whose files are exactly a set that already passed CI skips the browser tests, as the push after a merge
already did. This helps stacked branches: once the lower one lands, the upper one is the same files again. Types, lint,
unit, build, size and parity checks still run every time.
