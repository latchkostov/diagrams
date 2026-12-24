import type { ReactFlowInstance } from "@xyflow/react";
import type { ConnectionIndex, ConnectionState, Candidates } from "./connectTarget";
import type { AnnotationKind } from "../../model/types";
import type { DiagramFlowEdge, FlowNode } from "../types";
import type { Point } from "../geometry/rect";
import { connectHitAt, connectTarget, type ConnectTarget } from "../gestures";
import { loadFailed, loadOnce, loadRecovered } from "../../lib/lazyLoad";

// A connection's or a reconnect's target, with its dots. The dots' resolver (connectTarget.ts) is its own chunk,
// downloaded as soon as an editable canvas is up and again when a gesture needs it. Until it arrives (or if it
// couldn't), a drop attaches to the node under the pointer, its body, as before dots; its preview shows the same.
// Its recovery stays here, outside that chunk: a gesture that needed it hears of a failure in a toast with Retry.

type Resolver = typeof import("./connectTarget");
let resolver: Resolver | undefined;
/** Held gestures waiting for the dots: each re-resolves its preview the moment they arrive. */
const waiting = new Set<() => void>();
const load = loadOnce(() =>
  import("./connectTarget").then((m) => {
    resolver = m;
    for (const run of [...waiting]) run();
    waiting.clear();
  }),
);

/** Starts the dots' download; `gesture`: one is starting now and needs them, so a failure is said, with Retry. */
export function requestDots(gesture = false) {
  if (resolver) return;
  load().then(
    () => loadRecovered(retryDots),
    () => gesture && loadFailed(retryDots),
  );
}
const retryDots = () => requestDots(true);

/** Runs `run` when the dots arrive, if they haven't yet; returns the unsubscribe. */
export function onDots(run: () => void): () => void {
  if (resolver) return () => {};
  waiting.add(run);
  return () => void waiting.delete(run);
}

type Flow = Pick<ReactFlowInstance<FlowNode, DiagramFlowEdge>, "getZoom" | "screenToFlowPosition">;

/** What a drop at `screen` connects to: with the dots once they're here, else the node under the pointer. */
export function connectionAt(
  screen: Point,
  from: string,
  flow: Flow,
  nodes: Candidates,
  kindOf: (id: string) => AnnotationKind | undefined,
  element = document.elementFromPoint(screen.x, screen.y),
): { target: ConnectTarget; at: Point } {
  if (resolver) return resolver.connectionTargetAt(screen, from, flow, nodes, kindOf, element);
  return {
    target: connectTarget(connectHitAt(element, kindOf), from),
    at: flow.screenToFlowPosition(screen, { snapToGrid: false }),
  };
}

/** One index and one highlight per gesture. A resolver that arrives mid-drag is picked up on the next preview. */
export function connectionPreview(
  wrap: Element | null,
  from: string,
  flow: Flow,
  getState: () => ConnectionState,
  kindOf: (id: string) => AnnotationKind | undefined,
) {
  const marks = connectionMarks(wrap);
  let index: ConnectionIndex | undefined;
  return {
    at(screen: Point, element?: Element) {
      const state = getState();
      if (resolver) index ??= new resolver.ConnectionIndex();
      const nodes = index ? index.candidates(state) : state.nodeLookup.values();
      const hit = connectionAt(screen, from, flow, nodes, kindOf, element);
      marks.show(hit.target);
      return hit;
    },
    clear: marks.clear,
  };
}

function mark(element: Element | null, name: string, on: boolean) {
  if (element && element.classList.contains(name) !== on) element.classList.toggle(name, on);
}

/** Transient DOM feedback stays local to its gesture; it never changes the document. */
export function connectionMarks(wrap: Element | null) {
  let node: Element | null = null;
  const clearTarget = () => {
    node?.classList.remove("is-connect-target", "has-connect-port");
    node = null;
  };
  return {
    show(target: ConnectTarget) {
      // Reuse the wrapper only while React Flow still renders this node inside our canvas.
      if (
        node &&
        (target.kind !== "node" ||
          node.getAttribute("data-id") !== target.id ||
          !wrap?.contains(node) ||
          !node.classList.contains("react-flow__node"))
      )
        clearTarget();
      if (target.kind === "node") {
        node ??= wrap?.querySelector(`.react-flow__node[data-id="${CSS.escape(target.id)}"]`) ?? null;
        mark(node, "is-connect-target", true);
        mark(node, "has-connect-port", !!target.side);
      }
      mark(wrap, "is-connecting", true);
      mark(wrap, "is-connect-invalid", target.kind === "invalid" || target.kind === "source");
    },
    clear() {
      clearTarget();
      wrap?.classList.remove("is-connecting", "is-connect-invalid");
    },
  };
}
