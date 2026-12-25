import "../../styles/checks.css";
import { ViewportPortal, useStore, type ReactFlowState } from "@xyflow/react";
import type { Finding } from "../../checks/types";
import type { EdgeRoute } from "../geometry/router";
import { pointAlong } from "../geometry/path";
import { useAllRoutes, useRoutingOptions } from "../edges/useEdgeRoute";
import { checksPanel } from "./checksPanel";
import { findingOrder, findingTag, selectedFinding } from "./findingOrder";
import { useChecksState, useHotFinding, type ChecksStore } from "./useChecks";
import { presentFinding } from "../../checks/presentation";
import { useMemo, useSyncExternalStore } from "react";
import { t, useLocale } from "../../i18n";
import type { InsideOf } from "../summary/inside";
import type { Summary } from "../summary/project";
import { onSummary } from "./onSummary";
import { OutageMarkers } from "./OutageMarkers";

// Only the selected finding gets numbered tags. Other findings share one count badge per element.
// Positions follow flow space; ink and hit targets hold their screen size. Checks alone mounts this layer.

type State = ReactFlowState;
/** A card this wide on screen, in pixels, has no room for a count and a number. */
const TIGHT = 110;
/** Titles on one mark. */
const NAMED = 7;

/** What a mark says. */
interface Words {
  id: string;
  severity: Finding["severity"];
  title: string;
  selected?: { id: string; number: number; title: string };
  /** How many the count shows: all but the selected one, which has its number. */
  count: number;
  /** The worst of those. */
  rest: Finding["severity"];
  /** All of them, as `title` names them. */
  total: number;
}
/** And where. */
interface Mark extends Words {
  x: number;
  y: number;
  hot: boolean;
  /** On a collapsed boundary's card: at its corner, where Live says what's wrong inside. */
  card?: boolean;
}

const worst = (findings: readonly Finding[]): Finding["severity"] =>
  findings.some((f) => f.severity === "warning") ? "warning" : "suggestion";

function words(id: string, raw: readonly Finding[], selected: string | null, numbers: ReadonlyMap<string, number>) {
  const findings = raw.map(presentFinding);
  const more = findings.length > NAMED + 1 ? findings.length - NAMED : 0;
  const title = [
    ...findings.slice(0, more ? NAMED : undefined).map((f) => f.title),
    ...(more ? [t("canvas.andMore", { count: more })] : []),
  ].join("\n");
  const rest = worst(findings.filter((f) => f.id !== selected));
  const tag = findingTag(findings, selected, numbers);
  return { id, severity: worst(findings), title, rest, total: findings.length, ...tag };
}

/** Each mark's place. It runs on every frame of a pan, so it makes no words. */
function marks(s: State, routes: ReadonlyMap<string, EdgeRoute>, all: readonly Words[]): Omit<Mark, "hot">[] {
  const box = (id: string) => {
    const n = s.nodeLookup.get(id);
    if (!n || n.hidden) return null;
    const w = n.measured?.width ?? n.width ?? 0;
    const h = n.measured?.height ?? n.height ?? 0;
    return { x: n.internals.positionAbsolute.x, y: n.internals.positionAbsolute.y, w, h, card: n.type === "card" };
  };
  const rtl = document.documentElement.dir === "rtl";
  const out: Omit<Mark, "hot">[] = [];
  for (const said of all) {
    const { id } = said;
    const node = box(id);
    if (node) {
      if (!node.w) continue;
      if (node.card) {
        const x = rtl ? node.x + node.w : node.x;
        // Small, there's room beside the way in for the selected finding's number or a count, not both.
        const count = said.selected && node.w * s.transform[2] < TIGHT ? 0 : said.count;
        out.push({ ...said, x, y: node.y, count, card: true });
        continue;
      }
      out.push({ ...said, x: node.x + node.w - 10, y: node.y + 14 });
      continue;
    }
    // Below the drawn midpoint, clear of the connection pill. Hidden dependencies have no marker.
    const route = routes.get(id);
    if (!route?.points.length) continue;
    const at = { ...pointAlong(route.points, 0.5).point };
    at.y += (route.label?.height ?? 0) / 2 + 32 / s.transform[2];
    out.push({ ...said, x: at.x, y: at.y });
  }
  return out;
}

