import { describe, expect, it } from "vitest";
import { loadTestShop as shop } from "../lab/loadTestFixture";
import type { DiagramFile, Simulation } from "../model/types";
import { adoptable } from "./adopt";
import { compare, isAboutOthers } from "./compare";
import { runFakeK6, type FakeAnswer, type FakeRequest } from "./fakeK6";
import { planLoadTest } from "./plan";
import { withoutFaults } from "./faults";
import { play } from "./play";
import { readResults } from "./results";
import { writeScript } from "./script";

/** The whole way round: script, test, results file, the simulation played again. */
function round(
  answer: (r: FakeRequest) => FakeAnswer,
  change: (d: DiagramFile, sim: Simulation) => void = () => {},
  after: (d: DiagramFile) => void = () => {},
) {
  const d = structuredClone(shop);
  change(d, d.simulations![0]);
  const plan = planLoadTest(d, d.simulations![0]);
  const env = {
    BASE_URL: "http://a",
    BASE_URL_SHOP_API: "http://a",
    BASE_URL_STOCK_SERVICE: "http://b",
    SECRET_SHOP_API__X_API_KEY: "k",
  };
  const { files } = runFakeK6(writeScript(plan, d), env, answer);
  const results = readResults(Object.entries(files).find(([name]) => name !== "stdout")![1]);
  after(d);
  const sim = d.simulations![0];
  const now = planLoadTest(d, sim);
  const played = play(d, withoutFaults(sim));
  return {
    d,
    plan: now,
    results,
    played,
    compared: compare(now, results, played),
    adopt: adoptable(d, sim, now, results, played),
  };
}
const kinds = (r: ReturnType<typeof round>) => r.compared.findings.map((f) => f.kind);
const toStock = (r: FakeRequest) => r.url.startsWith("http://b");

