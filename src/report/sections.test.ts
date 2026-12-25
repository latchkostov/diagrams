import { describe, expect, it } from "vitest";
import longPolling from "../examples/long-polling-cost.json";
import optionalReviews from "../examples/optional-reviews.json";
import outbox from "../examples/outbox-saga-checkout.json";
import serverless from "../examples/aws-serverless-orders.json";
import { outageRecovery, outageShareShort, outageWords } from "../checks/outageWords";
import { harmful } from "../checks/outagePlan";
import { formatMoney } from "../cost/format";
import { formatRate } from "../live/format";
import { formatUtilization } from "../live/capacityModel";
import { rankedNodes } from "../live/capacityView";
import type { DiagramFile, DiagramNode, Simulation } from "../model/types";
import { ALL, outagesOf, shop, source } from "../test/reportSource";
import type { OptionalSection } from "./document";
import { toHtml } from "./html";
import { toMarkdown } from "./markdown";
import { buildReport, CAPS, type ReportSource } from "./sections";

const only = (...ids: OptionalSection[]) => ({ include: new Set(ids) });
const plainText = (s: string) => s.replace(/[\u2066-\u2069]/g, "").replace(/\\([<>])/g, "$1");
/** One section as Markdown. */
function section(s: ReportSource, title: string): string {
  const text = toMarkdown(buildReport(s));
  const part = text.split(/^## /m).find((x) => x.startsWith(`${title}\n`));
  if (!part) throw new Error(`No section ${title}`);
  return plainText(part.slice(title.length).trim());
}
const rowsOf = (text: string) =>
  text
    .split("\n")
    .filter((l) => l.startsWith("| ") && !l.startsWith("| ---"))
    .map((l) =>
      l
        .slice(2, -2)
        .split(" | ")
        .map((c) => c.trim()),
    );
const example = (d: unknown) => d as DiagramFile;

describe("says what the panels say", () => {
  it("capacity: the same headline, order and numbers as Show capacity", () => {
    const d = example(serverless);
    const s = source(d, only("capacity"));
    const view = s.capacity();
    const text = section(s, "Capacity");
    expect(text).toContain(`**${plainText(view.headline)}**`);
    expect(text).toContain(plainText(view.detail));
    const ranked = rankedNodes(d, view.nodes);
    expect(ranked.length).toBeGreaterThan(3);
    expect(rowsOf(text).slice(1)).toEqual(
      ranked.map((n) =>
        [n.label, formatRate(n.offered), formatRate(n.capacity), formatUtilization(n.utilization)].map(plainText),
      ),
    );
  });

  it("capacity: an overloaded component stands out, with the panel's own suggestion", () => {
    const d = shop();
    d.nodes[0].props = { ratePerSec: 100 };
    const s = source(d, only("capacity"));
    const text = section(s, "Capacity");
    expect(text).toMatch(/\| Orders API \| 100\/s \| 40\/s \| \*\*250%\*\* \|/);
    expect(text).toContain(`Suggested change: ${s.capacity().fix!.label.replace("…", "")}`);
    expect(text).toContain("### More traffic");
  });

  it("capacity and cost: with the traffic of the simulation that's chosen", () => {
    const d = example(longPolling);
    const own = section(source(d, only("capacity")), "Capacity");
    const long = section(source(d, { ...only("capacity"), traffic: d.simulations![1].id }), "Capacity");
    expect(own).toContain("With the traffic set on the diagram.");
    expect(long).toContain(`With the traffic of the simulation “${d.simulations![1].title}”.`);
    expect(rowsOf(own)[1][1]).toBe("400/s");
    expect(rowsOf(long)[1][1]).toBe("40/s");
  });

  it("expectations: each with its target, what it measured, and the summary's own counts", () => {
    const s = source(example(optionalReviews), only("simulations"));
    const evidence = s.evidence && "ok" in s.evidence ? s.evidence.ok : undefined;
    const text = section(s, "Saved simulations");
    const results = rowsOf(text).map((r) => r[3]);
    const sums = evidence!.expectationSummaries!;
    expect(results.filter((r) => r === "Passed")).toHaveLength(sums.reduce((n, x) => n + x.passed, 0));
    expect(results.filter((r) => r === "**Failed**")).toHaveLength(sums.reduce((n, x) => n + x.failed, 0));
    expect(text).toMatch(
      /\| Every visitor gets a page \| Visitors · dropped ≤ 0 · always \| 1 at 5\.5 sec \| \*\*Failed\*\* \|/,
    );
    expect(text).toContain("Seed 11");
    expect(toMarkdown(buildReport(s))).toContain("**Expectations**: 5 passed · 2 failed");
  });

  it("what breaks first: the ranking's words and shares", () => {
    const d = shop();
    const found = outagesOf(d);
    if (found.status !== "done") throw new Error("nothing was tried");
    const s = source(d, { ...only("outages"), outages: { ok: found } });
    const rows = rowsOf(section(s, "What breaks first")).slice(1);
    const name = (id: string) => d.nodes.find((n) => n.id === id)!.label;
    const worst = found.outcomes.filter(harmful);
    expect(rows).toHaveLength(worst.length);
    for (const o of worst) {
      const row = rows.find((r) => r[0].endsWith(name(o.node)))!;
      expect(row[1]).toBe(plainText(outageShareShort(o)));
      expect(row[2].split("<br>")).toEqual(
        [
          ...outageWords(o, name)
            .filter((w) => w.key !== "missing")
            .map((w) => w.text),
          outageRecovery(o, found.plan),
        ].map(plainText),
      );
    }
  });

  it("checks: warnings before suggestions, and what's ignored apart, with its reason", () => {
    const d = example(serverless);
    const text = section(source(d, only("checks")), "Checks");
    const [found, accepted] = text.split("### Accepted");
    for (const { reason } of d.checks!.ignore!) {
      expect(accepted).toContain(reason);
      expect(found).not.toContain(reason);
    }
  });

  it("monthly use: the same total, and no price column until someone typed one", () => {
    const s = source(example(longPolling), only("cost"));
    const { total, currency } = s.cost();
    const text = section(s, "Monthly use");
    expect(text.replace("\\$", "$")).toContain(`**About ${plainText(formatMoney(total!, currency!))} a month**`);
    expect(rowsOf(text)[0]).toHaveLength(5);
    const bare = section(source(example(outbox), only("cost")), "Monthly use");
    expect(rowsOf(bare)[0]).toHaveLength(3);
    expect(bare).not.toContain("$");
  });
});

describe("stays honest", () => {
  it("says up front and at the end that nothing was measured, whatever is left out", () => {
    for (const include of [new Set(ALL), new Set<OptionalSection>()]) {
      const text = toMarkdown(buildReport(source(shop(), { include })));
      expect(text).toContain("Nothing was measured on the real system.");
      expect(text).toContain("## What these numbers rest on");
      expect(text).toContain("Made with Live Diagrams, build abc1234.");
    }
  });

  it("marks a setting nobody typed", () => {
    const d = shop();
    d.nodes[1].props = { concurrency: 2 };
    const text = toMarkdown(buildReport(source(d, only("components"))));
    expect(text).toMatch(
      /\| Orders API \| [^|]* \| Replicas 1 \(default\) · Concurrency 2 · Latency [^|]* \(default\) \|/,
    );
    expect(text).toMatch(/2 settings aren't set on the diagram/);
  });

  it("decides nothing for a run that was cut short", () => {
    const endless: Simulation = {
      id: "long",
      title: "All night",
      durationMs: 200_000,
      traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 5, durationMs: 200_000 } }],
      expectations: [
        {
          id: "x",
          label: "Few in flight",
          metric: { node: "api", field: "inFlight" },
          op: "<",
          value: 9,
          when: "always",
        },
      ],
    };
    const text = section(source(shop({ simulations: [endless] }), only("simulations")), "Saved simulations");
    expect(text).toContain("Stopped after a minute");
    expect(text).toMatch(/\| Few in flight \| [^|]* \| – \| Not decided \|/);
  });

  it("says who may see a private diagram's report", () => {
    expect(toMarkdown(buildReport(source(shop({ private: true }), only())))).toContain("This diagram is private.");
    expect(toMarkdown(buildReport(source(shop(), only())))).not.toContain("private");
  });

  it("says what couldn't be worked out, in its own section", () => {
    const s = source(shop(), {
      ...only("outages", "picture"),
      outages: { failed: "it took too long." },
      picture: { failed: "Too big" },
    });
    expect(section(s, "What breaks first")).toBe("This couldn't be worked out: it took too long.");
    expect(toHtml(buildReport(s))).toContain("Too big");
  });
});

