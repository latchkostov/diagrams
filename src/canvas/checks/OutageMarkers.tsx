import { useStore, ViewportPortal, type ReactFlowState } from "@xyflow/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useOutageMarks, type OutageMark, type OutageMarks } from "../../checks/outageMarks";
import { formatNumber } from "../../i18n/number";
import { useLocale } from "../../i18n";
import { useFrameRoute } from "../edges/frameRoute";
import { useAllRoutes, useRoutingOptions } from "../edges/useEdgeRoute";
import { pointAlong } from "../geometry/path";
import type { EdgeRoute } from "../geometry/router";
import type { Summary } from "../summary/project";
import { GROUP_PREFIX } from "../types";

// What breaks first on the canvas, while its ranking shows (src/checks/outageMarks.ts): a band around each component or
// boundary, or along a connection, wider and stronger the more its outage stops, and a tag with its number and
// percentage from the list. What did no harm has nothing. Drawn behind the diagram, apart from the tags, and never in
// the way of the pointer. A screen reader has the list, which says all of it in words.

/** Below this zoom components are chips hardly wider than a tag: the worst have one, beside them, with a number only. */
const FAR = 0.4;
const FEW = 10;

/** A thing on the canvas, and the worst of what the list has for it. */
interface Item extends OutageMark {
  /** What is drawn: a node, a boundary, a card or a line. */
  at: string;
  open: boolean;
  /** How many of the list's outages it stands for: a card or a line for several. */
  of: number;
}
interface Placed extends Item {
  x: number;
  y: number;
  w?: number;
  h?: number;
  shape: "node" | "boundary" | "card" | "line";
  route?: EdgeRoute;
}

/** One for each thing drawn: a collapsed boundary has the worst of what's in it, and the open one while it's in there. */
function outageItems({ kind, marks, open }: OutageMarks, drawnFor: (id: string) => string): Item[] {
  const byDrawn = new Map<string, Item>();
  for (const mark of marks) {
    const at = drawnFor(kind === "boundary" ? GROUP_PREFIX + mark.id : mark.id);
    const known = byDrawn.get(at);
    const it = { ...mark, at, open: mark.id === open, of: (known?.of ?? 0) + 1 };
    // Worst first, so the first one stays, unless a later one is the one that's open.
    byDrawn.set(at, known && !it.open ? { ...known, of: it.of } : { ...it, level: known?.level ?? it.level });
  }
  return [...byDrawn.values()];
}

function place(s: ReactFlowState, routes: ReadonlyMap<string, EdgeRoute>, items: readonly Item[]): Placed[] {
  return items.flatMap((item): Placed[] => {
    const n = s.nodeLookup.get(item.at);
    if (n) {
      const w = n.measured?.width ?? n.width ?? 0;
      const h = n.measured?.height ?? n.height ?? 0;
      if (n.hidden || !w) return [];
      const shape = n.type === "card" ? "card" : n.type === "boundary" ? "boundary" : "node";
      return [{ ...item, ...n.internals.positionAbsolute, w, h, shape }];
    }
    const route = routes.get(item.at);
    if (!route?.points.length) return [];
    return [{ ...item, x: 0, y: 0, shape: "line", route }];
  });
}

const samePlaces = (a: readonly Placed[], b: readonly Placed[]) =>
  a.length === b.length &&
  a.every((m, i) => {
    const o = b[i];
    return m.at === o.at && m.x === o.x && m.y === o.y && m.w === o.w && m.h === o.h && m.route === o.route;
  });

/** The one thing that's selected, as the canvas draws it. */
const onlySelected = (s: ReactFlowState): string | null => {
  let only: string | null = null;
  for (const list of [s.nodes, s.edges])
    for (const { id, selected } of list) {
      if (!selected) continue;
      if (only !== null) return null;
      only = id;
    }
  return only;
};
const isFar = (s: ReactFlowState) => s.transform[2] < FAR;
const itself = (id: string) => id;

const NONE: ReadonlySet<string> = new Set();
/** What a close-up leaves out (FrameDetail marks it): a band there would be around nothing. */
function useLeftOut(): ReadonlySet<string> {
  const canvas = useStore((s: ReactFlowState) => s.domNode);
  const [out, setOut] = useState(NONE);
  useEffect(() => {
    if (!canvas) return;
    const look = () => {
      const now = [...canvas.querySelectorAll<HTMLElement>("[data-id][data-detail-hidden]")].map(
        (el) => el.dataset.id!,
      );
      setOut((was) => (was.size === now.length && now.every((id) => was.has(id)) ? was : new Set(now)));
    };
    look();
    const observer = new MutationObserver(look);
    observer.observe(canvas, { subtree: true, attributeFilter: ["data-detail-hidden"] });
    return () => observer.disconnect();
  }, [canvas]);
  return out;
}