describe("planned beside measured", () => {
  const usual = round(() => ({ status: 200, ms: 45 }));

  it("has the simulation's own numbers, by client", () => {
    const [web, partner] = usual.compared.rows;
    expect(web.p50.planned).toBeGreaterThan(30);
    expect(web.p50.planned).toBeLessThan(80);
    expect(web.errors).toMatchObject({ planned: 0, measured: 0, difference: "same" });
    expect(partner.rate.planned).toBeCloseTo(20);
    expect(partner.rate.difference).toBe("same");
    expect(web.requests.map((r) => r.label)).toEqual(["GET /products", "GET /products/42", "POST /orders"]);
    expect(usual.compared.match).toBe("same");
  });

  it("says so when the diagram's model has no times to compare with", () => {
    const r = round(
      () => ({ status: 200, ms: 45 }),
      (d) => {
        d.planning = { ...d.planning!, revision: "p1" };
      },
    );
    expect(r.compared.rows[0].p50).toMatchObject({ planned: undefined, measured: 45 });
    expect(kinds(r)).toContain("noTimes");
    expect(kinds(r)).not.toContain("same");
    expect(r.adopt).toEqual({ adoptions: [], refused: [] });
  });

  it("gives each expectation both verdicts", () => {
    expect(usual.compared.checks.map((c) => [c.planned, c.measured, c.why])).toEqual([
      ["pass", "pass", undefined],
      ["pass", "pass", undefined],
      ["pass", "pass", undefined],
      ["pass", undefined, "inside"],
    ]);
    expect(usual.compared.checks[2].value).toBe(200);
  });

  it("says what usually explains a difference", () => {
    expect(kinds(round(() => ({ status: 200, ms: 400 })))).toEqual(["slower", "slower"]);
    expect(kinds(round(() => ({ status: 200, ms: 2 })))).toContain("faster");
    const bad = kinds(round(() => ({ status: 500, ms: 2 })));
    expect(bad).toEqual(expect.arrayContaining(["quickErrors", "moreErrors"]));
    expect(bad).not.toContain("faster");
    expect(kinds(round((r) => ({ status: r.method === "POST" ? 401 : 200, ms: 45 })))).toContain("notAccepted");
    expect(kinds(round(() => ({ status: 429, ms: 45 })))).toContain("refused");
    expect(kinds(round(() => ({ status: 0, error_code: 1050, ms: 2000 })))).toContain("timedOut");
    expect(kinds(round(() => ({ status: 500, ms: 45 })))).toContain("failed");
    let n = 0;
    expect(kinds(round((r) => ({ status: 200, ms: toStock(r) ? (n++ % 10 ? 40 : 900) : 70 })))).toEqual(["tail"]);
    expect(kinds(round((r) => ({ status: 200, ms: toStock(r) ? 40 : 70 })))).toEqual(["same"]);
  });

  it("without a fault it had none to compare with, and with one it has", () => {
    const { d, plan, results } = usual;
    const withFault = compare(plan, results, play(d, d.simulations![0]));
    expect(withFault.rows[0].errors.planned).toBeGreaterThan(0.2);
    expect(withFault.checks[1].planned).toBe("fail");
  });

  it("notices requests that weren't sent and a test that was cut short", () => {
    const { plan, played, results } = usual;
    const with_ = (patch: object) => compare(plan, { ...results, ...patch }, played).findings.map((f) => f.kind);
    expect(with_({ dropped: 12 })).toContain("notSent");
    expect(with_({ durationMs: 3000 })).toContain("cutShort");
  });

  it("knows a diagram that changed since, and still finds its clients", () => {
    const r = round(
      () => ({ status: 200, ms: 45 }),
      () => {},
      (d) => {
        // The partner comes first now: its tag is another one than in the file.
        d.simulations![0].traffic.reverse();
      },
    );
    expect(r.compared.match).toBe("changed");
    expect(r.compared.rows.map((x) => [x.label, x.answers])).toEqual([
      ["Partner", 200],
      ["Shoppers", usual.compared.rows[0].answers],
    ]);
  });

  it("says nothing about another diagram's test, even with the same simulation id", () => {
    const { plan, results, played } = usual;
    const d = structuredClone(shop);
    d.nodes[0].id = "mobile";
    d.edges[0].from = "mobile";
    d.simulations![0].traffic = [{ ...d.simulations![0].traffic[0], node: "mobile" }];
    const other = planLoadTest(d, d.simulations![0]);
    expect(isAboutOthers(plan, results)).toBe(false);
    expect(isAboutOthers(other, results)).toBe(true);
    const failing = { ...results, durationMs: 1000, dropped: 5 };
    expect(compare(other, failing, played)).toMatchObject({ rows: [], findings: [], checks: [] });
  });

  it("doesn't compare a client's times with calls that weren't tested", () => {
    const r = round(
      () => ({ status: 200, ms: 45 }),
      (d) => void d.edges.push({ id: "e9", from: "web", to: "db", kind: "sync" }),
    );
    expect(r.compared.rows[0].p50).toMatchObject({ planned: undefined, measured: 45 });
    expect(kinds(r)).toContain("partly");
    expect(r.compared.checks[0]).toMatchObject({ why: "partly" });
  });

  it("still compares a client that a rule keeps from something else", () => {
    const r = round(
      () => ({ status: 200, ms: 45 }),
      (d) => void d.edges.push({ id: "e9", from: "partner", to: "db", kind: "sync", props: { deny: true } }),
    );
    // As without the rule: in the simulation those calls fail at once, and k6 doesn't make them.
    expect(r.compared.rows).toEqual(usual.compared.rows);
    expect(r.compared.rows[1].p50.planned).toBeGreaterThan(30);
    expect(kinds(r)).toEqual(kinds(usual));
  });

  it("still counts what a rule blocks, and plays a fault on that connection", () => {
    const d = structuredClone(shop);
    const [sim] = d.simulations!;
    d.edges.push({ id: "e9", from: "partner", to: "db", kind: "sync", props: { deny: true } });
    const blocked = {
      id: "b",
      label: "B",
      metric: { node: "partner", field: "blocked" },
      op: ">=",
      value: 200,
    } as const;
    sim.expectations = [blocked];
    expect(play(d, withoutFaults(sim)).expectations.b).toEqual({ status: "pass", value: 200 });
    d.groups = ["out", "in"].map((id) => ({ id, label: id, x: 0, y: 0, width: 9, height: 9 }));
    [d.nodes[1].group, d.nodes[4].group] = ["out", "in"];
    sim.timeline = [{ atMs: 1000, action: { do: "fault", fault: { kind: "link", edge: "e9", cut: true } } }];
    expect(play(d, sim).sources.partner.p50).toBeGreaterThan(30);
  });

  it("reads totals of another script only where there's one client", () => {
    const totals = readResults('{"metrics":{"http_reqs":{"count":200},"http_req_duration":{"med":45,"p(95)":50}}}');
    const two = compare(usual.plan, totals, usual.played);
    expect(two.totalsOnly).toBe(true);
    expect(two.rows.every((r) => r.p50.measured === undefined)).toBe(true);
    const d = structuredClone(shop);
    d.simulations![0].traffic.shift();
    const sim = d.simulations![0];
    const one = compare(planLoadTest(d, sim), totals, play(d, withoutFaults(sim)));
    expect(one).toMatchObject({ totalsOnly: false, match: "unknown" });
    expect(one.rows[0].p50.measured).toBe(45);
    // It has no counters of ours: the rate isn't known by kind of answer.
    expect(one.checks.find((c) => c.expectation.id === "x3")).toMatchObject({ why: "file" });
  });
});

