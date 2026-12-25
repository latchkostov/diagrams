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
import type { StrategyRow } from "./compare";

type Comparison = "idle" | "playing" | "failed" | "offline" | StrategyRow[];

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
        (m) => m.compareStrategies(context!(), window, () => gone.current).then((rows) => rows ?? "failed"),
        () => "offline" as const,
      )
      .catch(() => "failed" as const)
      .then((result) => {
        if (gone.current) return;
        follow.current = Array.isArray(result) && document.activeElement === button.current;
        setCompared(result);
      });
  };
  return (
    <div className="lv-deploy-report" data-testid={testId}>
      <span data-testid={`${testId}-story`}>{deployStory(window, diagram).join(" · ")}</span>
      {children}
      {context && !Array.isArray(compared) && (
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
      <span role="status" className={Array.isArray(compared) ? "sr-only" : undefined} data-testid={`${testId}-status`}>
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
      {Array.isArray(compared) && (
        <table ref={table} tabIndex={-1} data-testid={`${testId}-table`}>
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
                  {row.strategy === strategy
                    ? tRich("deploy.thisRun", {
                        strategy: strategyName(row.strategy),
                        small: (chunks) => <small>{chunks}</small>,
                      })
                    : strategyName(row.strategy)}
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
