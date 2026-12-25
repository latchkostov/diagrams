import { useSyncExternalStore, type ReactNode } from "react";
import { lazyComponent } from "../../lib/lazyLoad";
import type { RowHost } from "../../checks/ui/FindingRow";
import { checksPanel } from "./checksPanel";
import { defineLazySurface } from "../../lib/lazySurface";
import { loadChecksMarkers, loadChecksUi } from "./checksLoaders";
import { t, useLocale } from "../../i18n";
const ChecksMarkers = defineLazySurface({
  id: "canvas.check-markers",
  load: loadChecksMarkers,
  placeholder: {},
  focus: {},
  export: "skip",
  retryToast: true,
});
import type { Summary } from "../summary/project";
import { useChecksState, type ChecksStore } from "./useChecks";

// What shows the checks on the canvas, each subscribed to the canvas's ChecksStore on its own, so a new result or
// a hovered row re-renders only these, never the canvas. The card and the inspector's row are a lazy chunk.

const ChecksCard = lazyComponent(() => loadChecksUi().then((m) => m.ChecksCard));
/** In the inspector: a failed download says so in place, with Retry (another surface may own the page's toast). */
function FindingsFailed({ retry }: { retry(): void }) {
  useLocale();
  return (
    <p className="insp-note" role="alert" data-testid="inspector-findings-failed">
      {t("fileDialog.loadFailed")}{" "}
      <button type="button" className="link-btn" onClick={retry} data-testid="inspector-findings-retry">
        {t("common.retry")}
      </button>
    </p>
  );
}
const findingsFallback = (_props: unknown, { failed, retry }: { failed: boolean; retry(): void }) =>
  failed ? <FindingsFailed retry={retry} /> : null;
const InspectorFindings = lazyComponent(() => loadChecksUi().then((m) => m.InspectorFindings), findingsFallback);
const TargetFindings = lazyComponent(() => loadChecksUi().then((m) => m.TargetFindings), findingsFallback);

export type ChecksHost = RowHost & {
  open(): void;
  /** Focus back to what opened the card, else the canvas. */
  returnFocus(): void;
};

/**
 * The diagram card's meta row: "Edited, reset" (when given) and the count of warnings. Warnings only: suggestions
 * never show uninvited, and with none there's nothing (never "0 issues").
 */
export function DiagramCardMeta({
  store,
  reset,
  showWarnings,
}: {
  store: ChecksStore;
  reset: ReactNode;
  open: boolean;
  showWarnings: boolean;
}) {
  const warnings = useSyncExternalStore(store.subscribe, () => (showWarnings ? store.get().warnings : 0));
  if (!reset && !warnings) return null;
  return <div className="diagram-card-meta">{reset}</div>;
}

export function ChecksCardView({
  store,
  host,
  top,
  onMount,
  placement,
}: {
  store: ChecksStore;
  host: ChecksHost;
  top: number;
  onMount(): void;
  placement?: "dock" | "floating";
}) {
  const state = useChecksState(store);
  const selection = useSyncExternalStore(store.selection.subscribe, store.selection.get);
  return (
    <ChecksCard
      {...host}
      applied={store.markStale}
      result={state.result}
      state={state}
      selection={{
        ...selection,
        inside: store.inside(),
        select: store.selection.select,
        filter: store.selection.filter,
      }}
      top={top}
      placement={placement}
      onMount={() => {
        onMount();
        // The card's code arrived (on a Retry, too): a check that couldn't download its own code runs again.
        store.retryFailed();
      }}
      onClose={() => checksPanel.close()}
      simulations={{ view: state.evidence, run: store.runSimulations, stop: store.stopSimulations }}
      sweepRef={store.sweep}
    />
  );
}

export function ChecksMarkersView(props: { store: ChecksStore; summary?: Summary }) {
  return useChecksState(props.store).result && <ChecksMarkers {...props} />;
}

/** A single selected node's or connection's findings, at the top of its inspector. */
export function SelectionFindings({ store, id, host }: { store: ChecksStore; id: string; host: ChecksHost }) {
  const state = useChecksState(store);
  const findings = state.byElement.get(id) ?? [];
  if (!state.result?.omitted?.length)
    return findings.length ? (
      <InspectorFindings findings={findings} host={{ ...host, applied: store.markStale }} state={state} />
    ) : null;
  return (
    <TargetFindings
      findings={findings}
      host={{ ...host, applied: store.markStale }}
      state={state}
      target={{ id, diagram: store.getDiagram(), result: state.result }}
    />
  );
}