describe("what can be taken over", () => {
  let n = 0;
  const even = (from: number, to: number) => () => ({ status: 200, ms: from + ((to - from) * (n++ % 101)) / 100 });

  it("is the time of a component with nothing behind it, and the simulation then agrees", () => {
    const r = round((q) => (toStock(q) ? even(80, 120)() : { status: 200, ms: 45 }));
    expect(r.adopt.adoptions).toEqual([
      {
        node: "stock",
        label: "Stock service",
        answers: 200,
        changes: [expect.objectContaining({ setting: "latencyMs", from: 30, to: expect.closeTo(100, -1) })],
      },
    ]);
    expect(r.adopt.refused).toEqual([{ node: "api", label: "Shop API", why: "behind" }]);
    const [{ changes }] = r.adopt.adoptions;
    Object.assign(r.d.nodes[3].props!, Object.fromEntries(changes.map((c) => [c.setting, c.to])));
    const again = compare(r.plan, r.results, play(r.d, withoutFaults(r.d.simulations![0])));
    expect(again.rows[1].p50.difference).toBe("same");
    expect(again.rows[1].p95.difference).toBe("same");
  });

  it("includes failures, only where there are some", () => {
    const r = round((q) => ({ status: toStock(q) && n++ % 10 === 0 ? 500 : 200, ms: toStock(q) ? 30 : 45 }));
    expect(r.adopt.adoptions[0].changes.find((c) => c.setting === "failureRate")?.to).toBeCloseTo(0.1);
  });

  it.each<[string, Parameters<typeof round>]>([
    ["waits", [(q) => ({ status: 200, ms: toStock(q) ? (n++ % 5 ? 30 : 400) : 45 })]],
    ["waits", [(q) => ({ status: toStock(q) ? 429 : 200, ms: 45 })]],
    ["few", [() => ({ status: 200, ms: 45 }), (_, sim) => void (sim.traffic[1].shape = { kind: "burst", count: 20 })]],
    [
      "settings",
      [() => ({ status: 200, ms: 45 }), (_, sim) => void (sim.setup = { props: { stock: { latencyMs: 9 } } })],
    ],
    [
      "mixed",
      [() => ({ status: 200, ms: 45 }), (d) => void d.edges.push({ id: "x", from: "api", to: "stock", kind: "sync" })],
    ],
  ])("isn't offered: %s", (why, args) => {
    const { adopt } = round(...args);
    expect(adopt.adoptions).toEqual([]);
    expect(adopt.refused.find((r) => r.node === "stock")?.why).toBe(why);
  });

  it("isn't offered where the simulation has requests waiting, or would", () => {
    // One place and 100 ms of work for 20 requests a second: in the simulation the queue only grows.
    const crowded = round(
      () => ({ status: 200, ms: 30 }),
      (d) => void (d.nodes[3].props = { concurrency: 1, latencyMs: 100 }),
    );
    expect(crowded.played.queued).toEqual(["stock"]);
    expect(crowded.adopt.adoptions).toEqual([]);
    expect(crowded.adopt.refused.find((r) => r.node === "stock")?.why).toBe("waits");
    // Room enough for 10 ms of work, and none for the 300 ms that were measured.
    const slower = round(
      () => ({ status: 200, ms: 300 }),
      (d) => void (d.nodes[3].props = { concurrency: 1, latencyMs: 10 }),
    );
    expect(slower.played.queued).toEqual([]);
    expect(slower.adopt.refused.find((r) => r.node === "stock")?.why).toBe("waits");
  });

  it("counts the capacity the simulation adds, and autoscaling only when it's on", () => {
    // 20 a second at 200 ms are four at once: all of four places, or a fifth of twenty.
    const stock = (props: object, capacity?: number) => {
      const r = round(
        () => ({ status: 200, ms: 200 }),
        (d, sim) => {
          d.nodes[3].props = { replicas: 1, concurrency: 4, latencyMs: 50, ...props };
          if (capacity !== undefined) sim.multipliers = { capacity };
        },
      );
      return r.adopt.adoptions[0]?.node ?? r.adopt.refused.find((x) => x.node === "stock")?.why;
    };
    expect(stock({})).toBe("waits");
    expect(stock({}, 5)).toBe("stock");
    // Never less than one replica, as in the simulation.
    expect(stock({ concurrency: 20 }, 0)).toBe("stock");
    expect(stock({ concurrency: 20, autoscaling: { mode: "off" } })).toBe("stock");
    for (const mode of ["on", "unsupported", undefined])
      expect(stock({ concurrency: 20, autoscaling: { mode } }), mode).toBe("settings");
  });

  it("isn't offered from a test of what the diagram was before", () => {
    const r = round(
      () => ({ status: 200, ms: 200 }),
      () => {},
      // The database and the queue behind the API are gone: now its time looks like its own.
      (d) => void (d.edges = d.edges.filter((e) => e.from !== "api")),
    );
    expect(r.compared.match).toBe("changed");
    expect(r.adopt.adoptions).toEqual([]);
    expect(r.adopt.refused.map((x) => x.why)).toEqual(["changed", "changed"]);
  });

  it("isn't offered from numbers that can't be true", () => {
    const { d, plan, results, played } = round(() => ({ status: 200, ms: 100 }));
    const file = (part: object) => {
      const own = { med: 100, "p(95)": 120, answered: 100, lost: 0, failed: 0, ...part };
      const { med, "p(95)": p95, ...counts } = own;
      const metrics = Object.fromEntries(
        ["", "{source:s2}", "{target:t2}"].flatMap((tag) => [
          [`http_reqs${tag}`, { count: 100 }],
          [`http_req_duration${tag}`, { med, "p(95)": p95 }],
          ...Object.entries(counts).map(([name, count]) => [`${name}${tag}`, { count }]),
        ]),
      );
      const head = { format: "livediagrams-load-test/1", simulation: { id: "sale" }, plan: results.own!.plan };
      const tags = { sources: { s2: "partner" }, targets: { t2: "stock" } };
      return adoptable(d, d.simulations![0], plan, readResults(JSON.stringify({ ...head, ...tags, metrics })), played);
    };
    const why = (part: object) => file(part).refused.find((r) => r.node === "stock")?.why;
    expect(file({}).adoptions).toHaveLength(1);
    expect(why({ "p(95)": 50 })).toBe("file");
    expect(why({ failed: 500 })).toBe("file");
    expect(why({ failed: 40, lost: 40, answered: 60 })).toBe("waits");
    for (const { changes } of [file({}), file({ failed: 10, lost: 10 })].flatMap((r) => r.adoptions))
      for (const { setting, to } of changes)
        if (setting !== "latencyMs") expect(to >= 0 && to <= 1, setting).toBe(true);
  });

  it("isn't offered from totals alone", () => {
    const d = structuredClone(shop);
    const sim = d.simulations![0];
    const totals = readResults('{"metrics":{"http_reqs":{"count":200},"http_req_duration":{"med":45,"p(95)":50}}}');
    const { refused } = adoptable(d, sim, planLoadTest(d, sim), totals, play(d, withoutFaults(sim)));
    expect(refused.find((r) => r.node === "stock")?.why).toBe("file");
  });
});

it("stops a simulation that takes too long", () => {
  let now = 0;
  expect(() => play(shop, shop.simulations![0], () => (now += 20_000))).toThrow("too long");
});
