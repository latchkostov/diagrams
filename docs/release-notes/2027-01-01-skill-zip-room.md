## Room in the skill's download, again

Nothing changes for a person or an agent using the skill. Its zip shrinks from **828,290 B to 826,289 B**, so the room
under the test's limit (828,856 B) grows from 566 B to **2,567 B**. No limit changes.

- The scripts ship without the comments written for whoever maintains them (`withoutComments` in
  `scripts/skill-viewer.ts`). The sources in `src/ai/skill/files/` keep them.
- What stays: the lines at the top of each command that say how to use it, its usage and error messages, every licence
  notice, and all of SKILL.md and the references.
- `viewer.d.mts`, types that only this repository's tests need, isn't in the download any more.

The code is the same: each script minifies to the same bytes as before. The site's zip and the next release are built
from the same files. The released snapshot in `skills/` changes with the next `pnpm skill:release`.
