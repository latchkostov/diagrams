import { DrillReport } from "../live/DrillReport";
import { RolloutChip } from "../live/deploy/lazyRolloutChip";
import type { DrillWindow } from "../sim/drillReport";
import type { RolloutReadout } from "../sim/rollout";
import { faultDrillFixture } from "./faultDrillFixture";

const rollout: RolloutReadout = {
  strategy: "rolling",
  phase: "rolling",
  old: 3,
  fresh: 1,
  starting: 1,
  share: 0.25,
  served: 0,
  failed: 0,
  others: 0,
  startedAt: 0,
};
/** Each thing a card can say about a new version. */
const chips: Record<string, RolloutReadout> = {
  out: rollout,
  failing: { ...rollout, served: 120, failed: 60 },
  many: { ...rollout, old: 75, fresh: 25, starting: 0 },
  few: { ...rollout, strategy: "canary", phase: "canary", old: 20, fresh: 1, starting: 0, share: 0.05 },
  gap: { ...rollout, strategy: "all-at-once", old: 0, fresh: 0, starting: 4, share: 0 },
  traffic: { ...rollout, strategy: "canary", phase: "canary", old: 0, fresh: 0, starting: 0, share: 0.1 },
  undoing: { ...rollout, phase: "undoing", old: 1, fresh: 3, served: 400, failed: 200 },
  undone: { ...rollout, phase: "undone", old: 4, fresh: 0, starting: 0, share: 0, endedAt: 9000 },
  slow: { ...rollout, phase: "undone", old: 4, fresh: 0, starting: 0, share: 0, cause: "slow", endedAt: 9000 },
  stuck: { ...rollout, phase: "undone", old: 4, fresh: 0, starting: 0, share: 0, cause: "stuck", endedAt: 9000 },
  bad: { ...rollout, phase: "done", old: 0, fresh: 4, starting: 0, share: 1, bad: true, endedAt: 9000 },
  fine: { ...rollout, phase: "done", old: 0, fresh: 4, starting: 0, share: 1, endedAt: 9000 },
};

const deployment = (over: Partial<DrillWindow>): DrillWindow => ({
  fault: { kind: "deploy", node: "worker", strategy: "canary", rate: 0.5, rollbackAt: 5 },
  drill: "deployment",
  startMs: 5000,
  endMs: 13_000,
  lost: 30,
  callers: ["caller"],
  p95Before: 80,
  p95During: 85,
  recoveredMs: 0,
  deploy: { served: 30, failed: 15, failedAll: 15, noticedMs: 13_000, undoneMs: 13_000 },
  ...over,
});
const windows = [
  deployment({}),
  deployment({
    fault: { kind: "deploy", node: "worker", strategy: "all-at-once", rate: 0.5, rollbackAt: 5 },
    endMs: 16_000,
    lost: 1028,
    deploy: { served: 297, failed: 147, failedAll: 514, noticedMs: 13_000, undoneMs: 16_000 },
  }),
  deployment({
    fault: { kind: "deploy", node: "worker", strategy: "canary", factor: 5, rollbackSlower: 1.5, steps: [5, 25, 50] },
    lost: 12,
    deploy: {
      served: 40,
      failed: 0,
      failedAll: 0,
      noticedMs: 13_000,
      undoneMs: 13_000,
      cause: "slow",
      slower: { fresh: 1240, old: 250 },
      elsewhere: [{ node: "caller", lost: 12, gaveUp: 12 }],
    },
  }),
];

export function DeployLab() {
  const diagram = faultDrillFixture();
  return (
    <div className="lv-note" style={{ position: "static", maxWidth: 420 }} data-testid="lab-deployment">
      {Object.entries(chips).map(([id, readout]) => (
        <p key={id}>
          <RolloutChip id={id} name="Worker" rollout={readout} />
        </p>
      ))}
      <DrillReport windows={windows} diagram={diagram} />
    </div>
  );
}
