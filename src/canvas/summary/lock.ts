import type { EditorApi } from "../../editor/types";
import { notify } from "../../interop/ui/toast";
import { t } from "../../i18n";
import { GROUP_PREFIX, isDiagramNode, isGroupNode, type FlowNode } from "../types";
import type { Summary } from "./project";

// While something is collapsed, positions on screen are computed: a command that puts, moves or connects something
// would write a place nobody saw. This is the one list of those commands. Each says why it did nothing, with the way
// on. Everything else (names, settings, deleting, boundaries, Undo) works on the document, and shows.

/** What a refused command returns. */
const REFUSED = {
  addNode: () => null,
  addNamed: () => null,
  addAnnotation: () => null,
  addStencil: () => null,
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
} satisfies {
  [K in keyof EditorApi]?: (...args: never[]) => ReturnType<Extract<EditorApi[K], (...args: never[]) => unknown>>;
};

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
  /** Expands whatever hides these (the document's ids). */
  open(ids: readonly string[]): void;
  expandAll(): void;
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
  /** A box or a bend typed or dragged: the same as moving. */
  const moves = (patch: object) => ["x", "y", "width", "height", "waypoints"].some((key) => key in patch);
  Object.assign(changed, {
    updateGroup: (id, patch, opts) => (moves(patch) ? refuse() : own.updateGroup!(id, patch, opts)),
    updateAnnotation: (id, patch, opts) => (moves(patch) ? refuse() : own.updateAnnotation!(id, patch, opts)),
    updateEdges: (ids, patch, opts) => (moves(patch) ? refuse() : own.updateEdges!(ids, patch, opts)),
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
      const diff = own.applyDiagram!(next, opts);
      const touched = new Set([...diff.added.ids, ...diff.updated.ids, ...diff.moved.ids]);
      const ends = next.edges.flatMap((e) => (touched.has(e.id) ? [e.from, e.to] : []));
      host.open([...touched, ...ends]);
      return diff;
    },
  } satisfies Partial<EditorApi>);
  Object.assign(editor, changed);
  return () =>
    void Object.assign(editor, Object.fromEntries(Object.keys(changed).map((k) => [k, own[k as keyof EditorApi]])));
}
