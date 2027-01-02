// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { ReactNode } from "react";
import type { DrillWindow } from "../sim/drillReport";
import { DeployReport } from "./deploy/lazy";
import { DrillReport } from "./DrillReport";
import { drillWindowWords } from "./drillWords";
import { drillReportWindows } from "../lab/drillReportFixture";
import { faultDrillFixture } from "../lab/faultDrillFixture";

const render = (node: ReactNode) => {
  const host = document.createElement("div");
  flushSync(() => createRoot(host).render(node));
  return host;
};
const byTestId = (host: HTMLElement, id: string) => host.querySelector(`[data-testid="${id}"]`);

describe("DrillReport", () => {
  it("words each window's loss, callers, latency and recovery", () => {
    const diagram = faultDrillFixture();
    const plain = (words: ReturnType<typeof drillWindowWords>) =>
      Object.fromEntries(Object.entries(words).map(([k, v]) => [k, v?.replace(/[\u2066-\u2069]/g, "")]));
    const [outage, slow, held, spike] = drillReportWindows.map((w) => plain(drillWindowWords(w, diagram)));
    expect(outage.title).toMatch(/^Dependency outage.*2 s, for 10 s$/);
    expect(outage.lost).toBe("184 attempts failed");
    expect(outage.callers).toContain("Callers hit:");
    expect(outage.latency).toMatch(/42 ms before, 1,960 ms during/);
    expect(outage.recovery).toBe("Attempts stopped failing 1.5 s after the restore");
    expect(slow.lost).toBe("No messages lost");
    expect(slow.callers).toBe("No callers hit");
    // Nothing was lost, so there is no moment when that stopped.
    expect(slow.recovery).toBeUndefined();
    const some = plain(drillWindowWords({ ...drillReportWindows[1], lost: 3 }, diagram));
    expect(some.recovery).toBe("Attempts stopped failing at the restore");
    expect(held.title).toMatch(/never restored$/);
    expect(held.recovery).toBe("Not restored before the run ended");
    expect(spike.recovery).toBe("Attempts were still failing when the run ended");
  });

  it("says which callers answered from a fallback, beside what was lost", () => {
    const window = { ...drillReportWindows[0], lost: 0, fallback: [{ node: "worker", requests: 1234 }] };
    const diagram = faultDrillFixture();
    const host = render(<DrillReport windows={[window, drillReportWindows[1]]} diagram={diagram} />);
    const line = byTestId(host, "live-drill-window-0-fallback")?.textContent?.replace(/[\u2066-\u2069]/g, "");
    expect(line).toContain(diagram.nodes.find((n) => n.id === "worker")!.label);
    expect(line).toContain("1,234");
    expect(host.textContent).toContain("No messages lost");
    // Without a fallback there's no line, not a zero.
    expect(byTestId(host, "live-drill-window-1-fallback")).toBeNull();
  });

  it("shows three windows and folds the rest", () => {
    const host = render(<DrillReport windows={drillReportWindows} diagram={faultDrillFixture()} />);
    expect(byTestId(host, "live-drill-report")).toBeTruthy();
    expect(byTestId(host, "live-drill-window-2-recovery")?.textContent).toBe("Not restored before the run ended");
    expect(byTestId(host, "live-drill-window-3")).toBeNull();
    expect(byTestId(host, "live-drill-more")?.textContent).toBe("and 1 more fault window");
  });

  it("renders nothing without windows", () => {
    expect(render(<DrillReport windows={[]} diagram={faultDrillFixture()} />).innerHTML).toBe("");
  });
});

it("keeps a deployment's open comparison when windows made by hand join before it", async () => {
  const diagram = faultDrillFixture();
  const node = diagram.nodes[0].id;
  const deploy: DrillWindow = {
    fault: { kind: "deploy", node, strategy: "rolling" },
    startMs: 4000,
    endMs: 9000,
    lost: 0,
    callers: [],
    deploy: { served: 9, failed: 0, failedAll: 0, outMs: 9000 },
  };
  const before = [0, 1000, 2000].map((startMs): DrillWindow => ({
    fault: { kind: "slow", node, factor: 2 },
    startMs,
    endMs: 500,
    lost: 0,
    callers: [],
  }));
  await DeployReport.preload();
  const host = document.createElement("div");
  const root = createRoot(host);
  const show = (windows: DrillWindow[]) =>
    flushSync(() => root.render(<DrillReport windows={windows} diagram={diagram} />));
  show([deploy]);
  await vi.waitFor(() => expect(byTestId(host, "live-deploy-report-0")).toBeTruthy());
  const report = byTestId(host, "live-deploy-report-0");
  // Three by hand, which would fill the report by themselves.
  show([...before, deploy]);
  expect(byTestId(host, "live-deploy-report-3")).toBe(report);
  expect(byTestId(host, "live-drill-more")).toBeNull();
  root.unmount();
});

it("watches the line about folded windows too, which comes with those made by hand", () => {
  const watched = new Set<Element>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = (el: Element) => watched.add(el);
      disconnect = () => watched.clear();
    },
  );
  try {
    const host = document.createElement("div");
    const root = createRoot(host);
    const show = (windows: DrillWindow[]) =>
      flushSync(() => root.render(<DrillReport windows={windows} diagram={faultDrillFixture()} />));
    show(drillReportWindows.slice(0, 1));
    show(drillReportWindows);
    const more = byTestId(host, "live-drill-more");
    expect(more).toBeTruthy();
    expect(watched.has(more!)).toBe(true);
    flushSync(() => root.unmount());
  } finally {
    vi.unstubAllGlobals();
  }
});
