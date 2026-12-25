import { describe, expect, it } from "vitest";
import { loadTestShop as shop } from "../lab/loadTestFixture";
import type { DiagramFile, Expectation, Simulation } from "../model/types";
import { peakTogether, timeUnitFor } from "./load";
import { planLoadTest, type Note } from "./plan";

const [sale, inside] = shop.simulations!;
const planOf = (change: (d: DiagramFile, sim: Simulation) => void) => {
  const d = structuredClone(shop);
  change(d, d.simulations![0]);
  return planLoadTest(d, d.simulations![0]);
};
const kinds = (notes: Note[]) => notes.map((n) => n.kind);
const expectation = (patch: Partial<Expectation>): Expectation => ({
  id: "x",
  label: "X",
  metric: { node: "web", field: "p95" },
  op: "<",
  value: 1,
  ...patch,
});
const why = (patch: Partial<Expectation>, change: (d: DiagramFile) => void = () => {}) => {
  const [check] = planOf((d, sim) => {
    change(d);
    sim.expectations = [expectation(patch)];
  }).checks;
  return "why" in check ? check.why : `${check.tag} ${check.seen}`;
};

describe("what is sent", () => {
  it("is one scenario for each traffic entry and request connection", () => {
    const plan = planLoadTest(shop, sale);
    expect(plan.scenarios.map((s) => [s.source, s.target, s.requests.length])).toEqual([
      ["s1", "t1", 3],
      ["s2", "t2", 1],
    ]);
    expect(plan.targets.map((x) => x.covered)).toEqual([true, true]);
    expect(plan.peak).toBe(70);
  });

  it("isn't traffic from inside, and says so", () => {
    const plan = planLoadTest(shop, inside);
    expect(plan.scenarios).toEqual([]);
    expect(plan.notes).toEqual([{ kind: "startsInside", node: "Emails" }]);
  });

  it("isn't messages, databases or blocked connections", () => {
    expect(kinds(planOf((d) => void (d.edges[0].kind = "async")).notes)).toContain("message");
    expect(kinds(planOf((d) => void (d.edges[1].props = { deny: true })).notes)).toContain("denied");
    expect(kinds(planOf((d) => void Object.assign(d.edges[1], { to: "db", label: undefined })).notes)).toContain(
      "store",
    );
    expect(kinds(planOf((d) => void d.edges.splice(1, 1)).notes)).toContain("noConnection");
  });

  it("follows the simulation's own settings", () => {
    const plan = planOf((d, sim) => {
      sim.setup = { props: { web: { trafficMix: { mode: "shares", entries: [{ routeId: "view", share: 1 }] } } } };
      sim.multipliers = { traffic: 2 };
      d.edges[1].props = { share: 0.5 };
    });
    expect(plan.requests.map((r) => r.path)).toEqual(["/products/42", "/stock/1"]);
    expect(plan.scenarios[1].load).toMatchObject({ pieces: [{ r0: 20 }] });
  });

  it("sends only the part of the mix a connection takes", () => {
    const plan = planOf((d) => void (d.edges[0].props = { requestFilter: { methods: ["GET"] } }));
    expect(plan.scenarios[0].requests.map((r) => r.share)).toEqual([expect.closeTo(2 / 3), expect.closeTo(1 / 3)]);
    expect(plan.scenarios[0].load).toMatchObject({ pieces: [{ r1: expect.closeTo(45) }, {}, {}] });
  });

  it("takes an endpoint the connection names, and a burst from the timeline", () => {
    const plan = planOf((d, sim) => {
      d.nodes[3].props!.endpoints = [{ id: "put", method: "PUT", path: "/stock/{id}/count" }];
      d.edges[1].props = { endpointId: "put" };
      sim.timeline = [{ atMs: 2000, action: { do: "inject", node: "partner", count: 30, spreadMs: 1000 } }];
    });
    expect(plan.requests.at(-1)).toMatchObject({ method: "PUT", path: "/stock/1/count", body: true });
    expect(plan.scenarios.at(-1)!.load).toEqual({ kind: "burst", atMs: 2000, spreadMs: 1000, count: 30 });
  });

  it("never lets a path lead to another host", () => {
    const pathOf = (path: string) =>
      planOf((d) => void (d.planning!.requestRoutes![2].address.path = path)).requests.find((r) => r.method === "POST")
        ?.path;
    expect(pathOf("/@evil.example")).toBe("/@evil.example");
    for (const path of ["//evil.example/x", "/\\evil.example", "/%2F%2Fevil", "https://evil.example/"])
      expect(pathOf(path), path).toBeUndefined();
  });

  it("keeps secrets in the environment, by name and by look", () => {
    const plan = planOf((d) => {
      d.planning!.requestRoutes![0].address.headers = {
        Authorization: "Bearer abc",
        "X-Trace": "Basic dXNlcjpwYXNz",
        Accept: "application/json",
        Host: "evil.example",
      };
      d.planning!.requestRoutes![0].address.query = { api_key: "123", page: "2" };
    });
    expect(plan.requests[0].headers).toEqual([
      { name: "Authorization", env: "SECRET_SHOP_API__AUTHORIZATION" },
      { name: "X-Trace", env: "SECRET_SHOP_API__X_TRACE" },
      { name: "Accept", value: "application/json" },
    ]);
    expect(plan.requests[0].query).toEqual([
      { name: "api_key", env: "SECRET_SHOP_API__API_KEY" },
      { name: "page", value: "2" },
    ]);
  });

  it("warns about a rate one computer may not reach, and somebody else's service", () => {
    const plan = planOf((d, sim) => {
      sim.multipliers = { traffic: 100 };
      d.nodes[3].stencil = "stripe";
    });
    expect(kinds(plan.notes)).toEqual(expect.arrayContaining(["highRate", "manyUsers", "outside"]));
    expect(Math.max(...plan.scenarios.map((s) => s.vus))).toBe(2000);
  });

  it("has users enough for slow answers, and room for slower ones", () => {
    const users = (change: (d: DiagramFile, sim: Simulation) => void) => {
      const { vus, maxVus } = planOf(change).scenarios.at(-1)!;
      return [vus, maxVus];
    };
    // 20 a second: two seconds' worth of them, up to k6's own limit of a minute, but never more than there are requests.
    expect(users(() => {})).toEqual([41, 201]);
    expect(users((d) => void (d.nodes[3].props!.latencyMs = 1500))).toEqual([91, 201]);
    // Nobody waits for longer than the deadline.
    const deadline = (ms: number) => (d: DiagramFile) => void (d.edges[1].props = { caller: { deadlineMs: ms } });
    expect(users(deadline(500))).toEqual([11, 11]);
    expect(users(deadline(5000))).toEqual([41, 101]);
    // What the component asks others for takes time too.
    expect(
      users((d) => {
        d.edges.push({ id: "x", from: "stock", to: "db", kind: "sync" });
        d.nodes[4].props!.latencyMs = 1470;
      }),
    ).toEqual([91, 201]);
  });

  it("adds up the times behind a component once each, however many ways lead there", () => {
    /** A client, then layers of services in which each calls all of the next: width ** depth ways through. */
    const layers = (width: number, depth: number, latencyMs: number) => {
      let reads = 0;
      const props = {
        get latencyMs() {
          reads++;
          return latencyMs;
        },
      };
      const d = structuredClone(shop);
      const id = (layer: number, i: number) => `n${layer}-${i}`;
      const all = Array.from({ length: width * depth }, (_, n) => [Math.floor(n / width), n % width]);
      d.nodes = [
        d.nodes[1],
        ...all.map(([l, i]) => ({ id: id(l, i), stencil: "service.node", label: "", x: 0, y: 0, props })),
      ];
      const call = (from: string, to: string) => ({ id: `${from}>${to}`, from, to, kind: "sync" as const });
      d.edges = [
        call("partner", id(0, 0)),
        ...all.flatMap(([l, i]) =>
          l + 1 < depth ? Array.from({ length: width }, (_, k) => call(id(l, i), id(l + 1, k))) : [],
        ),
      ];
      const start = performance.now();
      reads = 0;
      const [scenario] = planLoadTest(d, d.simulations![0]).scenarios;
      return { vus: scenario.vus, reads, ms: performance.now() - start };
    };
    // 1 + 2 + 4 services of 300 ms, one after another, three times over: 6.3 s at 20 a second.
    expect(layers(2, 3, 300).vus).toBe(127);
    // Each once; the client calls one of the first layer. With every way walked it's two million, and the next never ends.
    expect(layers(2, 22, 0).reads).toBe(43);
    const wide = layers(30, 40, 0);
    expect(wide).toMatchObject({ vus: 41, reads: 1171 });
    // Milliseconds, really.
    expect(wide.ms).toBeLessThan(5000);
    // One long chain: no depth is too much, and what is far down counts.
    expect(layers(1, 20_000, 1).vus).toBe(201);
  });

  it("isn't confused by services that call each other", () => {
    const { vus } = planOf((d) => {
      d.nodes[3].props!.latencyMs = 1000;
      d.edges.push(
        { id: "x", from: "stock", to: "mailer", kind: "sync" },
        { id: "y", from: "mailer", to: "stock", kind: "sync" },
      );
      d.nodes[6].props!.latencyMs = 500;
    }).scenarios.at(-1)!;
    expect(vus).toBe(91);
  });

  it("sends nothing over a blocked connection, and is whole without it", () => {
    const expectations = [
      expectation({ id: "a", metric: { node: "partner", field: "p95" } }),
      expectation({ id: "b", metric: { node: "stock", field: "p95" } }),
      expectation({ id: "c", metric: { node: "stock", field: "throughput" } }),
    ];
    const plan = planOf((d, sim) => {
      sim.expectations = expectations;
      const deny = { from: "partner", kind: "sync", props: { deny: true } } as const;
      d.edges.push({ ...deny, id: "x", to: "db" }, { ...deny, id: "y", to: "stock" });
    });
    expect(plan.notes.filter((n) => n.kind === "denied")).toHaveLength(2);
    expect(plan.sources[1].partly).toBe(false);
    expect(plan.targets[1].covered).toBe(true);
    expect(plan.checks).toEqual(planOf((_, sim) => void (sim.expectations = expectations)).checks);
    expect(plan.checks.slice(0, 2)).toMatchObject([{ seen: "p95" }, { seen: "p95" }]);
  });

  it("names a burst of which less than one request is left", () => {
    const burst = (count: number, share: number, traffic = 1, durationMs?: number) =>
      planOf((d, sim) => {
        d.edges[1].props = { share };
        sim.traffic = [{ id: "t", node: "partner", shape: { kind: "burst", count, atMs: 500, spreadMs: 1000 } }];
        sim.timeline = [];
        sim.multipliers = { traffic };
        if (durationMs) sim.durationMs = durationMs;
      });
    for (const plan of [burst(1, 0.5), burst(1, 1, 0.5), burst(3, 1, 1, 600)]) {
      expect(plan.scenarios).toEqual([]);
      expect(kinds(plan.notes)).toEqual(["tooFew"]);
    }
    expect(burst(2, 0.5).count).toBe(1);
    // Nothing is planned here, so nothing is missing.
    for (const plan of [burst(0, 1), burst(5, 1, 0), burst(5, 1, 1, 400)]) expect(plan.notes).toEqual([]);
  });

  it("leaves out what is less than one request, or more than k6 can send", () => {
    const rate = (ratePerSec: number, traffic = 1) =>
      planOf((_, sim) => {
        sim.traffic = [{ id: "t", node: "partner", shape: { kind: "constant", ratePerSec, durationMs: 60_000 } }];
        sim.multipliers = { traffic };
      });
    expect(rate(0.003858).scenarios).toEqual([]);
    expect(kinds(rate(0.003858).notes)).toEqual(["tooFew", "step"]);
    for (const plan of [rate(1e308, 10), rate(1e6)]) {
      expect(plan.scenarios).toEqual([]);
      expect(kinds(plan.notes)).toEqual(["tooMany", "step"]);
    }
    expect(rate(1 / 30).count).toBe(2);
  });

  it("knows its own plan again, and a changed one", () => {
    const { id } = planLoadTest(shop, sale);
    expect(planOf(() => {}).id).toBe(id);
    expect(planOf((d) => void (d.nodes[0].x = 9)).id).toBe(id);
    expect(planOf((_, sim) => void (sim.multipliers = { traffic: 2 })).id).not.toBe(id);
    expect(planOf((_, sim) => void (sim.expectations![0].value = 1)).id).not.toBe(id);
    // The service without its database is another one. With another time it's the same: that is what a test is for.
    expect(planOf((d) => void d.edges.splice(2, 1)).id).not.toBe(id);
    expect(planOf((d) => void (d.nodes[2].props!.latencyMs = 500)).id).toBe(id);
  });
});

