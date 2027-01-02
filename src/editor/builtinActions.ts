import { revisionAtLeast } from "../model/revisions";
import { boundaryActions, boundaryMenu } from "./boundaryActions";
import { selectionActions, selectSimilarAction } from "./selectionActions";
import { effectiveCallerPolicy } from "./callerPolicy";
import { cacheOriginMenu } from "./cacheOriginBridge";
import { simulationEdit } from "./loadSimulationEdits";
import { routeTableCapable, trafficMixCapable } from "../model/requestRouting";
import { cacheCapable } from "../model/caching";
import { routingIntent } from "./routingIntent";
import { stencilLabel, vendorLabel } from "../i18n/stencils";
import { t } from "../i18n";
import { categoryLabel, toneLabel, kindLabel, shapeLabel, colorLabel } from "../i18n/chrome";
export { fileActions } from "../interop/fileActions";
import { fileActions } from "../interop/fileActions";
import type { InteropApi } from "../interop/useInterop";
import { actionRegistry, copyMenu, menuDiagram, menuProjection } from "./actions";

/** Registration belongs to the canvas module, alongside the actions it registers. */
export function registerCanvasActions(get: () => InteropApi): () => void {
  return actionRegistry.register([...builtinActions(), ...fileActions(get)]);
}
import { stencils, getStencil } from "../stencils/registry";
import { CATEGORY_ORDER } from "../lib/categories";
import { toneColor, isPresetGroupTone } from "../canvas/groupTones";
import type { GroupTone } from "../canvas/types";
import type { AnnotationKind, AnnotationShape, Side, Stencil } from "../model/types";
import {
  ANNOTATION_COLORS,
  ANNOTATION_COLOR_IDS,
  DEFAULT_ANNOTATION_SHAPES,
  annotationColor,
} from "../canvas/annotations";
import { shapeMenu } from "../canvas/shapes/menu";
import type { ShapeDefinition } from "../canvas/shapes/catalog";
import type { Action, ActionContext, MenuItem, MenuNode } from "./actions";
import type { AlignMode } from "./arrange";
import { arrangementSelection } from "./arrangementSelection";
import { shortcutKeys } from "./shortcuts";
import { checksPanel } from "../canvas/checks/checksPanel";
import { inChallenge } from "../challenges/route";
import { requestPractise } from "../challenges/practice/request";
import { commentsPanel } from "../canvas/comments/panel";
import { canProbeEdge, canProbeNode } from "../model/outageEligibility";
import { editingRuns } from "../canvas/checks/editingRuns";
import { capacityOverlay } from "../live/capacityOverlay";
import { isFlowEdgeTarget, relationshipAction } from "./relationActions";
import { dependencyVisibility } from "../canvas/dependencyVisibility";
import type { EdgeEnd } from "./edgeEdits";
import { hasOwnLatency } from "../model/ownLatency";

// Built-in context-menu actions. Each reads the target from ctx and mutates through ctx.editor.

/** What What breaks first? is found by in Ctrl+K. */
const OUTAGE_WORDS = "outage fail blast radius resilience cut";
/** A connection that messages go over, and that its outage can be asked of. */
const canAskCut = (ctx: ActionContext) => {
  const edge = ctx.editor.getEdge(ctx.edgeId!);
  return checksPanel.isAvailable() && canProbeEdge(edge, edge && ctx.editor.getNode(edge.to)?.stencil);
};
const askCut = ({ edgeId }: ActionContext) => ({
  label: t("menu.whatBreaksCut"),
  icon: "bolt" as const,
  run: () => checksPanel.ask({ kind: "connection", id: edgeId! }),
});
const TONES = Object.keys(toneColor) as GroupTone[];
/** Whether a latency budget can be set for the menu's target; a connection's is about the component it leads to. */
const hasBudget = (ctx: ActionContext) =>
  hasOwnLatency(menuDiagram(ctx), ctx.nodeId ?? ctx.editor.getEdge(ctx.edgeId!)?.to);
const simulationMenu = {
  id: "node.simulation",
  get label() {
    return t("inspector.simulation");
  },
  icon: "sliders" as const,
};
const SIDE_LABEL: Record<Side, string> = {
  get top() {
    return t("chrome.top");
  },
  get right() {
    return t("chrome.right");
  },
  get bottom() {
    return t("chrome.bottom");
  },
  get left() {
    return t("chrome.left");
  },
};

const SIDE_HINT = (side: Side | undefined) => (side ? SIDE_LABEL[side] : t("menu.auto"));

/** Category ▸ stencil submenus. `pick` builds the leaf for one stencil. */
export function stencilMenu(
  idPrefix: string,
  pick: (s: Stencil) => Pick<MenuItem, "run" | "checked">,
  first?: string,
): MenuNode[] {
  const cats = [...CATEGORY_ORDER];
  if (first) cats.sort((a, b) => (a === first ? -1 : b === first ? 1 : 0));
  return cats.map((c) => ({
    type: "item" as const,
    id: `${idPrefix}:cat:${c}`,
    get label() {
      return categoryLabel[c];
    },
    children: stencils
      .filter((s) => s.category === c)
      .map((s) => ({
        type: "item" as const,
        id: `${idPrefix}:${s.id}`,
        get label() {
          return stencilLabel(s);
        },
        stencil: s.id,
        get hint() {
          return vendorLabel(s.vendor);
        },
        keywords: `${s.vendor} ${s.id} ${s.category}`,
        ...pick(s),
      })),
  }));
}

/** Run or Stop simulations applies: editing a diagram with saved simulations, where checks run. */
const simulationsShown = (ctx: ActionContext) =>
  checksPanel.isAvailable() && !!editingRuns() && !!menuDiagram(ctx)?.simulations?.length;

/** How many recently used stencils quick-add lists above the categories (menus stay ≤ 12 items). */
const QUICK_ADD_RECENT = 3;

/**
 * Quick-add (double-click the canvas, or drop a connection on it): the recently used stencils first,
 * then Category ▸ stencil. Search covers everything, each stencil once.
 */