describe("when there's little or a lot", () => {
  /** A table with only its heading, or a heading with nothing under it. */
  const hollow = (text: string) => /\| ---[^\n]*\n(?!\|)|^#+ [^\n]*\n+(?=## |$(?![\s\S]))/m.test(text);

  it("has no empty table or section", () => {
    const quiet = shop();
    quiet.nodes[0].props = { ratePerSec: 0 };
    const alone = shop({ edges: [], nodes: [shop().nodes[1]] });
    for (const d of [shop({ nodes: [], edges: [] }), quiet, alone, shop()]) {
      const text = toMarkdown(buildReport(source(d)));
      expect(hollow(text), text).toBe(false);
      expect(toHtml(buildReport(source(d)))).not.toMatch(/<tbody><\/tbody>|<ul><\/ul>/);
    }
    expect(section(source(shop(), only("simulations")), "Saved simulations")).toBe(
      "No simulations are saved with this diagram.",
    );
  });

  it("cuts long lists where it says so", () => {
    const many = CAPS.components + 14;
    const nodes = Array.from({ length: many }, (_, i): DiagramNode => ({
      id: `n${i}`,
      stencil: "service.go",
      label: `Service ${i}`,
      x: i * 200,
      y: 0,
    }));
    const edges = Array.from({ length: many - 1 }, (_, i) => ({ id: `e${i}`, from: `n${i}`, to: `n${i + 1}` }));
    const text = section(source(shop({ nodes, edges }), only("components")), "Components and connections");
    const [made, joined] = text.split("### Connections");
    expect(rowsOf(made)).toHaveLength(CAPS.components + 1);
    expect(made).toContain("And 14 more.");
    expect(rowsOf(joined)).toHaveLength(CAPS.connections + 1);
    expect(joined).toContain(`And ${many - 1 - CAPS.connections} more.`);
  });

  it("puts a simulation that fails before the cut", () => {
    const sim = (i: number, value: number): Simulation => ({
      id: `s${i}`,
      title: `Run ${i}`,
      durationMs: 1000,
      traffic: [{ id: "t", node: "web", shape: { kind: "burst", count: 1, spreadMs: 0 } }],
      expectations: [{ id: "x", label: "Stored", metric: { node: "db", field: "processed" }, op: "==", value }],
    });
    const all = Array.from({ length: CAPS.simulations + 3 }, (_, i) => sim(i, i === CAPS.simulations + 2 ? 5 : 1));
    const text = section(source(shop({ simulations: all }), only("simulations")), "Saved simulations");
    expect(text).toMatch(new RegExp(`^[^#]*### Run ${CAPS.simulations + 2}\\n`));
    expect(text).toContain("And 3 more.");
  });

  it("names nested boundaries by their way in, even when a file nests them in a circle", () => {
    const box = { x: 0, y: 0, width: 10, height: 10 };
    const d = shop({
      groups: [
        { id: "cloud", label: "Cloud", ...box, group: "shop" },
        { id: "shop", label: "Shop", ...box, group: "cloud" },
      ],
    });
    d.nodes[1].group = "shop";
    const text = section(source(d, only("components")), "Components and connections");
    expect(text).toContain("### Cloud › Shop");
    expect(text).toContain("### Outside any boundary");
  });

  it("carries the notes people wrote", () => {
    const d = shop({ annotations: [{ id: "a", kind: "note", text: "Ask about | the ledger", x: 0, y: 0 }] });
    d.nodes[1].description = "Owns **orders**.";
    const text = section(source(d, only("components")), "Components and connections");
    expect(text).toContain(
      "### Notes on the diagram\n\n**Orders API**\n\n> Owns **orders**.\n\n> Ask about \\| the ledger",
    );
  });
});
