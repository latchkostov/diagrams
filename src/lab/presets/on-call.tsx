import { OnCallLab } from "../OnCallLab";
import type { Preset } from "../types";

const presets: Preset[] = [
  {
    kind: "render",
    id: "on-call",
    title: "On-call panel",
    group: "Playground",
    description: "An incident at the start, while looking, with half an answer, after a wrong one, and found.",
    render: () => <OnCallLab />,
  },
];

export default presets;
