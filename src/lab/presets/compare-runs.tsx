import { CompareRunsLab } from "../CompareRunsLab";
import { compareRunsStates } from "../compareRunsFixture";
import type { Preset } from "../types";

const presets: Preset[] = [
  {
    kind: "render",
    id: "compare-versions-runs",
    title: "Compare how they run",
    group: "Simulation",
    description:
      "In Compare versions: what two versions did with the same traffic, while it plays, cancelled, out of date and when it can't say. The numbers here are typed by hand. For the real thing, open Compare versions and choose Compare how they run.",
    controls: [
      {
        type: "select",
        key: "state",
        label: "State",
        default: "better",
        options: Object.entries(compareRunsStates).map(([value, { title }]) => ({ value, label: title })),
      },
    ],
    render: (v) => <CompareRunsLab key={String(v.state)} state={String(v.state)} />,
  },
];

export default presets;
