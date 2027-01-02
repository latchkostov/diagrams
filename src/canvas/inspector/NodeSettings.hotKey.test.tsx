// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { EditorApi } from "../../editor/types";
import { NodeSettings } from "./NodeSettings";

vi.mock("../../planning/lazy", () => ({
  NodePlanning: () => null,
  RouteTableFields: () => null,
  TrafficMixFields: () => null,
}));
vi.mock("./simulationLoaders", () => ({ loadNodeSimulation: () => Promise.resolve(() => null) }));

it.each([
  ["kafka.topic", "p4-w4", ""],
  // Without a control for it, a share from a file stays where it can be seen and removed.
  ["aws.sns", "p4-w4", "1"],
  ["kafka.topic", "p4-w2", "1"],
] as const)("%s on %s: a hot key among Custom properties is counted as %j", (stencil, revision, count) =>
  counted(stencil, revision, count, { partitions: 6, hotKeyShare: 0.4 }),
);

it.each([
  ["service.node", "p4-w6", ""],
  // Its switch is there in an older diagram too.
  ["service.node", "p4-w5", ""],
  ["service.node", "p2", "1"],
  ["nginx", "p4-w6", "1"],
] as const)("%s on %s: idempotent among Custom properties is counted as %j", (stencil, revision, count) =>
  counted(stencil, revision, count, { idempotent: true }),
);

async function counted(stencil: string, revision: string, count: string, props: Record<string, unknown>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"),
    root = createRoot(host);
  const nodes = [{ id: "k", stencil, label: "k", x: 0, y: 0, props }];
  const diagram = { format: "diagrams/v2", title: "x", nodes, edges: [], planning: { revision } };
  const editor = { getDiagram: () => diagram, subscribe: () => () => {}, getRevision: () => 0 };
  try {
    await act(async () =>
      root.render(
        <NodeSettings
          nodeId="k"
          stencilId={stencil}
          nodeProps={props}
          editor={editor as unknown as EditorApi}
          revision={0}
          counts={{} as never}
          meta={{ title: "x", planning: { revision } } as never}
          namingActive={false}
        />,
      ),
    );
    const head = host.querySelector('[data-testid="inspector-section-node-properties"]')!;
    expect(head.querySelector(".insp-count")?.textContent ?? "").toBe(count);
  } finally {
    await act(async () => root.unmount());
  }
}
