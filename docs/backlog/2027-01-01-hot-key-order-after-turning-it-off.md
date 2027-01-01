## A hot key turned on and off again during a run can reorder what arrived before

Messages that reach a topic before it has a hot key have no number, so that a topic without one keeps nothing extra.
When lines become one again (the key turned off, or fewer partitions), those messages are put in the order they were sent
in, not the order they arrived in. It shows only when their connections take different times: three messages that travel
350 ms, then three that travel 10 ms, with the reader down, `hotKeyShare` 0.4 set after a second and removed again. They
are read as 1, 2, 3, 4, 5, 6, where they arrived as 4, 5, 6, 1, 2, 3. Nothing is lost, and the counts are the same.

A fix would number what waits when the key is first set (`noteKeys` in `src/sim/keyedLines.ts`), in the order the groups
have it, the same in all of them, and after what is already on its way to a reader.
