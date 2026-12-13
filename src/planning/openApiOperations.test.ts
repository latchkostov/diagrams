import { remainingRules } from "./remainingRules";
import { routingFixture, ROUTING_TABLE } from "../lab/routingFixture";
import { appendRules, shadowedRules } from "../model/routingEdits";
import { expect, it } from "vitest";
import { checkRouteMatch, HTTP_METHODS, ROUTING_LIMITS, type RouteMatch } from "../model/requestRouting";
import { OPEN_API_LIMITS } from "./openApiLimits";
import { parseOpenApiOperations } from "./openApiOperations";

const spec = (paths: unknown, openapi = "3.1.0") => JSON.stringify({ openapi, paths });

it("previews only editable matches, preserving source order within literals and templates", () => {
  const result = parseOpenApiOperations(
    spec(
      {
        "/pets/{id}": { get: { operationId: "getPet" }, parameters: [{ name: "id", example: 42 }] },
        "/pets/new": { PoSt: {}, get: {}, servers: [{ url: "https://example.invalid" }] },
        "/a/%2F/": { head: {}, description: "ignored", summary: "ignored", "x-test": {} },
        "/a/{name}": { delete: {} },
        "x-test": {},
      },
      "3.0.3",
    ),
  );
  expect(result.issues).toEqual([]);
  expect(result.operations.map((op) => op.key)).toEqual([
    "POST /pets/new",
    "GET /pets/new",
    "HEAD /a/%2F/",
    "GET /pets/{}",
    "DELETE /a/{}",
  ]);
  expect(result.operations[0].match).toEqual({ methods: ["POST"], path: { kind: "exact", value: "/pets/new" } });
  expect(result.operations[3]).toEqual({
    key: "GET /pets/{}",
    method: "GET",
    path: "/pets/{id}",
    operationId: "getPet",
    match: { methods: ["GET"], path: { kind: "template", value: "/pets/{id}" } },
  });
  for (const { match } of result.operations) checkRouteMatch(match, "preview");
});

it("accepts every router method on a root path", () => {
  const item = Object.fromEntries(HTTP_METHODS.map((m) => [m.toLowerCase(), {}]));
  expect(parseOpenApiOperations(spec({ "/": item })).operations.map((o) => o.method)).toEqual(HTTP_METHODS);
});

it("flags equivalent matches in the file and existing rules without conflating different predicates", () => {
  const existing: RouteMatch[] = [
    { methods: ["GET"], path: { kind: "template", value: "/a/{key}" }, headers: {} },
    { methods: ["POST"], path: { kind: "exact", value: "/a" }, hosts: ["example.org"] },
    { methods: ["POST"], path: { kind: "prefix", value: "/a" } },
  ];
  const result = parseOpenApiOperations(
    spec({ "/a/{id}": { get: {}, post: {} }, "/a/{other}": { post: {} }, "/a": { post: {}, POST: {} } }),
    existing,
  );
  expect(result.operations.map((o) => o.key)).toEqual(["POST /a", "POST /a/{}"]);
  expect(result.issues).toEqual([
    { code: "duplicate", path: "/a/{id}", method: "GET" },
    { code: "duplicate", path: "/a/{other}", method: "POST" },
    { code: "duplicate", path: "/a", method: "POST" },
  ]);
});

it("reports local and external refs and invalid operations while retaining valid siblings", () => {
  const result = parseOpenApiOperations(
    spec({
      "/remote": { $ref: "https://example.invalid/path", get: {} },
      "/bad": null,
      "/mixed": { get: { $ref: "#/paths/~1mixed/get" }, connect: {}, post: [], put: { operationId: 4 }, trace: {} },
    }),
  );
  expect(result.operations.map((o) => o.key)).toEqual(["TRACE /mixed"]);
  expect(result.issues).toEqual([
    { code: "ref", path: "/remote" },
    { code: "path", path: "/bad" },
    { code: "ref", path: "/mixed", method: "GET" },
    { code: "method", path: "/mixed", method: "connect" },
    { code: "operation", path: "/mixed", method: "POST" },
    { code: "operation", path: "/mixed", method: "PUT" },
  ]);
});

it.each(["relative", "/a b", "/a?q", "/a#b", "/a/{id}.json", "/{}", "/{bad-name}", "/a}", "/" + "a".repeat(200)])(
  "uses gateway path validation for %s",
  (path) => {
    const result = parseOpenApiOperations(spec({ [path]: { get: {} } }));
    expect(result.operations).toEqual([]);
    expect(result.issues).toMatchObject([{ code: "path", path: path.slice(0, ROUTING_LIMITS.text) }]);
  },
);

it.each([
  ["{", "json"],
  ["null", "version"],
  [spec({}, "3.10.0"), "version"],
  [spec({}, "3.0.bad"), "version"],
  [spec([]), "paths"],
  [spec({ $ref: "#/paths" }), "ref"],
])("rejects unusable documents (%s)", (source, code) => {
  expect(parseOpenApiOperations(source)).toEqual({ operations: [], issues: [{ code }] });
});