export function quickAddMenu(
  pick: (s: Stencil) => void,
  recent: readonly string[] = [],
  pickShape?: (s: ShapeDefinition) => void,
  preview?: (destination: "shape" | "stencil") => void,
): MenuNode[] {
  const recents = recent
    .map((id) => stencils.find((s) => s.id === id))
    .filter((s): s is Stencil => !!s)
    .slice(0, QUICK_ADD_RECENT);
  const stencilsList = stencilMenu("quick-add", (s) => ({ run: () => pick(s), onPreview: () => preview?.("stencil") }));
  const shapesItem: MenuNode | null = pickShape
    ? {
        type: "item",
        id: "quick-add:shapes",
        get label() {
          return t("menu.shape");
        },
        icon: "shapes",
        onPreview: () => preview?.("shape"),
        children: shapeMenu("quick-add-shape", (s) => ({
          run: () => pickShape(s),
          onPreview: () => preview?.("shape"),
        })),
      }
    : null;
  const all = shapesItem ? [...stencilsList, shapesItem] : stencilsList;
  if (!recents.length) return all;
  return [
    {
      type: "header",
      get label() {
        return t("menu.recentlyUsed");
      },
    },
    ...recents.map((s): MenuItem => ({
      type: "item",
      id: `quick-add:recent:${s.id}`,
      get label() {
        return stencilLabel(s);
      },
      stencil: s.id,
      get hint() {
        return vendorLabel(s.vendor);
      },
      keywords: `${s.vendor} ${s.id} ${s.category}`,
      run: () => pick(s),
      onPreview: () => preview?.("stencil"),
    })),
    { type: "separator" },
    ...all,
  ];
}

const nodeCount = (ctx: ActionContext) => ctx.selection.nodeIds.length;
const menuCallerPolicy = menuProjection((ctx) =>
  effectiveCallerPolicy(ctx.editor, ctx.edgeId!, undefined, menuDiagram(ctx)),
);
const isDlq = (ctx: ActionContext) => ctx.editor.getEdge(ctx.edgeId!)?.props?.dlq === true;
const toggleDlq = (ctx: ActionContext) => ctx.editor.setEdgeProps(ctx.edgeId!, { dlq: !isDlq(ctx) || undefined });
/** How the caller of the menu's connection waits for its replies, where that can be changed. */
const waitPolicy = (ctx: ActionContext) => {
  if (
    ctx.editor.getEdge(ctx.edgeId!)?.kind !== "sync" ||
    !revisionAtLeast(menuDiagram(ctx).planning?.revision, "p3-w1")
  )
    return;
  const policy = menuCallerPolicy(ctx);
  return policy?.editable ? policy : undefined;
};
const arrangeCount = menuProjection((ctx) => {
  const d = menuDiagram(ctx);
  const operands = arrangementSelection(ctx.selection, d.groups ?? [], [...d.nodes, ...(d.annotations ?? [])]);
  return operands.nodeIds.length + operands.groupIds.length;
});
/** Tidy up lays out nodes (not annotations): it needs three of them. */
const tidyCount = (ctx: ActionContext) => {
  const ids = new Set(ctx.selection.nodeIds);
  return menuDiagram(ctx).nodes.filter((n) => ids.has(n.id)).length;
};
const total = (ctx: ActionContext) =>
  ctx.selection.nodeIds.length + ctx.selection.groupIds.length + ctx.selection.edgeIds.length;

const ALIGN: { mode: AlignMode; label: string; icon: MenuItem["icon"] }[] = [
  {
    mode: "left",
    get label() {
      return t("menu.leftEdges");
    },
    icon: "align-left",
  },
  {
    mode: "center",
    get label() {
      return t("menu.horizontalCentres");
    },
    icon: "align-center",
  },
  {
    mode: "right",
    get label() {
      return t("menu.rightEdges");
    },
    icon: "align-right",
  },
  {
    mode: "top",
    get label() {
      return t("menu.topEdges");
    },
    icon: "align-top",
  },
  {
    mode: "middle",
    get label() {
      return t("menu.verticalMiddles");
    },
    icon: "align-middle",
  },
  {
    mode: "bottom",
    get label() {
      return t("menu.bottomEdges");
    },
    icon: "align-bottom",
  },
];

function sideMenu(ctx: ActionContext, end: "sourceSide" | "targetSide"): MenuNode[] {
  const id = ctx.edgeId!;
  const current = ctx.editor.getEdge(id)?.[end];
  const prefix = end === "sourceSide" ? "edge.from-side" : "edge.to-side";
  const name = end === "sourceSide" ? t("chrome.routeFromSide") : t("chrome.routeToSide");
  return [
    {
      type: "item",
      id: `${prefix}:auto`,
      get label() {
        return t("menu.auto");
      },
      paletteLabel: t("chrome.valueAuto", { name }),
      get hint() {
        return t("menu.followsLayout");
      },
      checked: !current,
      run: () => ctx.editor.updateEdge(id, { [end]: undefined }),
    },
    { type: "separator" },
    ...(["top", "right", "bottom", "left"] as Side[]).map((side): MenuItem => ({
      type: "item",
      id: `${prefix}:${side}`,
      label: SIDE_LABEL[side],
      paletteLabel: t("chrome.valueValue", { parent: name, leaf: SIDE_LABEL[side] }),
      checked: current === side,
      run: () => ctx.editor.updateEdge(id, { [end]: side }),
    })),
  ];
}

/** The nodes (and shapes) an edge's `end` could move to: anything that takes edges, except its two ends. */
function reconnectMenu(ctx: ActionContext, end: EdgeEnd): MenuNode[] {
  const e = ctx.editor.getEdge(ctx.edgeId!);
  if (!e) return [];
  const d = menuDiagram(ctx);
  const ends = new Set([e.from, e.to]);
  const run = (id: string) => () => void ctx.editor.reconnectEdge(e.id, end, id);
  return [
    ...d.nodes
      .filter((n) => !ends.has(n.id))
      .map((n): MenuItem => ({
        type: "item",
        id: `reconnect-${end}:${n.id}`,
        documentScoped: true,
        label: n.label || n.id,
        paletteLabel:
          end === "source"
            ? t("chrome.reconnectFromValue", { name: n.label || n.id })
            : t("chrome.reconnectToValue", { name: n.label || n.id }),
        stencil: n.stencil,
        hint: n.sublabel,
        keywords: n.id,
        run: run(n.id),
      })),
    ...(d.annotations ?? [])
      .filter((a) => a.kind === "shape" && !ends.has(a.id))
      .map((a): MenuItem => ({
        type: "item",
        id: `reconnect-${end}:${a.id}`,
        documentScoped: true,
        label: a.text || a.id,
        paletteLabel:
          end === "source"
            ? t("chrome.reconnectFromValue", { name: a.text || a.id })
            : t("chrome.reconnectToValue", { name: a.text || a.id }),
        icon: "shape-rect",
        keywords: `${a.id} shape`,
        run: run(a.id),
      })),
  ];
}

function toneMenu(prefix: string, current: GroupTone | undefined, pick: (t: GroupTone) => void): MenuNode[] {
  return TONES.map((t) => ({
    type: "item" as const,
    id: `${prefix}:${t}`,
    label: toneLabel[t],
    swatch: toneColor[t],
    checked: current === t,
    run: () => pick(t),
  }));
}

