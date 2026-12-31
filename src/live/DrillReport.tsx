import { useEffect, useId, useRef, useState } from "react";
import "../styles/drill-report.css";
import { t } from "../i18n";
import type { DiagramFile } from "../model/types";
import type { DrillWindow } from "../sim/drillReport";
import type { VerificationContext } from "../sim/headless";
import { drillWindowWords } from "./drillWords";
import { DeployReport } from "./deploy/lazy";

/** Windows shown before the rest fold into "and N more". */
export const DRILL_REPORT_ROWS = 3;

/** The run-end drill report: what each timeline fault window cost and how the system came back. */
export function DrillReport({
  windows,
  diagram,
  context,
}: {
  windows: readonly DrillWindow[];
  diagram: DiagramFile;
  /** The run as it played, to play a deployment again with other strategies. */
  context?: () => VerificationContext;
}) {
  const heading = useId();
  const ref = useRef<HTMLElement>(null);
  const [scrolls, setScrolls] = useState(false);
  const empty = !windows.length;
  // Longer than its place, as with a comparison in it: the keyboard has to reach it to scroll it.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      // While it has the focus it stays a stop, also when it fits: the focus would be lost with it.
      setScrolls(el.scrollHeight > el.clientHeight + 1 || el.matches(":focus")),
    );
    for (const part of [el, ...el.children]) observer.observe(part);
    return () => observer.disconnect();
  }, [empty]);
  if (empty) return null;
  const shown = windows.slice(0, DRILL_REPORT_ROWS);
  return (
    <section
      ref={ref}
      className="lv-drill-report"
      aria-labelledby={heading}
      data-testid="live-drill-report"
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={scrolls ? 0 : undefined}
    >
      <h3 className="lv-drill-title" id={heading}>
        {t("fault.reportTitle")}
      </h3>
      {/* An explicit role keeps list semantics in Safari once list-style is none. */}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
      <ol className="lv-drill-windows" role="list">
        {shown.map((window, i) => {
          const words = drillWindowWords(window, diagram);
          const rest = (
            <>
              <span data-testid={`live-drill-window-${i}-callers`}>{words.callers}</span>
              {words.fallback && <span data-testid={`live-drill-window-${i}-fallback`}>{words.fallback}</span>}
              {words.latency && <span data-testid={`live-drill-window-${i}-latency`}>{words.latency}</span>}
              {words.recovery && <span data-testid={`live-drill-window-${i}-recovery`}>{words.recovery}</span>}
            </>
          );
          return (
            <li key={`${window.startMs}:${i}`} data-testid={`live-drill-window-${i}`}>
              <span className="lv-drill-window-title" data-testid={`live-drill-window-${i}-title`}>
                {words.title}
              </span>
              {words.lost && <span data-testid={`live-drill-window-${i}-lost`}>{words.lost}</span>}
              {window.deploy ? (
                <DeployReport window={window} index={i} diagram={diagram} context={context}>
                  {rest}
                </DeployReport>
              ) : (
                rest
              )}
            </li>
          );
        })}
      </ol>
      {windows.length > shown.length && (
        <p className="lv-drill-more" data-testid="live-drill-more">
          {t("fault.reportMore", { count: windows.length - shown.length })}
        </p>
      )}
    </section>
  );
}
