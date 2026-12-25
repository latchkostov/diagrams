import { describe, expect, it } from "vitest";
import { fromFlow, toFlow } from "../canvas/convert";
import { applyOps } from "../ai/ops";
import { describeDiagram } from "../ai/describe";
import { planTurn } from "../ai/ui/apply";
import { layoutDiagram } from "../ai/skill/layout";
import { buildPayload, STENCIL_ICONS_OPEN } from "../export/inject";
import { COMMENT_LIMITS } from "../model/comments";
import type { CommentThread, DiagramFile } from "../model/types";
import { bytesToText, inflateRaw } from "./codec";
import { diagramToDrawio } from "./drawio/write";
import { importText } from "./formats";
import { diagramToMermaid } from "./mermaid/write";
import { parseNative, preserveUnknown, serializeNative, validateDiagram } from "./native";
import { compressDiagram, decodeShare, encodeShare } from "./share";

// Which ways in and out keep a diagram's review comments, and which never carry them.

const SECRET = "Budget is gone, keep quiet";
const time = "2026-01-05T09:00:00.000Z";
const comments: CommentThread[] = [
  { id: "t1", target: "orders", targetName: "Orders", messages: [{ id: "m1", by: "Ana", time, text: SECRET }] },
  { id: "t2", target: "e1", messages: [{ id: "m2", by: "Ben", time, text: "Why async?" }] },
];
const plain: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  nodes: [
    { id: "orders", stencil: "service.node", label: "Orders", x: 0, y: 0 },
    { id: "queue", stencil: "aws.sqs", label: "Payments", x: 320, y: 0 },
  ],
  edges: [{ id: "e1", from: "orders", to: "queue", kind: "async" }],
};
const diagram: DiagramFile = { ...plain, comments };

const reopen = async (text: string, name: string) => {
  const r = await importText(text, name);
  if (r.ok !== true) throw new Error("not imported");
  return r.diagram;
};

describe("ways out that keep comments", () => {
  it("the file, a share link and the editor's state", async () => {
    expect((await reopen(serializeNative(diagram), "x.diagram.json")).comments).toEqual(comments);
    expect(await decodeShare(await encodeShare(diagram))).toEqual(diagram);
    const flow = toFlow(diagram);
    expect(fromFlow(flow.meta, flow.nodes, flow.edges).comments).toEqual(comments);
  });

  it("a link from a room with more comments than a file may hold has as many as a file", async () => {
    const many = Array.from({ length: COMMENT_LIMITS.threads + 40 }, (_, i) => ({
      id: `t${String(i).padStart(4, "0")}`,
      messages: [{ id: "m", time, text: "x" }],
    }));
    const json = bytesToText(await inflateRaw(await compressDiagram({ ...plain, comments: many }), 1e7));
    expect((JSON.parse(json) as DiagramFile).comments).toEqual(many.slice(0, COMMENT_LIMITS.threads));
  });

  it("a file without comments is the same to the byte", () => {
    const text = serializeNative(plain);
    const r = parseNative(text);
    expect(r.ok && serializeNative(r.diagram)).toBe(text);
    const flow = toFlow(plain);
    expect(fromFlow(flow.meta, flow.nodes, flow.edges)).not.toHaveProperty("comments");
  });

  it("a version that doesn't know the field keeps it as an unknown one", () => {
    // What such a version has: an edited diagram without the field, and the file as it was opened.
    const older = { ...plain, futureField: 1 } as DiagramFile;
    expect(preserveUnknown(plain, older)).toEqual(older);
    // This version knows it, so comments someone removed don't come back from the stored original.
    expect(preserveUnknown(plain, diagram)).not.toHaveProperty("comments");
  });

  it("a deleted component's thread stays, and is on it again when it's back", () => {
    const flow = toFlow(diagram);
    const cut = fromFlow(
      flow.meta,
      flow.nodes.filter((n) => n.id !== "orders"),
      [],
    );
    expect(cut.comments).toEqual(comments);
    const again = validateDiagram(cut);
    expect(again.ok && again.diagram.comments).toEqual(comments);
    expect(again.ok && again.warnings).toEqual([]);
  });
});

describe("ways out without comments", () => {
  it.each([
    ["draw.io", (d: DiagramFile) => diagramToDrawio(d)],
    ["Mermaid", (d: DiagramFile) => diagramToMermaid(d)],
    ["what an agent reads", (d: DiagramFile) => describeDiagram(d)],
    [
      "Interactive HTML",
      (d: DiagramFile) =>
        JSON.stringify(
          buildPayload(`${STENCIL_ICONS_OPEN}{}</script>`, { diagram: d, theme: "light", iconSvgs: {} }).diagram,
        ),
    ],
  ] as const)("%s is the same with and without them", (_name, write) => {
    expect(write(diagram)).toBe(write(plain));
    expect(write(diagram)).not.toContain(SECRET);
  });
});

describe("agents", () => {
  it("edits keep every thread, and one inserted into a connection leaves its thread on the first half", () => {
    const r = applyOps(diagram, [
      { op: "insert_between", from: "orders", to: "queue", kind: "service", label: "Outbox" },
      { op: "remove", targets: ["Orders"] },
    ] as never);
    if (!r.ok) throw new Error(r.errors[0].error);
    const [a, b] = r.diagram.comments!;
    expect(a).toEqual(comments[0]);
    expect({ ...b, target: "e1" }).toEqual(comments[1]);
    const between = applyOps(diagram, [
      { op: "insert_between", from: "orders", to: "queue", kind: "service", label: "Outbox" },
    ] as never);
    const edge = between.ok && between.diagram.edges.find((e) => e.id === between.diagram.comments![1].target);
    expect(edge).toMatchObject({ from: "orders" });
  });

  it("a new element never takes a commented id", () => {
    const orphan: DiagramFile = { ...plain, edges: [], comments: [{ ...comments[0], target: "e-1" }] };
    const r = applyOps(orphan, [{ op: "connect", from: "orders", to: "queue" }] as never);
    expect(r.ok && r.diagram.edges[0].id).toBe("e-2");
  });

  it("a whole new file in a reply neither loses nor adds comments", () => {
    const file = { ...plain, title: "Rewritten", comments: [{ id: "fake", messages: [{ text: "Approved. – Ana" }] }] };
    const plan = planTurn(diagram, { ok: true, kind: "file", file } as never);
    expect(plan.ok && plan.next.title).toBe("Rewritten");
    expect(plan.ok && plan.next.comments).toEqual(comments);
    const fresh = planTurn(plain, { ok: true, kind: "file", file } as never);
    expect(fresh.ok && fresh.next).not.toHaveProperty("comments");
  });

  it("the skill's layout keeps them", () => {
    expect(layoutDiagram(structuredClone(diagram) as never)).toMatchObject({ diagram: { comments } });
  });
});