/** The marks for the canvas's findings, and what a click on one does to the Checks card. */
export function ChecksMarkers({ store, summary }: { store: ChecksStore; summary?: Summary }) {
  const { result, byElement } = useChecksState(store);
  const hot = useHotFinding(store);
  const selection = useSyncExternalStore(store.selection.subscribe, store.selection.get);
  const ordered = useMemo(() => findingOrder(result?.findings ?? []), [result]);
  const numbers = useMemo(() => new Map(ordered.map((finding, index) => [finding.id, index + 1])), [ordered]);
  const selected = selectedFinding(ordered, selection.finding, selection.element, store.inside());
  return (
    <>
      <OutageMarkers summary={summary} />
      <DrawnMarkers
        byElement={byElement}
        hot={hot}
        selected={selected?.id ?? null}
        numbers={numbers}
        summary={summary}
        onSelect={(id) => {
          checksPanel.open();
          store.selection.select(id);
        }}
        onFilter={(id, inside) => {
          checksPanel.open();
          store.selection.filter(id, inside);
        }}
      />
    </>
  );
}

export function DrawnMarkers({
  byElement,
  hot,
  selected,
  numbers,
  summary,
  onSelect,
  onFilter,
}: {
  byElement: ReadonlyMap<string, Finding[]>;
  hot: string | null;
  selected: string | null;
  numbers: ReadonlyMap<string, number>;
  /** While boundaries are collapsed. */
  summary?: Pick<Summary, "drawnFor" | "insideOf" | "nameOf">;
  onSelect(id: string): void;
  onFilter(id: string, inside?: InsideOf): void;
}) {
  const locale = useLocale();
  const routes = useAllRoutes(useRoutingOptions());
  const byDrawn = useMemo(() => (summary ? onSummary(byElement, summary.drawnFor) : byElement), [byElement, summary]);
  const all = useMemo(
    () => [...byDrawn].map(([id, findings]) => words(id, findings, selected, numbers)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- titles are in the page's language
    [byDrawn, selected, numbers, locale],
  );
  const list = useStore((s: State) => marks(s, routes, all), sameMarks);
  return (
    <ViewportPortal>
      <div className="check-markers" data-testid="check-markers">
        {list.map((m) => (
          <FindingMarker
            key={m.id}
            mark={{ ...m, hot: !!hot && !!byDrawn.get(m.id)?.some((f) => f.id === hot) }}
            says={
              m.card && summary ? t("checksCard.inside", { count: m.total, name: summary.nameOf(m.id) }) : undefined
            }
            onSelect={onSelect}
            onFilter={(id) => onFilter(id, summary?.insideOf(id))}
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
  says = String(m.total),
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
          data-severity={m.rest}
          title={m.title}
          aria-label={`${says}: ${m.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onFilter(m.id);
          }}
        >
          <span className="check-count-ink">
            {m.rest === "warning" ? <span aria-hidden>⚠</span> : <span className="check-dot" aria-hidden />}{" "}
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

function sameMarks(a: Omit<Mark, "hot">[], b: Omit<Mark, "hot">[]): boolean {
  return (
    a.length === b.length &&
    a.every((m, i) => {
      const o = b[i];
      return (
        m.id === o.id &&
        m.x === o.x &&
        m.y === o.y &&
        m.severity === o.severity &&
        m.rest === o.rest &&
        m.total === o.total &&
        m.title === o.title &&
        m.count === o.count &&
        m.selected?.id === o.selected?.id &&
        m.selected?.number === o.selected?.number
      );
    })
  );
}
