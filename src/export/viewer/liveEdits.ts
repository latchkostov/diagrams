// What Live's on-demand edits (src/live/liveEdits.ts) are in an exported file: it has no editor, so a capacity fix
// tries out on the run, and nothing adds, connects or saves.

export { applyCapacityFix } from "../../live/capacityFix";
const none = () => null;
export {
  none as addConsumer,
  none as addDeadLetterQueue,
  none as addEntry,
  none as createStormSimulation,
  none as saveInputs,
  none as sayConsumerAdded,
};
