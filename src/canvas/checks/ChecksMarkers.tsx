import "../../styles/checks.css";
import { ViewportPortal, useStore, useStoreApi, type ReactFlowState } from "@xyflow/react";
import type { Finding } from "../../checks/types";
import type { EdgeRoute } from "../geometry/router";
import { pointAlong } from "../geometry/path";
import { useAllRoutes, useRoutingOptions } from "../edges/useEdgeRoute";
import { findingTag } from "./findingOrder";
import { presentFinding } from "../../checks/presentation";
import { useMemo } from "react";
import { t, useLocale } from "../../i18n";
import type { SummaryStore } from "../summary/live";
import type { FilterInside } from "./findingSelection";
import { onSummary } from "./onSummary";

// Only the selected finding gets numbered tags. Other findings share one count badge per element.
// Positions follow flow space; ink and hit targets hold their screen size. Checks alone mounts this layer.

type State = ReactFlowState;
/** A card this wide on screen, in pixels, has no room for a count and a number. */
const TIGHT = 110;
/** Titles on one mark. */
const NAMED = 7;

interface Mark {
  id: string;
  x: number;
  y: number;
  severity: Finding["severity"];
  title: string;
  hot: boolean;
  selected?: { id: string; number: number; title: string };
  count: number;
  /** On a collapsed boundary's card: at its corner, where Live says what's wrong inside. */
  card?: boolean;
}

function marks(
  s: State,
  routes: ReadonlyMap<string, EdgeRoute>,
  byElement: ReadonlyMap<string, Finding[]>,
  hot: string | null,
  selected: string | null,
  numbers: ReadonlyMap<string, number>,
): Mark[] {
  const box = (id: string) => {
    const n = s.nodeLookup.get(id);
    if (!n || n.hidden) return null;
    const w = n.measured?.width ?? n.width ?? 0;
    const h = n.measured?.height ?? n.height ?? 0;
    return { x: n.internals.positionAbsolute.x, y: n.internals.positionAbsolute.y, w, h, card: n.type === "card" };
  };
  const rtl = document.documentElement.dir === "rtl";
  const out: Mark[] = [];
  for (const [id, raw] of byElement) {
    const findings = raw.map(presentFinding);
    const severity = findings.some((f) => f.severity === "warning") ? "warning" : "suggestion";
    const rest = findings.length > NAMED + 1 ? findings.length - NAMED : 0;
    const title = [
      ...findings.slice(0, rest ? NAMED : undefined).map((f) => f.title),
      ...(rest ? [t("canvas.andMore", { count: rest })] : []),
    ].join("\n");
    const isHot = !!hot && findings.some((f) => f.id === hot);
    const detail = findingTag(findings, selected, numbers);
    const node = box(id);
    if (node) {
      if (!node.w) continue;
      if (node.card) {
        const x = rtl ? node.x + node.w : node.x;
        // Small, there's room beside the way in for the selected finding's number or a count, not both.
        const count = detail.selected && node.w * s.transform[2] < TIGHT ? 0 : detail.count;
        out.push({ id, x, y: node.y, severity, title, hot: isHot, ...detail, count, card: true });
        continue;
      }
      out.push({ id, x: node.x + node.w - 10, y: node.y + 14, severity, title, hot: isHot, ...detail });
      continue;
    }
    // Below the drawn midpoint, clear of the connection pill. Hidden dependencies have no marker.
    const route = routes.get(id);
    if (!route?.points.length) continue;
    const at = { ...pointAlong(route.points, 0.5).point };
    at.y += (route.label?.height ?? 0) / 2 + 32 / s.transform[2];
    out.push({ id, x: at.x, y: at.y, severity, title, hot: isHot, ...detail });
  }
  return out;
}

