import { describe, expect, it } from "vitest";
import badRelease from "../examples/bad-release.json";
import type { OutageOutcome, OutageTarget } from "../checks/outagePlan";
import type { DiagramFile } from "../model/types";
import { drillSource } from "../test/drillSource";
import { edge, fast, node } from "../test/outages";
import type { Block } from "./document";
import { buildDrillSheet, type DrillSource } from "./drillSheet";
import { toHtml } from "./html";
import { toMarkdown } from "./markdown";

const named = (id: string, label: string, stencil: string, props?: Record<string, unknown>) => ({
  ...node(id, stencil, props),
  label,
});
/** 20 orders a second, through an API into a store. Nothing waits, and nothing is left to chance. */
const shop = (over: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v1",
  title: "Corner shop",
  planning: { revision: "p3-w2" },
  nodes: [
    named("web", "Shoppers", "client.browser", { ratePerSec: 20 }),
    named("api", "Orders API", "service.node", fast),
    named("db", "Orders", "postgres"),
  ],
  edges: [edge("web", "api"), edge("api", "db")],
  ...over,
});
/** 10 jobs a second into a queue, and a worker that can handle 40. */
const jobs = (over: Partial<DiagramFile> = {}): DiagramFile =>
  shop({
    nodes: [
      named("web", "Shoppers", "client.browser", { ratePerSec: 10 }),
      named("queue", "Mail queue", "aws.sqs"),
      named("worker", "Mailer", "service.node", { latencyMs: 50, concurrency: 2, replicas: 1 }),
      named("sent", "Sent mail", "postgres"),
    ],
    edges: [edge("web", "queue", "async"), edge("queue", "worker", "async"), edge("worker", "sent", "async")],
    ...over,
  });
const component = (id: string): OutageTarget => ({ kind: "component", id });
const sheet = (s: DrillSource) => toMarkdown(buildDrillSheet(s));
/** One section, without its title. */
const section = (text: string, title: string) => text.split(/^## /m).find((x) => x.startsWith(title))!;
/** A table's row by its first cell: the other cells. */
const row = (text: string, first: string) =>
  text
    .split("\n")
    .find((l) => l.startsWith(`| ${first} |`))
    ?.split(" | ")
    .slice(1)
    .map((c) => c.replace(/\|$/, "").trim());
const measured = (s: DrillSource, outcome: Partial<OutageOutcome>): DrillSource => ({
  ...s,
  outcome: { ...s.outcome, ...outcome },
});

describe("says what the simulation measured", () => {
  const s = drillSource(shop(), component("db"));
  const text = sheet(s);

  it("says that it's a simulation, of when, for how long and with which traffic", () => {
    expect(text).toMatch(/^# Drill sheet: Orders down\n\nCorner shop\n/);
    expect(text).toContain("**Everything measured here comes from a simulation of the diagram.");
    expect(text).toContain(
      "Simulated on January 1, 2027: 10 s of outage, 5 s into the run, and 15 s more to recover. Traffic assumed: 20/s from Shoppers",
    );
    expect(text).toContain("Made with Live Diagrams, build abc1234. Seed");
    expect(text).toContain("Simulation model p3-w2.");
  });

  it("has the outage's own numbers, and an empty cell beside each", () => {
    const watch = section(text, "What to watch");
    expect(row(watch, "Traffic that didn't arrive")).toEqual(["100%", ""]);
    expect(row(watch, "Messages lost")).toEqual([s.outcome.lost.toLocaleString("en"), ""]);
    expect(s.outcome.lost).toBeGreaterThanOrEqual(190);
    expect(row(watch, "Who has trouble")).toEqual(["Orders API and Shoppers", ""]);
    // What didn't happen has no row.
    for (const none of ["Messages turned away by a limit", "Answers from a fallback", "Messages still held up"])
      expect(watch).not.toContain(none);
  });

  it("puts the moments in order of time", () => {
    const expected = section(text, "What should happen");
    const times = [...expected.matchAll(/^\| ([\d.]+) s \|/gm)].map((m) => Number(m[1]));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(row(expected, "0 s")).toEqual(["“Orders” goes down", ""]);
    expect(row(expected, "10 s")).toEqual(["It comes back, and everything is back to normal at once", ""]);
    expect(expected).toContain("First trouble at");
  });

  it("names the queue that fills, when it's fullest and when it is normal again", () => {
    const s = drillSource(jobs(), component("worker"));
    const text = sheet(s);
    const queue = s.moments.queues.find((q) => q.node === "queue")!;
    expect(section(text, "What should happen")).toContain(`Most waiting at Mail queue: ${queue.most} messages`);
    expect(row(section(text, "What to watch"), "Messages waiting at Mail queue")![0]).toBe(
      `up to ${queue.most}, normally ${queue.usual ? `up to ${queue.usual}` : "none"} · normal again ${queue.clearMs! / 1000} s after the outage`,
    );
    expect(section(text, "When to stop")).toContain("What waits at Mail queue keeps growing.");
  });

  it("names the saved simulation whose traffic it was", () => {
    const d = shop({
      simulations: [
        {
          id: "sale",
          title: "The sale opens",
          seed: 9,
          durationMs: 30_000,
          traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 5, durationMs: 30_000 } }],
          expectations: [
            { id: "x", label: "Nothing is lost", metric: { node: "db", field: "dropped" }, op: "==", value: 0 },
          ],
        },
      ],
    });
    const text = sheet(drillSource(d, component("db"), { traffic: "sale" }));
    expect(text).toContain("Traffic assumed: 5/s from Shoppers · simulation “The sale opens”");
    expect(text).toContain("Seed 9.");
    expect(row(text, "Expectation: Nothing is lost")).toEqual(["no longer met", ""]);
  });

  it("warns when the numbers are rough", () => {
    expect(sheet({ ...s, plan: { ...s.plan, baselinePilesUp: true } })).toContain("these percentages are rough");
    expect(sheet({ ...s, plan: { ...s.plan, baselineLoses: true } })).toContain(
      "loses messages even with nothing down",
    );
    expect(sheet({ ...s, moments: { ...s.moments, scale: 10 } })).toContain("one message for every 10");
    // Errors come back sooner than answers: that isn't good news.
    const answers = { before: 90, during: 11 };
    expect(sheet({ ...s, moments: { ...s.moments, answers } })).toContain("Faster isn't better here");
  });
});

