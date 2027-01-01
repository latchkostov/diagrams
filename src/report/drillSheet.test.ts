import { describe, expect, it } from "vitest";
import badRelease from "../examples/bad-release.json";
import cqrs from "../examples/cqrs-event-sourcing.json";
import { wholeShare, type OutageOutcome, type OutageTarget, type Recovery } from "../checks/outagePlan";
import type { DiagramFile } from "../model/types";
import { drillSource } from "../test/drillSource";
import { east, injected, lossy, many, quiet, quota } from "../test/drillCases";
import { edge, fast, node } from "../test/outages";
import type { Block } from "./document";
import { buildDrillSheet, inOrder, type DrillSource } from "./drillSheet";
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
      "Simulated on January 1, 2027: 10 s of outage, 5 s into the run, and 15 s more to recover. Traffic assumed: 600 messages from Shoppers (20/s), in 30 s",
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
    for (const none of ["Messages turned away by a limit", "Answers from a fallback", "Messages still on their way"])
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

  it("names the queue that fills, and when it's fullest", () => {
    const s = drillSource(jobs(), component("worker"));
    const text = sheet(s);
    const queue = s.moments.queues.find((q) => q.node === "queue")!;
    expect(section(text, "What should happen")).toContain(`Most waiting at Mail queue: ${queue.most} messages`);
    expect(row(section(text, "What to watch"), "Messages waiting at Mail queue")![0]).toBe(
      `up to ${queue.most}, normally ${queue.usual ? `up to ${queue.usual}` : "none"}`,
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
    expect(text).toContain("Traffic assumed: 150 messages from Shoppers (5/s), in 30 s · simulation “The sale opens”");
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
    const answers = { node: "web", before: 90, during: 11 };
    expect(sheet({ ...s, moments: { ...s.moments, answers } })).toContain("Faster isn't better here");
  });
});

