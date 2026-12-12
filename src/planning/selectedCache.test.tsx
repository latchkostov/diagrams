// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CacheFields } from "./CacheFields";
import { cacheFixture } from "../lab/cacheFixture";
import { configuredPlanning, planningRunStats } from "./cache";
import type { EditorApi } from "../editor/types";
import type { CheckRequest, CheckResponse } from "../checks/worker";
import { analyzePlanningCapacity } from "../sim/capacityPlanning";

it("shows selected-cache Expected above the synchronous ceiling and discards old worker replies, seed 7", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const d = cacheFixture();
  d.nodes[1].props!.cache = {
    rules: [{ id: "pages", match: { types: ["Readers"] }, policy: { ttlMs: 1000, keys: 20, popularity: "even" } }],
  };
  for (let i = 0; i < 300; i++) d.nodes.push({ ...d.nodes[2], id: `unrelated-${i}` });
  const requests: CheckRequest[] = [];
  const workers: FakeWorker[] = [];
  class FakeWorker {
    onmessage?: (event: { data: CheckResponse }) => void;
    terminate = vi.fn();
    constructor() {
      workers.push(this);
    }
    postMessage(request: CheckRequest) {
      requests.push(request);
    }
  }
  vi.stubGlobal("Worker", FakeWorker);
  const version = { identity: {}, revision: 0 };
  const read = vi.fn(() => d);
  const getDiagram = vi.fn(() => d);
  const editor = { getDiagram, getDocumentVersion: () => version } as unknown as EditorApi;
  const host = document.createElement("div"),
    root = createRoot(host);
  const render = () =>
    root.render(
      <CacheFields
        editor={editor}
        nodeId="cache"
        props={d.nodes[1].props!}
        counts={{ nodes: d.nodes.length, edges: d.edges.length }}
        readDiagram={read}
        initiallyOpen={false}
      />,
    );
  const answer = (index: number) => {
    const request = requests[index];
    if (!("diagram" in request) || !request.cacheTarget) throw new Error("Expected cache request");
    const { simulation, status } = request.cacheTarget;
    workers[index].onmessage!({
      data: {
        id: 0,
        cacheExpected: {
          demand: analyzePlanningCapacity(d, simulation, { status }).cacheDemand!.cache,
          origin: "Origin",
        },
      },
    });
  };
  try {
    const analyses = planningRunStats.analyses;
    expect(configuredPlanning(d)).toBeUndefined();
    await act(async () => render());
    expect(requests).toHaveLength(0);
    expect(read).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="cache-rule-pages"]')!.click());
    expect(requests).toHaveLength(1);
    expect(read).toHaveBeenCalledOnce();
    expect(getDiagram).not.toHaveBeenCalled();
    expect(planningRunStats.analyses).toBe(analyses);
    version.revision++;
    await act(async () => render());
    expect(workers[0].terminate).toHaveBeenCalled();
    await act(async () => answer(0));
    const expected = () => host.querySelector('[data-testid="cache-rule-pages-expected"]')!.textContent;
    expect(expected()).toContain("aren't available");
    await act(async () => answer(1));
    expect(expected()).toContain("Expected");
    expect(expected()).toContain("200");
    expect(expected()).toContain("Origin");
    expect(expected()).not.toContain("aren't available");
    for (let i = 0; i < 8; i++) await act(async () => render());
    expect(requests).toHaveLength(2);
    expect(workers[1].terminate).toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="cache-rule-pages"]')!.click());
    expect(requests).toHaveLength(2);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