const KIND_ICON: Record<AnnotationKind, MenuItem["icon"]> = {
  // eslint-disable-next-line local/no-literal-ui-text -- icon identifier
  text: "type",
  note: "note",
  zone: "zone",
  shape: "shape-rect",
};
const KIND_KEYWORDS: Record<AnnotationKind, string> = {
  // eslint-disable-next-line local/no-literal-ui-text -- English search aliases; visible labels are translated separately
  text: "annotation label caption title words free text",
  note: "annotation sticky note comment post-it",
  zone: "annotation region area highlight band lane",
  shape: "annotation outline box",
};

/** Text, Note, Zone, Shape ▸: what "Annotate" offers on the canvas (and the palette as "Annotate › …"). */
export function annotateMenu(add: (kind: AnnotationKind, shape?: AnnotationShape) => void): MenuNode[] {
  return [
    ...(["text", "note", "zone"] as const).map((k): MenuItem => ({
      type: "item",
      id: `annotate:${k}`,
      label: kindLabel[k],
      icon: KIND_ICON[k],
      shortcut: k === "text" ? shortcutKeys("add-text") : undefined,
      keywords: KIND_KEYWORDS[k],
      run: () => add(k),
    })),
    {
      type: "item",
      id: "annotate:shape",
      paletteSearchOnly: true,
      get label() {
        return t("menu.shape");
      },
      icon: "shape-rect",
      get searchable() {
        return t("shape.searchShapes");
      },
      children: [
        ...DEFAULT_ANNOTATION_SHAPES.map((sh): MenuItem => ({
          type: "item",
          id: `annotate:shape:${sh}`,
          label: shapeLabel[sh],
          icon: `shape-${sh}` as MenuItem["icon"],
          keywords: `${KIND_KEYWORDS.shape} ${sh}`,
          run: () => add("shape", sh),
        })),
        { type: "separator" },
        ...shapeMenu("annotate-shape", (s) => ({ run: () => add("shape", s.id) })),
      ],
    },
  ];
}

const openComments = menuProjection((ctx) => {
  const id = ctx.nodeId ?? ctx.edgeId ?? ctx.groupId;
  return (menuDiagram(ctx).comments ?? []).filter((th) => th.target === id && !th.status?.resolved).length;
});

/** Review comments. Where they can't be written (live view, a read-only view) there's nothing here. */
const commentActions: Action[] = [
  {
    id: "item.comment",
    section: "edit",
    order: 110,
    targets: ["node", "edge", "group", "annotation"],
    label: (ctx) => {
      const count = openComments(ctx);
      return count ? t("menu.comments", { count }) : t("menu.comment");
    },
    icon: "comment",
    shortcut: shortcutKeys("add-comment"),
    keywords: "comment review feedback discuss reply thread",
    when: () => commentsPanel.get().write,
    run: (ctx) => commentsPanel.show({ target: (ctx.nodeId ?? ctx.edgeId ?? ctx.groupId)! }),
  },
  {
    id: "canvas.comment",
    section: "insert",
    targets: ["canvas"],
    label: (ctx) => (ctx.surface === "palette" ? t("menu.comment") : t("menu.commentHere")),
    icon: "comment",
    shortcut: shortcutKeys("add-comment"),
    keywords: "comment review feedback discuss thread",
    when: () => commentsPanel.get().write,
    run: (ctx) =>
      ctx.surface === "palette" ? commentsPanel.showFor(ctx.editor.getSelection()) : commentsPanel.show(ctx.point),
  },
  {
    id: "canvas.comments",
    section: "view",
    targets: ["canvas"],
    paletteOnly: true,
    label: () => t("menu.showComments"),
    icon: "comment",
    keywords: "comment review feedback threads list resolved",
    when: () => commentsPanel.get().on,
    run: () => commentsPanel.showList(),
  },
];

