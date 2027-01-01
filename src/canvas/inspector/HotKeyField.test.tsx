// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EditorApi } from "../../editor/types";
import type { PlanningModel } from "../../model/types";
import { NodeSimulation } from "./SimulationFields";

let host: HTMLElement, root: Root;
const setNodeProps = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  localStorage.setItem("diagrams.inspector.open.v1", JSON.stringify({ "node-simulation": true }));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  setNodeProps.mockClear();
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
});
const find = <T extends HTMLElement>(id: string) => host.querySelector<T>(`[data-testid="${id}"]`);
async function show(
  props: Record<string, unknown>,
  stencil = "kafka.topic",
  revision: PlanningModel["revision"] = "p4-w4",
) {
  const diagram = {
    format: "diagrams/v2" as const,
    planning: { revision },
    title: "x",
    nodes: [{ id: "k", stencil, label: "x", x: 0, y: 0, props }],
    edges: [],
  };
  const editor = { getDiagram: () => diagram, getNode: () => diagram.nodes[0], setNodeProps };
  await act(() =>
    root.render(
      <NodeSimulation
        nodeId="k"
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
const open = () => act(() => find("inspector-section-hot-key")!.click());
async function type(value: string) {
  const input = find<HTMLInputElement>("inspector-field-hotKeyShare")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return setNodeProps.mock.lastCall;
}

it("is closed and says messages are spread evenly, until a share is typed", async () => {
  await show({ partitions: 6 });
  expect(find("inspector-summary-hot-key")!.textContent).toBe("Spread evenly");
  expect(find("inspector-field-hotKeyShare")).toBeNull();
  await open();
  expect(find("inspector-hot-key-note")).toBeNull();
  const merge = { merge: "inspector:node:k:hotKeyShare" };
  expect(await type("40")).toEqual(["k", { hotKeyShare: 0.4 }, merge]);
  // Less than 5% is no key that stands out; nothing at all is an even spread, and leaves no trace in the file.
  expect(await type("2")).toEqual(["k", { hotKeyShare: 0.05 }, merge]);
  expect(await type("0")).toEqual(["k", { hotKeyShare: undefined }, merge]);
  expect(await type("140")).toEqual(["k", { hotKeyShare: 1 }, merge]);
  expect(await type("")).toEqual(["k", { hotKeyShare: undefined }, merge]);
});

it("says what partition 1 gets: the key's messages and its part of the others", async () => {
  await show({ partitions: 6, hotKeyShare: 0.4 });
  expect(find("inspector-summary-hot-key")!.textContent).toBe("One key gets 40%");
  await open();
  expect(find<HTMLInputElement>("inspector-field-hotKeyShare")!.value).toBe("40");
  const note = () => find("inspector-hot-key-note")!.textContent;
  expect(note()).toBe(
    "With 6 partitions, partition 1 gets about 50% of the messages: all of the key's, and its part of the others. In a real topic it may be another one.",
  );
  await show({ partitions: 12, hotKeyShare: 0.4 });
  expect(note()).toContain("With 12 partitions, partition 1 gets about 45%");
  await show({ partitions: 12, hotKeyShare: 1 });
  expect(note()).toBe("With 12 partitions, partition 1 gets every message. In a real topic it may be another one.");
  await show({ partitions: 1, hotKeyShare: 0.4 });
  expect(note()).toBe("There is one partition, so it gets every message, whatever the key.");
  // A share too small to type is still shown as the file has it.
  await show({ partitions: 6, hotKeyShare: 0.025 });
  expect(find<HTMLInputElement>("inspector-field-hotKeyShare")!.value).toBe("2.5");
});

it("calls them shards on Kinesis", async () => {
  await show({ partitions: 4, hotKeyShare: 0.4 }, "aws.kinesis");
  await open();
  expect(find("inspector-body-hot-key")!.textContent).toContain("go to the same shard.");
  expect(find("inspector-hot-key-note")!.textContent).toContain("With 4 shards, shard 1 gets about 55%");
});

it("is only there for brokers and revisions where it does something", async () => {
  for (const stencil of ["kafka.topic", "azure.event-hubs", "aws.kinesis", "aws.msk", "confluent.cloud"]) {
    await show({}, stencil);
    expect(find("inspector-section-hot-key"), stencil).not.toBeNull();
  }
  for (const stencil of [
    "azure.service-bus.topic",
    "aws.sqs",
    "aws.sns",
    "rabbitmq",
    "service.dotnet",
    "generic.topic",
  ]) {
    await show({ hotKeyShare: 0.4 }, stencil);
    expect(find("inspector-section-hot-key"), stencil).toBeNull();
  }
  await show({ hotKeyShare: 0.4 }, "kafka.topic", "p4-w2");
  expect(find("inspector-section-hot-key")).toBeNull();
});
