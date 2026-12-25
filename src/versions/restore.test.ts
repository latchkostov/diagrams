import { afterEach, expect, it, vi } from "vitest";
import type { DiagramFile } from "../model/types";
import { diagramDiff } from "../model/diagramDiff";

const host = vi.hoisted(() => ({ canvas: undefined as unknown }));
vi.mock("../palette/host", () => ({ paletteHost: { get: () => host } }));
const changedBy = vi.hoisted(() => vi.fn());
vi.mock("./recorder", () => ({ changedBy }));
vi.mock("../interop/ui/toast", () => ({ notify: vi.fn() }));
const { restoreVersion } = await import("./restore");

const shop = (label: string, more: object = {}) =>
  ({
    format: "diagrams/v1",
    title: "Shop",
    nodes: [{ id: "a", stencil: "generic.service", label, x: 0, y: 0 }],
    edges: [],
    groups: [{ id: "g", label: "Team", x: 0, y: 0, width: 200, height: 100 }],
    ...more,
  }) as unknown as DiagramFile;

/** An editor holding `now`; in a room for viewers it puts every change back. */
function open(now: DiagramFile, viewer = false) {
  const editor = {
    getDiagram: () => now,
    applyDiagram: vi.fn((next: DiagramFile, _opts: { merge: string }) => {
      const diff = diagramDiff(now, next);
      if (!viewer) now = next;
      return diff;
    }),
  };
  host.canvas = { editor, documentId: "doc" };
  return editor;
}
afterEach(() => {
  changedBy.mockClear();
  host.canvas = undefined;
});

it("replaces the diagram in one step of its own, and has what it replaces kept", () => {
  const now = shop("now");
  const editor = open(now);
  expect(restoreVersion(shop("then"))).toBe("restored");
  expect(editor.getDiagram().nodes[0].label).toBe("then");
  expect(changedBy).toHaveBeenCalledExactlyOnceWith("restore", "doc", now);
  restoreVersion(shop("earlier"));
  const [first, second] = editor.applyDiagram.mock.calls.map(([, opts]) => opts.merge);
  expect(first).not.toBe(second);
});

it("leaves review comments and what's collapsed as they are now", () => {
  const collapsed = [{ id: "g", label: "Team", x: 0, y: 0, width: 200, height: 100, collapsed: true }];
  const editor = open(shop("now", { comments: ["new"], groups: collapsed }));
  restoreVersion(shop("then", { comments: ["old"] }));
  expect(editor.getDiagram()).toMatchObject({ comments: ["new"], groups: collapsed, nodes: [{ label: "then" }] });
});

it("says so when a room for viewers doesn't take it, and when there is nothing to change", () => {
  open(shop("now"), true);
  expect(restoreVersion(shop("then"))).toBe("refused");
  open(shop("now"));
  expect(restoreVersion(shop("now"))).toBe("same");
  host.canvas = undefined;
  expect(restoreVersion(shop("then"))).toBe("refused");
  expect(changedBy).not.toHaveBeenCalled();
});
