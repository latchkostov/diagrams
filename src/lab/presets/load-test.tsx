import { LoadTestLab } from "../LoadTestLab";
import type { Preset } from "../types";

const presets: Preset[] = [
  {
    kind: "render",
    id: "load-test",
    title: "Load test with k6",
    group: "Simulation",
    description:
      "File ▸ Export as ▸ Load test with k6 over a small shop: the script, results that differ or agree, results of a changed simulation, a k6 summary with totals only, and nothing to export.",
    controls: [
      {
        type: "select",
        key: "state",
        label: "State",
        default: "script",
        options: [
          { value: "script", label: "The script" },
          { value: "results", label: "Results that differ" },
          { value: "same", label: "Results that agree" },
          { value: "changed", label: "The simulation changed since" },
          { value: "totals", label: "Totals of another script" },
          { value: "nothing", label: "Traffic from inside only" },
          { value: "none", label: "No simulations" },
        ],
      },
    ],
    render: (v) => <LoadTestLab key={String(v.state)} state={String(v.state)} />,
  },
];

export default presets;
