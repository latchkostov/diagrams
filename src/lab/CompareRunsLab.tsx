import "../compare/compare.css";
import { isRefused, trafficsOf, type Traffic } from "../compare/runs/plan";
import { RunsView } from "../compare/runs/RunsPanel";
import { shopAfter, shopBefore } from "./compareFixture";
import { compareRunsStates } from "./compareRunsFixture";

const nothing = () => {};
const versions = { older: shopBefore, newer: shopAfter };
const all = trafficsOf(versions);

export function CompareRunsLab({ state }: { state: string }) {
  const { state: now, guessed = false } = compareRunsStates[state];
  return (
    <div className="cmp-side" style={{ blockSize: "auto", maxInlineSize: "100%" }} data-testid="lab-compare-runs">
      <RunsView
        versions={versions}
        names={{ older: "online-shop.diagram.json", newer: "Online shop (now)" }}
        all={all}
        traffic={all.find((one): one is Traffic => !isRefused(one))}
        state={now}
        guessed={guessed}
        onTraffic={nothing}
        onCancel={nothing}
        onRun={nothing}
      />
    </div>
  );
}
