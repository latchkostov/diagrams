import { describe, expect, it } from "vitest";
import badRelease from "../examples/bad-release.json";
import cqrs from "../examples/cqrs-event-sourcing.json";
import longPolling from "../examples/long-polling-cost.json";
import optionalReviews from "../examples/optional-reviews.json";
import outbox from "../examples/outbox-saga-checkout.json";
import serverless from "../examples/aws-serverless-orders.json";
import { outageRecovery, outageShareShort, outageWords } from "../checks/outageWords";
import { collectEvidence } from "../checks/evidence";
import { harmful } from "../checks/outagePlan";
import { formatMoney } from "../cost/format";
import { diagramToMermaid } from "../interop/mermaid/write";
import { deployStory } from "../live/deploy/words";
import { formatRate } from "../live/format";
import { formatUtilization } from "../live/capacityModel";
import { rankedNodes } from "../live/capacityView";
import type { DiagramFile, DiagramNode, Simulation } from "../model/types";
import { cutOff } from "../test/drillCases";
import { world } from "../test/hotKeyWorld";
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
    expect(results.filter((r) => r === "Passed")).toHaveLength(
      sums.reduce((n, x) => n + (x.complete ? x.passed : 0), 0),
    );
    expect(results.filter((r) => r === "**Failed**")).toHaveLength(
      sums.reduce((n, x) => n + (x.complete ? x.failed : 0), 0),
    );
    expect(text).toMatch(
      /\| Every visitor gets a page \| Visitors · dropped ≤ 0 · always \| 1 at 5\.5 s \| \*\*Failed\*\* \|/,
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

  it("a deployment: what met the new version and what failed there, as Live's drill report says it", () => {
    const d = example(badRelease);
    const text = section(source(d, only("simulations")), "Saved simulations");
    const { outcomeSummaries } = collectEvidence(d, { drills: true });
    for (const sim of d.simulations!) {
      const [window] = outcomeSummaries!.get(sim.id)!.drills!;
      expect(window.deploy!.failedAll).toBeGreaterThan(0);
      expect(plainText(text)).toContain(plainText(deployStory(window, d).join(" · ")));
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
  it("never holds the review comments, or a word about them: it goes to other people", () => {
    const time = "2026-12-01T10:00:00.000Z";
    const said = (id: string) => [{ id, by: "Quillfeather", time, text: "Between us: this is hopeless" }];
    const comments: DiagramFile["comments"] = [
      { id: "t1", target: "api", targetName: "Orders API", messages: said("m1") },
      { id: "t2", x: 1, y: 2, messages: said("m2") },
    ];
    const plain = buildReport(source(shop()));
    const talked = buildReport(source(shop({ comments })));
    expect(toMarkdown(talked)).toBe(toMarkdown(plain));
    expect(toHtml(talked)).toBe(toHtml(plain));
    expect(toHtml(talked)).not.toMatch(/Quillfeather|hopeless/);
  });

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

  it("lists a topic's hot key, only where it does something", () => {
    const text = (stencil: string) =>
      toMarkdown(
        buildReport(source(world({ partitions: 6, hotKeyShare: 0.4 }, [{}], 100, { stencil }), only("components"))),
      );
    expect(text("kafka.topic")).toContain("Messages with the hot key 40%");
    expect(text("aws.sns")).not.toContain("hot key");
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

describe("for somebody who has only the document", () => {
  it("says which traffic the summary assumes", () => {
    const summary = (d: DiagramFile, over: Partial<ReportSource> = {}) =>
      plainText(
        /\*\*Traffic assumed\*\*: (.*)/.exec(
          toMarkdown(buildReport(source(d, { ...only("capacity"), ...over }))),
        )?.[1] ?? "",
      );
    expect(summary(shop())).toBe("20/s from Shoppers");
    const d = example(longPolling);
    expect(summary(d, { traffic: d.simulations![1].id })).toBe(
      `40/s from ${d.nodes.find((n) => n.id === d.simulations![1].traffic[0].node)!.label} · simulation “${d.simulations![1].title}”`,
    );
    const many = shop();
    const [web] = many.nodes;
    many.nodes.push(...[1, 2, 3].map((i) => ({ ...web, id: `w${i}`, label: `Client ${i}` })));
    many.edges.push(...[1, 2, 3].map((i) => ({ id: `w${i}`, from: `w${i}`, to: "api" })));
    expect(summary(many)).toBe("80/s from 4 sources");
    const quiet = shop();
    quiet.nodes[0].props = { ratePerSec: 0 };
    expect(summary(quiet)).toBe("");
    // Capacity and monthly use go by the rates, not by what a timeline starts at a moment of its own.
    expect(summary(example(cqrs), { traffic: "rebuild" })).toBe(
      "140/s from Banking app · simulation “Rebuild a read model”",
    );
    expect(summary(cutOff, { traffic: "s" })).toBe("");
    // One after the other: never more than this, and not always this much.
    const sale = structuredClone(many) as DiagramFile;
    const shape = (ratePerSec: number, fromMs: number) =>
      ({ kind: "constant", ratePerSec, fromMs, durationMs: 50_000 }) as const;
    sale.simulations = [
      {
        ...{ id: "s", title: "S", durationMs: 120_000 },
        traffic: [
          { id: "a", node: web.id, shape: shape(10, 0) },
          { id: "b", node: "w1", shape: shape(990, 70_000) },
        ],
      },
    ];
    expect(summary(sale, { traffic: "s" })).toBe("up to 1k/s from Shoppers and Client 1 · simulation “S”");
  });

  it("says what the outages were played with, beside their numbers", () => {
    const played = (d: DiagramFile, traffic: string) => {
      const s = source(d, { ...only("outages"), traffic, outages: { ok: outagesOf(d, traffic) } });
      return /Traffic assumed: (.*)/.exec(plainText(section(s, "What breaks first")))?.[1];
    };
    expect(played(cutOff, "s")).toBe("55 messages from web, in 60 s");
    expect(played(example(cqrs), "rebuild")).toBe(
      "2,000 messages from Statement projection and 1,400 messages from Banking app (0/s to 140/s), in 27.5 s",
    );
  });

  it("links the summary to the sections, in the page only", () => {
    const s = source(shop());
    const page = toHtml(buildReport(s));
    const jumps = [...page.matchAll(/href="#(\w+)"/g)].map((m) => m[1]);
    expect(jumps).toEqual(expect.arrayContaining(["components", "capacity", "outages", "checks"]));
    for (const id of jumps) expect(page).toContain(`<section id="${id}"`);
    expect(toMarkdown(buildReport(s))).not.toContain("](#");
  });

  it("says in full words when the traffic check gave up, or had nothing to check", () => {
    const more = (reason: "budget" | "nonconvergent" | "no-demand") =>
      section(
        source(shop(), {
          ...only("capacity"),
          headroom: { ok: { kind: "unavailable", traffic: 1, caveats: [{ reason }] } },
        }),
        "Capacity",
      ).split("### More traffic\n\n")[1];
    expect(more("budget")).toBe(
      "How much more traffic it can take couldn't be worked out here: this diagram takes too long to play at higher rates.",
    );
    expect(more("nonconvergent")).toMatch(/^\*\*How much more traffic it can take couldn't be worked out\.\*\*/);
    expect(more("nonconvergent")).not.toMatch(/Inconclusive|this plan|slider/i);
    expect(more("no-demand")).toBeUndefined();
  });

  it("says where messages went that weren't lost and didn't arrive", () => {
    const d = shop();
    const found = outagesOf(d);
    if (found.status !== "done") throw new Error("nothing was tried");
    const row = (lost: number) => {
      const outcomes = [{ ...found.outcomes[0], missing: 2, lost, deadLettered: 2 }];
      const s = source(d, { ...only("outages"), outages: { ok: { ...found, outcomes } } });
      return rowsOf(section(s, "What breaks first"))[1][2];
    };
    expect(row(0)).toMatch(/^No messages lost, but 2 went to a dead-letter queue instead of arriving<br>/);
    expect(row(0).match(/dead-letter/g)).toHaveLength(1);
    expect(row(3)).toMatch(/^3 messages lost<br>2 messages went to a dead-letter queue<br>/);
  });

  it("marks the instances that monthly use assumed, and counts them once", () => {
    const d = shop();
    d.nodes[1].props = {};
    const use = section(source(d, only("cost")), "Monthly use");
    expect(use).toMatch(/\| Orders \| Instance hours<br>Replicas 1 \(default\) \| 730 \|/);
    expect(use).toMatch(/\| Orders API \| Instance hours<br>Replicas 1 \(default\) \| 730 \|/);
    expect(use).toContain("“Default” marks a value");
    d.nodes[2].props = { replicas: 2 };
    expect(section(source(d, only("cost")), "Monthly use")).toMatch(/\| Orders \| Instance hours \| 1\.46 thousand \|/);
    const count = (...ids: OptionalSection[]) =>
      Number(/(\d+) settings? (?:isn't|aren't) set/.exec(toMarkdown(buildReport(source(d, only(...ids)))))![1]);
    expect(count("cost")).toBe(1);
    expect(count("components", "cost")).toBe(count("components"));
  });

  it("writes every time the same way", () => {
    for (const d of [outbox, optionalReviews, serverless]) {
      const text = toMarkdown(buildReport(source(example(d))));
      expect(text).toMatch(/Played for [\d.]+ s of simulated time/);
      expect(text).not.toMatch(/\d (sec|secs|seconds|min\.|msec)\b/);
    }
  });
});

describe("agrees with the panels in the corners too", () => {
  const held = (id: string, count: number): Simulation => ({
    id,
    title: `Run ${id}`,
    durationMs: 1000,
    traffic: [{ id: "t", node: "web", shape: { kind: "burst", count, spreadMs: 0 } }],
    expectations: ["a", "b", "c"].map((x) => ({
      id: x,
      label: x,
      metric: { node: "db", field: "processed" },
      op: ">=",
      value: 0,
    })),
  });

  it("counts the expectations of a simulation that wasn't played as unresolved", () => {
    const d = shop({ simulations: [held("small", 1), held("huge", 5000)] });
    const summary = (evidence: ReturnType<typeof collectEvidence>) =>
      /\*\*Expectations\*\*: (.*)/.exec(
        toMarkdown(buildReport(source(d, { ...only("simulations"), evidence: { ok: evidence } }))),
      )![1];
    const tooBig = collectEvidence(d, { results: true, startWork: 2000 });
    expect(tooBig.tooBig).toEqual(["Run huge"]);
    expect(summary(tooBig)).toBe("3 passed · 3 unresolved");
    const late = collectEvidence(d, { results: true, wallMs: -1 });
    expect(late.unplayed).toHaveLength(2);
    expect(summary(late)).toBe("6 unresolved");
    const s = source(d, { ...only("simulations"), evidence: { ok: tooBig } });
    expect(section(s, "Saved simulations")).toContain("because it starts too much traffic to play here: Run huge");
  });

  it("carries no mark that reorders text, from anywhere in a diagram", () => {
    const rlo = "\u202e";
    const rli = "\u2067";
    const d = shop({
      title: `Shop ${rlo}`,
      description: `\`\`\`\n${rlo}code\n\`\`\``,
      groups: [{ id: "g", label: `${rli}Cloud`, x: 0, y: 0, width: 900, height: 200 }],
      simulations: [{ ...held("s", 1), title: `Sale ${rli}`, description: `\`${rlo}x\`` }],
    });
    d.nodes[1] = { ...d.nodes[1], label: `API ${rli}خدمة`, group: "g", description: `a${rlo}b` };
    d.nodes[0].props = { ratePerSec: 100 };
    d.edges[0].label = `${rlo}pay`;
    const s = source(d);
    const made = buildReport({ ...s, mermaid: diagramToMermaid(s.diagram, { metadata: false }) });
    for (const text of [toMarkdown(made), toHtml(made)]) {
      expect(text).not.toContain(rlo);
      expect(text).not.toContain(rli);
      // The app's own: each one that opens closes again on its line.
      for (const line of text.split("\n"))
        expect(line.split("\u2068").length, line.slice(0, 200)).toBe(line.split("\u2069").length);
    }
  });

  it("keeps a rate whole in a right-to-left report", () => {
    const s = source(shop(), only("capacity"));
    const page = toHtml(buildReport(s));
    expect(page).toContain('<td class="number">\u206820/s\u2069</td>');
    expect(page).toMatch(/\u206820\/s\u2069 of \u206840\/s\u2069/);
  });

  it("covers what's in a collapsed boundary, and says where that is", () => {
    const box = { x: 0, y: 0, width: 900, height: 200 };
    const d = shop({
      groups: [
        { id: "cloud", label: "Cloud", ...box, collapsed: true },
        { id: "data", label: "Data", ...box, group: "cloud", collapsed: true },
      ],
    });
    d.nodes[1].group = "cloud";
    d.nodes[2].group = "data";
    const s = source(d);
    const open = source({ ...d, groups: d.groups!.map(({ collapsed: _, ...g }) => g) });
    // Everything but the picture's caption and where a component is: the numbers are the same.
    const text = toMarkdown(buildReport(s));
    expect(text).toContain("1. Orders API, in Cloud |");
    expect(text).toMatch(/\*\*Worst outage\*\*: Orders API, in Cloud · /);
    expect(text.replace(/, in Cloud/g, "")).toBe(toMarkdown(buildReport(open)));
    expect(plainText(toHtml(buildReport(s)))).toContain(
      '</figure><p class="note">Cloud is drawn closed, as one card. The report covers what&#39;s inside it too.</p>',
    );
    expect(toHtml(buildReport(open))).not.toContain("drawn closed");
  });

  it("speaks of percentages only when there are some", () => {
    const d = shop();
    const found = outagesOf(d);
    if (found.status !== "done") throw new Error("nothing was tried");
    const plan = { ...found.plan, baselinePilesUp: true };
    const text = (outcomes: typeof found.outcomes) =>
      section(source(d, { ...only("outages"), outages: { ok: { ...found, plan, outcomes } } }), "What breaks first");
    expect(text(found.outcomes)).toContain("these percentages are rough");
    expect(text([])).not.toContain("these percentages");
  });

  it("says both that messages pile up and that some are lost with nothing down", () => {
    const d = shop();
    const found = outagesOf(d);
    if (found.status !== "done") throw new Error("nothing was tried");
    const plan = { ...found.plan, baselinePilesUp: true, baselineLoses: true };
    const text = section(source(d, { ...only("outages"), outages: { ok: { ...found, plan } } }), "What breaks first");
    expect(text).toContain("these percentages are rough");
    expect(text).toContain("loses messages even with nothing down");
  });

  it("counts the defaults of the components past the cut", () => {
    const nodes = Array.from({ length: CAPS.components + 10 }, (_, i): DiagramNode => ({
      id: `n${i}`,
      stencil: "service.go",
      label: `Service ${i}`,
      x: i * 200,
      y: 0,
      props: { replicas: 1, concurrency: 1 },
    }));
    expect(toMarkdown(buildReport(source(shop({ nodes, edges: [] }), only("components"))))).toContain(
      `${nodes.length} settings aren't set on the diagram`,
    );
  });

  it("says that more simulations show a finding than it lists", () => {
    const d = example(outbox);
    const s = source(d, only("checks"));
    const checks = s.checks && "ok" in s.checks ? s.checks.ok : undefined;
    const evidence = Array.from({ length: 9 }, (_, i) => ({
      what: "dropped" as const,
      count: 1,
      simulation: `Run ${i}`,
    }));
    const findings = checks!.findings.slice(0, 1).map((f) => ({ ...f, evidence }));
    expect(findings).toHaveLength(1);
    const text = section(source(d, { ...only("checks"), checks: { ok: { ...checks!, findings } } }), "Checks");
    expect(text).toContain("and 3 more simulations");
  });

  it("says why a component's own prices aren't in the total", () => {
    const d = shop({
      prices: { currency: "USD", asOf: "2026-12-01", stencils: { postgres: { instanceHours: { price: 1, per: 1 } } } },
    });
    const own = (kind: string, currency: string) => ({
      costInputs: {
        prices: { for: kind, currency, asOf: "2026-12-01", drivers: { instanceHours: { price: 2, per: 1 } } },
      },
    });
    d.nodes[1].props = { ...d.nodes[1].props, ...own("service.node", "EUR") };
    d.nodes[2].props = own("service.go", "USD");
    const text = section(source(d, only("cost")), "Monthly use");
    expect(text).toContain("- Orders API: Priced in EUR, so it isn't in the USD total.");
    expect(text).toMatch(/- Orders: Its own prices were typed for .*, so they aren't used\./);
    expect(text).toMatch(/Prices typed [^.]*2026\. /);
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
    const d = shop({
      annotations: [{ id: "a", kind: "note", text: "Ask about | the ledger", x: 0, y: 0, width: 100, height: 60 }],
    });
    d.nodes[1].description = "Owns **orders**.";
    const text = section(source(d, only("components")), "Components and connections");
    expect(text).toContain(
      "### Notes on the diagram\n\n**Orders API**\n\n> Owns **orders**.\n\n> Ask about \\| the ledger",
    );
  });
});
