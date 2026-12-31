import fc from "fast-check";
import { parseAst } from "vite";
import { describe, expect, it } from "vitest";
import { loadTestShop as shop } from "../lab/loadTestFixture";
import type { DiagramFile } from "../model/types";
import { runFakeK6 } from "./fakeK6";
import { planLoadTest } from "./plan";
import { checkRequest } from "./request";
import { runCommand, writeScript } from "./script";

// A diagram can be somebody else's. Whatever is in it, a target only ever gets its own address, token and secrets, and
// what can't be sent as it is written is left out and named.

const get = (path: unknown, more: object = {}) => checkRequest({ method: "GET", path, ...more });
const address = (path: unknown, more?: object) => get(path, more).address;

describe("the variables", () => {
  /** Services with labels, headers and query values of anybody's choosing, each called by one client. */
  type Target = { label: string; headers: string[]; query: string[] };
  const shopOf = (targets: Target[]): DiagramFile => ({
    format: "diagrams/v2",
    title: "Any",
    planning: {
      revision: "p3-w1",
      requestRoutes: targets.map((x, i) => ({
        id: `r${i}`,
        address: {
          method: "GET",
          path: "/",
          headers: Object.fromEntries(x.headers.map((h) => [h, "Bearer x"])),
          query: Object.fromEntries(x.query.map((h) => [h, "Bearer x"])),
        },
      })),
    },
    nodes: [
      { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 0 },
      ...targets.map((x, i) => ({ id: `n${i}`, stencil: "service.node", label: x.label, x: 300, y: i * 100 })),
    ],
    edges: targets.map((_, i) => ({
      id: `e${i}`,
      from: "web",
      to: `n${i}`,
      kind: "sync" as const,
      props: { requestRouteId: `r${i}` },
    })),
    simulations: [
      { id: "s", title: "S", seed: 1, traffic: [{ id: "t", node: "web", shape: { kind: "burst", count: 3 } }] },
    ],
  });

  /** Runs the script with a value of its own in every variable, and says which target got which of them. */
  function received(d: DiagramFile) {
    const plan = planLoadTest(d, d.simulations![0]);
    const script = writeScript(plan, d);
    const names = [...new Set([...script.matchAll(/(?:address\(|needed\(|__ENV\[)"([^"]+)"/g)].map((m) => m[1]))];
    const valueOf = (name: string) =>
      name.startsWith("BASE_URL") ? `http://${names.indexOf(name)}.test` : `<${name}>`;
    const env = Object.fromEntries(names.map((n) => [n, valueOf(n)]));
    const { requests } = runFakeK6(script, env);
    return { plan, names, requests, valueOf };
  }

  const piece = fc.constantFrom(
    ..."API,API T3,API_2,Shop API,shop-api,base-url,auth-token,BASE_URL,AUTH TOKEN SHOP API,SECRET,secret-api,A,A B,B C".split(
      ",",
    ),
    ..."C,A__B,_,2,T1,T2,خدمة,é,X-Api-Key,x_api_key,base-url-shop-api,auth-token-api,secret-api-2,constructor".split(
      ",",
    ),
  );
  const words = fc.oneof(
    piece,
    fc.array(piece, { minLength: 1, maxLength: 3 }).map((p) => p.join("-")),
    fc.string(),
  );
  const target = fc.record({
    label: words,
    headers: fc.array(words, { maxLength: 3 }),
    query: fc.array(words, { maxLength: 3 }),
  });

  it("belong to one target each, whatever the diagram calls things", () => {
    fc.assert(
      fc.property(fc.array(target, { minLength: 1, maxLength: 5 }), (targets) => {
        const { plan, names, requests, valueOf } = received(shopOf(targets));
        expect(plan.targets).toHaveLength(targets.length);
        const owner = new Map<string, string>();
        for (const x of plan.targets)
          for (const name of [x.url, x.token]) {
            expect(owner.has(name), name).toBe(false);
            owner.set(name, x.tag);
          }
        for (const r of plan.requests) {
          const fields = [...r.headers, ...r.query].flatMap((f) => ("env" in f ? [f.env] : []));
          // Never two fields of a request from one variable, either.
          expect(new Set(fields).size).toBe(fields.length);
          for (const name of fields) {
            expect(owner.get(name) ?? r.target, name).toBe(r.target);
            expect(name).toMatch(/^SECRET_[0-9A-Z_]+$/);
            owner.set(name, r.target);
          }
        }
        expect(requests.length).toBeGreaterThanOrEqual(targets.length);
        for (const request of requests) {
          const x = plan.targets.find((t) => request.url.startsWith(`${valueOf(t.url)}/`))!;
          expect(request.headers.Authorization).toBe(`Bearer ${valueOf(x.token)}`);
          const sent = decodeURIComponent(request.url) + JSON.stringify(request.headers);
          for (const name of names) if (owner.get(name) !== x.tag) expect(sent).not.toContain(valueOf(name));
        }
      }),
    );
  });

  it("aren't taken by a field named like another target's", () => {
    const { plan, requests } = received(
      shopOf([
        { label: "Shop API", headers: ["X-Api-Key"], query: [] },
        { label: "Stock", headers: ["X-Api-Key", "auth-token-shop-api"], query: ["base-url-shop-api"] },
      ]),
    );
    expect(plan.requests[1].headers).toEqual([
      { name: "X-Api-Key", env: "SECRET_STOCK__X_API_KEY" },
      { name: "auth-token-shop-api", env: "SECRET_STOCK__AUTH_TOKEN_SHOP_API" },
    ]);
    expect(JSON.stringify(requests.filter((r) => r.scenario.endsWith("2")))).not.toContain("<AUTH_TOKEN_SHOP_API>");
  });

  it("stay apart for targets that end up with one name", () => {
    const { plan } = received(
      shopOf(["API", "API T3", "API", "API 2"].map((label) => ({ label, headers: [], query: [] }))),
    );
    expect(plan.targets.map((x) => x.url)).toEqual([
      "BASE_URL_API",
      "BASE_URL_API_T3",
      "BASE_URL_API_2",
      "BASE_URL_API_2_2",
    ]);
  });
});

describe("a path", () => {
  it("stays under the address it is given", () => {
    for (const path of [
      "/../../admin",
      "/a/../../b",
      "/%2e%2e/b",
      "/%252e%252E/b",
      "/%25252e%25252e/b",
      "/a/..%2fb",
      "/a%2f..%2f..%2fb",
      "/a\\..\\b",
      "/..;/b",
      "/%zz/%2e%2e/b",
      "/./a",
      "//evil.example",
      "https://evil.example/",
      "a",
      "",
    ])
      expect(address(path), path).toBeUndefined();
    for (const path of ["/", "/a..b/...", "/v1.0/.well-known/x", "/a%2Fb", "/100%", "/caf\u00e9"])
      expect(address(path), path).toBeDefined();
    expect(address("/caf\u00e9/a b")!.path).toBe("/caf%C3%A9/a%20b");
  });

  it("shows no secret, in its query or in itself", () => {
    const a = address("/orders?token=supersecret999&api_key=sk_live_abcdefgh1234567890&page={page}&page=3", {
      query: { page: "2", size: "10" },
    })!;
    expect(a).toMatchObject({ path: "/orders", filled: true });
    expect(a.query).toEqual([
      { name: "token", secret: true },
      { name: "api_key", secret: true },
      { name: "page", value: "1" },
      { name: "page", value: "3" },
      { name: "page", value: "2" },
      { name: "size", value: "10" },
    ]);
    for (const path of ["/v1/sk_live_abcdefgh1234567890/x", "/a;token=abc", "/token=abc/x", "/user:pass@host/x"])
      expect(address(path), path).toBeUndefined();
  });
});

describe("the rest of a request", () => {
  it("has a method there is", () => {
    for (const method of ["GET /evil HTTP/1.1\r\n", "get", "FETCH", "", 5, null, undefined, "constructor"])
      expect(checkRequest({ method, path: "/" }).address, String(method)).toBeUndefined();
  });

  it("sends a query parameter as often as it's there", () => {
    const { address: a, odd } = get("/a?tag=red&tag=blue&tag=red", { query: { tag: "green" } });
    expect(a!.query.map((f) => "value" in f && [f.name, f.value])).toEqual([
      ["tag", "red"],
      ["tag", "blue"],
      ["tag", "red"],
      ["tag", "green"],
    ]);
    expect(odd).toEqual([]);
  });

  it("has headers a request can have, and names the others", () => {
    const { address: a, odd } = get("/", {
      headers: {
        Accept: "a/b",
        "X-Evil\r\nHost: evil.example": "v",
        " Host ": "evil.example",
        Host: "evil.example",
        "Content-Length": "5",
        "X-Break": "a\r\nHost: evil.example",
        "X-Number": 123,
        accept: "again",
        "": "x",
        ["__proto__"]: "x",
        "X-Pass": "hunter2",
      },
    });
    expect(a!.headers).toEqual([
      { name: "Accept", value: "a/b" },
      { name: "X-Pass", secret: true },
    ]);
    expect(odd).toHaveLength(9);
    expect(get("/", { headers: "x", query: [1] }).odd).toEqual(["query", "headers"]);
  });

  it("keeps what looks like a secret by its name, and what doesn't", () => {
    const secret = (name: string) => "secret" in address("/", { query: { [name]: "v" } })!.query[0];
    for (const name of [
      "pass",
      "bearer",
      "hmac",
      "db_pass",
      "access_token",
      "X-Pass",
      "dbpass",
      "userPass",
      "apikey",
      "authorization",
    ])
      expect(secret(name), name).toBe(true);
    for (const name of ["page", "author", "authors", "passenger", "sort_key", "bypass", "cacheBypass", "compass"])
      expect(secret(name), name).toBe(false);
  });

  it("names a host without the user and password before it", () => {
    expect(get("/", { host: "admin:MyRealPass123@prod.example:8443" }).address!.host).toBe("prod.example:8443");
    expect(get("/", { host: "https://a@b:c@shop.example" }).address!.host).toBe("shop.example");
    for (const host of [123, "a b", "shop.example/x?token=1", ""]) {
      const { address: a, odd } = get("/", { host });
      expect([a!.host, odd], String(host)).toEqual([undefined, ["host"]]);
    }
  });
});

describe("a diagram that isn't one the app writes", () => {
  const run = (change: (d: DiagramFile) => void) => {
    const d = structuredClone(shop);
    change(d);
    const plan = planLoadTest(d, d.simulations![0]);
    const script = plan.scenarios.length ? writeScript(plan, d) : "";
    if (script) expect(() => parseAst(script)).not.toThrow();
    return { plan, script };
  };

  it("leaves a request out with its share of the traffic, and says so", () => {
    const { plan, script } = run((d) => {
      d.planning!.requestRoutes![0].address.path = "/../admin?token=supersecret999";
      d.planning!.requestRoutes![2].address.headers = { "X\r\nHost: evil": "v", "X-Channel": "web" };
      d.planning!.requestRoutes![2].address.host = "admin:MyRealPass123@prod.example";
    });
    expect(plan.requests.map((r) => r.path)).toEqual(["/products/42", "/orders", "/stock/1"]);
    // 40% of 437 is what the other two are.
    expect(plan.count).toBe(175 + 200);
    expect(plan.notes.map((n) => n.kind)).toEqual(expect.arrayContaining(["request", "field"]));
    expect(script).toMatch(/Not in this script:[^]*Shoppers → Shop API: a request whose method or path isn't valid/);
    expect(script).not.toMatch(/supersecret999|MyRealPass123|\.\.\/admin/);
    // What the simulation says about all of it can't be checked against a part of it.
    expect(plan.sources[0].partly).toBe(true);
    expect(plan.checks[0]).toMatchObject({ why: "partly" });
    expect(plan.targets.map((x) => x.covered)).toEqual([false, true]);
  });

  it.each([[[1e-7]], ["1e-7"], [true], [null]])("can't check an expectation whose value is %j", (value) => {
    const { plan } = run((d) => void (d.simulations![0].expectations![0].value = value as never));
    expect(plan.checks[0]).toMatchObject({ why: "unclear" });
  });

  it("doesn't stop the dialog", () => {
    const junk = fc.oneof(fc.anything(), fc.constantFrom<unknown>(null, 5, "x", [], {}, [null], { id: "e" }, Infinity));
    const places: ((d: DiagramFile, x: never) => void)[] = [
      (d, x) => void (d.planning!.requestRoutes![0].address = x),
      (d, x) => void (d.planning!.requestRoutes![0].address.path = x),
      (d, x) => void (d.planning!.requestRoutes![0].address.method = x),
      (d, x) => void (d.planning!.requestRoutes![0].address.host = x),
      (d, x) => void (d.planning!.requestRoutes![0].address.headers = x),
      (d, x) => void (d.planning!.requestRoutes![0].address.headers = { Accept: x }),
      (d, x) => void (d.planning!.requestRoutes![0].address.query = { page: x }),
      (d, x) => void (d.planning!.requestRoutes![0] = x),
      (d, x) => void (d.nodes[3].props!.endpoints = x),
      (d, x) => {
        d.nodes[3].props!.endpoints = [{ id: "e", method: "GET", path: x }];
        d.edges[1].props = { endpointId: "e" };
      },
      (d, x) => void (d.edges[0].props = { caller: x }),
      (d, x) => void (d.edges[0].props = { share: x }),
      (d, x) => void (d.nodes[2].props!.latencyMs = x),
      (d, x) => void (d.simulations![0].traffic[0] = x),
      (d, x) => void (d.simulations![0].traffic[0].shape = { kind: "constant", ratePerSec: x, durationMs: 9000 }),
      (d, x) => void (d.simulations![0].traffic[0].shape = { kind: "ramp", stages: x }),
      (d, x) => void (d.simulations![0].multipliers = { traffic: x }),
      (d, x) => void (d.simulations![0].timeline = x),
      (d, x) => void (d.simulations![0].expectations = x),
      (d, x) => void (d.simulations![0].expectations = [x]),
      (d, x) => void (d.simulations![0].expectations![0].metric = x),
      (d, x) => void (d.simulations![0].expectations![0].value = x),
      (d, x) => void (d.simulations![0].expectations![0].op = x),
      (d, x) => void (d.simulations![0].expectations![0].label = x),
    ];
    fc.assert(
      fc.property(fc.constantFrom(...places), junk, (put, x) => {
        const { script } = run((d) => put(d, x as never));
        if (!script) return;
        const env = Object.fromEntries(
          [...script.matchAll(/(address|needed)\("([^"]+)"\)/g)].map(([, how, name]) => [
            name,
            how === "address" ? "http://127.0.0.1:9/v1/shop" : "x",
          ]),
        );
        for (const r of runFakeK6(script, env).requests)
          expect(new URL(r.url).href.startsWith("http://127.0.0.1:9/v1/shop/"), r.url).toBe(true);
      }),
    );
  });

  it("is a file in this folder when it's saved, not an option", () => {
    const plan = planLoadTest(shop, shop.simulations![0]);
    for (const [base, name] of [
      ["--out=json=/tmp/x", "out-json-tmp-x"],
      ["../../x", "x"],
      [".-.", "diagram"],
      ["Café", "Caf"],
    ])
      expect(runCommand(plan, base)).toMatch(new RegExp(` ${name}-?-load-test\\.js$`));
  });
});
