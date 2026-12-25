## Stencil education: remaining follow-ups

Every stencil has an About guide (`src/stencils/education.ts`, research in
`docs/research/stencil-education-families.md`). What is left:

- **Rich About metadata:** consider adding concise key-concept glossaries and
  one curated publisher overview link per family in the UI (the verified vendor
  links are already recorded in `docs/research/stencil-education-families.md`).
- **Translations:** translate the 45 new `stencil.education.*` entries (135
  strings) into the 37 shipped locales during the Languages pass.
- **AWS Lambda guide:** its "How to fix problems" says to put a queue in front. In the
  simulation that does not help until
  [queues hold work back for functions](2026-12-25-queues-to-managed-components.md).
  Fix the engine, or reword the English and its 37 translations.
- **Hover-to-About link:** consider an optional "About…" jump from a pinned node
  hover card to the inspector's About disclosure if user research shows people
  want a direct shortcut from hover.