// Each of these once said something the simulation didn't.
describe("says nothing the simulation didn't", () => {
  const rows = (text: string) =>
    [...section(text, "What should happen").matchAll(/^\| ([\d.]+) s \| (.+?) \|/gm)].map(
      ([, s, what]) => [Number(s), what] as const,
    );
  const at = (text: string, what: string) => rows(text).find(([, row]) => row.includes(what))?.[0];

  it("isn't back to normal before the last message is turned away", () => {
    const text = sheet(drillSource(quota, component("worker")));
    expect(row(text, "Messages turned away by a limit")![0]).toBe("45");
    expect(row(text, "Who has trouble")![0]).toBe("mail");
    expect(at(text, "First trouble at mail")).toBe(10.6);
    expect(at(text, "back to normal")).toBeGreaterThanOrEqual(10.6);
  });

  it("isn't back to normal while a queue is still longer than usual", () => {
    const s = drillSource(lossy, component("worker"), { traffic: "s" });
    const text = sheet(s);
    expect(s.moments.noticed).toEqual([]);
    expect(s.outcome.recoveredMs).toBeGreaterThan(0);
    expect(at(text, "Everything is back to normal")).toBe((10_000 + Number(s.outcome.recoveredMs)) / 1000);
  });

  it("compares with what is lost anyway, in every number and every reason to stop", () => {
    const s = drillSource(lossy, component("worker"), { traffic: "s" });
    const text = sheet(s);
    expect(s.outcome).toMatchObject({ missing: 0, lost: 0 });
    expect(s.moments.usual.lost).toBeGreaterThan(30);
    expect(row(text, "Traffic that didn't arrive")![0]).toBe("0% of what normally arrives");
    expect(row(text, "Messages lost")![0]).toBe(`no more than the usual ${s.moments.usual.lost}`);
    const stop = section(text, "When to stop");
    expect(stop).toContain(
      "- Less arrives than normally. In the simulation, all that normally arrives did in the end.",
    );
    expect(stop).toContain("- Anything else has more trouble than normally.");
    expect(text).toContain("loses messages even with nothing down");
  });

  it("doesn't name a caller that sent nothing then", () => {
    const text = sheet(drillSource(quiet, component("api"), { traffic: "s" }));
    expect(row(text, "Who has trouble")![0]).toBe("busy");
    expect(text).not.toMatch(/trouble.*\bdone\b/);
  });

  it("names everybody a reason to stop goes by", () => {
    const text = sheet(drillSource(many(), component("api")));
    const all = Array.from({ length: 8 }, (_, i) => `Client ${i + 1}`);
    for (const name of all) expect(row(text, "Who has trouble")![0]).toContain(name);
    expect(row(text, "Who has trouble")![0]).not.toContain("more");
    expect(section(text, "When to stop")).toContain(
      "Something that isn't named beside “Who has trouble”, under “What to watch”, has more trouble",
    );
  });

  it("tells those with one name apart, or says how many of them it is", () => {
    const named = (d: DiagramFile) => row(sheet(drillSource(d, component("api"))), "Who has trouble")![0];
    expect(named(many(3, () => "Till"))).toMatch(/Till.*3|3.*Till/);
    const idle = { ...node("idle", "client.browser", { ratePerSec: 0 }), label: "Till" };
    const d = many(2, () => "Till");
    expect(named({ ...d, nodes: [...d.nodes, idle] })).toBe("2 of the 3 called “Till”");
    const grouped = {
      ...d,
      nodes: [...d.nodes.map((n) => (n.id === "client1" ? { ...n, group: "shop" } : n)), { ...idle, group: "shop" }],
      groups: [{ id: "shop", label: "Shop", x: 0, y: 0, width: 9, height: 9 }],
    };
    expect(named(grouped)).toBe("Till and 1 of the 2 called “Till, in Shop”");
  });

  it("counts what a timeline starts as traffic, and names the simulation", () => {
    const only = sheet(drillSource(injected, component("api"), { traffic: "s" }));
    expect(only).toContain("Traffic assumed: 50 messages from web, in 32 s · simulation “Quiet hour”");
    const rebuild = sheet(
      drillSource(cqrs as unknown as DiagramFile, component("statement-proj"), { traffic: "rebuild" }),
    );
    // That traffic stops after 10 s.
    expect(rebuild).toContain(
      "Traffic assumed: 2,000 messages from Statement projection and 1,400 messages from Banking app (0/s to 140/s), in 27.5 s · simulation “Rebuild a read model”",
    );
  });

  it("adds up what the others sent, after the three that sent most", () => {
    const s = drillSource(
      many(6, (i) => `Till ${i + 1}`),
      component("api"),
    );
    const sent = [500, 400, 300, 20, 2, 1].map((count, i) => ({ node: `client${i}`, count }));
    const says = (sent: DrillSource["plan"]["sent"]) =>
      /Traffic assumed: (.*)/.exec(sheet({ ...s, plan: { ...s.plan, sent } }))![1];
    expect(says(sent)).toBe(
      "500 messages from Till 1, 400 messages from Till 2, 300 messages from Till 3, and 23 messages from 3 other sources, in 30 s",
    );
    // So seldom that its rate would be "0/s".
    expect(says([{ node: "client0", count: 1, rate: { low: 0.03, high: 0.03 } }])).toBe(
      "1 message from Till 1, in 30 s",
    );
  });

  it("takes down only what went down, and says what didn't wherever it says what did", () => {
    const text = sheet(drillSource(east, { kind: "boundary", id: "east" }));
    expect(text).toContain("Not all of “East”, only this, at once: api and stock. Leave this running: web.");
    expect(section(text, "Step by step")).toContain(
      "3. Take down only what is named at the top under “What is taken down”, all at once, the way written above. Leave the rest of “East” running.",
    );
    expect(at(text, "“East” goes down, except web")).toBe(0);
    expect(text).not.toContain("Everything in “East”");
  });

  it("keeps nearly all apart from all, and hardly any from none", () => {
    const share = (missing: number) =>
      row(
        sheet(measured(drillSource(shop(), component("db")), { missing: wholeShare(missing) })),
        "Traffic that didn't arrive",
      )![0];
    expect([100, (300 / 301) * 100, 0.2, 0].map(share)).toEqual(["100%", "over 99%", "under 1%", "0%"]);
  });

  it("leaves out how long answers took where there are too few to tell", () => {
    const few = {
      ...shop(),
      nodes: shop().nodes.map((n) => (n.id === "web" ? { ...n, props: { ratePerSec: 1 } } : n)),
    };
    expect(sheet(drillSource(few, component("db")))).not.toContain("95 of 100");
    expect(sheet(drillSource(shop(), component("db")))).toContain("95 of 100 answers to Shoppers");
  });

  it("has at most four moments of trouble of their own, and puts the rest together", () => {
    const s = drillSource(many(), component("api"));
    const noticed = s.moments.noticed.map((n, i) => ({ ...n, fromMs: 500 * (i + 1) }));
    const trouble = rows(sheet({ ...s, moments: { ...s.moments, noticed } })).filter(([, what]) =>
      /trouble/.test(what),
    );
    expect(trouble.map(([s]) => s)).toEqual([0.5, 1, 1.5, 2]);
    expect(trouble.at(-1)![1]).toMatch(/^From here on, trouble also at .*Client 8/);
  });
});