describe("what a client can check", () => {
  it("is its own waiting and losses, and all a component got from it", () => {
    expect(why({})).toBe("s1 p95");
    expect(why({ metric: { node: "web", field: "timedOut" } })).toBe("s1 timedOut");
    expect(why({ metric: { node: "api", field: "rejected" } })).toBe("t1 refused");
  });
  it("isn't what's inside, shared, changing or over in a moment", () => {
    expect(why({ metric: { system: "inSystem" } })).toBe("inside");
    expect(why({ metric: { node: "api", field: "backlog" } })).toBe("inside");
    expect(why({ metric: { node: "db", field: "processed" } })).toBe("notSent");
    expect(why({ metric: { node: "web", field: "goodput" } })).toBe("changing");
    // By the end the partner has long stopped sending, unless the simulation stops with it.
    const rate = { metric: { node: "partner", field: "goodput" }, op: ">=" } as const;
    expect(why(rate)).toBe("moment");
    expect(why(rate, (d) => void (d.simulations![0].durationMs = 10_000))).toBe("s2 rate");
    expect(why({ when: "at", atMs: 5 })).toBe("moment");
    expect(why({ when: "eventually" })).toBe("moment");
    // The simulation looks at each moment here, and k6 only at the end.
    expect(why({ when: "always" })).toBe("moment");
    const failed = { metric: { node: "api", field: "failed" } } as const;
    expect(why({ ...failed, op: ">=", value: 10, when: "always" })).toBe("moment");
    expect(why({ ...failed, op: "==", value: 3, when: "always" })).toBe("moment");
    expect(why({ ...failed, op: "==", value: 0, when: "always" })).toBe("t1 failed");
    expect(why({ ...failed, op: "<", value: 10, when: "always" })).toBe("t1 failed");
    const stops = (d: DiagramFile) => void (d.simulations![0].durationMs = 10_000);
    expect(why({ ...rate, when: "eventually" }, stops)).toBe("moment");
    expect(why({ ...rate, when: "always" }, stops)).toBe("moment");
    expect(why({ op: "~" as "<" })).toBe("unclear");
    expect(why({ value: Infinity })).toBe("unclear");
    expect(why({ metric: { node: "web", field: "constructor" as "p95" } })).toBe("inside");
    expect(why({ metric: { node: "api", field: "processed" }, op: ">=", when: "eventually" })).toBe("t1 answered");
    expect(
      why(
        { metric: { node: "stock", field: "p95" } },
        (d) => void d.edges.push({ id: "e9", from: "api", to: "stock", kind: "sync" }),
      ),
    ).toBe("others");
  });
});

it("finds a time unit that keeps every rate, and the peak of several loads", () => {
  expect(timeUnitFor([20, 0])).toBe(1);
  expect(timeUnitFor([12.5])).toBe(10);
  expect(timeUnitFor([0.35, 7])).toBe(100);
  const piece = (from: number, to: number, r0: number, r1: number) => ({
    kind: "curve" as const,
    pieces: [{ from, to, r0, r1 }],
  });
  expect(peakTogether([piece(0, 1000, 0, 10), piece(500, 2000, 20, 20)])).toBe(30);
  expect(peakTogether([])).toBe(0);
});
