// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PlanningUpgrade } from "./PlanningUpgrade";
import { cacheFixture } from "../lab/cacheFixture";
import type { EditorApi } from "../editor/types";
import type { DiagramFile } from "../model/types";
import { catalogs } from "virtual:i18n/catalogs";
import { state, t, type Catalog } from "../i18n";
import { notify } from "../interop/ui/toast";
import { LEGACY_LOSSES } from "./migration";
import { PLANNING_REVISIONS, revisionAtLeast } from "../model/revisions";

vi.mock("../interop/ui/toast", () => ({ notify: vi.fn() }));

it("joins upgrade consequences by node id when two CDNs share a name", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const diagram = cacheFixture();
  diagram.planning!.revision = "p3-w2";
  diagram.nodes.push(
    { ...diagram.nodes[1], id: "other-cache", props: {} },
    { ...diagram.nodes[2], id: "other-origin", label: "Unaffected service" },
  );
  diagram.edges.push({ id: "other-fetch", from: "other-cache", to: "other-origin", kind: "sync" });
  const host = document.createElement("div"),
    root = createRoot(host);
  const editor = { getDiagram: () => diagram } as unknown as EditorApi;
  try {
    await act(() => root.render(<PlanningUpgrade editor={editor} planning={diagram.planning} />));
    await act(() => host.querySelector<HTMLElement>('[data-testid="cache-upgrade-preview"]')!.click());
    const preview = host.querySelector('[data-testid="planning-upgrade-preview"]')!;
    // Technical capacity details may name all nodes; the consequence sentence must not.
    expect(preview.firstElementChild!.textContent?.replace(/[\u2068\u2069]/g, "")).toBe(
      "Enable cache rules on Edge cache. Requests answered there will no longer reach Origin.",
    );
  } finally {
    await act(() => root.unmount());
  }
});

it.each(PLANNING_REVISIONS)(
  "keeps %s legacy behavioural losses outside collapsed implementation details",
  async (revision) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const diagram = cacheFixture();
    diagram.planning!.revision = revision;
    const host = document.createElement("div"),
      root = createRoot(host);
    const editor = { getDiagram: () => diagram } as unknown as EditorApi;
    try {
      await act(() => root.render(<PlanningUpgrade editor={editor} planning={diagram.planning} />));
      await act(() => host.querySelector<HTMLElement>('[data-testid="planning-preview"]')!.click());
      const preview = host.querySelector('[data-testid="planning-legacy-preview"]')!;
      const details = host.querySelector<HTMLDetailsElement>('[data-testid="planning-legacy-details"]')!;
      expect(details.open).toBe(false);
      const visible = [...preview.children]
        .filter((el) => el !== details)
        .map((el) => el.textContent)
        .join(" ");
      if (revisionAtLeast(revision, "p3-w1")) expect(visible).toContain(t("threads.exportLoss"));
      if (revisionAtLeast(revision, "p3-w2")) expect(visible).toContain(t("resilience.exportLoss"));
      if (revisionAtLeast(revision, "p3-w3")) expect(visible).toContain(t("cache.exportLoss"));
      expect(details.textContent).toContain("planning.revision");
      expect(visible).not.toContain("planning.revision");
    } finally {
      await act(() => root.unmount());
    }
  },
);

it("says what an older file can't do in the reader's language, and names the fields as they are", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const diagram = cacheFixture();
  diagram.planning!.revision = PLANNING_REVISIONS.at(-1)!;
  const editor = { getDiagram: () => diagram } as unknown as EditorApi;
  const details = async () => {
    const host = document.createElement("div"),
      root = createRoot(host);
    try {
      await act(() => root.render(<PlanningUpgrade editor={editor} planning={diagram.planning} />));
      await act(() => host.querySelector<HTMLElement>('[data-testid="planning-preview"]')!.click());
      return host.querySelector('[data-testid="planning-legacy-details"]')!.textContent;
    } finally {
      await act(() => root.unmount());
    }
  };
  const losses = Object.values(LEGACY_LOSSES);
  const english = await details();
  for (const loss of losses) expect(english).toContain(loss);
  try {
    state.l = "en-XA";
    state.c = (await catalogs["en-XA"]()).default as Catalog;
    const pseudo = await details();
    for (const loss of losses) expect(pseudo).not.toContain(loss);
    for (const words of [t("planning.lostWaits"), t("planning.lostResilience"), t("planning.lostDelivery")])
      expect(pseudo).toContain(words);
    expect(pseudo).toContain("planning.revision");
  } finally {
    state.l = "en";
    state.c = undefined;
  }
});

it("explains consequences, folds capacity machinery, and focuses the new model with a bound Undo toast", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let diagram = cacheFixture();
  diagram.planning!.revision = "p3-w2";
  const host = document.createElement("div"),
    root = createRoot(host);
  document.body.append(host);
  const render = () => root.render(<PlanningUpgrade editor={editor} planning={diagram.planning} />);
  const editor = {
    getDiagram: () => diagram,
    applyDiagram: (next: typeof diagram) => {
      diagram = next;
      render();
    },
    undo: vi.fn(),
  } as unknown as EditorApi;
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  try {
    await act(() => render());
    await act(() => find("cache-upgrade-preview").click());
    expect(find("planning-upgrade-preview").textContent?.replace(/[\u2068\u2069]/g, "")).toContain(
      "Enable cache rules on Edge cache. Requests answered there will no longer reach Origin.",
    );
    expect(find("planning-capacity-changes").textContent).toBe("");
    expect((find("cache-upgrade-details") as HTMLDetailsElement).open).toBe(false);
    expect(find("planning-upgrade").textContent).toBe("Enable caching");
    await act(() => find("planning-upgrade").click());
    expect(diagram.planning?.revision).toBe("p3-w3");
    expect(document.activeElement).toBe(find("planning-model-summary"));
    expect(notify).toHaveBeenCalledWith(
      "Enabled caching",
      expect.objectContaining({ action: expect.objectContaining({ label: t("routing.undo"), undoes: true }) }),
    );
    await act(() => find("planning-preview").click());
    expect(find("planning-legacy-preview").textContent).toContain(
      "In the older file, every request reaches the origin; cache rules won't run.",
    );
    expect(find("planning-legacy-preview").textContent).toContain("Your diagram keeps its current behaviour.");
    expect((find("planning-legacy-details") as HTMLDetailsElement).open).toBe(false);
  } finally {
    await act(() => root.unmount());
    host.remove();
  }
});

