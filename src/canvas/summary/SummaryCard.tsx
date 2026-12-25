import "./summary.css";
import { memo, useEffect, useRef, useSyncExternalStore, type CSSProperties } from "react";
import { Handle, useStore, type NodeProps } from "@xyflow/react";
import { Icon } from "../../components/Icon";
import { StencilIcon } from "../../components/StencilIcon";
import { t, useLocale } from "../../i18n";
import { isHexColor } from "../../model/colors";
import { getStencil } from "../../stencils/registry";
import { useDiagram } from "../DiagramContext";
import { SIDES, sidePosition } from "../edges/routing";
import { resolveGroupTone } from "../groupTones";
import type { SummaryCardNode } from "../types";
import type { SummaryStore } from "./live";

const never = () => () => {};

/** A collapsed boundary: its name, what's in it, and the way in. */
export const SummaryCard = memo(function SummaryCard({ data, selected }: NodeProps<SummaryCardNode>) {
  useLocale();
  const { rename, expand, collapse, presenting } = useDiagram();
  const name = data.label || t("chrome.untitledBoundary");
  // Live's, while it runs.
  const live = useStore((s) => (s as unknown as SummaryStore).ldSummary);
  const trouble = useSyncExternalStore(live?.subscribe ?? never, () => live?.trouble(data.groupId));
  /** Too small for a sentence: the tile counts, as a boundary's own label does there. */
  const far = useStore((s) => s.transform[2] < 0.42);
  const box = useRef<HTMLDivElement>(null);
  const says = `trouble-${data.groupId}`;
  const troubled = !!trouble;
  useEffect(() => {
    // React Flow owns the element a screen reader stops at, and keeps its other descriptions.
    const node = troubled && box.current?.closest(".react-flow__node");
    if (!node) return;
    const before = node.getAttribute("aria-describedby");
    node.setAttribute("aria-describedby", [says, before].filter(Boolean).join(" "));
    return () => (before ? node.setAttribute("aria-describedby", before) : node.removeAttribute("aria-describedby"));
  }, [troubled, says]);
  const card = (
    <div
      ref={box}
      className={`sum-card${selected && !presenting ? " is-selected" : ""}`}
      data-trouble={trouble && (trouble.bad ? "bad" : "warn")}
      style={{ "--tone": resolveGroupTone(data.tone) } as CSSProperties}
      data-tone={isHexColor(data.tone) ? "custom" : data.tone}
      data-testid={`summary-card-${data.groupId}`}
      onDoubleClick={(e) => {
        e.stopPropagation();
        rename?.({ kind: "group", id: data.groupId });
      }}
    >
      {/* "Mail is down" names the card already. */}
      {(far || !trouble?.itself) && (
        <div className="sum-name" title={name} data-testid={`summary-name-${data.groupId}`}>
          {name}
        </div>
      )}
      {trouble ? (
        <div className="sum-trouble" title={trouble.all} data-testid={`summary-trouble-${data.groupId}`}>
          <span className="sum-mark" aria-hidden>
            {trouble.bad ? "×" : "!"}
          </span>
          <span className="sum-says" aria-hidden>
            {far ? trouble.tally : trouble.text}
          </span>
          {!far && trouble.more > 0 && <b aria-hidden>+{trouble.more}</b>}
          <span className="sr-only" id={says}>
            {trouble.all}
          </span>
        </div>
      ) : (
        <div className="sum-inside">
          {data.kinds.map((stencil) => (
            <StencilIcon key={stencil} stencil={getStencil(stencil)} size={18} />
          ))}
          <span>{t("canvas.componentCount", { count: data.count })}</span>
        </div>
      )}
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
