// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { ReactNode } from "react";
import { LatencyBudget, type EndedRun } from "./LatencyBudget";
import { latencyBudgetRows } from "./latencyBudgetWords";
import {
  latencyBudgetDiagram,
  latencyBudgetExpectations,
  latencyBudgetNodes,
  latencyBudgetReports,
  latencyBudgetResults,
} from "../lab/latencyBudgetReportFixture";

const render = (node: ReactNode) => {
  const host = document.createElement("div");
  flushSync(() => createRoot(host).render(node));
  return host;
};
const byTestId = (host: HTMLElement, id: string) => host.querySelector(`[data-testid="${id}"]`);
const plain = (text: string | null | undefined) => text?.replace(/[\u2066-\u2069]/g, "");

describe("LatencyBudget", () => {
  it("lists failed budgets first, caps at two rows, and attributes the busiest hop", () => {
    const host = render(
      <LatencyBudget
        expectations={latencyBudgetExpectations}
        results={latencyBudgetResults}
        diagram={latencyBudgetDiagram}
        nodes={latencyBudgetNodes}
      />,
    );
    expect(byTestId(host, "live-latency-budget")).toBeTruthy();
    expect(plain(byTestId(host, "live-latency-budget-0")?.textContent)).toContain(
      "Orders DB p95 510 ms, budget 300 ms · over budget",
    );
    expect(plain(byTestId(host, "live-latency-budget-0-hop")?.textContent)).toBe(
      "Most of it is added at Pricing worker: about 320 of 410 ms on average.",
    );
    expect(plain(byTestId(host, "live-latency-budget-1")?.textContent)).toContain(
      "API Gateway p50 40 ms, budget 80 ms · within budget",
    );
    expect(plain(byTestId(host, "live-latency-budget-1-hop")?.textContent)).toBe(
      "Most of it is added at API Gateway: about 45 of 45 ms on average.",
    );
    expect(byTestId(host, "live-latency-budget-2")).toBeNull();
  });

  it("omits hop attribution for source round-trip budgets and ignores non-budget expectations", () => {
    const rows = latencyBudgetRows(
      [
        { id: "count", label: "All processed", metric: { node: "store", field: "processed" }, op: ">=", value: 10 },
        { id: "gt", label: "Not a ceiling", metric: { node: "store", field: "p95" }, op: ">=", value: 10 },
        { id: "src", label: "Source budget", metric: { node: "client", field: "p95" }, op: "<=", value: 200 },
      ],
      [
        { id: "count", label: "All processed", status: "pass", value: 50 },
        { id: "gt", label: "Not a ceiling", status: "pass", value: 510 },
        { id: "src", label: "Source budget", status: "fail", value: 350 },
      ],
      latencyBudgetDiagram,
      {
        ...latencyBudgetNodes,
        client: {
          ...latencyBudgetNodes.client,
          latency: { samples: 10, p50: 300, p95: 350, p99: 400, waitMs: 500, workMs: 2500, travelMs: 0, byType: {} },
        },
      },
    );
    expect(rows).toHaveLength(1);
    expect(plain(rows[0].summary)).toBe("Checkout p95 350 ms, budget 200 ms · over budget");
    expect(rows[0].hop).toBeUndefined();
  });

  it("says where the time of the calls near the percentile went, with parts that add up", async () => {
    const host = render(
      <LatencyBudget
        expectations={latencyBudgetExpectations}
        results={latencyBudgetResults}
        diagram={latencyBudgetDiagram}
        nodes={latencyBudgetNodes}
        reports={latencyBudgetReports}
      />,
    );
    await vi.waitFor(() => expect(byTestId(host, "live-latency-budget-1-calls")).toBeTruthy());
    expect(byTestId(host, "live-latency-budget-0-hop")).toBeNull();
    expect(plain(byTestId(host, "live-latency-budget-0-calls")?.textContent)).toBe(
      "Most of the time: Waiting for a turn at Pricing worker (263 of 497 ms). " +
        "From 3 messages near p95, which took 480–510 ms.",
    );
    const cells = [...byTestId(host, "live-latency-budget-0-where")!.querySelectorAll("td")];
    const [total, ...parts] = cells.map((cell) => parseInt(plain(cell.textContent)!)).reverse();
    expect(total).toBe(497);
    expect(parts.reduce((sum, n) => sum + n, 0)).toBe(total);
  });

  it("says that it follows the calls, and falls back to the averages when the run can't be played again", async () => {
    // Without workers (this test) the run can't be.
    vi.stubGlobal("Worker", undefined);
    const run = { verificationRevision: 1, busy: false, verificationContext: () => ({}) } as unknown as EndedRun;
    const host = render(
      <LatencyBudget
        expectations={latencyBudgetExpectations}
        results={latencyBudgetResults}
        diagram={latencyBudgetDiagram}
        nodes={latencyBudgetNodes}
        run={run}
      />,
    );
    expect(byTestId(host, "live-latency-budget-0-hop")).toBeNull();
    await vi.waitFor(() => expect(byTestId(host, "live-latency-budget-0-hop")).toBeTruthy());
    expect(byTestId(host, "live-latency-budget-0-not-followed")?.textContent).toBe(
      "Single calls couldn't be followed in this run.",
    );
    vi.unstubAllGlobals();
  });

  it("renders nothing when there are no latency budget expectations", () => {
    const host = render(
      <LatencyBudget
        expectations={[
          { id: "e1", label: "No drops", metric: { node: "store", field: "dropped" }, op: "==", value: 0 },
        ]}
        results={[{ id: "e1", label: "No drops", status: "pass", value: 0 }]}
        diagram={latencyBudgetDiagram}
        nodes={latencyBudgetNodes}
      />,
    );
    expect(host.innerHTML).toBe("");
  });
});
