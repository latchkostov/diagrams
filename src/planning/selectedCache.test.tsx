// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CacheFields } from "./CacheFields";
import { cacheFixture } from "../lab/cacheFixture";
import { configuredPlanning, planningRunStats } from "./cache";
import type { EditorApi } from "../editor/types";
import type { CheckRequest, CheckResponse } from "../checks/worker";
import type { CacheTable } from "../model/caching";
import { analyzePlanningCapacity } from "../sim/capacityPlanning";
import { LiveController } from "../live/controller";
import type { LiveUi } from "../live/context";
import { planningHost } from "../live/planningHost";
import { setLocale } from "../i18n/load";
import { catalogs } from "virtual:i18n/catalogs";
import type { Catalog } from "../i18n";
import { toFlow } from "../canvas/convert";
import "../sim/cache/cacheRuntime";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function harness(initiallyOpen = true) {
  const d = cacheFixture();
  d.nodes[1].props!.cache = {
    rules: [{ id: "pages", match: { types: ["Readers"] }, policy: { ttlMs: 1000, keys: 20, popularity: "even" } }],
  };
  for (let i = 0; i < 300; i++) d.nodes.push({ ...d.nodes[2], id: `unrelated-${i}` });
  const requests: CheckRequest[] = [];
  const workers: FakeWorker[] = [];
  class FakeWorker {
    onmessage?: (event: { data: CheckResponse }) => void;
    onerror?: () => void;
    terminate = vi.fn();
    constructor() {
      workers.push(this);
    }
    postMessage(request: CheckRequest) {
      requests.push(structuredClone(request));
    }
  }
  vi.stubGlobal("Worker", FakeWorker);
  const version = { identity: {}, revision: 0 };
  const source = toFlow(d);
  const read = Object.assign(
    vi.fn(() => structuredClone(d)),
    { inputs: () => source },
  );
  const getDiagram = vi.fn(() => structuredClone(d));
  const editor = {
    getDiagram,
    getDocumentVersion: () => version,
    setNodeProps: (_id: string, props: Record<string, unknown>) => {
      d.nodes[1].props = { ...d.nodes[1].props, ...props };
      source.nodes = source.nodes.map((n) =>
        n.id === "cache" && n.type === "diagram" ? { ...n, data: { ...n.data, props: d.nodes[1].props } } : n,
      );
      version.revision++;
    },
  } as unknown as EditorApi;
  const host = document.createElement("div"),
    root = createRoot(host);
  document.body.append(host);
  const render = () =>
    act(() =>
      root.render(
        <CacheFields
          editor={editor}
          nodeId="cache"
          props={d.nodes[1].props!}
          counts={{ nodes: d.nodes.length, edges: d.edges.length }}
          readDiagram={read}
          initiallyOpen={initiallyOpen}
        />,
      ),
    );
  const flush = () => act(() => vi.runAllTimersAsync());
  const answer = (index = requests.length - 1) =>
    act(() => {
      const request = requests[index];
      if (!("diagram" in request) || !request.cacheTarget) throw new Error("Expected cache request");
      const { simulation, status } = request.cacheTarget;
      const demand = analyzePlanningCapacity(request.diagram, simulation, { status }).cacheDemand?.cache;
      workers[index].onmessage!({ data: { id: 0, cacheExpected: demand && { demand, origin: "Origin" } } });
    });
  const element = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>(`[data-testid="${id}"]`)!;
  const expected = () => element("cache-rule-pages-expected");
  const edit = async (change: (table: CacheTable) => void) => {
    const table = structuredClone(d.nodes[1].props!.cache as CacheTable);
    change(table);
    editor.setNodeProps("cache", { cache: table });
    await render();
  };
  return {
    d,
    version,
    read,
    getDiagram,
    host,
    render,
    flush,
    requests,
    workers,
    answer,
    element,
    expected,
    edit,
    dispose: async () => {
      await act(() => root.unmount());
      host.remove();
    },
  };
}

it("shows selected-cache Expected above the synchronous ceiling and discards old worker replies, seed 7", async () => {
  const h = harness(false);
  try {
    const analyses = planningRunStats.analyses;
    expect(configuredPlanning(h.d)).toBeUndefined();
    await h.render();
    await h.flush();
    expect(h.requests).toHaveLength(0);
    expect(h.read).not.toHaveBeenCalled();
    await act(() => h.element("cache-rule-pages").click());
    expect(h.expected().textContent).toBe("Calculating Expected…");
    expect(h.expected().getAttribute("aria-busy")).toBe("true");
    await h.flush();
    expect(h.requests).toHaveLength(1);
    expect(h.read).toHaveBeenCalledOnce();
    expect(h.getDiagram).not.toHaveBeenCalled();
    expect(planningRunStats.analyses).toBe(analyses);
    await h.edit((table) => {
      table.rules[0].policy.ttlMs = 2000;
    });
    expect(h.workers[0].terminate).toHaveBeenCalled();
    await h.answer(0);
    expect(h.expected().textContent).toBe("Calculating Expected…");
    await h.flush();
    await h.answer(1);
    expect(h.expected().textContent).toContain("Expected:");
    expect(h.expected().textContent).toContain("200");
    expect(h.expected().textContent).toContain("Origin");
    expect(h.expected().getAttribute("role")).toBe("status");
    expect(h.expected().getAttribute("aria-live")).toBe("polite");
    expect(h.expected().getAttribute("aria-atomic")).toBe("true");
    expect(h.expected().getAttribute("aria-busy")).toBe("false");
    for (let i = 0; i < 8; i++) await h.render();
    await h.flush();
    expect(h.requests).toHaveLength(2);
    await act(() => h.element("cache-rule-pages").click());
    await h.flush();
    expect(h.requests).toHaveLength(2);
  } finally {
    await h.dispose();
  }
});

