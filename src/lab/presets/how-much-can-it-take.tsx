import { TryTrafficLab } from "../TryTrafficLab";
import { tryTrafficStates } from "../tryTrafficFixture";
import type { Preset } from "../types";

const presets: Preset[] = [
  {
    kind: "render",
    id: "how-much-can-it-take",
    title: "How much can it take?",
    group: "Simulation",
    description:
      "Inputs & capacity ▸ Try it in the simulation: what was measured, while it runs, stopped, uncertain, too big and out of date. For the real thing, open the Retry storm example, then Live ▸ Inputs ▸ Try it in the simulation.",
    controls: [
      {
        type: "select",
        key: "state",
        label: "State",
        default: "answer",
        options: Object.entries(tryTrafficStates).map(([value, { title }]) => ({ value, label: title })),
      },
      { type: "boolean", key: "canPlay", label: "May play it", default: true },
    ],
    render: (v) => <TryTrafficLab key={String(v.state)} state={String(v.state)} canPlay={!!v.canPlay} />,
  },
];

export default presets;