describe("when to stop", () => {
  const s = drillSource(shop(), component("db"));
  const stops = (s: DrillSource) => section(sheet(s), "When to stop");

  it("compares with the share the simulation had, when there can be more", () => {
    expect(stops(measured(s, { missing: 33 }))).toContain("- More than 33% of the traffic doesn't arrive.");
    expect(stops(measured(s, { missing: 0.4 }))).toContain("- More than 1% of the traffic doesn't arrive.");
    expect(stops(measured(s, { missing: 0 }))).toContain("- Any traffic doesn't arrive.");
    expect(stops(measured(s, { missing: 100 }))).not.toContain("traffic doesn't arrive");
    expect(stops(measured(s, { missing: null }))).not.toContain("traffic doesn't arrive");
    expect(stops(measured(s, { missing: null, lost: 0 }))).toContain(
      "- Messages are lost. In the simulation none were.",
    );
  });

  it("names who had trouble, and nobody else", () => {
    expect(stops(s)).toContain("- Anything other than Orders API and Shoppers has trouble.");
    const noticed = Array.from({ length: 5 }, () => ({ node: "api", fromMs: 500 }));
    expect(stops({ ...s, moments: { ...s.moments, noticed } })).toContain("isn't on the list under “What to watch”");
    expect(stops({ ...s, moments: { ...s.moments, noticed: [] } })).toContain("In the simulation nothing did.");
  });

  it("says how long recovery took, and asks for a time where the simulation has none", () => {
    expect(stops(measured(s, { recoveredMs: 2500 }))).toContain("much longer than the simulation's 2.5 s.");
    expect(stops(measured(s, { recoveredMs: null }))).toMatch(
      /wasn't either, 15 s after the outage\. Agreed time: _{20}/,
    );
  });

  it("always has lines for limits of your own, and says that these aren't safe ones", () => {
    expect(stops(s)).toMatch(/- Our own limit: _{20}\n/);
    expect(stops(s)).toContain("Only you can say what is safe for the real system.");
  });
});

describe("leaves to people what the app can't know", () => {
  const text = sheet(drillSource(shop(), component("db")));

  it("has an empty line for where, when, who and how, the place first", () => {
    const before = section(text, "Before you start").trim().split("\n").slice(2);
    expect(before).toHaveLength(7);
    for (const line of before) expect(line).toMatch(/^- \[ \] .+: _{20}$/);
    expect(before[0]).toContain("Where this drill runs");
    expect(section(text, "What really happened").match(/_{20}/g)).toHaveLength(3);
  });

  it("takes something down only in the place that is written there", () => {
    const steps = section(text, "Step by step");
    expect(steps.indexOf("Check that you are in the place written above")).toBeLessThan(steps.indexOf("Take down"));
    expect(steps).toContain("3. Take down “Orders” there, the way written above. Done at: ____");
  });

  it("promises nothing about the real system, and names no place to run it", () => {
    for (const d of [shop(), jobs(), badRelease as unknown as DiagramFile]) {
      const id = d.nodes.some((n) => n.id === "db")
        ? "db"
        : d.nodes.some((n) => n.id === "worker")
          ? "worker"
          : "stock";
      expect(sheet(drillSource(d, component(id)))).not.toMatch(/\bwill\b|\bproduction\b/i);
    }
  });
});

