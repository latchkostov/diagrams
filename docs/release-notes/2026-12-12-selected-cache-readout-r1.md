## Selected-cache Expected readout: review round 1

Renaming a cache rule on a large diagram keeps its Expected result without taking a diagram snapshot,
posting a graph or starting a worker. Demand edits coalesce before the snapshot is taken; obsolete replies
remain rejected. The regression measures ten typed characters at 0 snapshots/posts/worker starts (previously
10 of each), and ten quick TTL edits at 1 of each (previously 10). Immutable input tokens also keep a
name edit from rereading or serializing unchanged graph records.

Expected shows “Calculating Expected…” while analysis runs. The finished result is a polite, atomic status
announcement that keeps keyboard focus. Arabic pending wording is translated, and dynamic result values
retain bidi isolation. Separate regressions cover offered traffic, origin latency and origin status changes
in Live without a document edit. An origin-status change can leave the engine's displayed estimate unchanged;
the regression verifies that a new request includes the current status.

Only `tests/parity/goldens/node/i18n/catalogs.json` changes: every language gains one pending-message entry;
Arabic supplies its translation and other languages fall back to English. Cache-area hashes and fallback
counts change accordingly. No simulation, analysis, export, browser or other golden changes are intended.
