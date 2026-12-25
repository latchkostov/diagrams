import { useEffect, useRef, useState, type ReactNode } from "react";
import "../../styles/deploy.css";
import { t, useLocale } from "../../i18n";
import { formatNumber } from "../../i18n/number";
import type { DrillWindow } from "../../sim/drillReport";
import type { VerificationContext } from "../../sim/headless";
import { isolate } from "../bidi";
import { deployStory, seconds, strategyName } from "./words";
import type { StrategyRow } from "./compare";

type Comparison = "idle" | "playing" | "failed" | StrategyRow[];

/** A deployment's part of the drill report: its story, and the same run with every other strategy. */
export function DeployReport({
  window,
  index,
  context,
  children,
}: {
  window: DrillWindow;
  index: number;
  /** The run as it played. Absent: there is nothing to play again. */
  context?: () => VerificationContext;
  /** What every fault window says, between the story and the comparison. */
  children?: ReactNode;
}) {
  useLocale();
  const [compared, setCompared] = useState<Comparison>("idle");
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const strategy = window.fault.kind === "deploy" ? window.fault.strategy : undefined;
  const testId = `live-deploy-report-${index}`;
  const compare = () => {
    setCompared("playing");
    void import("./compare")
      .then((m) => m.compareStrategies(context!(), window, () => gone.current))
      .catch(() => undefined)
      .then((rows) => {
        if (!gone.current) setCompared(rows ?? "failed");
      });
  };
  return (
    <div className="lv-deploy-report" data-testid={testId}>
      <span data-testid={`${testId}-story`}>{deployStory(window).join(" · ")}</span>
      <span data-testid={`live-drill-window-${index}-lost`}>
        {t("deploy.storyLost", { count: Math.round(window.lost) })}
      </span>
      {children}
      {context && !Array.isArray(compared) && (
        <button
          type="button"
          className="btn lv-deploy-compare"
          data-testid={`${testId}-compare`}
          aria-disabled={compared === "playing"}
          onClick={() => compared !== "playing" && compare()}
        >
          {t("deploy.compare")}
        </button>
      )}
      <span role="status" data-testid={`${testId}-status`}>
        {compared === "playing" ? t("deploy.comparing") : compared === "failed" ? t("deploy.compareFailed") : ""}
      </span>
      {Array.isArray(compared) && (
        <table data-testid={`${testId}-table`}>
          <caption>{t("deploy.compareCaption")}</caption>
          <thead>
            <tr>
              <th scope="col">{t("deploy.compareStrategy")}</th>
              <th scope="col">{t("deploy.compareMet")}</th>
              <th scope="col">{t("deploy.compareFailedThere")}</th>
              <th scope="col">{t("deploy.compareUndone")}</th>
            </tr>
          </thead>
          <tbody>
            {compared.map((row) => (
              <tr
                key={row.strategy}
                data-testid={`${testId}-row-${row.strategy}`}
                aria-current={row.strategy === strategy || undefined}
              >
                <th scope="row">
                  {strategyName(row.strategy)}
                  {row.strategy === strategy && <small> ({t("deploy.thisRun")})</small>}
                </th>
                <td>{isolate(formatNumber(Math.round(row.met)))}</td>
                <td>{isolate(formatNumber(Math.round(row.failed)))}</td>
                <td>
                  {row.undoneMs === undefined
                    ? t("deploy.compareNotUndone")
                    : t("deploy.compareSeconds", { seconds: seconds(row.undoneMs) })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
