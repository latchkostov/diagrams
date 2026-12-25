import { parseAst } from "vite";
import { describe, expect, it } from "vitest";
import { loadTestShop as shop, shapes } from "../lab/loadTestFixture";
import type { DiagramFile, Simulation, TrafficShape } from "../model/types";
import { createEngine } from "../sim/engine";
import { createSimulationRun } from "../sim/simulation";
import { loadScript, msOf, runFakeK6 } from "./fakeK6";
import { planLoadTest } from "./plan";
import { readResults } from "./results";
import { quote, runCommand, writeScript } from "./script";

const ENV = {
  BASE_URL_SHOP_API: "http://127.0.0.1:1",
  BASE_URL_STOCK_SERVICE: "http://127.0.0.1:2/",
  SECRET_SHOP_API__X_API_KEY: "k",
};
const sale = shop.simulations![0];
const scriptOf = (d: DiagramFile = shop, sim: Simulation = d.simulations![0]) => writeScript(planLoadTest(d, sim), d);

/** One client and one service, sending `shape`. */
const single = (shape: TrafficShape, patch: Partial<Simulation> = {}): DiagramFile => ({
  format: "diagrams/v1",
  title: "One",
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 0 },
    { id: "api", stencil: "service.node", label: "API", x: 300, y: 0, props: { concurrency: 500, latencyMs: 5 } },
  ],
  edges: [{ id: "e", from: "web", to: "api", kind: "sync" }],
  simulations: [{ id: "s", title: "S", seed: 1, traffic: [{ id: "t", node: "web", shape }], ...patch }],
});

/** When the simulation itself sends each message. */
function planned(d: DiagramFile): number[] {
  const engine = createEngine({ seed: 1 });
  const out: number[] = [];
  const inject = engine.inject.bind(engine);
  engine.inject = (node, count, opts) => {
    const at = engine.metrics().time;
    for (let i = 0; i < count; i++) out.push(at + ((opts?.spreadMs ?? 0) * i) / count);
    inject(node, count, opts);
  };
  const run = createSimulationRun(d, d.simulations![0], { engine });
  engine.setTraffic(false);
  for (let i = 0; i < 700 && !run.state().done; i++) run.step(100);
  return out.sort((a, b) => a - b);
}

describe("the arrivals are the simulation's own", () => {
  it.each<[string, TrafficShape, Partial<Simulation>?]>([
    ["constant", shapes.constant],
    ["a slow constant", { kind: "constant", ratePerSec: 0.35, durationMs: 60_000 }],
    ["constant from later", { kind: "constant", ratePerSec: 12.5, fromMs: 3300, durationMs: 7000 }],
    ["a constant shorter than k6 allows", { kind: "constant", ratePerSec: 50, durationMs: 600 }],
    ["ramp", shapes.ramp],
    [
      "a ramp with a jump",
      {
        kind: "ramp",
        fromMs: 500,
        stages: [
          { durationMs: 0, targetRate: 30 },
          { durationMs: 4000, targetRate: 10 },
          { durationMs: 0, targetRate: 40 },
          { durationMs: 2000, targetRate: 40 },
        ],
      },
    ],
    ["spike", shapes.spike],
    ["a spike from nothing", { kind: "spike", baseRate: 0, peakRate: 80, atMs: 2000, peakMs: 1000, durationMs: 5000 }],
    ["burst", shapes.burst],
    ["a burst all at once", { kind: "burst", count: 200, atMs: 1000 }],
    ["a stopped simulation", shapes.ramp, { durationMs: 6500 }],
    ["more traffic", shapes.constant, { multipliers: { traffic: 1.5 } }],
  ])("%s", (_, shape, patch) => {
    const d = single(shape, patch);
    const sim = planned(d);
    const k6 = runFakeK6(scriptOf(d), { BASE_URL: "http://127.0.0.1:1" }).requests.map((r) => r.atMs);
    expect(Math.abs(k6.length - sim.length)).toBeLessThanOrEqual(1);
    expect(planLoadTest(d, d.simulations![0]).count).toBeGreaterThanOrEqual(sim.length - 1);
    // Never more than one request (and one tick, or the tenth of a second a burst is spread over) apart.
    const before = (times: number[], t: number) => times.filter((x) => x <= t).length;
    const burst = shape.kind === "burst" && !shape.spreadMs;
    for (let t = 0; t <= Math.max(...sim) + 200; t += 97) {
      expect(before(k6, t)).toBeGreaterThanOrEqual(before(sim, t - (burst ? 120 : 20)) - 1);
      expect(before(k6, t)).toBeLessThanOrEqual(before(sim, t + 20) + 1);
    }
  });

  it("sends each connection its share", () => {
    const d = single(shapes.constant);
    d.nodes.push({ id: "b", stencil: "service.node", label: "B", x: 300, y: 200 });
    d.edges[0].props = { share: 0.25 };
    d.edges.push({ id: "f", from: "web", to: "b", kind: "sync" });
    const { requests } = runFakeK6(scriptOf(d), { BASE_URL_API: "http://a", BASE_URL_B: "http://b" });
    expect(requests.filter((r) => r.url === "http://a/")).toHaveLength(50);
    expect(requests.filter((r) => r.url === "http://b/")).toHaveLength(200);
  });
});