it("bounds UTF-8 bytes, labels, preview and diagnostics without silently importing a partial list", () => {
  const huge = "é".repeat(OPEN_API_LIMITS.bytes / 2);
  expect(parseOpenApiOperations(JSON.stringify(huge)).issues).toEqual([{ code: "tooLarge" }]);
  const long = "a".repeat(ROUTING_LIMITS.text + 1);
  expect(parseOpenApiOperations(spec({ "/": { get: { operationId: long } } })).issues[0].code).toBe("operation");
  const paths = Object.fromEntries(
    Array.from({ length: OPEN_API_LIMITS.operations }, (_, i) => [`/${i}`, { get: {} }]),
  );
  expect(parseOpenApiOperations(spec(paths)).operations).toHaveLength(OPEN_API_LIMITS.operations);
  expect(parseOpenApiOperations(spec({ ...paths, "/extra": null }))).toEqual({
    operations: [],
    issues: [{ code: "limit" }],
  });
});

it("recognizes multi-method and unrestricted matches, and warns about earlier templates", () => {
  const template = { kind: "template", value: "/orders/{id}" } as const;
  const existing: RouteMatch[] = [
    { methods: ["GET", "PUT"], path: template },
    { path: { kind: "exact", value: "/health" } },
  ];
  const result = parseOpenApiOperations(
    spec({
      "/orders/{name}": { get: {}, put: {}, post: {} },
      "/orders/latest": { get: {} },
      "/orders/": { get: {} },
      "/health": { head: {} },
    }),
    existing,
  );
  expect(result.issues.map((i) => i.method)).toEqual(["GET", "PUT", "HEAD"]);
  expect(result.operations.map((op) => [op.key, op.shadowedBy])).toEqual([
    ["GET /orders/latest", 0],
    ["GET /orders/", undefined],
    ["POST /orders/{}", undefined],
  ]);
  const table = {
    rules: existing.map((match, i) => ({ id: "rule-" + (i + 3), match, targets: [{ edgeId: "a", weight: 1 }] })),
    default: { targets: [{ edgeId: "b", weight: 1 }] },
  };
  const next = appendRules(
    table,
    result.operations.map(({ match }) => ({ match })),
    ["c"],
  );
  expect(next.rules.map((r) => r.id)).toEqual(["rule-3", "rule-4", "rule-5", "rule-6", "rule-7"]);
  expect(next.default).toBe(table.default);
  expect(table.rules).toHaveLength(2);
  expect(shadowedRules(next)).toEqual(new Map([[2, 0]]));
});

it("counts empty paths and ignored extensions toward the input work limit", () => {
  const empty = Object.fromEntries(Array.from({ length: OPEN_API_LIMITS.entries + 1 }, (_, i) => ["/path-" + i, {}]));
  const extensions = Object.fromEntries(Object.keys(empty).map((k) => ["x-" + k, {}]));
  for (const paths of [empty, extensions, { "/": extensions }])
    expect(parseOpenApiOperations(spec(paths))).toEqual({ operations: [], issues: [{ code: "entries" }] });
});

it("limits imports by both table room and saved simulation overrides", () => {
  const full = { rules: Array.from({ length: 256 }, (_, i) => ({ ...ROUTING_TABLE.rules[0], id: "rule-" + i })) };
  const doc = routingFixture();
  expect(remainingRules(doc, ROUTING_TABLE)).toBe(254);
  expect(remainingRules(doc, full)).toBe(0);
  doc.simulations = Array.from({ length: 16 }, (_, i) => ({
    id: "run-" + i,
    title: "Run " + i,
    traffic: [],
    setup: { props: { kong: { routeTable: { rules: full.rules.slice(0, 255) } } } },
    timeline: [
      {
        atMs: 1,
        action: {
          do: "props" as const,
          node: "kong",
          props: { routeTable: { rules: i < 13 ? full.rules.slice(0, 1) : [] } },
        },
      },
    ],
  }));
  expect(remainingRules(doc, ROUTING_TABLE)).toBe(1);
});

it("orders narrower templates before catch-alls while retaining ties in file order", () => {
  const { operations } = parseOpenApiOperations(
    spec({
      "/{tenant}/{id}": { get: {} },
      "/pets/{id}": { get: {} },
      "/orders/{id}": { get: {} },
      "/pets/latest": { get: {} },
    }),
  );
  expect(operations.map((op) => op.path)).toEqual(["/pets/latest", "/pets/{id}", "/orders/{id}", "/{tenant}/{id}"]);
  const imported = appendRules(
    { rules: [] },
    operations.map(({ match }) => ({ match })),
    ["pets"],
  );
  expect(shadowedRules(imported).size).toBe(0);
});
