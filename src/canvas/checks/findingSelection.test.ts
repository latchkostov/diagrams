import { onSummary } from "./onSummary";
import { ChecksStore, summarizeResult } from "./useChecks";
import { describe, expect, it, vi } from "vitest";
import { FindingSelection } from "./findingSelection";
import { filteredFindings, findingOrder, findingTag, selectedFinding, firstSentence } from "./findingOrder";
import type { Finding } from "../../checks/types";
import type { DiagramFile } from "../../model/types";
import { toFlow } from "../convert";
import { createProjection } from "../summary/project";

const finding = (id: string, elements: string[], severity: Finding["severity"] = "warning"): Finding => ({
  id,
  elements,
  severity,
  target: elements[0],
  rule: "no-reader",
  title: id,
  message: id,
  rationale: id,
});
it("closes sentences with punctuation used by the shipped locales", () => {
  expect(firstSentence("No reader. Add one.")).toBe("No reader. ");
  expect(firstSentence("没有消费者。添加一个。")).toBe("没有消费者。");
  expect(firstSentence("कोई उपभोक्ता नहीं है। एक जोड़ें।")).toBe("कोई उपभोक्ता नहीं है।");
});
it("shares selection and filtering without turning hover into selection", () => {
  const selection = new FindingSelection();
  const changed = vi.fn();
  const off = selection.subscribe(changed);
  selection.select("first");
  selection.select("first");
  expect(changed).toHaveBeenCalledTimes(1);
  selection.filter("checkout");
  expect(selection.get()).toEqual({ finding: null, element: "checkout" });
  selection.reset();
  expect(selection.get()).toEqual({ finding: null, element: null });
  off();
});
it("keeps full-list numbers through filtering and folds unselected findings into a count", () => {
  const first = finding("unread", ["orders", "checkout"]);
  const others = [
    finding("backoff", ["payments", "checkout"]),
    finding("post", ["payments", "checkout"]),
    finding("storm", ["payments", "checkout"]),
  ];
  const ordered = findingOrder([finding("hint", ["payments"], "suggestion"), first, ...others]);
  const numbers = new Map(ordered.map((f, i) => [f.id, i + 1]));
  expect(findingTag([first, ...others], first.id, numbers)).toEqual({
    selected: { id: "unread", number: 1, title: "unread" },
    count: 3,
  });
  expect(findingTag(others, first.id, numbers)).toEqual({ selected: undefined, count: 3 });
  expect(selectedFinding(ordered, null, "payments")?.id).toBe("backoff");
  expect(numbers.get(selectedFinding(ordered, "post", "payments")!.id)).toBe(3);
});

it("clears an element filter when a fix removes its last finding", () => {
  const store = new ChecksStore();
  store.set({ findings: [finding("first", ["checkout"])], ignored: [], off: [], ran: [] });
  store.selection.filter("checkout");
  store.set({ findings: [], ignored: [], off: [], ran: [] });
  expect(store.selection.get()).toEqual({ finding: null, element: null });
});

/** Orders (Jobs, and a part of its own with Worker) → Mail (Sender, Log), from before boundaries kept their members in one place. */
const shop = (): DiagramFile => ({
  format: "diagrams/v1",
  title: "Shop",
  groups: [
    { id: "orders", label: "Orders", x: 300, y: 0, width: 1700, height: 500 },
    { id: "pay", label: "Payments", group: "orders", x: 1200, y: 80, width: 700, height: 300 },
    { id: "mail", label: "", x: 2300, y: 0, width: 700, height: 500 },
  ],
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 200 },
    { id: "jobs", stencil: "aws.sqs", label: "Jobs", x: 400, y: 200 },
    { id: "worker", stencil: "service.node", label: "Worker", x: 1300, y: 200, group: "pay" },
    { id: "sender", stencil: "service.node", label: "Sender", x: 2400, y: 100, group: "mail" },
    { id: "log", stencil: "service.node", label: "", x: 2400, y: 300, group: "mail" },
  ],
  edges: [
    { id: "w-j", from: "web", to: "jobs" },
    { id: "j-w", from: "jobs", to: "worker" },
    { id: "j-s", from: "jobs", to: "sender" },
    { id: "w-l", from: "worker", to: "log" },
    { id: "w-s", from: "worker", to: "sender", kind: "sync" },
    { id: "s-j", from: "sender", to: "jobs", relation: "depends" },
    { id: "w-dep", from: "worker", to: "log", relation: "depends" },
  ],
});
const summaryOf = (d: DiagramFile, ...ids: string[]) => {
  const { nodes, edges } = toFlow(d);
  return createProjection()(nodes, edges, new Set(ids))!;
};
const LINE = "rolled:group:orders>group:mail:async";
const result = (findings: Finding[]) => ({ findings, ignored: [], off: [], ran: [] });

