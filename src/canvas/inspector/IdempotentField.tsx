import type { EditorApi } from "../../editor/types";
import { t } from "../../i18n";
import { revisionAtLeast } from "../../model/revisions";
import type { DiagramFile } from "../../model/types";
import { changesExpected, offersIdempotent } from "../../planning/idempotent";

/**
 * Whether a component does a message only once (`idempotent`, docs/SIMULATION.md). In a diagram from before that
 * counted, switching it on moves it to the version that plays it, as one step.
 */
export function IdempotentField({
  editor,
  diagram,
  nodeId,
}: {
  editor: EditorApi;
  diagram: DiagramFile;
  nodeId: string;
}) {
  const node = diagram.nodes.find((n) => n.id === nodeId);
  if (!node || !offersIdempotent(diagram, node)) return null;
  const counts = revisionAtLeast(diagram.planning?.revision, "p4-w6");
  const on = counts && node.props?.idempotent === true;
  const set = (idempotent: true | undefined) => {
    const merge = { merge: `inspector:node:${nodeId}:idempotent` };
    if (!counts) editor.updateMeta({ planning: { ...editor.getDiagram().planning, revision: "p4-w6" } }, merge);
    editor.setNodeProps(nodeId, { idempotent }, merge);
  };
  return (
    <label className="insp-check">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => set(e.target.checked || undefined)}
        name="idempotent"
        data-testid="inspector-field-idempotent"
      />
      <span>
        {t("inspector.idempotent")}
        <small>{on ? t("inspector.idempotentNote") : t("inspector.idempotentHint")}</small>
        {changesExpected(diagram) && (
          <small data-testid="inspector-idempotent-moves">{t("inspector.idempotentMoves")}</small>
        )}
      </span>
    </label>
  );
}