export function ChecksMarkers({
  byElement,
  hot,
  selected,
  numbers,
  onSelect,
  onFilter,
}: {
  byElement: ReadonlyMap<string, Finding[]>;
  hot: string | null;
  selected: string | null;
  numbers: ReadonlyMap<string, number>;
  onSelect(id: string): void;
  onFilter(id: string, inside?: FilterInside): void;
}) {
  useLocale();
  const routes = useAllRoutes(useRoutingOptions());
  const store = useStoreApi();
  const drawnFor = useStore((s) => (s as unknown as SummaryStore).ldSummary?.drawnFor);
  const { byDrawn, inside } = useMemo(
    () => (drawnFor ? onSummary(byElement, drawnFor) : { byDrawn: byElement, inside: undefined }),
    [byElement, drawnFor],
  );
  const list = useStore((s: State) => marks(s, routes, byDrawn, hot, selected, numbers), sameMarks);
  /** A card by its boundary's name, a line by what it joins. */
  const nameOf = (id: string): string => {
    const { nodeLookup, edgeLookup } = store.getState();
    const edge = edgeLookup.get(id);
    if (edge) return `${nameOf(edge.source)} → ${nameOf(edge.target)}`;
    const label = nodeLookup.get(id)?.data.label;
    return typeof label === "string" && label ? label : t("chrome.untitledBoundary");
  };
  return (
    <ViewportPortal>
      <div className="check-markers" data-testid="check-markers">
        {list.map((m) => (
          <FindingMarker
            key={m.id}
            mark={m}
            says={m.card ? t("checksCard.inside", { count: m.count, name: nameOf(m.id) }) : undefined}
            onSelect={onSelect}
            onFilter={(id) => {
              const ids = inside?.get(id);
              onFilter(id, ids && { name: nameOf(id), ids });
            }}
          />
        ))}
      </div>
    </ViewportPortal>
  );
}

/** Half over the card's edge, so that it covers no words at any size, and grows away from the corner. */
const CORNER = { left: "-10px, -75%", right: "calc(-100% + 2px), -75%" };

/** Shared tag ink for the canvas and the Lab. */
export function FindingMarker({
  mark: m,
  says = String(m.count),
  onSelect,
  onFilter,
}: {
  mark: Mark;
  /** What the count says to a screen reader, before the titles. */
  says?: string;
  onSelect(id: string): void;
  onFilter(id: string): void;
}) {
  return (
    <div
      className={`check-marker-group${m.hot ? " is-hot" : ""}`}
      style={{
        transform: `translate(${m.x}px, ${m.y}px) scale(calc(1 / var(--rf-zoom, 1))) translate(${m.card ? CORNER[document.documentElement.dir === "rtl" ? "right" : "left"] : "-100%, -50%"})`,
      }}
      data-testid={`check-marker-${m.id}`}
      data-severity={m.severity}
      data-card={m.card}
    >
      {m.count > 0 && (
        <button
          type="button"
          className="check-count"
          data-testid={`check-count-${m.id}`}
          title={m.title}
          aria-label={`${says}: ${m.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onFilter(m.id);
          }}
        >
          <span className="check-count-ink">
            {m.severity === "warning" ? <span aria-hidden>⚠</span> : <span className="check-dot" aria-hidden />}{" "}
            {m.selected ? "+" : ""}
            {m.count}
          </span>
        </button>
      )}
      {m.selected && (
        <button
          type="button"
          className="check-tag"
          data-testid="check-marker"
          data-finding={m.selected.id}
          title={m.selected.title}
          aria-label={`${m.selected.number}. ${m.selected.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(m.selected!.id);
          }}
        >
          <span>{m.selected.number}</span>
        </button>
      )}
    </div>
  );
}

function sameMarks(a: Mark[], b: Mark[]): boolean {
  return (
    a.length === b.length &&
    a.every((m, i) => {
      const o = b[i];
      return (
        m.id === o.id &&
        m.x === o.x &&
        m.y === o.y &&
        m.severity === o.severity &&
        m.hot === o.hot &&
        m.title === o.title &&
        m.count === o.count &&
        m.selected?.id === o.selected?.id &&
        m.selected?.number === o.selected?.number
      );
    })
  );
}
