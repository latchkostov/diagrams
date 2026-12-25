import type { NodeChange } from "@xyflow/react";
import type { EditorApi } from "../../editor/types";
import type { DiagramFile } from "../../model/types";
import { notify } from "../../interop/ui/toast";
import { t } from "../../i18n";
import { GROUP_PREFIX, isDiagramNode, isGroupNode, type FlowNode } from "../types";
import type { Summary } from "./project";

// While something is collapsed, positions on screen are computed: a command that puts, moves or connects something
// would write a place nobody saw, or put it in a card that then hides it. This is the one list of those commands. Each
// says why it did nothing, with the way on. Everything else (names, settings, deleting, Undo) works on the document,
// and shows.

/** What a refused command returns. */
const REFUSED = {
  addNode: () => null,
  addNamed: () => null,
  addAnnotation: () => null,
  addStencil: () => null,
  addPiece: () => false,
  nextSpot: () => null,
  createConnected: () => null,
  insertNode: () => null,
  connect: () => null,
  reconnectEdge: () => false,
  insertIntoEdge: () => false,
  duplicate: () => {},
  duplicateInPlace: () => new Map<string, string>(),
  paste: () => Promise.resolve(),
  pastePayload: () => {},
  align: () => {},
  distribute: () => {},
  tidy: () => false,
  autoLayout: () => {},
  moveSelection: () => {},
  nudge: () => {},
  fitGroupToContents: () => {},
  transferBoundary: () => Promise.resolve(false),
  moveIntoBoundary: () => Promise.resolve(false),
  // A boundary around places nobody sees, or one that takes in whatever is really there.
  groupNodes: () => null,
  convertGroupToZone: () => null,
  convertZoneToBoundary: () => null,
} satisfies {
  [K in keyof EditorApi]?: (...args: never[]) => ReturnType<Extract<EditorApi[K], (...args: never[]) => unknown>>;
};

/** Commands that take a patch as their second argument: refused when it has one of PLACES. */
export const PATCHES = [
  "updateNode",
  "updateNodes",
  "updateEdge",
  "updateEdges",
  "updateGroup",
  "updateGroups",
  "updateAnnotation",
  "updateAnnotations",
] as const satisfies (keyof EditorApi)[];
export const PLACES = [
  ...["x", "y", "width", "height", "group"],
  // A connection's: the sides it leaves and arrives on aren't drawn at a card.
  ...["waypoints", "from", "to", "sourceSide", "targetSide"],
] as const;
/** A note grows with its words, and its height is the document's own here: words are never refused. */
const moves = (patch: object) => PLACES.some((key) => key in patch && !(key === "height" && "text" in patch));

export const LOCKED = Object.keys(REFUSED) as (keyof typeof REFUSED)[];

export const sayLocked = (expandAll: () => void) =>
  void notify(t("canvas.expandToMove"), {
    kind: "info",
    action: { label: t("menu.expandAll"), run: expandAll, testId: "toast-expand-all" },
  });

interface LockHost {
  /** What's drawn now. */
  summary(): Summary;
  nodes(): readonly FlowNode[];
  /** Expands whatever hides these (flow ids), and these boundaries. */
  open(ids: readonly string[], groups: readonly string[]): void;
  expandAll(): void;
}

/**
 * React Flow's changes to what's drawn, for the document: a place or a size computed for the summary stays out of it.
 * Whatever replaces a whole node (a note growing with its words) started from the drawn copy.
 */
export function documentChanges(
  changes: NodeChange<FlowNode>[],
  { resized, cards }: Summary,
  nodes: readonly FlowNode[],
): NodeChange<FlowNode>[] {
  return changes.flatMap((c): NodeChange<FlowNode>[] => {
    if (c.type === "position" || (c.type === "dimensions" && resized.has(c.id))) return [];
    if (c.type !== "replace") return [c];
    const own = nodes.find((n) => n.id === c.id);
    if (!own || (isGroupNode(own) && cards.has(own.data.groupId))) return [];
    const { position, width, height, measured } = own;
    return [
      { ...c, item: { ...c.item, position, ...(resized.has(c.id) ? { width, height, measured } : {}) } as FlowNode },
    ];
  });
}

