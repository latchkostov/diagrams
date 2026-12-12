## Selected-cache Expected readout: review round 1

The existing inspector readout now distinguishes pending analysis from unavailable results, without adding
controls or spending chrome. Its status region is polite and atomic, with busy state while work is pending.
Naming a rule leaves the readout's DOM unchanged, so each character produces no result announcement.
Completion and rule-name edits preserve focus; Arabic result values stay isolated in RTL prose.

The canvas reader exposes its existing immutable input references through a small adapter. Relevance uses
the engine's shared simulation-input projection, excluding cache-rule display names and retaining all policy,
match and other property inputs. A maintained allowlist of demand fields, per-keystroke snapshots and a larger
synchronous analysis ceiling were rejected: they would drift or reintroduce main-thread work. Per-record
tokens reuse unchanged inputs, so naming does not serialize the graph just to compare it. The engine
and worker analysis are unchanged.
