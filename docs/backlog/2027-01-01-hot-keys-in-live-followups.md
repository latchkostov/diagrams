## Hot keys in Live: what step 2 left out

- **"5 of 6 readers have room".** A count of free slots at one moment jumps with every message. It needs an average over the
  last seconds, which the engine doesn't keep for each reader.
- **The lag callout** says that the service doesn't keep up, and not that one partition is why. "More readers don't help" needs
  the proof that Show capacity has (`hotRead` in `src/sim/capacity.ts`), for the settings that are played. The check
  `hot-partition` has it for the diagram's own rates (`src/checks/hotTopics.ts`).
- **The Partitions tutorial** could end with a pointer to the example, as [the plan](../research/hot-keys.md) says.
- **Partitions of every group.** With several consumer groups, Live gives the numbers of the one with the most waiting only.
- **Setting it for several topics at once** isn't in the panel for a selection of several components.
- **Right to left**, the percent field's room for its unit is on the wrong side, as in every number field with one
  (`src/styles/canvas/inspector.css`, `.insp-unit-wrap`).
- **A share under 0.05%** in a file edited by hand is shown as 0%. It plays as it is.