describe("the script", () => {
  const script = scriptOf();
  const run = runFakeK6(script, ENV);

  it("parses as a module and is plain where it's code", () => {
    expect(() => parseAst(script)).not.toThrow();
    const code = script.split("\n").filter((l) => !/^\s*\/\//.test(l));
    expect(code.join("\n")).toMatch(/^[\x20-\x7e\n]*$/);
  });

  it("sends the mix in its proportions, evenly", () => {
    const web = run.requests.filter((r) => r.scenario.startsWith("Shoppers"));
    const of = (name: string) => web.filter((r) => r.tags.name === name).length / web.length;
    expect(of("GET /products")).toBeCloseTo(0.6, 1);
    expect(of("GET /products/42")).toBeCloseTo(0.3, 1);
    expect(of("POST /orders")).toBeCloseTo(0.1, 1);
  });

  it("asks for what the diagram says, with its deadline", () => {
    const list = run.requests.find((r) => r.tags.name === "GET /products")!;
    expect(list).toMatchObject({ url: "http://127.0.0.1:1/products?page=2", body: null, timeout: "2000ms" });
    const order = run.requests.find((r) => r.method === "POST")!;
    expect(order).toMatchObject({
      url: "http://127.0.0.1:1/orders",
      body: "{}",
      headers: { "X-Channel": "web", "X-Api-Key": "k", "Content-Type": "application/json" },
    });
    // From the connection's label; its parameter is filled in.
    expect(run.requests.find((r) => r.scenario.startsWith("Partner"))!.url).toBe("http://127.0.0.1:2/stock/1");
  });

  it("holds no address and no secret, and stops before it sends anything without them", () => {
    expect(script).not.toContain("not-a-real-key");
    expect(script).toContain("shop.example"); // only in a comment
    expect(script.split("\n").filter((l) => l.includes("shop.example") && !/^\s*\/\//.test(l))).toEqual([]);
    const load = (env: Record<string, string>) => () => loadScript(script, env, () => expect.unreachable());
    expect(load({})).toThrow("Set BASE_URL_SHOP_API");
    expect(load({ ...ENV, SECRET_SHOP_API__X_API_KEY: "" })).toThrow("Set SECRET_SHOP_API__X_API_KEY");
    expect(load({ ...ENV, BASE_URL_SHOP_API: "shop.example" })).toThrow("must start with http");
    expect(run.options.maxRedirects).toBe(0);
  });

  it("gives each target only its own token", () => {
    const { requests } = runFakeK6(script, { ...ENV, AUTH_TOKEN_SHOP_API: "abc" });
    for (const r of requests)
      expect(r.headers.Authorization).toBe(r.url.startsWith("http://127.0.0.1:1/") ? "Bearer abc" : undefined);
  });

  it("checks what a client can see and says why for the rest", () => {
    const { thresholds } = run.options;
    expect(thresholds["http_req_duration{source:s1}"]).toEqual(["p(95)<300", "max>=0"]);
    expect(thresholds["lost{source:s1}"]).toEqual(["count==0", "count>=0"]);
    expect(thresholds["answered{target:t2}"]).toEqual(["count>=190", "count>=0"]);
    expect(script).toMatch(/\/\/ - Emails don't pile up: only visible inside the system/);
    expect(script).toMatch(/\/\/ - After 6 sec: Orders goes down\. k6 can't do that/);
  });

  it("sends one authorization header, and every value of a repeated parameter", () => {
    const d = structuredClone(shop);
    d.edges[1].label = "";
    d.edges[1].props = { endpointId: "e" };
    d.nodes[3].props!.endpoints = [{ id: "e", method: "GET", path: "/items?tag=red&tag=blue&token=a&token=b" }];
    d.planning!.requestRoutes![2].address.headers = { authorization: "Bearer old" };
    const plan = planLoadTest(d, d.simulations![0]);
    const env = {
      BASE_URL_SHOP_API: "http://a",
      BASE_URL_STOCK_SERVICE: "http://b",
      SECRET_SHOP_API__AUTHORIZATION: "Basic own",
      SECRET_STOCK_SERVICE__TOKEN: "first",
      SECRET_STOCK_SERVICE__TOKEN_2: "second",
    };
    const sent = (more: object) => runFakeK6(writeScript(plan, d), { ...env, ...more }).requests;
    const [order] = sent({ AUTH_TOKEN_SHOP_API: "new" }).filter((r) => r.method === "POST");
    const authorization = (headers: object) =>
      Object.entries(headers).filter(([name]) => name.toLowerCase() === "authorization");
    expect(authorization(order.headers)).toEqual([["Authorization", "Bearer new"]]);
    const own = sent({}).find((r) => r.method === "POST")!;
    expect(authorization(own.headers)).toEqual([["authorization", "Basic own"]]);
    expect(sent({}).find((r) => r.url.startsWith("http://b"))!.url).toBe(
      "http://b/items?tag=red&tag=blue&token=first&token=second",
    );
  });

  it("keeps a request's own content type instead of sending two", () => {
    const d = structuredClone(shop);
    d.planning!.requestRoutes![2].address.headers = { "content-type": "application/vnd.shop+json" };
    const { requests } = runFakeK6(writeScript(planLoadTest(d, d.simulations![0]), d), {
      BASE_URL_SHOP_API: "http://a",
      BASE_URL_STOCK_SERVICE: "http://b",
    });
    const order = requests.find((r) => r.method === "POST")!;
    expect(Object.entries(order.headers).filter(([name]) => name.toLowerCase() === "content-type")).toEqual([
      ["content-type", "application/vnd.shop+json"],
    ]);
  });

  it("names every target's token", () => {
    expect(script).toContain("-e AUTH_TOKEN_SHOP_API=... if Shop API needs a token");
    expect(script).toContain("-e AUTH_TOKEN_STOCK_SERVICE=... if Stock service needs a token");
  });

  it("names every variable in the command", () => {
    expect(runCommand(planLoadTest(shop, sale), "corner-shop")).toBe(
      "k6 run -e BASE_URL_SHOP_API=https://staging.example.com -e BASE_URL_STOCK_SERVICE=https://staging.example.com -e SECRET_SHOP_API__X_API_KEY=... corner-shop-load-test.js",
    );
  });

  it("writes results that read back as the same plan", () => {
    const answers = runFakeK6(script, ENV, (r) =>
      r.method === "POST" ? { status: 503, ms: 5 } : { status: 200, ms: 80 },
    );
    const [name] = Object.keys(answers.files);
    expect(name).toBe("corner-shop-load-test-results.json");
    expect(answers.files.stdout).toContain("p95        80 ms");
    const results = readResults(answers.files[name]);
    expect(results.own).toMatchObject({ simulation: { id: "sale" }, plan: planLoadTest(shop, sale).id });
    expect(results.own!.sources.get("s1")).toBe("web");
    const web = results.parts.get("s1")!;
    const posts = answers.requests.filter((r) => r.method === "POST").length;
    expect(web).toMatchObject({ p50: 80, lost: posts });
    expect(web.ends).toMatchObject({ refused: posts, failed: 0 });
  });

  it("tells every way a request can end", () => {
    const ends = {
      200: "answered",
      302: "answered",
      404: "not_accepted",
      429: "refused",
      503: "refused",
      500: "failed",
      0: "failed",
    };
    const d = single({ kind: "burst", count: 1 });
    const count = (answer: { status: number; error_code?: number }) => {
      const { files } = runFakeK6(scriptOf(d), { BASE_URL: "http://a" }, () => answer);
      const { ends } = readResults(files["one-load-test-results.json"]).total;
      return Object.entries(ends!).flatMap(([k, n]) => (n && k !== "lost" ? [k] : []));
    };
    for (const [status, end] of Object.entries(ends)) expect(count({ status: Number(status) })).toEqual([end]);
    expect(count({ status: 0, error_code: 1050 })).toEqual(["timed_out"]);
  });
});

describe("names can't become code", () => {
  const nasty = [
    "*/ alert(1) //",
    '"); throw new Error("x"); ("',
    "line\nthrow 1\r\u2028throw 2\u2029throw 3",
    "`${__ENV.X}`",
    "\u202egnirts\u2066 x",
    "a\u200eb\u200fc\u061cd\u200be\u00adf",
    "خدمة الطلبات",
    "</script>",
    "\\",
    "__proto__",
    "\ud800",
    "",
  ];
  it.each(nasty)("%j", (name) => {
    const d: DiagramFile = structuredClone(shop);
    d.title = name;
    for (const n of d.nodes) n.label = name;
    const sim = d.simulations![0];
    sim.title = name;
    sim.traffic[0].label = name;
    for (const e of sim.expectations!) e.label = name;
    d.edges[1].label = `GET /${name.replace(/[\s?#]/g, "")}`;
    d.planning!.requestRoutes![2].address.headers = { [`X-${name}`]: name };
    const plan = planLoadTest(d, sim);
    const script = writeScript(plan, d);
    expect(() => parseAst(script)).not.toThrow();
    // eslint-disable-next-line no-control-regex -- what must not be in it
    const unseen = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f]/;
    expect(script).not.toMatch(unseen);
    const env = Object.fromEntries(plan.targets.map((x) => [x.url, "http://127.0.0.1:9"]));
    const { requests } = runFakeK6(script, env);
    expect(requests.length).toBeGreaterThan(100);
    for (const r of requests) expect(new URL(r.url).host).toBe("127.0.0.1:9");
    expect(new Set(plan.targets.map((x) => x.url)).size).toBe(plan.targets.length);
  });

  it("escapes everything but printable ASCII in a string", () => {
    const text = 'a"\\\n\u2028\u202e😀é';
    expect(quote(text)).toMatch(/^[\x20-\x7e]*$/);
    expect(JSON.parse(quote(text))).toBe(text);
  });
});

it("gives k6 durations and rates it takes, for every public example", async () => {
  const files = import.meta.glob<DiagramFile>("../examples/*.json", { eager: true, import: "default" });
  let scripts = 0;
  for (const [path, d] of Object.entries(files))
    for (const sim of d.simulations ?? []) {
      const plan = planLoadTest(d, sim);
      if (!plan.scenarios.length) {
        // Nothing to send is always explained.
        expect(plan.notes.length, `${path} ${sim.id}`).toBeGreaterThan(0);
        continue;
      }
      scripts++;
      const script = writeScript(plan, d);
      expect(() => parseAst(script), `${path} ${sim.id}`).not.toThrow();
      const env = Object.fromEntries(
        [...script.matchAll(/(?:needed|address)\("(\w+)"\)/g)].map((m) => [m[1], "http://x"]),
      );
      const { options } = loadScript(script, env, () => null);
      for (const [name, s] of Object.entries(options.scenarios)) {
        expect(name).toMatch(/^[0-9A-Za-z_-]+$/);
        expect(msOf(s.timeUnit)).toBeGreaterThan(0);
        for (const n of [s.rate ?? 0, s.startRate ?? 0, ...(s.stages ?? []).map((x) => x.target)])
          expect(Number.isInteger(n) && n >= 0, `${path} ${name} ${n}`).toBe(true);
      }
    }
  expect(scripts).toBeGreaterThan(40);
});
