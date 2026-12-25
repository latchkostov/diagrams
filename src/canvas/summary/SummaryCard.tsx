import "./summary.css";
import { memo, type CSSProperties } from "react";
import { Handle, type NodeProps } from "@xyflow/react";
import { Icon } from "../../components/Icon";
import { StencilIcon } from "../../components/StencilIcon";
import { t, useLocale } from "../../i18n";
import { isHexColor } from "../../model/colors";
import { getStencil } from "../../stencils/registry";
import { useDiagram } from "../DiagramContext";
import { SIDES, sidePosition } from "../edges/routing";
import { resolveGroupTone } from "../groupTones";
import type { SummaryCardNode } from "../types";

/** A collapsed boundary: its name, what's in it, and the way in. */
export const SummaryCard = memo(function SummaryCard({ data, selected }: NodeProps<SummaryCardNode>) {
  useLocale();
  const { rename, expand, collapse, presenting } = useDiagram();
  const name = data.label || t("chrome.untitledBoundary");
  const card = (
    <div
      className={`sum-card${selected && !presenting ? " is-selected" : ""}`}
      style={{ "--tone": resolveGroupTone(data.tone) } as CSSProperties}
      data-tone={isHexColor(data.tone) ? "custom" : data.tone}
      data-testid={`summary-card-${data.groupId}`}
      onDoubleClick={(e) => {
        e.stopPropagation();
        rename?.({ kind: "group", id: data.groupId });
      }}
    >
      <div className="sum-name" title={name} data-testid={`summary-name-${data.groupId}`}>
        {name}
      </div>
      <div className="sum-inside">
        {data.kinds.map((stencil) => (
          <StencilIcon key={stencil} stencil={getStencil(stencil)} size={18} />
        ))}
        <span>{t("canvas.componentCount", { count: data.count })}</span>
      </div>
      {expand && (
        <button
          type="button"
          className="sum-expand nodrag nopan"
          title={t("menu.expand")}
          aria-label={t("canvas.expandNamed", { name })}
          // While editing, the canvas is one Tab stop: a card's actions are in its menu and in Properties. Where nothing
          // is edited there are neither, and this is the keyboard's way in.
          tabIndex={collapse ? -1 : 0}
          data-testid={`summary-expand-${data.groupId}`}
          onClick={(e) => {
            e.stopPropagation();
            expand(data.groupId);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <Icon name="plus" />
        </button>
      )}
    </div>
  );
  // On the node, not on the card: lines end where the plates do, so an arrowhead is never under them.
  return (
    <>
      {SIDES.map((side) => (
        <Handle
          key={side}
          id={side}
          type="source"
          className="sum-handle"
          position={sidePosition[side]}
          isConnectable={false}
        />
      ))}
      {card}
    </>
  );
});