export function builtinActions(): Action[] {
  return [
    // ---------------- canvas ----------------
    {
      id: "canvas.add-node",
      section: "insert",
      targets: ["canvas"],
      get label() {
        return t("menu.addNodeHere");
      },
      icon: "plus",
      get searchable() {
        return t("importReport.searchStencils");
      },
      children: (ctx) => stencilMenu("add-node", (s) => ({ run: () => void ctx.editor.addNode(s.id, ctx.point) })),
    },
    {
      id: "canvas.annotate",
      section: "insert",
      targets: ["canvas"],
      get label() {
        return t("menu.annotate");
      },
      icon: "note",
      children: (ctx) =>
        annotateMenu((kind, shape) => {
          const id = ctx.editor.addAnnotation(kind, { at: ctx.point, shape });
          if (id && kind === "shape") ctx.focusPlaced?.(id);
        }),
    },
    ...commentActions,
    {
      id: "canvas.paste",
      paletteLabel: () => t("shortcuts.paste"),
      section: "clipboard",
      targets: ["canvas"],
      get label() {
        return t("menu.pasteHere");
      },
      icon: "paste",
      shortcut: shortcutKeys("paste"),
      enabled: (ctx) => ctx.editor.hasClipboard(),
      run: (ctx) => void ctx.editor.paste(ctx.point),
    },
    {
      id: "canvas.select-all",
      section: "clipboard",
      targets: ["canvas"],
      get label() {
        return t("shortcuts.selectAll");
      },
      icon: "select-all",
      shortcut: shortcutKeys("select-all"),
      run: (ctx) => ctx.editor.selectAll(),
    },
    {
      id: "canvas.auto-layout",
      section: "arrange",
      targets: ["canvas"],
      get label() {
        return t("menu.autoLayout");
      },
      icon: "layout",
      enabled: (ctx) => menuDiagram(ctx).nodes.length > 1,
      run: (ctx) => ctx.editor.autoLayout(),
    },
    {
      // The Checks card (likely design problems, with fixes): here, Ctrl+K, View and the count under the title.
      id: "canvas.check-diagram",
      section: "arrange",
      targets: ["canvas"],
      label: () => t("workbench.checkDiagram"),
      icon: "checklist",
      enabled: (ctx) => !!menuDiagram(ctx)?.nodes.length,
      hint: (ctx) => (menuDiagram(ctx)?.nodes.length ? undefined : t("menu.nothingToCheck")),
      run: () => checksPanel.open(),
    },
    {
      // Its ranking is in the Checks card, under Run simulations. The right-click has Check diagram for it.
      id: "canvas.what-breaks",
      paletteOnly: true,
      section: "arrange",
      targets: ["canvas"],
      label: () => t("whatBreaks.open"),
      icon: "bolt",
      keywords: OUTAGE_WORDS,
      when: checksPanel.isAvailable,
      run: () => checksPanel.ask("all"),
    },
    {
      // The other way in is the Checks card, under What breaks first?. A puzzle has its own question.
      id: "canvas.practise",
      paletteOnly: true,
      section: "arrange",
      targets: ["canvas"],
      label: () => t("menu.practise"),
      icon: "bolt",
      keywords: OUTAGE_WORDS,
      when: () => checksPanel.isAvailable() && !inChallenge(),
      run: requestPractise,
    },
    {
      // Only this one's outage. A menu that has Simulation ▸ is full: there it's one of those.
      id: "item.what-breaks",
      menuGroup: { ...simulationMenu, single: "direct" },
      section: "edit",
      order: 215,
      targets: ["node", "group"],
      label: () => t("menu.whatBreaksDown"),
      icon: "bolt",
      keywords: OUTAGE_WORDS,
      // What sends the traffic, or has none, isn't taken down.
      when: ({ editor, nodeId }) =>
        checksPanel.isAvailable() && (!nodeId || canProbeNode(editor.getNode(nodeId)?.stencil)),
      run: ({ nodeId, groupId }) =>
        checksPanel.ask(groupId ? { kind: "boundary", id: groupId } : { kind: "component", id: nodeId! }),
    },
    // The Checks card's Run simulations, while editing a diagram with saved ones: Run opens the card and plays them
    // there; while they play, Stop takes its place. Two actions, each keeping the intent it was shown with: a menu or
    // the palette left open past the run's end never turns a Stop into a new run (nor a Run into a restart).
    {
      id: "canvas.run-simulations",
      section: "arrange",
      targets: ["canvas"],
      label: () => t("menu.runSimulations"),
      icon: "bolt",
      when: (ctx) => simulationsShown(ctx) && !editingRuns()!.isRunning(),
      run: () => {
        const runs = editingRuns();
        if (!runs || runs.isRunning()) return;
        checksPanel.open();
        runs.start();
      },
    },
    {
      id: "canvas.stop-simulations",
      section: "arrange",
      targets: ["canvas"],
      label: () => t("menu.stopSimulations"),
      icon: "bolt",
      when: (ctx) => simulationsShown(ctx) && editingRuns()!.isRunning(),
      run: () => void editingRuns()?.stop(),
    },
    {
      id: "canvas.fit",
      modes: ["edit", "live"],
      // The canvas controls show it and Shift+1 does it; the right-click has no room to repeat it.
      paletteOnly: true,
      section: "view",
      targets: ["canvas"],
      get label() {
        return t("menu.fitView");
      },
      icon: "fit",
      shortcut: shortcutKeys("fit-view"),
      run: (ctx) => ctx.editor.fitView(),
    },
    {
      id: "canvas.zoom-selection",
      modes: ["edit", "live"],
      // Shift+2 does it; the palette finds it. Menus stay within budget.
      paletteOnly: true,
      section: "view",
      targets: ["canvas"],
      get label() {
        return t("shortcuts.zoomSelection");
      },
      icon: "fit",
      shortcut: shortcutKeys("zoom-selection"),
      enabled: (ctx) => ctx.selection.nodeIds.length + ctx.selection.groupIds.length + ctx.selection.edgeIds.length > 0,
      get hint() {
        return t("menu.selectSomethingFirst");
      },
      run: (ctx) => void ctx.editor.zoomToSelection(),
    },
    // Boundaries as cards (src/canvas/summary). C4 calls it zooming out from containers to systems: found by those words.
    // The View menu offers both where they're of use; the palette's list for browsing is full.
    {
      id: "view.collapse-all",
      modes: ["edit", "live"],
      paletteOnly: true,
      paletteSearchOnly: true,
      section: "view",
      targets: ["canvas"],
      get label() {
        return t("menu.collapseAll");
      },
      icon: "boundary",
      keywords: "c4 system container context level summary boundaries fold group overview",
      when: (ctx) => !!ctx.editor.summary,
      run: (ctx) => ctx.editor.summary?.run("collapse-all"),
    },
    {
      id: "view.expand-all",
      modes: ["edit", "live"],
      paletteOnly: true,
      paletteSearchOnly: true,
      section: "view",
      targets: ["canvas"],
      get label() {
        return t("menu.expandAll");
      },
      icon: "plus",
      keywords: "c4 system container component level boundaries unfold open",
      when: (ctx) => !!ctx.editor.summary?.collapsed.size,
      run: (ctx) => ctx.editor.summary?.run("expand-all"),
    },
    {
      id: "canvas.view-options",
      modes: ["edit", "live"],
      section: "view",
      targets: ["canvas"],
      get label() {
        return t("password.show");
      },
      icon: "grid",
      children: (ctx) => {
        const p = ctx.editor.prefs;
        const toggle = (
          id: string,
          label: string,
          key: keyof typeof p,
          icon: MenuItem["icon"],
          keywords?: string,
        ): MenuItem => ({
          type: "item",
          id: `view:${id}`,
          label,
          icon,
          keywords,
          checked: p[key],
          run: () => ctx.editor.setPref(key, !p[key]),
        });
        return [
          toggle("grid", t("chrome.grid"), "grid", "grid"),
          // Grid and smart guides together: a drag lines up with other nodes, else the 10 px grid.
          toggle("snap", t("chrome.snapping"), "snap", "magnet", "snap to grid smart guides align equal spacing"),
          toggle("minimap", t("chrome.minimap"), "minimap", "minimap"),
          toggle("inspector", t("chrome.inspector"), "inspector", "panel-right"),
          // The capacity heat map: the same app-wide setting as View > Show capacity and C.
          {
            type: "item",
            id: "view:capacity",
            get label() {
              return t("menu.capacity");
            },
            icon: "sliders",
            shortcut: "C",
            keywords: "show capacity heat map bottleneck utilization",
            checked: capacityOverlay.get(),
            run: () => capacityOverlay.toggle(),
          },
          // Config, secret, identity... edges; hidden, nodes show their glyphs as pips instead.
          {
            type: "item",
            id: "view:dependencies",
            get label() {
              return t("menu.dependencies");
            },
            icon: "rel-any",
            keywords: "show hide dependencies relationships config secret identity telemetry deploy layers",
            checked: dependencyVisibility.get(),
            run: () => dependencyVisibility.toggle(),
          },
        ];
      },
    },
    {
      id: "canvas.properties",
      modes: ["edit", "live"],
      section: "view",
      targets: ["canvas"],
      get label() {
        return t("menu.diagramProperties");
      },
      icon: "sliders",
      order: 5,
      run: (ctx) => {
        ctx.editor.clearSelection();
        ctx.editor.openInspector();
      },
    },
    {
      id: "canvas.undo",
      // Undo and Redo are canvas controls and Ctrl+Z / Ctrl+Shift+Z: the right-click doesn't repeat them.
      paletteOnly: true,
      section: "history",
      targets: ["canvas"],
      get label() {
        return t("ai.undo");
      },
      icon: "undo",
      shortcut: shortcutKeys("undo"),
      enabled: (ctx) => ctx.editor.canUndo(),
      run: (ctx) => ctx.editor.undo(),
    },
    {
      id: "canvas.redo",
      paletteOnly: true,
      section: "history",
      targets: ["canvas"],
      get label() {
        return t("shortcuts.redo");
      },
      icon: "redo",
      shortcut: shortcutKeys("redo"),
      enabled: (ctx) => ctx.editor.canRedo(),
      run: (ctx) => ctx.editor.redo(),
    },
    {
      id: "canvas.shortcuts",
      modes: ["edit", "live"],
      // A canvas control and ? open the sheet already.
      paletteOnly: true,
      section: "file",
      targets: ["canvas"],
      get label() {
        return t("shortcuts.title");
      },
      icon: "keyboard",
      shortcut: "?",
      run: (ctx) => ctx.editor.showShortcuts(),
    },

    // ---------------- node ----------------
    {
      id: "node.rename",
      paletteLabel: () => t("chrome.renameNode"),
      modes: ["edit", "live"],
      section: "edit",
      targets: ["node"],
      get label() {
        return t("library.rename");
      },
      icon: "edit",
      shortcut: shortcutKeys("rename"),
      run: (ctx) => ctx.editor.startEditing({ kind: "node", id: ctx.nodeId!, field: "label" }),
    },
    {
      // Rename opens the name with the subtitle one Tab further, so the menu needs no line of its own for it.
      id: "node.edit-sublabel",
      paletteOnly: true,
      section: "edit",
      targets: ["node"],
      get label() {
        return t("menu.editSubtitle");
      },
      icon: "text",
      run: (ctx) => ctx.editor.startEditing({ kind: "node", id: ctx.nodeId!, field: "sublabel" }),
    },
    {
      id: "node.change-stencil",
      section: "edit",
      targets: ["node"],
      get label() {
        return t("menu.changeStencil");
      },
      icon: "shapes",
      get searchable() {
        return t("importReport.searchStencils");
      },
      children: (ctx) => {
        const node = ctx.editor.getNode(ctx.nodeId!);
        const current = node ? getStencil(node.stencil) : undefined;
        return stencilMenu(
          "change-stencil",
          (s) => ({
            checked: s.id === node?.stencil,
            run: () => ctx.editor.updateNode(ctx.nodeId!, { stencil: s.id }),
          }),
          current?.category,
        );
      },
    },
    {
      id: "node.connect",
      section: "edit",
      targets: ["node"],
      get label() {
        return t("menu.connectTo");
      },
      icon: "link",
      get searchable() {
        return t("menu.searchNodes");
      },
      children: (ctx) =>
        menuDiagram(ctx)
          .nodes.filter((n) => n.id !== ctx.nodeId)
          .map((n) => ({
            type: "item" as const,
            id: `connect:${n.id}`,
            documentScoped: true,
            label: n.label || n.id,
            stencil: n.stencil,
            hint: n.sublabel,
            keywords: n.id,
            run: () => void ctx.editor.connect(ctx.nodeId!, n.id),
          })),
    },
    {
      id: "node.properties",
      paletteLabel: (ctx) =>
        ctx.target === "edge"
          ? t("chrome.edgeProperties")
          : ctx.target === "annotation"
            ? t("chrome.annotationProperties")
            : ctx.target === "group"
              ? t("chrome.boundaryProperties")
              : t("chrome.nodeProperties"),
      modes: ["edit", "live"],
      section: "edit",
      targets: ["node", "edge", "group", "annotation"],
      get label() {
        return t("menu.properties");
      },
      icon: "sliders",
      order: 200,
      run: (ctx) => ctx.editor.openInspector(),
    },
    {
      // Request routing: a router's first table (its Default keeps today's connections) and a source's mix. Offered
      // only where they apply, and only until there is one; the inspector edits them after that.
      id: "node.add-routes",
      menuGroup: simulationMenu,
      section: "edit",
      targets: ["node"],
      get label() {
        return t("routing.addRoutes");
      },
      icon: "route",
      order: 210,
      when: (ctx) => {
        const node = ctx.nodeId ? ctx.editor.getNode(ctx.nodeId) : undefined;
        const d = node && menuDiagram(ctx);
        return (
          !!node &&
          revisionAtLeast(d?.planning?.revision, "p3-a1") &&
          node.props?.routeTable === undefined &&
          routeTableCapable(node.stencil, getStencil(node.stencil).simRole)
        );
      },
      run: (ctx) => simulationEdit((m) => m.addRoutes(ctx)),
    },
    {
      id: "node.add-mix",
      menuGroup: { ...simulationMenu, single: "direct" },
      section: "edit",
      targets: ["node"],
      get label() {
        return t("routing.addMix");
      },
      icon: "traffic",
      order: 210,
      when: (ctx) => {
        const node = ctx.nodeId ? ctx.editor.getNode(ctx.nodeId) : undefined;
        const d = node && menuDiagram(ctx);
        return (
          !!node &&
          revisionAtLeast(d?.planning?.revision, "p3-a1") &&
          node.props?.trafficMix === undefined &&
          trafficMixCapable(getStencil(node.stencil).simRole)
        );
      },
      run: (ctx) => {
        // As the inspector's button: the new route's form, its Path focused; nothing changes until Add.
        routingIntent.set(ctx.nodeId!, "new-route");
        ctx.editor.select({ nodeIds: [ctx.nodeId!] });
        ctx.editor.openInspector();
      },
    },
    {
      id: "node.add-cache-rules",
      menuGroup: simulationMenu,
      section: "edit",
      targets: ["node"],
      modes: ["edit"],
      get label() {
        return t("cache.addRules");
      },
      icon: "sliders",
      order: 211,
      when: (ctx) => {
        const n = ctx.nodeId ? ctx.editor.getNode(ctx.nodeId) : undefined;
        return (
          !!n &&
          n.props?.cache === undefined &&
          revisionAtLeast(menuDiagram(ctx).planning?.revision, "p3-w2") &&
          cacheCapable(n.stencil, getStencil(n.stencil).simRole)
        );
      },
      run: (ctx) => simulationEdit((m) => m.addCacheRules(ctx)),
    },
    {
      id: "node.latency-budget",
      menuGroup: { ...simulationMenu, single: "direct" },
      section: "edit",
      targets: ["node"],
      modes: ["edit", "live"],
      label: () => t("latency.budget"),
      icon: "sliders",
      keywords: "budgets p95 p50",
      order: 212,
      when: hasBudget,
      run: (ctx) => simulationEdit((m) => m.setLatencyBudget(ctx.editor, ctx)),
    },
    selectSimilarAction(),
    {
      id: "item.duplicate",
      paletteLabel: (ctx) =>
        ctx.target === "node"
          ? t("chrome.duplicateNode")
          : ctx.target === "group"
            ? t("chrome.duplicateBoundary")
            : ctx.target === "annotation"
              ? t("chrome.duplicateAnnotation")
              : t("shortcuts.duplicate"),
      section: "clipboard",
      targets: ["node", "selection", "group", "annotation"],
      get label() {
        return t("shortcuts.mouse.altDrag.does");
      },
      icon: "duplicate",
      shortcut: shortcutKeys("duplicate"),
      when: (ctx) => nodeCount(ctx) + ctx.selection.groupIds.length > 0,
      run: (ctx) => ctx.editor.duplicate(ctx.selection),
    },
    {
      id: "item.copy",
      menuGroup: {
        ...copyMenu,
        get label() {
          return copyMenu.label;
        },
        single: "direct",
      },
      paletteLabel: (ctx) =>
        ctx.target === "node"
          ? t("chrome.copyNode")
          : ctx.target === "group"
            ? t("chrome.copyBoundary")
            : ctx.target === "annotation"
              ? t("chrome.copyAnnotation")
              : t("chrome.copySelection"),
      section: "clipboard",
      targets: ["node", "selection", "group", "annotation"],
      get label() {
        return t("shortcuts.copy");
      },
      icon: "copy",
      shortcut: shortcutKeys("copy"),
      when: (ctx) => nodeCount(ctx) + ctx.selection.groupIds.length > 0,
      run: (ctx) => ctx.editor.copy(ctx.selection),
    },
    {
      id: "item.cut",
      paletteLabel: (ctx) =>
        ctx.target === "node"
          ? t("chrome.cutNode")
          : ctx.target === "annotation"
            ? t("chrome.cutAnnotation")
            : t("chrome.cutSelection"),
      section: "clipboard",
      targets: ["node", "selection", "annotation"],
      get label() {
        return t("shortcuts.cut");
      },
      icon: "cut",
      shortcut: shortcutKeys("cut"),
      when: (ctx) => nodeCount(ctx) + ctx.selection.groupIds.length > 0,
      run: (ctx) => ctx.editor.cut(ctx.selection),
    },
    {
      // Layering is rare in a diagram that avoids overlaps: offered for selections, not every node.
      id: "node.front",
      section: "arrange",
      targets: ["selection"],
      get label() {
        return t("menu.bringToFront");
      },
      icon: "front",
      when: (ctx) => nodeCount(ctx) > 0,
      run: (ctx) => ctx.editor.bringToFront(ctx.selection.nodeIds),
    },
    {
      id: "node.back",
      section: "arrange",
      targets: ["selection"],
      get label() {
        return t("menu.sendToBack");
      },
      icon: "back",
      when: (ctx) => nodeCount(ctx) > 0,
      run: (ctx) => ctx.editor.sendToBack(ctx.selection.nodeIds),
    },
    {
      id: "item.delete",
      paletteLabel: (ctx) =>
        ctx.target === "group"
          ? t("command.deleteBoundary")
          : ctx.target === "node"
            ? t("chrome.deleteNode")
            : ctx.target === "edge"
              ? t("chrome.deleteEdge")
              : ctx.target === "annotation"
                ? t("chrome.deleteAnnotation")
                : t("chrome.deleteValueItemsOtherValueItems", { count: total(ctx) }),
      section: "danger",
      targets: ["node", "edge", "selection", "annotation"],
      label: (ctx) =>
        ctx.target === "selection"
          ? t("chrome.deleteValueItemsOtherValueItems", { count: total(ctx) })
          : t("chrome.delete"),
      icon: "trash",
      danger: true,
      shortcut: shortcutKeys("delete"),
      run: (ctx) => ctx.editor.deleteElements(ctx.selection),
    },

    // ---------------- edge ----------------
    {
      id: "edge.edit-label",
      modes: ["edit", "live"],
      section: "edit",
      targets: ["edge"],
      get label() {
        return t("menu.editLabel");
      },
      icon: "tag",
      run: (ctx) => ctx.editor.startEditing({ kind: "edge", id: ctx.edgeId! }),
    },
    relationshipAction,
    {
      id: "edge.simulation",
      section: "edge",
      targets: ["edge"],
      modes: ["edit", "live"],
      label: () => t("threads.simulation"),
      when: (ctx) => isFlowEdgeTarget(ctx) && (ctx.mode !== "live" || hasBudget(ctx) || !!waitPolicy(ctx)),
      children: (ctx) => {
        const effective = waitPolicy(ctx);
        const waiting: MenuNode[] = effective
          ? [
              {
                type: "item",
                id: "edge.wait",
                label: effective.policy.blocking ? t("threads.freeAction") : t("threads.holdAction"),
                run: () => effective.set({ wait: effective.policy.blocking ? "non-blocking" : "blocking" }),
              },
            ]
          : [];
        if (effective && revisionAtLeast(menuDiagram(ctx).planning?.revision, "p3-w2")) {
          waiting.push({
            type: "item",
            id: "edge.breaker",
            label: effective.caller.breaker ? t("resilience.removeBreaker") : t("resilience.addBreaker"),
            run: () => effective.set({ breaker: effective.caller.breaker ? null : {} }),
          });
        }
        if (hasBudget(ctx))
          waiting.push({
            type: "item",
            id: "edge.latency-budget",
            label: t("latency.budget"),
            run: () => simulationEdit((m) => m.setLatencyBudget(ctx.editor, ctx)),
          });
        return ctx.mode === "live"
          ? [...waiting, ...cacheOriginMenu(ctx)]
          : [
              ...waiting,
              {
                type: "item",
                id: "edge.toggle-dlq",
                label: t("menu.deadLetterPath"),
                icon: "inbox",
                checked: isDlq(ctx),
                run: () => toggleDlq(ctx),
              },
              {
                type: "item",
                id: "edge.consumer-group",
                label: t("menu.setConsumerGroup"),
                icon: "users",
                run: () => ctx.editor.openInspector("group"),
              },
              ...(canAskCut(ctx) ? [{ type: "item" as const, id: "edge.what-breaks", ...askCut(ctx) }] : []),
            ];
      },
    },
    {
      // Rewire one end from the keyboard (dragging a selected edge's end is the pointer's way): From ▸ and To ▸,
      // each a searchable list of the nodes that end could move to. Keeps the label, relationship and settings.
      id: "edge.reconnect",
      paletteLabel: () => t("chrome.reconnectEdge"),
      section: "edge",
      targets: ["edge"],
      get label() {
        return t("menu.reconnect");
      },
      icon: "link",
      children: (ctx) => {
        const e = ctx.editor.getEdge(ctx.edgeId!);
        const name = (id?: string) =>
          (id && (ctx.editor.getNode(id)?.label || ctx.editor.getAnnotation(id)?.text)) || id;
        return [
          {
            type: "item",
            id: "edge.reconnect:from",
            get label() {
              return t("menu.from");
            },
            hint: name(e?.from),
            get searchable() {
              return t("menu.searchNodes");
            },
            children: reconnectMenu(ctx, "source"),
          },
          {
            type: "item",
            id: "edge.reconnect:to",
            get label() {
              return t("menu.to");
            },
            hint: name(e?.to),
            get searchable() {
              return t("menu.searchNodes");
            },
            children: reconnectMenu(ctx, "target"),
          },
        ];
      },
    },
    {
      // A new node in the middle of the edge (holding a node over it is the pointer's way): A→B becomes A→N→B,
      // both halves keeping the edge's meaning; the new node's name opens, as quick-add's does.
      id: "edge.insert-node",
      section: "edge",
      targets: ["edge"],
      get label() {
        return t("menu.insertNode");
      },
      icon: "plus",
      get searchable() {
        return t("importReport.searchStencils");
      },
      children: (ctx) =>
        stencilMenu("insert-node", (s) => ({
          run: () => ctx.editor.nameNew(() => ctx.editor.insertNode(ctx.edgeId!, s.id), s.label),
        })),
    },
    {
      id: "edge.reverse",
      section: "edge",
      targets: ["edge"],
      get label() {
        return t("menu.reverseDirection");
      },
      icon: "swap",
      run: (ctx) => ctx.editor.reverseEdge(ctx.edgeId!),
    },
    {
      id: "edge.toggle-dlq",
      section: "edge",
      paletteOnly: true,
      targets: ["edge"],
      get label() {
        return t("menu.deadLetterPath");
      },
      icon: "inbox",
      when: isFlowEdgeTarget,
      checked: isDlq,
      run: toggleDlq,
    },
    {
      id: "edge.consumer-group",
      section: "edge",
      paletteOnly: true,
      targets: ["edge"],
      get label() {
        return t("menu.setConsumerGroup");
      },
      icon: "users",
      when: isFlowEdgeTarget,
      run: (ctx) => ctx.editor.openInspector("group"),
    },
    {
      // In the menu it's under Simulation, which has room.
      id: "edge.what-breaks",
      section: "edge",
      paletteOnly: true,
      targets: ["edge"],
      label: () => t("menu.whatBreaksCut"),
      icon: "bolt",
      keywords: OUTAGE_WORDS,
      when: canAskCut,
      run: (ctx) => askCut(ctx).run(),
    },
    {
      // Pinning a side is rare (the router picks them): one row, From side ▸ and To side ▸ under it.
      id: "edge.route",
      hint: (ctx) => (ctx.editor.getEdge(ctx.edgeId!)?.waypoints?.length ? t("route.shaped") : undefined),
      section: "edge",
      targets: ["edge"],
      get label() {
        return t("menu.route");
      },
      icon: "route",
      children: (ctx) => [
        {
          type: "item",
          id: "edge.from-side",
          get label() {
            return t("menu.fromSide");
          },
          icon: "route",
          hint: SIDE_HINT(ctx.editor.getEdge(ctx.edgeId!)?.sourceSide),
          children: sideMenu(ctx, "sourceSide"),
        },
        {
          type: "item",
          id: "edge.to-side",
          get label() {
            return t("menu.toSide");
          },
          icon: "route",
          hint: SIDE_HINT(ctx.editor.getEdge(ctx.edgeId!)?.targetSide),
          children: sideMenu(ctx, "targetSide"),
        },
        ...(ctx.editor.getEdge(ctx.edgeId!)?.waypoints?.length
          ? [
              { type: "separator" as const },
              {
                type: "item" as const,
                id: "edge.reset-route",
                label: t("route.reset"),
                paletteLabel: t("route.resetLine"),
                icon: "route" as const,
                run: () => ctx.editor.updateEdge(ctx.edgeId!, { waypoints: undefined }),
              },
            ]
          : []),
      ],
    },

    // ---------------- selection ----------------
    {
      id: "selection.align",
      section: "arrange",
      targets: ["selection"],
      get label() {
        return t("menu.align");
      },
      icon: "align-left",
      order: 10,
      enabled: (ctx) => arrangeCount(ctx) > 1,
      children: (ctx) =>
        ALIGN.flatMap((a, i): MenuNode[] => [
          ...(i === 3 ? [{ type: "separator" } as const] : []),
          {
            type: "item",
            id: `align:${a.mode}`,
            label: a.label,
            icon: a.icon,
            run: () => ctx.editor.align(ctx.selection, a.mode),
          },
        ]),
    },
    {
      id: "selection.distribute",
      section: "arrange",
      targets: ["selection"],
      get label() {
        return t("menu.distribute");
      },
      icon: "distribute-h",
      order: 20,
      children: (ctx) => [
        {
          type: "item",
          id: "distribute:h",
          get label() {
            return t("menu.horizontally");
          },
          icon: "distribute-h",
          disabled: arrangeCount(ctx) < 3,
          run: () => ctx.editor.distribute(ctx.selection, "h"),
        },
        {
          type: "item",
          id: "distribute:v",
          get label() {
            return t("menu.vertically");
          },
          icon: "distribute-v",
          disabled: arrangeCount(ctx) < 3,
          run: () => ctx.editor.distribute(ctx.selection, "v"),
        },
      ],
    },
    {
      // The layered layout on just the selection (D15): nothing else moves, and it lands clear of the rest.
      id: "selection.tidy",
      section: "arrange",
      targets: ["selection"],
      get label() {
        return t("menu.tidyUp");
      },
      icon: "layout",
      order: 25,
      when: (ctx) => tidyCount(ctx) >= 3,
      run: (ctx) => ctx.editor.tidy(ctx.selection.nodeIds),
    },
    ...boundaryActions(),
    ...selectionActions(),
    {
      id: "selection.group",
      menuGroup: boundaryMenu,
      section: "arrange",
      targets: ["selection", "node"],
      get label() {
        return t("menu.addBoundary");
      },
      icon: "boundary",
      shortcut: shortcutKeys("group"),
      order: 30,
      when: (ctx) => {
        const sel = ctx.selection;
        const nodeCount = sel.nodeIds?.length ?? 0;
        const groupCount = sel.groupIds?.length ?? 0;
        if (nodeCount + groupCount === 0) return false;
        const d = menuDiagram(ctx);
        const selected = new Set(sel.nodeIds);
        const hasNodes = d.nodes.some((n) => selected.has(n.id));
        const hasAnnotations = (d.annotations ?? []).some((a) => selected.has(a.id));
        const hasGroups = groupCount > 0;
        return hasNodes || hasAnnotations || hasGroups;
      },
      children: (ctx) =>
        toneMenu(
          "group-tone",
          undefined,
          (t) => void ctx.editor.groupNodes([...(ctx.selection.nodeIds ?? []), ...(ctx.selection.groupIds ?? [])], t),
        ),
    },

    // ---------------- annotation ----------------
    {
      id: "annotation.edit",
      paletteLabel: (ctx) =>
        ctx.editor.getAnnotation(ctx.nodeId!)?.kind === "zone" ? t("chrome.renameAnnotation") : t("chrome.editText"),
      section: "edit",
      targets: ["annotation"],
      label: (ctx) =>
        ctx.editor.getAnnotation(ctx.nodeId!)?.kind === "zone" ? t("library.rename") : t("chrome.editText"),
      icon: "edit",
      shortcut: shortcutKeys("rename"),
      run: (ctx) => ctx.editor.startEditing({ kind: "annotation", id: ctx.nodeId! }),
    },
    {
      id: "annotation.color",
      section: "edit",
      targets: ["annotation"],
      get label() {
        return t("menu.colour");
      },
      icon: "tone",
      children: (ctx) => {
        const a = ctx.editor.getAnnotation(ctx.nodeId!);
        const current = a ? annotationColor(a) : undefined;
        return ANNOTATION_COLOR_IDS.map((c) => ({
          type: "item" as const,
          id: `annotation-color:${c}`,
          label: colorLabel[c],
          swatch: ANNOTATION_COLORS[c].hex,
          checked: current === c,
          run: () => ctx.editor.updateAnnotation(ctx.nodeId!, { color: c }),
        }));
      },
    },
    {
      id: "annotation.shape",
      paletteSearchOnly: true,
      section: "edit",
      targets: ["annotation"],
      get label() {
        return t("menu.shape");
      },
      icon: "shapes",
      get searchable() {
        return t("shape.searchShapes");
      },
      when: (ctx) => ctx.editor.getAnnotation(ctx.nodeId!)?.kind === "shape",
      children: (ctx) => {
        const current = ctx.editor.getAnnotation(ctx.nodeId!)?.shape ?? "rect";
        return [
          ...DEFAULT_ANNOTATION_SHAPES.map((sh) => ({
            type: "item" as const,
            id: `annotation-shape:quick:${sh}`,
            label: shapeLabel[sh],
            icon: `shape-${sh}` as MenuItem["icon"],
            checked: current === sh,
            run: () => ctx.editor.updateAnnotation(ctx.nodeId!, { shape: sh }),
          })),
          { type: "separator" as const },
          ...shapeMenu("annotation-shape", (s) => ({
            checked: current === s.id,
            run: () => ctx.editor.updateAnnotation(ctx.nodeId!, { shape: s.id }),
          })),
        ];
      },
    },
    {
      id: "annotation.front",
      section: "arrange",
      targets: ["annotation"],
      get label() {
        return t("menu.bringToFront");
      },
      icon: "front",
      when: (ctx) => ctx.editor.getAnnotation(ctx.nodeId!)?.kind !== "zone",
      run: (ctx) => ctx.editor.bringToFront([ctx.nodeId!]),
    },
    {
      id: "annotation.back",
      section: "arrange",
      targets: ["annotation"],
      get label() {
        return t("menu.sendToBack");
      },
      icon: "back",
      when: (ctx) => ctx.editor.getAnnotation(ctx.nodeId!)?.kind !== "zone",
      run: (ctx) => ctx.editor.sendToBack([ctx.nodeId!]),
    },
    {
      id: "annotation.convertToBoundary",
      section: "arrange",
      targets: ["annotation"],
      get label() {
        return t("menu.convertToBoundary");
      },
      icon: "boundary",
      when: (ctx) => ctx.editor.getAnnotation(ctx.nodeId!)?.kind === "zone",
      run: (ctx) => ctx.editor.convertZoneToBoundary(ctx.nodeId!),
    },

    // ---------------- group ----------------
    {
      id: "group.rename",
      paletteLabel: () => t("chrome.renameBoundary"),
      modes: ["edit", "live"],
      section: "edit",
      targets: ["group"],
      get label() {
        return t("library.rename");
      },
      icon: "edit",
      shortcut: shortcutKeys("rename"),
      run: (ctx) => ctx.editor.startEditing({ kind: "group", id: ctx.groupId! }),
    },
    {
      id: "group.collapse",
      modes: ["edit", "live"],
      section: "edit",
      targets: ["group"],
      get label() {
        return t("menu.collapse");
      },
      icon: "boundary",
      keywords: "c4 system container summary fold card",
      when: (ctx) =>
        !ctx.editor.summary?.collapsed.has(ctx.groupId!) && !!ctx.editor.summary?.canCollapse(ctx.groupId!),
      run: (ctx) => ctx.editor.summary?.run("collapse", ctx.groupId!),
    },
    {
      id: "group.expand",
      modes: ["edit", "live"],
      section: "edit",
      targets: ["group"],
      get label() {
        return t("menu.expand");
      },
      icon: "plus",
      keywords: "c4 system container open unfold",
      when: (ctx) => !!ctx.editor.summary?.collapsed.has(ctx.groupId!),
      run: (ctx) => ctx.editor.summary?.run("expand", ctx.groupId!),
    },
    {
      id: "group.tone",
      section: "edit",
      targets: ["group"],
      get label() {
        return t("menu.colour");
      },
      icon: "tone",
      children: (ctx) => {
        const tone = ctx.editor.getGroup(ctx.groupId!)?.tone;
        return toneMenu("tone", isPresetGroupTone(tone) ? tone : undefined, (t) =>
          ctx.editor.updateGroup(ctx.groupId!, { tone: t }),
        );
      },
    },
    {
      id: "group.fit",
      section: "arrange",
      targets: ["group"],
      get label() {
        return t("menu.fitToContents");
      },
      icon: "fit",
      when: (ctx) => !ctx.editor.summary?.collapsed.has(ctx.groupId!),
      run: (ctx) => ctx.editor.fitGroupToContents(ctx.groupId!),
    },
    {
      // Rare, and Properties has it: the menu is full without it.
      id: "group.convertToZone",
      paletteOnly: true,
      section: "arrange",
      targets: ["group"],
      get label() {
        return t("menu.convertToZone");
      },
      icon: "zone",
      run: (ctx) => ctx.editor.convertGroupToZone(ctx.groupId!),
    },
    {
      id: "group.ungroup",
      section: "danger",
      targets: ["group"],
      get label() {
        return t("menu.removeBoundary");
      },
      icon: "ungroup",
      run: (ctx) => ctx.editor.ungroup(ctx.groupId!),
    },
    {
      id: "group.delete",
      section: "danger",
      targets: ["group"],
      get label() {
        return t("menu.deleteBoundaryAndNodes");
      },
      icon: "trash",
      danger: true,
      run: (ctx) => ctx.editor.deleteGroupWithContents(ctx.groupId!),
    },
  ];
}
