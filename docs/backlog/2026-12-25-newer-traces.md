## Newer traces: what the update leaves out

From [the plan](../research/traces-update.md), in the order it would help.

- **Split and merged services.** One component for two names, or two for one, with their numbers added up.
- **A search in Matches**, for files with hundreds of names.
- **An older file.** The period is shown, but nothing warns when a file is older than the one used last.
- **The boundary of a new component.** It is placed beside its caller, never in a boundary, also when one is named like its
  namespace.
- **A count for each number.** A component keeps one request count for all its numbers, the smaller one when only some
  were taken over.
- **A version of its own in the version history** for the state before an update, as an AI edit and a restore have.
