import { DrillSheetLab } from "../DrillSheetLab";
import type { Preset } from "../types";

const presets: Preset[] = [
  {
    kind: "render",
    id: "drill-sheet",
    title: "Drill sheet",
    group: "Simulation",
    description:
      "Drill sheet… in the open row of an outage, over a small shop with awkward names: ready, still playing, failed, and after the diagram changed. For the real thing, open the A release that goes wrong example, then Checks → What breaks first? → Drill sheet…",
    controls: [
      {
        type: "select",
        key: "state",
        label: "State",
        default: "ready",
        options: [
          { value: "ready", label: "Ready" },
          { value: "playing", label: "Still playing" },
          { value: "failed", label: "Failed" },
          { value: "changed", label: "The diagram changed" },
        ],
      },
      {
        type: "select",
        key: "kind",
        label: "What is taken down",
        default: "component",
        options: [
          { value: "component", label: "A component" },
          { value: "boundary", label: "A boundary" },
          { value: "connection", label: "A connection" },
        ],
      },
      { type: "boolean", key: "private", label: "Private diagram", default: false },
      { type: "boolean", key: "unbroken", label: "Names without spaces", default: false },
    ],
    render: (v) => (
      <DrillSheetLab
        key={`${v.state}-${v.kind}-${v.private}-${v.unbroken}`}
        state={String(v.state)}
        kind={String(v.kind)}
        isPrivate={!!v.private}
        unbroken={!!v.unbroken}
      />
    ),
  },
];

export default presets;
