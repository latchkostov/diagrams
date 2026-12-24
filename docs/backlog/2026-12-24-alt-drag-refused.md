## A refused Alt-drag moves the originals

Alt-drag puts copies in the originals' place and moves the copies. When the diagram refuses the copies
(`duplicateInPlace` returns an empty map), `useDragPlacement.ts` carries on with an ordinary drag, so the originals
move instead. The toast explains the refusal, and Undo puts the cards back. It takes a diagram that already breaks a
route table's rule, which two people in a room can bring about.

**Fix.** End the gesture when `made` is empty, so that nothing moves.
