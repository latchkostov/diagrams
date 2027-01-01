import { RunStoryLab } from "../RunStoryLab";
import { runStoryViews } from "../runStoryFixture";
import type { Preset } from "../types";

const presets: Preset[] = [
  {
    kind: "render",
    id: "run-story",
    title: "The story of a run",
    group: "Simulation",
    description:
      "What happened in a run, at its end: a few lines, more than six, long names, and a run that couldn't be played again. For the real thing, open the A slow payment provider example, go Live, and play a saved simulation to its end.",
    controls: [
      {
        type: "select",
        key: "state",
        label: "State",
        default: "retries",
        options: Object.entries(runStoryViews).map(([value, { title }]) => ({ value, label: title })),
      },
    ],
    render: (v) => <RunStoryLab key={String(v.state)} state={String(v.state)} />,
  },
];

export default presets;
