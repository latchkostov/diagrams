// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EditorApi } from "../../editor/types";
import type { DiagramFile, PlanningModel } from "../../model/types";
import { NodeSimulation } from "./SimulationFields";

let host: HTMLElement, root: Root;
const setNodeProps = vi.fn(),
  updateMeta = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  localStorage.setItem("diagrams.inspector.open.v1", JSON.stringify({ "node-simulation": true }));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  for (const mock of [setNodeProps, updateMeta]) mock.mockClear();
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
});
const find = <T extends HTMLElement>(id: string) => host.querySelector<T>(`[data-testid="${id}"]`);
const merge = { merge: "inspector:node:db:querySlots" };
async function show(
  props: Record<string, unknown>,
  {
    stencil = "postgres",
    revision = "p4-w5",
    others = [],
  }: { stencil?: string; revision?: PlanningModel["revision"]; others?: DiagramFile["nodes"] } = {},
) {
  const diagram: DiagramFile = {
    format: "diagrams/v2",
    planning: { revision },
    title: "x",
    nodes: [{ id: "db", stencil, label: "x", x: 0, y: 0, props }, ...others],
    edges: [],
  };
  const editor = {
    getDiagram: () => diagram,
    getNode: () => diagram.nodes[0],
    setNodeProps,
    updateMeta,
  };
  await act(() =>
    root.render(
      <NodeSimulation
        nodeId="db"
        stencil={stencil}
        editor={editor as unknown as EditorApi}
        meta={{ title: "x", planning: { revision } }}
        props={props}
        routed={false}
        routing={null}
        router={false}
        mixer={false}
      />,
    ),
  );
}
async function type(value: string) {
  const input = find<HTMLInputElement>("inspector-field-querySlots")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const toggle = () => act(() => find("inspector-section-query-limit")!.click());
const summary = () => find("inspector-summary-query-limit")!.textContent;

it("says there is no limit until one is typed, and what the limit comes to", async () => {
  await show({ latencyMs: 40 });
  expect(summary()).toBe("No limit");
  expect(find("inspector-field-querySlots")).toBeNull();
  await toggle();
  expect(find("inspector-query-limit-note")).toBeNull();
  await type("8");
  expect(setNodeProps).toHaveBeenLastCalledWith("db", { querySlots: 8 }, merge);
  await type("20000");
  expect(setNodeProps).toHaveBeenLastCalledWith("db", { querySlots: 10_000 }, merge);
  await type("");
  expect(setNodeProps).toHaveBeenLastCalledWith("db", { querySlots: undefined }, merge);
  await show({ latencyMs: 40, querySlots: 8 });
  expect(find("inspector-query-limit-note")!.textContent).toBe("At 40 ms a query, that's at most about 200/s.");
  await toggle();
  expect(summary()).toBe("At most 8");
  expect(updateMeta).not.toHaveBeenCalled();
});

it("moves an older diagram to the version that plays it, and says what else starts to count", async () => {
  const others = [{ id: "b", stencil: "postgres", label: "Billing", x: 0, y: 0, props: { querySlots: 4 } }];
  await show({ querySlots: 5 }, { revision: "p4-w4", others });
  // Saved, but it doesn't count yet.
  expect(summary()).toBe("No limit");
  await toggle();
  expect(find("inspector-query-limit-dormant")).not.toBeNull();
  expect(find("inspector-query-limit-note")).toBeNull();
  expect(find("inspector-query-limit-others")!.textContent).toContain("Billing");
  await type("8");
  expect(updateMeta).toHaveBeenLastCalledWith({ planning: { revision: "p4-w5" } }, merge);
  expect(setNodeProps).toHaveBeenLastCalledWith("db", { querySlots: 8 }, merge);
  updateMeta.mockClear();
  // Clearing one that never counted changes no version.
  await type("");
  expect(setNodeProps).toHaveBeenLastCalledWith("db", { querySlots: undefined }, merge);
  expect(updateMeta).not.toHaveBeenCalled();
});

it("is only there for databases", async () => {
  for (const stencil of ["redis", "aws.s3", "service.node", "kafka.topic"]) {
    await show({}, { stencil });
    expect(find("inspector-section-query-limit"), stencil).toBeNull();
  }
  await show({}, { revision: "p2" });
  expect(find("inspector-section-query-limit")).toBeNull();
});
