// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EditorApi } from "../../editor/types";
import type { DiagramFile, PlanningModel } from "../../model/types";
import { IdempotentField } from "./IdempotentField";

let host: HTMLElement, root: Root;
let edges: DiagramFile["edges"] = [];
const setNodeProps = vi.fn(),
  updateMeta = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  edges = [];
  for (const mock of [setNodeProps, updateMeta]) mock.mockClear();
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
});
const box = () => host.querySelector<HTMLInputElement>('[data-testid="inspector-field-idempotent"]');
const merge = { merge: "inspector:node:pay:idempotent" };
async function show(
  props: Record<string, unknown>,
  {
    stencil = "service.node",
    revision = "p4-w6",
    others = [],
  }: { stencil?: string; revision?: PlanningModel["revision"]; others?: DiagramFile["nodes"] } = {},
) {
  const diagram: DiagramFile = {
    format: "diagrams/v2",
    planning: { revision },
    title: "x",
    nodes: [{ id: "pay", stencil, label: "x", x: 0, y: 0, props }, ...others],
    edges,
  };
  const editor = { getDiagram: () => diagram, setNodeProps, updateMeta } as unknown as EditorApi;
  await act(() => root.render(<IdempotentField editor={editor} diagram={diagram} nodeId="pay" />));
}

it("goes on and off, and says what a real one can't do once it's on", async () => {
  await show({});
  expect(box()!.checked).toBe(false);
  expect(host.textContent).toContain("gives the same answer and does nothing more");
  await act(() => box()!.click());
  expect(setNodeProps).toHaveBeenLastCalledWith("pay", { idempotent: true }, merge);
  await show({ idempotent: true });
  expect(box()!.checked).toBe(true);
  expect(host.textContent).toContain("Real ones forget");
  await act(() => box()!.click());
  expect(setNodeProps).toHaveBeenLastCalledWith("pay", { idempotent: undefined }, merge);
  expect(updateMeta).not.toHaveBeenCalled();
});

it("moves an older diagram to the version that plays it, in the same step", async () => {
  await show({}, { revision: "p4-w5" });
  await act(() => box()!.click());
  expect(updateMeta).toHaveBeenLastCalledWith({ planning: { revision: "p4-w6" } }, merge);
  expect(setNodeProps).toHaveBeenLastCalledWith("pay", { idempotent: true }, merge);
});

it("says before it's switched on that Expected will count more", async () => {
  const note = () => host.querySelector('[data-testid="inspector-idempotent-moves"]');
  const db = { id: "db", stencil: "postgres", label: "DB", x: 0, y: 0, props: { latencyMs: 200 } };
  await show({}, { revision: "p4-w4", others: [db] });
  expect(note()).toBeNull();
  edges = [{ id: "e", from: "pay", to: "db", kind: "sync" }];
  await show({}, { revision: "p4-w4", others: [db] });
  expect(note()!.textContent).toContain("Expected also counts");
  await show({}, { revision: "p4-w5", others: [db] });
  expect(note()).toBeNull();
});

it("isn't offered where the move would change something else, nor to what does no work of its own", async () => {
  const limited = { id: "db", stencil: "postgres", label: "DB", x: 0, y: 0, props: { querySlots: 4 } };
  const other = { id: "other", stencil: "service.node", label: "Other", x: 0, y: 0, props: { idempotent: true } };
  for (const options of [
    { revision: "p2" as const },
    { revision: "p4-w4" as const, others: [limited] },
    { revision: "p4-w5" as const, others: [other] },
    { stencil: "kafka.topic" },
    { stencil: "client.browser" },
    { stencil: "nginx" },
  ]) {
    await show({}, options);
    expect(box(), JSON.stringify(options)).toBeNull();
  }
  await show({}, { revision: "p4-w5", others: [limited] });
  expect(box()).not.toBeNull();
  await show({}, { stencil: "postgres" });
  expect(box()).not.toBeNull();
});