it("takes zero snapshots/posts/worker starts for ten name characters and one for ten quick TTL edits", async () => {
  const h = harness();
  try {
    await h.render();
    await h.flush();
    await h.answer();
    const name = h.element<HTMLInputElement>("cache-rule-pages-label");
    name.focus();
    const before = h.expected().textContent;
    const changes: string[] = [];
    const observer = new MutationObserver(() => changes.push(h.expected().textContent ?? ""));
    observer.observe(h.expected(), { childList: true, characterData: true, subtree: true, attributes: true });
    h.read.mockClear();
    h.requests.length = 0;
    h.workers.length = 0;
    for (const character of "abcdefghij") {
      await act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, name.value + character);
        name.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await h.render();
      await h.flush();
    }
    expect((h.d.nodes[1].props!.cache as CacheTable).rules[0].label).toBe("abcdefghij");
    const names = [h.read.mock.calls.length, h.requests.length, h.workers.length];
    const afterNames = h.expected().textContent;
    observer.disconnect();
    h.read.mockClear();
    h.requests.length = 0;
    h.workers.length = 0;
    for (let i = 0; i < 10; i++)
      await h.edit((table) => {
        table.rules[0].policy.ttlMs = 2000 + i * 100;
      });
    // Even the snapshot must wait until the burst has coalesced.
    const beforeFlush = [h.read.mock.calls.length, h.requests.length, h.workers.length];
    await h.flush();
    const ttls = [h.read.mock.calls.length, h.requests.length, h.workers.length];
    expect({ names, beforeFlush, ttls }).toEqual({ names: [0, 0, 0], beforeFlush: [0, 0, 0], ttls: [1, 1, 1] });
    expect(afterNames).toBe(before);
    expect(changes).toEqual([]);
    await h.answer();
    expect(document.activeElement).toBe(name);
  } finally {
    await h.dispose();
  }
});

it.each(["offered traffic", "origin latency", "origin status"])(
  "refreshes selected-cache Expected after Live changes without a document edit: %s",
  async (input) => {
    const h = harness();
    const controller = new LiveController(h.d);
    const unpublish = planningHost.publish({ controller, slowmo: { active: false } } as LiveUi);
    try {
      await h.render();
      await h.flush();
      await h.answer();
      const before = h.expected().textContent;
      const version = { ...h.version };
      await act(() => {
        if (input === "offered traffic")
          controller.setInputs({ ...controller.getState().inputs, rates: { source: 400 } });
        else if (input === "origin latency") controller.setNodeProps("origin", { latencyMs: 500 });
        else controller.setNodeStatus("origin", "down");
      });
      expect(h.version).toEqual(version);
      expect(h.expected().textContent).toBe("Calculating Expected…");
      await h.flush();
      expect(h.requests).toHaveLength(2);
      await h.answer();
      // Origin status can leave the engine's configured hit estimate unchanged; it still must be re-analysed.
      if (input !== "origin status") expect(h.expected().textContent).not.toBe(before);
      expect(h.expected().textContent).toContain(input === "offered traffic" ? "400" : "Expected:");
      const request = h.requests[1];
      if (!("diagram" in request)) throw new Error("Expected cache request");
      if (input === "origin latency") expect(request.cacheTarget?.simulation.setup?.props?.origin.latencyMs).toBe(500);
      if (input === "origin status") expect(request.cacheTarget?.status.origin).toBe("down");
    } finally {
      await h.dispose();
      unpublish();
      controller.dispose();
    }
  },
);

it("shows pending in Arabic and isolates the finished dynamic values without moving focus", async () => {
  setLocale("ar", (await catalogs.ar()).default as Catalog);
  const h = harness();
  try {
    await h.render();
    expect(h.expected().textContent).toBe("جارٍ حساب النتيجة المتوقعة…");
    const name = h.element("cache-rule-pages-label");
    name.focus();
    await h.flush();
    await h.answer();
    expect(h.expected().textContent).toContain("المتوقع:");
    expect(h.expected().textContent).toContain("\u2068Origin\u2069");
    expect(document.activeElement).toBe(name);
  } finally {
    await h.dispose();
    await setLocale("en");
  }
});

it("finishes pending when the worker reports unavailable or fails", async () => {
  const h = harness();
  try {
    await h.render();
    await h.flush();
    await act(() => h.workers[0].onmessage!({ data: { id: 0, cacheExpected: undefined } }));
    expect(h.expected().textContent).toContain("aren't available");
    expect(h.expected().getAttribute("aria-busy")).toBe("false");
    await h.edit((table) => {
      table.rules[0].policy.ttlMs = 2000;
    });
    await h.flush();
    await act(() => h.workers[1].onerror!());
    expect(h.expected().textContent).toContain("aren't available");
    expect(h.expected().getAttribute("aria-busy")).toBe("false");
  } finally {
    await h.dispose();
  }
});