/** A connection as it's drawn: a close-up leads it to the name of an end that's out of view. */
function Line(p: { at: string; route: EdgeRoute; children: (drawn: EdgeRoute) => ReactNode }) {
  return p.children(useFrameRoute(p.at, p.route) ?? p.route);
}

export function OutageMarkers({ summary }: { summary?: Pick<Summary, "drawnFor"> }) {
  const shown = useOutageMarks();
  return shown?.marks.length ? <Drawn shown={shown} summary={summary} /> : null;
}

function Drawn({ shown, summary }: { shown: OutageMarks; summary?: Pick<Summary, "drawnFor"> }) {
  useLocale();
  const routes = useAllRoutes(useRoutingOptions());
  const items = useMemo(() => outageItems(shown, summary?.drawnFor ?? itself), [shown, summary]);
  const leftOut = useLeftOut();
  const places = useStore((s: ReactFlowState) => place(s, routes, items), samePlaces).filter((m) => !leftOut.has(m.at));
  const byAt = new Map(items.map((item) => [item.at, item]));
  const far = useStore(isFar);

  // Selected on the canvas: its row opens. Only a new selection does that, so that a row opened by hand stays open,
  // and one that is in the card that's selected already is the one to keep.
  const selected = useStore(onlySelected);
  const latest = useRef({ byAt, shown });
  useEffect(() => {
    latest.current = { byAt, shown };
  });
  useEffect(() => {
    if (selected === null) return;
    const item = latest.current.byAt.get(selected);
    if (item && !item.open) latest.current.shown.pick(item.id);
  }, [selected]);

  return (
    <ViewportPortal>
      <div
        className={far ? "outage-marks is-far" : "outage-marks"}
        data-testid="outage-marks"
        data-kind={shown.kind}
        aria-hidden="true"
      >
        {places.map((placed) => {
          const m = { ...placed, ...byAt.get(placed.at) };
          const about = { "data-level": m.level, "data-open": m.open || undefined };
          return m.shape === "line" ? (
            <Line key={m.at} at={m.at} route={m.route!}>
              {({ path }) => (
                <svg className="outage-band" data-testid={`outage-band-${m.at}`} {...about}>
                  <path d={path} />
                </svg>
              )}
            </Line>
          ) : (
            <div
              key={m.at}
              className="outage-band"
              data-testid={`outage-band-${m.at}`}
              data-shape={m.shape}
              {...about}
              style={{ transform: `translate(${m.x}px, ${m.y}px)`, width: m.w, height: m.h }}
            />
          );
        })}
        {places.map((placed) => {
          const m = { ...placed, ...byAt.get(placed.at) };
          if (far && !m.open && m.number > FEW) return null;
          // A card has its findings at the top: this goes to its lower corner.
          const top = m.shape === "card" ? m.y + m.h! : far && m.shape === "node" ? m.y + m.h! / 2 : m.y;
          const tag = (x: number, y: number) => (
            <div
              key={m.at}
              className="outage-tag"
              data-testid={`outage-tag-${m.at}`}
              data-shape={m.shape}
              data-level={m.level}
              data-open={m.open || undefined}
              style={{
                transform: `translate(${x}px, ${y}px) scale(calc(1 / var(--rf-zoom, 1))) translate(var(--tag-x), var(--tag-y))`,
              }}
            >
              <b>{formatNumber(m.number)}</b>
              {m.share && <span>{m.share}</span>}
              {m.of > 1 && <span className="outage-more">+{formatNumber(m.of - 1)}</span>}
            </div>
          );
          if (m.shape !== "line") return tag(m.x, top);
          return (
            <Line key={m.at} at={m.at} route={m.route!}>
              {({ points, label }) => {
                // Above the drawn midpoint: its label is there, and findings are below it.
                const { x, y } = pointAlong(points, 0.5).point;
                return tag(x, y - (label?.height ?? 0) / 2);
              }}
            </Line>
          );
        })}
      </div>
    </ViewportPortal>
  );
}
