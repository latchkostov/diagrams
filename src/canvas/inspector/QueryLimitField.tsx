import type { EditorApi } from "../../editor/types";
import { t } from "../../i18n";
import { formatList } from "../../i18n/format";
import { formatRate } from "../../live/format";
import type { DiagramFile } from "../../model/types";
import { offersQueryLimit, wokenQueryLimits, withQueryLimit } from "../../planning/queryLimit";
import { resolveProps, takesQueryLimit } from "../../sim/defaults";
import { Disclosure } from "./Disclosure";
import { SimInput } from "./SimulationFields";

/**
 * How many queries a database works on at once (`querySlots`, docs/SIMULATION.md). Empty: no limit, and nothing is
 * saved. In a diagram from before the limit existed, setting one moves it to the version that plays it, as one step.
 */
export function QueryLimitField({
  editor,
  diagram,
  nodeId,
  stencil,
  props,
}: {
  editor: EditorApi;
  diagram: DiagramFile;
  nodeId: string;
  stencil: string;
  props: Record<string, unknown>;
}) {
  if (!offersQueryLimit(diagram, stencil)) return null;
  const counts = takesQueryLimit(stencil, diagram.planning);
  const value = typeof props.querySlots === "number" ? props.querySlots : undefined;
  const limit = counts ? value : undefined;
  const { latencyMs } = resolveProps("store", "", props, stencil, diagram.planning);
  const woken = wokenQueryLimits(diagram, nodeId);
  const set = (next: number | undefined) => {
    const merge = { merge: `inspector:node:${nodeId}:querySlots` };
    // What is saved without counting is no reason to change how the diagram plays.
    if (counts || next === undefined) return editor.setNodeProps(nodeId, { querySlots: next }, merge);
    const selection = editor.getSelection();
    editor.applyDiagram(withQueryLimit(editor.getDiagram(), nodeId, next), merge);
    editor.select(selection);
  };
  return (
    <Disclosure
      id="query-limit"
      title={t("inspector.queryLimit")}
      summary={limit ? t("inspector.queryLimitSummary", { limit }) : t("inspector.queryLimitNone")}
      description={t("inspector.queryLimitHint")}
    >
      <SimInput
        name="querySlots"
        integer
        field={{
          label: t("inspector.queryLimitMost"),
          kind: "number",
          min: 1,
          max: 10_000,
          step: 1,
          placeholder: t("inspector.queryLimitNone"),
          hint: "",
        }}
        value={value}
        onChange={(v) => set(typeof v === "number" ? v : undefined)}
      />
      {!!limit && latencyMs > 0 && (
        <p className="insp-note" data-testid="inspector-query-limit-note">
          {t("inspector.queryLimitNote", { ms: latencyMs, rate: formatRate((limit * 1000) / latencyMs) })}
        </p>
      )}
      {!counts && value !== undefined && (
        <p className="insp-note" data-testid="inspector-query-limit-dormant">
          {t("inspector.queryLimitDormant")}
        </p>
      )}
      {woken.length > 0 && (
        <p className="insp-note" data-testid="inspector-query-limit-others">
          {t("inspector.queryLimitOthers", { names: formatList(woken) })}
        </p>
      )}
    </Disclosure>
  );
}
