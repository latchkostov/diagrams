import {
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { NodeProps, OnNodesChange } from "@xyflow/react";
import { flushSync } from "react-dom";
import type { SummaryControl } from "../../editor/types";
import type { Settings } from "../../harness/settings";
import { withCollapsed } from "../../model/collapsed";
import { loadFailed, loadOnce, whenIdle } from "../../lib/lazyLoad";
import { useShowDependencies } from "../dependencyVisibility";
import { isGroupNode, type DiagramFlowEdge, type FlowNode, type SummaryCardNode } from "../types";
import type { Anchor, Summary } from "./project";
import type { SummaryHost, SummaryNow } from "./code";
import { canCollapse } from "./members";

// The canvas's side of collapsing boundaries: which ones are collapsed, and the drawn graph while any are. That state
// is this person's, like the view: beside the document, so it's never an Undo step and never sent to a room. All that
// draws a summary is a download of its own (./code), so a diagram that doesn't use it pays for this file only.

type Code = typeof import("./code");
let code: Code | undefined;
const load = loadOnce(() => import("./code").then((m) => (code = m)));
let first: Promise<unknown> | undefined;
/** Already there, as React marks it: reading it never waits. */
const READY: Promise<unknown> = Object.assign(Promise.resolve(), { status: "fulfilled", value: undefined });
/** What a canvas waits for before its first paint when its file opens collapsed. Failed, it opens expanded. */
export const summaryNeeded = (collapsed: ReadonlySet<string>) =>
  !collapsed.size || code ? READY : (first ??= load().catch(() => {}));

export type SummaryState = { ids: ReadonlySet<string>; anchor?: Anchor };
const NONE: ReadonlySet<string> = new Set();

export function useSummary(
  nodes: FlowNode[],
  edges: DiagramFlowEdge[],
  start: ReadonlySet<string>,
  direction: "LR" | "TB",
  locale: string,
  { edgeStyle, nodeVariant }: Partial<Pick<Settings, "edgeStyle" | "nodeVariant">> = {},
) {
  const [state, setState] = useState<SummaryState>({ ids: start });
  const on = state.ids.size ? code : undefined;
  const hideDependencies = !useShowDependencies();
  const project = useMemo(() => on?.createProjection(() => setState((s) => ({ ...s }))), [on]);
  const summary: Summary | undefined = useMemo(
    () =>
      project?.(
        nodes,
        edges,
        state.ids,
        direction,
        state.anchor,
        // Curves and straight lines cross wherever they leave from.
        edgeStyle === "smoothstep" ? { captions: nodeVariant === "iconOnly", hideDependencies } : undefined,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a card's spoken name and a line's count follow the language
    [project, nodes, edges, state, direction, locale, edgeStyle, nodeVariant, hideDependencies],
  );
  const hasBoundary = nodes.some(isGroupNode);
  useEffect(() => (hasBoundary ? whenIdle(() => void load().catch(() => {})) : undefined), [hasBoundary]);

  /** The latest commit's, for commands that run between renders. */
  const now = useRef<Omit<SummaryNow, "setState" | "direction">>({ nodes, edges, ids: state.ids });
  useLayoutEffect(() => {
    Object.assign(now.current, { nodes, edges, summary, ids: state.ids });
  });
  const control = useMemo<SummaryControl>(
    () => ({
      collapsed: summary?.cards ?? NONE,
      canCollapse: (id) => canCollapse(now.current.nodes, id),
      cardOf: (id) => summary?.cardOf.get(id),
      saved: (d) => withCollapsed(d, now.current.ids),
      canCollapseAll: () => (code ? !!code.collapseAll(now.current.nodes).length : true),
      run(command, ...groups) {
        const go = () =>
          load().then(
            (m) => m.runSummary(command, groups, { ...now.current, setState, direction }),
            () => loadFailed(go, undefined, true),
          );
        void go();
      },
    }),
    [summary, direction],
  );
  /** Opens what hides these ids, and `groups`, drawn when it returns: true when there was something to open. */
  const uncover = useCallback(
    (ids: readonly string[], groups: readonly string[] = []) =>
      !!code && flushSync(() => code!.openAround(ids, groups, { ...now.current, setState, direction })),
    [direction],
  );
  /** What React Flow says about what's drawn, as changes to the document. */
  const measuring = useCallback(
    (change: OnNodesChange<FlowNode>): OnNodesChange<FlowNode> =>
      (changes) => {
        const { summary, nodes } = now.current;
        const own = summary ? code!.documentChanges(changes, summary, nodes) : changes;
        if (own.length) change(own);
      },
    [],
  );
  return {
    ids: state.ids,
    summary,
    control,
    uncover,
    measuring,
    nodes: summary?.nodes ?? nodes,
    edges: summary?.edges ?? edges,
    setHost: useCallback((host: SummaryHost) => void (now.current.host = host), []),
    Layer: summary && on?.SummaryLayer,
  };
}

/** What the summary's commands use of this canvas. */
export function useSummaryHost(
  { setHost }: { setHost(host: SummaryHost): void },
  editor: SummaryHost["editor"],
  controller: SummaryHost["controller"],
  interaction: SummaryHost["interaction"],
  say: Dispatch<SetStateAction<{ text: string; seq: number }>>,
) {
  const host = useMemo<SummaryHost>(
    () => ({ editor, controller, interaction, announce: (text) => say((a) => ({ text, seq: a.seq + 1 })) }),
    [editor, controller, interaction, say],
  );
  useLayoutEffect(() => setHost(host), [setHost, host]);
  return host;
}

/** A card's renderer. Its code is always in: nothing is drawn as a card before it. */
export const SummaryCardRenderer = (props: NodeProps<SummaryCardNode>) => createElement(code!.SummaryCard, props);
