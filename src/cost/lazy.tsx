import { useState, type ReactNode } from "react";
import { Icon } from "../components/Icon";
import type { EditorApi } from "../editor/types";
import { t, useLocale } from "../i18n";
import { withCatalogs } from "../i18n/surfaces";
import { lazyComponent, type LoadStatus } from "../lib/lazyLoad";
import type { DiagramFile, Simulation } from "../model/types";
import { showsCost } from "./rules";
import "../styles/readout.css";

// Monthly use loads, and is worked out, only once someone opens it.

function Loading({ failed, retry }: LoadStatus): ReactNode {
  return failed ? (
    <button type="button" className="link-btn" data-testid="cost-retry" onClick={retry}>
      {t("common.retry")}
    </button>
  ) : (
    <p role="status">{t("common.loading")}</p>
  );
}

export const LazyMonthlyUse = lazyComponent(
  () => withCatalogs(["simulation"], import("./MonthlyUse")).then((m) => m.MonthlyUse),
  (_, status) => <Loading {...status} />,
);
const Row = lazyComponent(
  () => withCatalogs(["simulation"], import("./NodeCost")).then((m) => m.NodeCost),
  (_, status) => <Loading {...status} />,
);

interface Props {
  diagram: DiagramFile;
  simulation: Simulation;
  /** Omitted where nothing can be edited. */
  editor?: EditorApi;
}

function Disclosure({ testId, children }: { testId: string; children: ReactNode }) {
  useLocale();
  const [open, setOpen] = useState(false);
  return (
    <details className="readout-disclosure" data-testid={testId} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="readout-row" data-testid={`${testId}-toggle`}>
        <span>{t("cost.title")}</span>
        <Icon name="chevron-right" size={12} />
      </summary>
      {open && <div className="readout-disclosure-body">{children}</div>}
    </details>
  );
}

/** The capacity panel's section. */
export const MonthlyUseSection = (props: Props) => (
  <Disclosure testId="cost-section">
    <LazyMonthlyUse {...props} />
  </Disclosure>
);

/** One component's, under its capacity in the inspector. */
export const NodeCostSection = ({ id, ...props }: Props & { id: string }) => {
  const node = props.diagram.nodes.find((n) => n.id === id);
  return node && showsCost(node.stencil) ? (
    <section className="insp-section">
      <Disclosure testId="inspector-cost">
        <Row {...props} id={id} />
      </Disclosure>
    </section>
  ) : null;
};
