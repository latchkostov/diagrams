import { WhatHelpsLab } from "../WhatHelpsLab";
import { whatHelpsViews } from "../whatHelpsFixture";
import type { Preset } from "../types";

const presets: Preset[] = [
  {
    kind: "render",
    id: "what-would-help",
    title: "What would help?",
    group: "Simulation",
    description:
      "Under an outage in What breaks first?: what each change did, while it runs, stopped, too big, nothing to try and out of date. For the real thing, open the Outbox and saga checkout example, then Checks → What breaks first? → What would help?",
    controls: [
      {
        type: "select",
        key: "state",
        label: "State",
        default: "complete",
        options: Object.entries(whatHelpsViews).map(([value, { title }]) => ({ value, label: title })),
      },
      { type: "boolean", key: "canEdit", label: "May edit", default: true },
    ],
    render: (v) => <WhatHelpsLab key={String(v.state)} state={String(v.state)} canEdit={!!v.canEdit} />,
  },
];

export default presets;
