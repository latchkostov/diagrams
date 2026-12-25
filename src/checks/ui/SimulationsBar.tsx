import { RunComparison } from "./RunComparison";
import type { ReactNode } from "react";
import { t, useLocale } from "../../i18n";
import { tRich } from "../../i18n/rich";
import { plainSeconds } from "../../i18n/plain";
import type { EvidenceView } from "../../canvas/checks/simulationRuns";
import type { ExpectationSummary, PlannedLoss } from "../evidence";

// Run simulations, in the Checks card (docs/research/architecture-checks.md, batch 5): one quiet line under the
// summary. Ready, it's a link; playing, it says which simulation it's on, with Stop (Esc stops it too); played, it says
// how many, what was lost on purpose, and Run again. The counts themselves are on the findings.

export interface SimulationsHost {
  view: EvidenceView;
  run(): void;
  stop(): boolean;
  /** A node's name as of the check. */
  name(id: string): string | undefined;
  /** Select a node and bring it into view (a planned loss names one; two can share a name). */
  reveal(ids: readonly string[]): void;
}

/** "On purpose: 96 dropped at [Load balancer], which “Region outage” takes down." The node selects it. */
function planned(p: PlannedLoss, host: SimulationsHost): ReactNode {
  const values = {
    count: p.count,
    name: host.name(p.node) ?? p.node,
    why: p.why,
    simulation: p.simulation,
    node: (chunks: ReactNode) => (
      <button
        type="button"
        className="link-btn checks-sims-node"
        data-testid={`checks-planned-${p.node}`}
        title={t("checksCard.selectIt")}
        onClick={() => host.reveal([p.node])}
      >
        {chunks}
      </button>
    ),
  };
  return p.what === "dropped" ? tRich("checksCard.plannedDropped", values) : tRich("checksCard.plannedUnread", values);
}

const MAX_NOTES = 3;

function Expectations({ runs }: { runs: ExpectationSummary[] }) {
  let passed = 0;
  let failed = 0;
  let unresolved = 0;
  for (const run of runs) {
    if (run.complete) {
      passed += run.passed;
      failed += run.failed;
      unresolved += run.pending;
    } else unresolved += run.total;
  }
  return (
    <details className="checks-expectations" data-testid="checks-expectations">
      <summary data-testid="checks-expectations-toggle">
        {[
          t("checksCard.expectations"),
          passed > 0 && t("checksCard.passed", { count: passed }),
          failed > 0 && t("checksCard.failed", { count: failed }),
          unresolved > 0 && t("checksCard.unresolved", { count: unresolved }),
        ]
          .filter(Boolean)
          .join(" · ")}
      </summary>
      <ul>
        {runs.map((run) => (
          <li key={run.id} data-testid={`checks-expectations-${run.id}`}>
            <strong>
              <bdi>{run.title}</bdi>
            </strong>
            {" · "}
            {plainSeconds(run.playedMs)}
            {run.scale !== 1 && ` · ${t("checksCard.dotScale", { count: run.scale })}`}
            {run.complete ? (
              <>
                <div>
                  {t("checksCard.passed", { count: run.passed })} · {t("checksCard.failed", { count: run.failed })}
                  {run.pending > 0 && ` · ${t("checksCard.unmeasured", { count: run.pending })}`}
                </div>
                {run.failedLabels.map((label, i) => (
                  <div key={i} className="checks-failed">
                    {tRich("checksCard.failedLabel", { label, name: (chunks) => <bdi>{chunks}</bdi> })}
                  </div>
                ))}
                {run.failed > run.failedLabels.length && (
                  <div>{t("checksCard.moreFailed", { count: run.failed - run.failedLabels.length })}</div>
                )}
              </>
            ) : (
              <div>{t("checksCard.unfinished")}</div>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function SimulationsBar({ host }: { host: SimulationsHost }) {
  useLocale();
  const v = host.view;
  if (v.status === "none") return null;
  const running = v.status === "running";
  let text: string;
  const notes: { key: string; body: ReactNode }[] = [];
  if (v.status === "running") text = t("checksCard.playing", { index: v.index, total: v.total, title: v.title });
  else if (v.status === "ready")
    text =
      v.stopped === "edit"
        ? t("checksCard.stoppedEdit")
        : v.stopped === "failed"
          ? t("checksCard.stoppedFailed")
          : v.stopped === "timeout"
            ? t("checksCard.stoppedTimeout")
            : v.stopped === "unsupported"
              ? t("checksCard.stoppedUnsupported")
              : v.stopped === "stop"
                ? t("checksCard.stopped")
                : "";
  else if (v.stale) text = t("checksCard.stale");
  else if (!v.played.length) {
    const count = v.unplayed.length + v.tooBig.length;
    text = v.unplayed.length ? t("checksCard.allOutOfTime", { count }) : t("checksCard.allTooBig", { count });
  } else {
    const capped = v.played.filter((p) => p.capped).length;
    text = [
      t("checksCard.played", { count: v.played.length }),
      capped === v.played.length && capped > 1
        ? t("checksCard.allCapped")
        : capped
          ? t("checksCard.capped", { count: capped })
          : "",
      v.counted ? t("checksCard.counted", { count: v.counted }) : v.planned.length ? "" : t("checksCard.noneLost"),
    ]
      .filter(Boolean)
      .join(" · ");
    for (const [i, p] of v.planned.slice(0, MAX_NOTES).entries())
      notes.push({ key: `planned-${i}`, body: planned(p, host) });
    if (v.planned.length > MAX_NOTES)
      notes.push({ key: "more", body: t("checksCard.morePlanned", { count: v.planned.length - MAX_NOTES }) });
    if (v.tooBig.length)
      notes.push({
        key: "too-big",
        body:
          v.tooBig.length === 1
            ? t("checksCard.oneTooBig", { title: v.tooBig[0] })
            : t("checksCard.manyTooBig", { count: v.tooBig.length }),
      });
    if (v.unplayed.length)
      notes.push({
        key: "unplayed",
        body:
          v.unplayed.length === 1
            ? t("checksCard.oneUnplayed", { title: v.unplayed[0] })
            : t("checksCard.manyUnplayed", { count: v.unplayed.length }),
      });
  }
  const label = running ? t("checksCard.stop") : v.status === "done" ? t("checksCard.runAgain") : t("checksCard.run");
  return (
    <div className="checks-sims" data-testid="checks-simulations" data-status={v.status}>
      <div className="checks-sims-row">
        {/* No spinner: anything animated in this blurred card repaints the canvas behind it every frame. */}
        <p className="checks-sims-text" role="status" aria-live="polite" data-testid="checks-simulations-status">
          {text}
        </p>
        {/* One button that changes its words, so focus stays on it from Run to Stop to Run again. */}
        <button
          key="action"
          type="button"
          className="link-btn checks-sims-action"
          data-testid={running ? "checks-stop-simulations" : "checks-run-simulations"}
          title={running ? t("checksCard.stopTip") : t("checksCard.runTip")}
          onClick={() => (running ? host.stop() : host.run())}
        >
          {label}
        </button>
      </div>
      {v.status === "done" && v.expectationSummaries && <Expectations runs={v.expectationSummaries} />}
      {v.status === "done" && v.outcomeSummaries && v.outcomeSummaries.size > 1 && (
        <RunComparison runs={v.outcomeSummaries} />
      )}
      {notes.length > 0 && (
        <ul className="checks-sims-notes" data-testid="checks-simulations-notes">
          {notes.map((n) => (
            <li key={n.key}>{n.body}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