describe("a filter by a card or a line", () => {
  const start = (id: string, d: DiagramFile, findings: Finding[]) => {
    const store = new ChecksStore();
    store.set(result(findings), d);
    store.selection.filter(id, summaryOf(d, "orders", "mail").insideOf(id));
    const list = () =>
      filteredFindings(store.get().result!.findings, store.selection.get().element, store.inside()).map((f) => f.id);
    return { store, list };
  };
  const [jobs, both, out] = [finding("jobs", ["jobs"]), finding("both", ["web", "worker"]), finding("out", ["web"])];

  it("shows every finding inside, one that comes back or arrives later too", () => {
    const d = shop();
    const { store, list } = start("group:orders", d, [jobs, out]);
    expect(store.inside()?.name).toBe("Orders");
    expect(list()).toEqual(["jobs"]);
    store.set(result([jobs, both, out]), d);
    expect(list()).toEqual(["jobs", "both"]);
    // Even when all that was there is gone at the same time.
    store.set(result([both, out]), d);
    expect(list()).toEqual(["both"]);
    expect(selectedFinding([out, both], null, "group:orders", store.inside())).toBe(both);
    store.set(result([out]), d);
    expect(store.selection.get()).toEqual({ finding: null, element: null });
  });

  it("follows the diagram: a new name, a component added, the boundary gone", () => {
    const d = shop();
    const { store, list } = start("group:orders", d, [jobs]);
    const next: DiagramFile = {
      ...d,
      groups: d.groups!.map((g) => (g.id === "orders" ? { ...g, label: "Order desk" } : g)),
      nodes: [...d.nodes, { id: "cache", stencil: "redis", label: "Cache", x: 700, y: 200, group: "orders" }],
    };
    store.set(result([jobs, finding("cache", ["cache"])]), next);
    expect(store.inside()?.name).toBe("Order desk");
    expect(list()).toEqual(["jobs", "cache"]);
    // Ungrouped: its components and their findings are still there, and the filter has nothing to be about.
    store.set(result([jobs]), { ...next, groups: next.groups!.filter((g) => g.id !== "orders") });
    expect(store.selection.get()).toEqual({ finding: null, element: null });
  });

  it("on a line, follows its connections, whichever boundaries are open by then", () => {
    const d = shop();
    const { store, list } = start(LINE, d, [finding("one", ["j-s"]), finding("other", ["w-s"])]);
    expect(store.inside()?.name).toBe("Orders → Untitled boundary");
    expect(list()).toEqual(["one"]);
    const next = { ...d, edges: [...d.edges, { id: "j-l", from: "jobs", to: "log" }] };
    store.set(result([finding("one", ["j-s"]), finding("new", ["j-l"]), finding("inner", ["j-w"])]), next);
    expect(list()).toEqual(["one", "new"]);
    store.set(result([finding("one", ["j-s"])]), { ...next, groups: next.groups!.filter((g) => g.id !== "mail") });
    expect(store.selection.get().element).toBeNull();
  });

  it("holds exactly what is drawn there, on every card and line", () => {
    const d = shop();
    const ids = [...toFlow(d).nodes, ...d.edges].map((x) => x.id);
    for (const collapsed of [["orders", "mail"], ["orders"], ["pay"], ["pay", "mail"]]) {
      const summary = summaryOf(d, ...collapsed);
      const drawn = [...summary.nodes, ...summary.edges].map((x) => x.id);
      const inside = drawn.flatMap((id) => {
        const within = summary.insideOf(id)?.(d);
        return within ? [[id, ids.filter(within.has)] as const] : [];
      });
      for (const [id, has] of inside) expect(has, id).toEqual(ids.filter((x) => summary.drawnFor(x) === id));
      expect(inside.length).toBeGreaterThan(collapsed.length - 1);
    }
    expect(summaryOf(d, "orders", "mail").insideOf("w-j")).toBeUndefined();
  });
});

describe("while boundaries are collapsed", () => {
  const by = (findings: Finding[]) => summarizeResult(result(findings)).byElement;

  it("counts each finding once on a card and on a line, warnings first, and leaves none out", () => {
    const findings = [
      finding("hint", ["jobs"], "suggestion"),
      finding("jobs", ["jobs", "worker", "j-w"]),
      finding("across", ["worker", "web"]),
      finding("line", ["j-s", "w-l"]),
    ];
    const byDrawn = onSummary(by(findings), summaryOf(shop(), "orders", "mail").drawnFor);
    const ids = Object.fromEntries([...byDrawn].map(([id, list]) => [id, list.map((f) => f.id)]));
    expect(ids).toEqual({
      "group:orders": ["jobs", "across", "hint"],
      web: ["across"],
      [LINE]: ["line"],
    });
    expect(new Set([...byDrawn.values()].flat())).toEqual(new Set(findings));
  });

  it("takes a big card in one go", () => {
    // Copied once per element, 30,000 findings take minutes.
    const findings = Array.from({ length: 30_000 }, (_, i) => finding(`f${i}`, [`n${i}`]));
    expect(onSummary(by(findings), () => "group:orders").get("group:orders")).toHaveLength(30_000);
  });

  it("finds the source of a connection inside a card without reading them all each time", () => {
    const { nodes, edges } = toFlow(shop());
    const inner = edges.find((e) => e.id === "j-w")!;
    let reads = 0;
    const many = Array.from({ length: 500 }, (_, i) => {
      const e = { ...inner };
      return Object.defineProperty(e, "id", { get: () => (reads++, `e${i}`), enumerable: true });
    });
    const summary = createProjection()(nodes, many, new Set(["orders"]))!;
    reads = 0;
    for (let i = 0; i < 500; i++) expect(summary.drawnFor(`e${i}`)).toBe("group:orders");
    expect(reads).toBeLessThanOrEqual(500);
  });
});
