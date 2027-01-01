// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { HoverCard } from "./HoverCard";
import type { HoverFact } from "./hoverSummary";

vi.mock("react-dom", async (original) => ({
  ...(await original<typeof import("react-dom")>()),
  createPortal: (node: ReactNode) => node,
}));
vi.mock("@xyflow/react", () => ({ useStore: () => null }));
const interaction = vi.hoisted(() => ({ dispatch: () => undefined }));
vi.mock("../canvas/interaction", () => ({ useInteraction: () => interaction }));

it("an open card takes up the partitions when they are counted, and keeps its other rows in place", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"),
    root = createRoot(host);
  const fact = (key: string, more: Partial<HoverFact> = {}): HoverFact => ({ key, label: key, value: "1", ...more });
  const rows = async (...facts: HoverFact[]) => {
    await act(() =>
      root.render(
        <HoverCard
          kind="node"
          id="orders"
          name="Orders"
          type="Kafka Topic"
          pinned
          presenting={false}
          summary={{ problems: [], vitals: [], facts, sections: [] }}
          healthy="Healthy"
        >
          {() => null}
        </HoverCard>,
      ),
    );
    return [...host.querySelectorAll<HTMLElement>('[data-testid^="hover-attention-"]')].map(
      (row) => row.dataset.testid!.slice("hover-attention-".length) + (row.className ? `.${row.className}` : ""),
    );
  };
  const partition = fact("partition", { wraps: true });
  try {
    expect(await rows(fact("processed"), fact("inFlight"))).toEqual(["processed", "inFlight"]);
    expect(await rows(partition, fact("processed"), fact("inFlight"))).toEqual(["partition.wraps", "processed"]);
    // Something new elsewhere doesn't move them.
    expect(await rows(fact("failed"), partition, fact("processed"))).toEqual(["partition.wraps", "processed"]);
    expect(await rows(fact("processed"), fact("inFlight"))).toEqual(["processed", "inFlight"]);
  } finally {
    await act(() => root.unmount());
  }
});
