import { onSummary } from "./onSummary";
import { ChecksStore, summarizeResult } from "./useChecks";
import { describe, expect, it, vi } from "vitest";
import { FindingSelection } from "./findingSelection";
import { filteredFindings, findingOrder, findingTag, selectedFinding, firstSentence } from "./findingOrder";
import type { Finding } from "../../checks/types";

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

it("filters by what a card stands for, and forgets it when nothing in there is left", () => {
  const store = new ChecksStore();
  const [jobs, both, out] = [finding("jobs", ["jobs"]), finding("both", ["web", "worker"]), finding("out", ["web"])];
  const show = (...findings: Finding[]) => store.set({ findings, ignored: [], off: [], ran: [] });
  show(jobs, both, out);
  const inside = { name: "Orders", ids: new Set(["jobs", "worker"]) };
  store.selection.filter("group:orders", inside);
  expect(filteredFindings([jobs, both, out], "group:orders", inside)).toEqual([jobs, both]);
  expect(selectedFinding([out, both, jobs], null, "group:orders", inside)).toBe(both);
  store.selection.select("jobs");
  expect(store.selection.get()).toEqual({ finding: "jobs", element: "group:orders", inside });
  show(both, out);
  expect(store.selection.get().inside).toBe(inside);
  show(out);
  expect(store.selection.get()).toEqual({ finding: null, element: null });
});

describe("while boundaries are collapsed", () => {
  // Orders holds jobs and worker, and two connections share the line to Mail.
  const at: Record<string, string> = { jobs: "group:orders", worker: "group:orders", inner: "group:orders" };
  for (const id of ["a-s", "a-l"]) at[id] = "rolled:orders>mail";
  const drawnFor = (id: string) => at[id] ?? id;
  const by = (findings: Finding[]) => summarizeResult({ findings, ignored: [], off: [], ran: [] }).byElement;

  it("counts each finding once on a card and on a line, warnings first, and leaves none out", () => {
    const findings = [
      finding("hint", ["jobs"], "suggestion"),
      finding("jobs", ["jobs", "worker", "inner"]),
      finding("across", ["worker", "web"]),
      finding("line", ["a-s", "a-l"]),
    ];
    const { byDrawn, inside } = onSummary(by(findings), drawnFor);
    const ids = Object.fromEntries([...byDrawn].map(([id, list]) => [id, list.map((f) => f.id)]));
    expect(ids).toEqual({
      "group:orders": ["jobs", "across", "hint"],
      web: ["across"],
      "rolled:orders>mail": ["line"],
    });
    expect([...inside.get("group:orders")!]).toEqual(["jobs", "worker", "inner"]);
    expect(inside.has("web")).toBe(false);
    expect(new Set([...byDrawn.values()].flat())).toEqual(new Set(findings));
  });
});
