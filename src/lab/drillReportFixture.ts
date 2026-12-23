import type { DrillWindow } from "../sim/drillReport";

/** Fixed windows covering each recovery wording, plus the fold into "and N more". */
export const drillReportWindows: DrillWindow[] = [
  {
    fault: { kind: "node", node: "store", down: true },
    drill: "dependency-outage",
    startMs: 2000,
    endMs: 12_000,
    lost: 184,
    callers: ["worker"],
    p95Before: 42,
    p95During: 1960,
    recoveredMs: 1500,
  },
  {
    fault: { kind: "slow", node: "worker", factor: 5 },
    drill: "slow-dependency",
    startMs: 14_000,
    endMs: 20_000,
    lost: 0,
    callers: [],
    p95Before: 40,
    p95During: 210,
    recoveredMs: 0,
  },
  {
    fault: { kind: "boundary", boundary: "zone-b", down: true },
    drill: "zone-outage",
    startMs: 22_000,
    lost: 37,
    callers: ["caller"],
    p95Before: 45,
    p95During: 3000,
  },
  {
    fault: { kind: "fail", node: "worker", rate: 0.5 },
    drill: "error-spike",
    startMs: 26_000,
    endMs: 28_000,
    lost: 12,
    callers: ["caller"],
    p95Before: 41,
    p95During: 44,
    recoveredMs: null,
  },
];