describe("boundaries and connections", () => {
  const d = shop({
    groups: [{ id: "zone", label: "Zone A", x: 0, y: 0, width: 9, height: 9 }],
    nodes: [
      ...shop().nodes.map((n) => (n.id === "web" ? n : { ...n, group: "zone" })),
      named("psp", "Card company", "external.api"),
    ],
  });

  it("says everything that goes down with a boundary, and what keeps going", () => {
    const s = drillSource(d, { kind: "boundary", id: "zone" });
    expect(sheet(s)).toMatch(/^# Drill sheet: Zone A down/);
    expect(sheet(s)).toContain("**What is taken down**: Everything in “Zone A”, at once: Orders API and Orders.");
    const keeps = { down: ["api", "db"], keeps: ["psp"] };
    expect(sheet(measured(s, { boundary: keeps }))).toContain("Keeps going: Card company.");
    expect(row(sheet(s), "Who has trouble")![0]).toBe("Shoppers");
  });

  it("cuts a connection, and takes nothing down", () => {
    const text = sheet(drillSource(d, { kind: "connection", id: "api-db" }));
    expect(text).toMatch(/^# Drill sheet: Orders API → Orders cut/);
    expect(text).toContain("Only the connection Orders API → Orders. Both ends keep running, and neither is told.");
    expect(text).toContain("3. Cut Orders API → Orders there, the way written above.");
    expect(text).toContain("The simulated cut is sudden");
    expect(text).not.toMatch(/take down|goes down/i);
  });

  it("names the boundary of a row that does", () => {
    expect(sheet(drillSource(d, component("db"), { within: "Zone A" }))).toMatch(
      /^# Drill sheet: Orders, in Zone A down/,
    );
  });
});

describe("names are only names", () => {
  const evil = "<img src=x onerror=alert(1)>|`*[x](javascript:alert(1))*`\n# h @team #12";
  const s = drillSource(
    jobs({
      title: evil,
      nodes: jobs().nodes.map((n) => ({ ...n, label: `${evil} ${n.id}` })),
      groups: [{ id: "g", label: evil, x: 0, y: 0, width: 9, height: 9 }],
      simulations: [
        {
          id: "s",
          title: evil,
          durationMs: 30_000,
          traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 10, durationMs: 30_000 } }],
        },
      ],
    }),
    component("worker"),
    { traffic: "s", within: evil },
  );
  const all = measured(s, {
    failed: [evil],
    fallback: [{ node: "web", requests: 3 }],
    boundary: { down: ["worker"], keeps: ["web"] },
  });

  it.each([
    ["a component", s],
    ["everything a sheet can name", { ...all, outcome: { ...all.outcome, node: "g" } }],
  ])("%s, in HTML", (_, source) => {
    const page = toHtml(buildDrillSheet(source));
    expect(page).not.toMatch(/<img|<script|javascript:alert\(1\)["']/i);
    expect(page).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(page.match(/<h1/g)).toHaveLength(1);
  });
  it.each([
    ["a component", s],
    ["everything a sheet can name", { ...all, outcome: { ...all.outcome, node: "g" } }],
  ])("%s, in Markdown", (_, source) => {
    const text = sheet(source);
    expect(text).not.toMatch(/(?<!\\)<img|(?<!\\)\[x\]|(?<!\\)`|@team|#12/);
    // No name breaks its line or its table.
    expect(text.match(/^# /gm)).toHaveLength(1);
    for (const line of text.split("\n").filter((l) => l.startsWith("|")))
      expect(line.match(/(?<!\\)\|/g), line).toHaveLength(4);
  });

  it("loses marks that reorder what's around them", () => {
    const d = shop({ nodes: shop().nodes.map((n) => ({ ...n, label: `\u202e${n.label}\u2069\u2067` })) });
    const doc = JSON.stringify(buildDrillSheet(drillSource(d, component("db"))));
    expect(doc).not.toMatch(/[\u202a-\u202e\u2066\u2067]/);
  });
});

it("says so at the top when the diagram is private, or has changed since", () => {
  const s = drillSource(shop(), component("db"));
  const top = (s: DrillSource) => sheet(s).split("\n## ")[0];
  expect(top(s)).not.toMatch(/private|changed/);
  expect(top({ ...s, diagram: { ...s.diagram, private: true } })).toContain("**This diagram is private.");
  expect(top({ ...s, changed: true })).toContain("**The diagram was changed after this outage was simulated");
});

it("has a box for each thing to tick, and a line a screen reader can name", () => {
  const page = toHtml(buildDrillSheet(drillSource(shop(), component("db"))));
  expect(page).toContain('<main class="sheet">');
  expect(page.match(/<ul class="tasks" role="list">/g)).toHaveLength(1);
  expect(page).toContain('<span class="blank" role="img" aria-label="empty line to fill in"></span>');
  const blanks = (blocks: readonly Block[]) => JSON.stringify(blocks).split('"blank"').length - 1;
  const doc = buildDrillSheet(drillSource(shop(), component("db")));
  const inDocument = blanks([...doc.intro, ...doc.sections.flatMap((s) => s.blocks)]);
  expect(page.match(/class="blank"/g)).toHaveLength(inDocument);
  expect(toMarkdown(doc).match(/_{20}/g)).toHaveLength(inDocument);
});