it("previews each broker's delivery change before adopting vendor defaults, with a bound Undo toast", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const [title, orders, billing] = ["Brokers", "orders", "billing"];
  let diagram: DiagramFile = {
    format: "diagrams/v2",
    planning: { revision: "p3-w3" },
    title,
    nodes: [
      { id: "k", stencil: "kafka.topic", label: orders, x: 0, y: 0 },
      { id: "g", stencil: "generic.queue", label: billing, x: 0, y: 200 },
    ],
    edges: [],
  };
  const host = document.createElement("div"),
    root = createRoot(host);
  document.body.append(host);
  const render = () => root.render(<PlanningUpgrade editor={editor} planning={diagram.planning} />);
  const editor = {
    getDiagram: () => diagram,
    applyDiagram: (next: DiagramFile) => {
      diagram = next;
      render();
    },
    undo: vi.fn(),
  } as unknown as EditorApi;
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  try {
    await act(() => render());
    await act(() => find("delivery-upgrade-preview")!.click());
    const rows = find("delivery-upgrade-brokers")!.textContent!.replace(/[\u2068\u2069]/g, "");
    // Only the Kafka topic changes; the generic queue keeps the lesson policy.
    expect(rows).toBe(
      t("planning.deliveryUpgradeBroker", {
        name: orders,
        before: t("planning.deliveryRoute", { count: 3 }),
        after: t("planning.deliverySkip", { count: 10 }),
      }),
    );
    await act(() => find("delivery-upgrade")!.click());
    expect(diagram.planning?.revision).toBe("p4-w4");
    expect(find("delivery-upgrade-preview")).toBeNull();
    expect(document.activeElement).toBe(find("planning-model-summary"));
    expect(find("planning-model-summary")!.textContent).toBe(t("broker.deliveryModel"));
    expect(notify).toHaveBeenCalledWith(
      t("planning.deliveryEnabled"),
      expect.objectContaining({ action: expect.objectContaining({ testId: "delivery-upgrade-undo", undoes: true }) }),
    );
  } finally {
    await act(() => root.unmount());
    host.remove();
  }
});

it("offers the delivery upgrade to p4 documents, says who keeps refused messages, and stops at p4-w4", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const [title, orders] = ["Logs", "orders"];
  const diagram = (revision: "p4" | "p4-w2" | "p4-w3" | "p4-w4"): DiagramFile => ({
    format: "diagrams/v2",
    planning: { revision },
    title,
    nodes: [
      { id: "k", stencil: "kafka.topic", label: orders, x: 0, y: 0 },
      { id: "fn", stencil: "aws.lambda", label: "Send receipt", x: 300, y: 0 },
      { id: "svc", stencil: "generic.service", label: "Billing", x: 300, y: 200 },
    ],
    edges: [
      { id: "k-fn", from: "k", to: "fn", kind: "async" },
      { id: "k-svc", from: "k", to: "svc", kind: "async" },
    ],
  });
  const host = document.createElement("div"),
    root = createRoot(host);
  const show = async (d: DiagramFile) => {
    const editor = { getDiagram: () => d } as unknown as EditorApi;
    await act(() => root.render(<PlanningUpgrade editor={editor} planning={d.planning} />));
  };
  try {
    await show(diagram("p4"));
    await act(() => host.querySelector<HTMLElement>('[data-testid="delivery-upgrade-preview"]')!.click());
    expect(host.querySelector('[data-testid="delivery-upgrade-brokers"]')!.textContent).toContain(
      t("planning.deliveryRereads"),
    );
    await show(diagram("p4-w2"));
    const rows = [...host.querySelectorAll('[data-testid="delivery-upgrade-brokers"] li')];
    expect(rows.map((row) => row.getAttribute("data-testid"))).toEqual([null, "delivery-upgrade-refused-fn"]);
    expect(rows[0].textContent).toContain(t("planning.deliverySkip", { count: 10 }));
    expect(rows[1].textContent).toContain("Send receipt");
    // Nothing here would change: SQS already keeps its vendor's rules. A log that a function reads changes that.
    const queue = diagram("p4-w3");
    queue.nodes[0].stencil = "aws.sqs";
    await show(queue);
    expect(host.querySelector('[data-testid="delivery-upgrade-preview"]')).toBeNull();
    queue.nodes.push({ id: "log", stencil: "aws.kinesis", label: "Clicks", x: 0, y: 300 });
    queue.edges.push({ id: "log-fn", from: "log", to: "fn", kind: "async" });
    await show(queue);
    expect(host.querySelector('[data-testid="delivery-upgrade-brokers"]')!.textContent).toContain("Clicks");
    await show(diagram("p4-w4"));
    expect(host.querySelector('[data-testid="delivery-upgrade-preview"]')).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});