/** Holds the editor's commands to what a summary can show. Returns how to put them back. */
export function lockEditor(editor: EditorApi, host: LockHost): () => void {
  const own: Partial<EditorApi> = { ...editor };
  const refuse = () => sayLocked(host.expandAll);
  const changed: Partial<EditorApi> = {};
  for (const name of LOCKED)
    Object.assign(changed, {
      [name]: () => {
        refuse();
        return REFUSED[name]();
      },
    });
  /** A place typed, dragged or picked, or another boundary to be in: the same as moving. */
  for (const name of PATCHES)
    Object.assign(changed, {
      [name]: (...args: [unknown, object, unknown?]) =>
        moves(args[1]) ? refuse() : (own[name] as (...args: unknown[]) => void)(...args),
    });
  Object.assign(changed, {
    /** Tidies up after an edit nobody asked to move anything: it would measure, and write, places in the summary. */
    keepTextClear: () => null,
    /** What a card holds would spill onto the canvas. */
    ungroup: (id) => (host.summary().cards.has(id) ? refuse() : own.ungroup!(id)),
    /** Everything on screen; what's inside a card goes with its card. */
    selectAll: () => {
      const { nodes, edges } = host.summary();
      const groups = new Set(
        host
          .nodes()
          .filter(isGroupNode)
          .map((n) => n.id),
      );
      own.select!({
        nodeIds: nodes.filter((n) => !groups.has(n.id)).map((n) => n.id),
        groupIds: nodes.filter((n) => groups.has(n.id)).map((n) => n.id.slice(GROUP_PREFIX.length)),
        edgeIds: edges.filter((e) => e.selectable !== false).map((e) => e.id),
      });
    },
    /** A card stands for what's in it, so deleting it deletes that too, and says what went. */
    deleteElements: (sel) => {
      const cards = sel.groupIds?.filter((g) => host.summary().cards.has(g)) ?? [];
      if (!cards.length) return own.deleteElements!(sel);
      const inside = [...host.summary().cardOf].flatMap(([id, card]) => (cards.includes(card) ? [id] : []));
      const nodes = host.nodes();
      const count = nodes.filter((n) => isDiagramNode(n) && inside.includes(n.id)).length;
      const name = nodes.filter(isGroupNode).find((n) => n.data.groupId === cards[0])?.data.label;
      const before = editor.getDocumentVersion();
      own.deleteElements!({
        ...sel,
        nodeIds: [...(sel.nodeIds ?? []), ...inside.filter((id) => !id.startsWith(GROUP_PREFIX))],
        groupIds: [
          ...sel.groupIds!,
          ...inside.flatMap((id) => (id.startsWith(GROUP_PREFIX) ? [id.slice(GROUP_PREFIX.length)] : [])),
        ],
      });
      // Refused (a route table still needs something inside): that has been said already.
      if (editor.getDocumentVersion().revision === before.revision) return;
      notify(
        cards.length === 1
          ? t("canvas.cardDeleted", { name: name || t("chrome.untitledBoundary"), count })
          : t("canvas.cardsDeleted", { cards: cards.length, count }),
        { action: { label: t("ai.undo"), run: () => editor.undo(), undoes: true, testId: "toast-undo-card" } },
      );
    },
    /** An agent's edit, or a command built on one: it works on the document, and what it touched is opened. */
    applyDiagram: (next, opts) => {
      const was = { edges: editor.getDiagram().edges, hiddenBy: host.summary().hiddenBy };
      const diff = own.applyDiagram!(next, opts);
      const things = (at: "nodes" | "groups" | "annotations", ...sets: (typeof diff.added)[]) =>
        sets.flatMap((set) => set[at].map((id) => (at === "groups" ? GROUP_PREFIX + id : id)));
      const ends = (edges: DiagramFile["edges"], ...sets: (typeof diff.added)[]) => {
        const ids = new Set(sets.flatMap((set) => set.edges));
        return edges.flatMap((e) => (ids.has(e.id) ? [e.from, e.to] : []));
      };
      const kept = [diff.added, diff.updated, diff.moved];
      // Deleted, it can't be looked up any more: what hid it opens, if that's still there.
      const gone = [
        ...things("nodes", diff.removed),
        ...things("annotations", diff.removed),
        ...things("groups", diff.removed),
        ...ends(was.edges, diff.removed),
      ].flatMap(was.hiddenBy);
      const left = new Set(next.groups?.map((g) => g.id));
      host.open(
        [
          ...things("nodes", ...kept),
          ...things("annotations", ...kept),
          ...things("groups", ...kept),
          ...ends(next.edges, ...kept),
        ],
        gone.filter((g) => left.has(g)),
      );
      return diff;
    },
  } satisfies Partial<EditorApi>);
  Object.assign(editor, changed);
  return () =>
    void Object.assign(editor, Object.fromEntries(Object.keys(changed).map((k) => [k, own[k as keyof EditorApi]])));
}