describe("when to stop", () => {
  const s = drillSource(shop(), component("db"));
  const stops = (s: DrillSource) => section(sheet(s), "When to stop");

  it("compares with the share the simulation had, when there can be more", () => {
    expect(stops(measured(s, { missing: 33 }))).toContain(
      "- More than 33% of the traffic that normally arrives doesn't.",
    );
    expect(stops(measured(s, { missing: 0.4 }))).toContain(
      "- More than 1% of the traffic that normally arrives doesn't.",
    );
    expect(stops(measured(s, { missing: 0 }))).toContain("- Less arrives than normally.");
    // No more than all of it can go missing, and nobody can tell more than nearly all from it.
    for (const missing of [wholeShare(99.67), 100, null])
      expect(stops(measured(s, { missing })), String(missing)).not.toMatch(/normally arrives|arrives than/);
    expect(stops(measured(s, { missing: null, lost: 0 }))).toContain(
      "- More messages are lost than normally. In the simulation no more were.",
    );
  });

  it("names who had trouble, and nobody else", () => {
    expect(stops(s)).toContain("- Anything other than Orders API and Shoppers has more trouble than normally.");
    expect(stops({ ...s, moments: { ...s.moments, noticed: [] } })).toContain("In the simulation nothing did.");
  });

  const back = (recoveredMs: Recovery) => measured(s, { recoveredMs });
  it("says how long recovery took, and asks for a time where the simulation has none", () => {
    expect(stops(back(2500))).toContain("much longer than the simulation's 2.5 s.");
    expect(stops(back(null))).toMatch(/wasn't either, 15 s after the outage\. Agreed time: _{20}/);
    expect(stops(back("unknown"))).toMatch(/The simulation can't tell how long that takes\. Agreed time: _{20}/);
  });

  it("says at the end which of the two it is: still in trouble, or nobody can tell", () => {
    const end = (s: DrillSource) => row(section(sheet(s), "What should happen"), "25 s")?.[0];
    expect(end(back(2500))).toBeUndefined();
    expect(end(back(null))).toMatch(/^The simulation ends\. Not back to normal/);
    expect(end(back("unknown"))).toBe("The simulation ends. It can't tell when everything is back to normal");
    // Only then it says how many are still on their way: over as many as always are.
    const left = (recoveredMs: Recovery, open: { more: number; usual: number }) => {
      const some = back(recoveredMs);
      return row(sheet({ ...some, moments: { ...some.moments, open } }), "Messages still on their way at the end")?.[0];
    };
    expect(left(0, { more: 3, usual: 2 })).toBeUndefined();
    expect(left(null, { more: 30, usual: 0 })).toBe("30");
    expect(left("unknown", { more: 30, usual: 2 })).toBe("30 more than the usual 2");
    expect(left(null, { more: -1, usual: 2 })).toBe("no more than the usual 2");
    expect(left(null, { more: 0, usual: 0 })).toBeUndefined();
  });

  it("gives no time at all if the moments aren't in order, which they always are", () => {
    const times = (moments: Partial<DrillSource["moments"]>, recoveredMs: Recovery = 2500) => {
      const s = back(recoveredMs);
      const doctored = { ...s, moments: { ...s.moments, ...moments } };
      const text = section(sheet(doctored), "What should happen");
      return [
        inOrder(doctored),
        /First trouble/.test(text),
        /back to normal \|/.test(text.replace(/can't tell.*/, "")),
      ];
    };
    const noticed = [{ node: "web", fromMs: 500 }];
    expect(times({ noticed, lastMs: 12_500 })).toEqual([true, true, true]);
    expect(times({ noticed: [], lastMs: undefined })).toEqual([true, false, true]);
    // Trouble after it's back to normal, before the outage, or after the last of it.
    for (const wrong of [
      { noticed, lastMs: 12_600 },
      { noticed: [{ node: "web", fromMs: 12_600 }], lastMs: 12_600 },
      { noticed: [{ node: "web", fromMs: -100 }], lastMs: 500 },
      { noticed: [...noticed, { node: "api", fromMs: 900 }], lastMs: 800 },
      { noticed, lastMs: undefined },
      { noticed: [], lastMs: 500 },
    ])
      expect(times(wrong), JSON.stringify(wrong)).toEqual([false, false, false]);
    expect(times({ noticed, lastMs: 800 }, null)).toEqual([true, true, false]);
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
    expect(sheet(measured(s, { boundary: keeps }))).toContain("Leave this running: Card company.");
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
