import { describe, expect, it } from "vitest";
import { annotationToFlow, edgeToFlow, nodeToFlow } from "../canvas/convert";
import type { DiagramAnnotation, DiagramEdge, DiagramNode } from "../model/types";
import { deselect, patchAnnotation, patchEdge, patchEdgeProps, patchNode, patchNodeProps } from "./elementPatches";

const node = (more: Partial<DiagramNode> = {}) =>
  nodeToFlow({ id: "n", stencil: "service.go", label: "Orders", x: 10, y: 20, ...more });
const edge = (more: Partial<DiagramEdge> = {}) => edgeToFlow({ id: "e", from: "a", to: "b", ...more });
const annotation = (more: Partial<DiagramAnnotation> = {}) =>
  annotationToFlow({ id: "t", kind: "text", text: "Title", x: 0, y: 0, width: 100, height: 20, ...more });

it("deselects only what was selected", () => {
  const items = [{ id: "a", selected: true }, { id: "b" }, { id: "c", selected: false }];
  const next = deselect(items);
  expect(next[0]).toEqual({ id: "a", selected: false });
  expect(next[1]).toBe(items[1]);
  expect(next[2]).toBe(items[2]);
});

describe("patchNode", () => {
  it("keeps the position object until the node really moves", () => {
    const n = node();
    expect(patchNode(n, { label: "New", x: 10 }).position).toBe(n.position);
    expect(patchNode(n, { x: 11 }).position).toEqual({ x: 11, y: 20 });
  });

  it("clears fields given as nothing, and leaves fields that aren't given", () => {
    const n = node({ sublabel: "Go", description: "Text", group: "g", props: { a: 1 } });
    expect(patchNode(n, { sublabel: "", description: "", group: "" }).data).toEqual({
      ...n.data,
      sublabel: undefined,
      description: undefined,
      group: undefined,
    });
    expect(patchNode(n, { props: { a: undefined } }).data.props).toBeUndefined();
  });

  it("merges props and deletes undefined ones", () => {
    const n = node({ props: { a: 1, b: 2 } });
    expect(patchNodeProps(n, { a: undefined, c: 3 }).data.props).toEqual({ b: 2, c: 3 });
    expect(patchNodeProps(n, { a: undefined, b: undefined }).data.props).toBeUndefined();
    expect(n.data.props).toEqual({ a: 1, b: 2 });
  });
});

describe("patchAnnotation", () => {
  it("scales a text's box with its size, unless the box is given or it is another kind", () => {
    const scaled = patchAnnotation(annotation(), { textSize: "xl" });
    expect(scaled.width).toBeGreaterThan(100);
    expect(scaled.height).toBeGreaterThan(20);
    expect(patchAnnotation(annotation(), { textSize: "xl", width: 100 }).width).toBe(100);
    expect(patchAnnotation(annotation({ kind: "note" }), { textSize: "xl" }).width).toBe(100);
  });

  it("gives an outline only to shapes, which alone take edges", () => {
    const shape = annotation({ kind: "shape", shape: "ellipse" });
    expect(patchAnnotation(shape, { color: "red" })).toMatchObject({ connectable: true, data: { shape: "ellipse" } });
    const note = patchAnnotation(shape, { kind: "note" });
    expect(note.connectable).toBe(false);
    expect(note.data.shape).toBeUndefined();
  });
});

describe("patchEdge", () => {
  it("marks a picked relationship explicit, even the one it had", () => {
    const e = edge({ relation: "config", relationOrigin: "inferred" });
    expect(patchEdge(e, { relation: "config" }).data).toMatchObject({ relation: "config", relationOrigin: "explicit" });
    const flow = patchEdge(e, { relation: undefined }).data;
    expect(flow?.relation).toBeUndefined();
    expect(flow?.relationOrigin).toBe("explicit");
    expect(patchEdge(e, { label: "x" }).data?.relationOrigin).toBe("inferred");
    expect(patchEdge(e, { relationOrigin: "explicit" }).data).toMatchObject({
      relation: "config",
      relationOrigin: "explicit",
    });
  });

  it("moves an inferred consumer group with the target, never a chosen one", () => {
    const inferred = edge({ props: { group: "b", groupOrigin: "inferred" } });
    expect(patchEdge(inferred, { to: "c" })).toMatchObject({ target: "c", data: { props: { group: "c" } } });
    expect(patchEdge(inferred, { label: "x" }).data?.props?.group).toBe("b");
    expect(patchEdge(edge({ props: { group: "mine" } }), { to: "c" }).data?.props?.group).toBe("mine");
  });

  it("copies the bends it is given, and drops an empty list", () => {
    const waypoints = [{ x: 1, y: 2 }];
    const next = patchEdge(edge(), { waypoints }).data?.waypoints;
    expect(next).toEqual(waypoints);
    expect(next?.[0]).not.toBe(waypoints[0]);
    expect(patchEdge(edge({ waypoints }), { waypoints: [] }).data?.waypoints).toBeUndefined();
  });

  it("deletes undefined props and leaves no empty record", () => {
    const e = edge({ props: { a: 1, b: 2 } });
    expect(patchEdgeProps(e, { a: undefined }).data?.props).toEqual({ b: 2 });
    expect(patchEdgeProps(e, { a: undefined, b: undefined }).data?.props).toBeUndefined();
  });
});
