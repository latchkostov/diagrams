import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import "../../styles/deploy.css";
import { t, useLocale } from "../../i18n";
import { tRich } from "../../i18n/rich";
import { useInteraction } from "../../canvas/interaction";
import type { DiagramFile } from "../../model/types";
import { formatNumber } from "../../i18n/number";
import type { DrillWindow } from "../../sim/drillReport";
import type { VerificationContext } from "../../sim/headless";
import { isolate } from "../bidi";
import { deployStory, seconds, strategyName } from "./words";
import type { Comparison, StrategyRow } from "./compare";

type Compared = "idle" | "playing" | "failed" | "offline" | Comparison;

const nameOf = ({ strategy, oneStep }: StrategyRow) => (oneStep ? t("deploy.compareOneStep") : strategyName(strategy));
function undoneWords({ undoneMs, cause, unjudged }: StrategyRow): string {
  if (undoneMs === undefined) return unjudged ? t("deploy.compareUnjudged") : t("deploy.compareNotUndone");
  const after = { seconds: seconds(undoneMs) };
  return cause === "slow"
    ? t("deploy.compareSlow", after)
    : cause
      ? t("deploy.compareStuck", after)
      : t("deploy.compareSeconds", after);
}

/** A deployment's part of the drill report: its story, and the same run with every other strategy. */
export function DeployReport({
  window,
  index,
  diagram,
  context,
  children,
}: {
  window: DrillWindow;
  index: number;
  /** For the components' names. */
  diagram: DiagramFile;
  /** The run as it played. Absent: there is nothing to play again. */
  context?: () => VerificationContext;
  /** What every fault window says, between the story and the comparison. */
  children?: ReactNode;
}) {
  useLocale();
  const [compared, setCompared] = useState<Compared>("idle");
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const strategy = window.fault.kind === "deploy" ? window.fault.strategy : undefined;
  const testId = `live-deploy-report-${index}`;
  const interaction = useInteraction();
  const button = useRef<HTMLButtonElement>(null);
  const table = useRef<HTMLTableElement>(null);
  /** The button had the keyboard when the comparison took its place: the table gets it. */
  const follow = useRef(false);
  useLayoutEffect(() => {
    if (!follow.current || !table.current) return;
    follow.current = false;
    interaction?.dispatch({ type: "dialog.tab", target: table.current });
  }, [compared, interaction]);
  const compare = () => {
    setCompared("playing");
    void import("./compare")
      .then(
        (m) => m.compareStrategies(context!(), window, () => gone.current).then((result) => result ?? "failed"),
        () => "offline" as const,
      )
      .catch(() => "failed" as const)
      .then((result) => {
        if (gone.current) return;
        follow.current = typeof result === "object" && document.activeElement === button.current;
        setCompared(result);
      });
  };
  const ready = typeof compared === "object" ? compared : undefined;
  // Only a slow version makes callers give up, so most comparisons go without the column.
  const gaveUp = ready?.rows.some((row) => Math.round(row.gaveUp));
  return (
    <div className="lv-deploy-report" data-testid={testId}>
      <span data-testid={`${testId}-story`}>{deployStory(window, diagram).join(" · ")}</span>
      {children}
      {context && !ready && (
        <button
          ref={button}
          type="button"
          className="btn lv-deploy-compare"
          data-testid={`${testId}-compare`}
          aria-disabled={compared === "playing"}
          onClick={() => compared !== "playing" && compare()}
        >
          {t("deploy.compare")}
        </button>
      )}
      <span role="status" className={ready ? "sr-only" : undefined} data-testid={`${testId}-status`}>
        {compared === "playing"
          ? t("deploy.comparing")
          : compared === "failed"
            ? t("deploy.compareFailed")
            : compared === "offline"
              ? t("ai.loadFailed")
              : compared === "idle"
                ? ""
                : t("deploy.compareReady")}
      </span>
      {ready && (
        <table ref={table} tabIndex={-1} data-testid={`${testId}-table`}>
          <caption>
            {ready.forMs === undefined
              ? t("deploy.compareCaption")
              : t("deploy.compareCaptionFor", { seconds: seconds(ready.forMs) })}
          </caption>
          <thead>
            <tr>
              <th scope="col">{t("deploy.compareStrategy")}</th>
              <th scope="col">{t("deploy.compareMet")}</th>
              <th scope="col">{t("deploy.compareFailedThere")}</th>
              {gaveUp && <th scope="col">{t("deploy.compareGaveUp")}</th>}
              <th scope="col">{t("deploy.compareUndone")}</th>
            </tr>
          </thead>
          <tbody>
            {ready.rows.map((row) => (
              <tr
                key={`${row.strategy}${row.oneStep ? ":one" : ""}`}
                data-testid={`${testId}-row-${row.strategy}${row.oneStep ? "-one" : ""}`}
                aria-current={(row.strategy === strategy && !row.oneStep) || undefined}
              >
                <th scope="row">
                  {row.strategy === strategy && !row.oneStep
                    ? tRich("deploy.thisRun", {
                        strategy: nameOf(row),
                        small: (chunks) => <small>{chunks}</small>,
                      })
                    : nameOf(row)}
                </th>
                <td>{isolate(formatNumber(Math.round(row.met)))}</td>
                <td>{isolate(formatNumber(Math.round(row.failed)))}</td>
                {gaveUp && <td>{isolate(formatNumber(Math.round(row.gaveUp)))}</td>}
                <td>{undoneWords(row)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
