import { afterEach, expect, it, vi } from "vitest";
import { YAML_LIMITS, yamlBudgetProblem } from "../interop/inputBudget";
import type { RouteMatch } from "../model/requestRouting";
import { OPEN_API_LIMITS } from "./openApiLimits";
import { parseOpenApiOperations } from "./openApiOperations";
import { parseOpenApiYaml } from "./openApiYaml";

const valid = "openapi: 3.1.0\npaths: {/live: {get: {}}}\n";
const overBudget = { operations: [], issues: [{ code: "yamlBudget" }] };
const rejected = { operations: [], issues: [{ code: "yaml" }] };
afterEach(() => vi.unstubAllGlobals());

it("shares JSON order, validation, duplicate detection and shadow warnings", () => {
  const existing: RouteMatch[] = [{ methods: ["GET"], path: { kind: "template", value: "/pets/{key}" } }];
  const yaml = `---
openapi: 3.0.3
paths:
  /pets/{id}:
    get: {}
    post: &create
      operationId: createPet
      responses:
        200: { description: OK }
  /pets/new:
    get: {}
    POST: *create
    delete: {operationId: 123}
  /pets/{name}:
    post: {}
...
`;
  const json = `{"openapi":"3.0.3","paths":{
    "/pets/{id}":{"get":{},"post":{"operationId":"createPet"}},
    "/pets/new":{"get":{},"POST":{"operationId":"createPet"},"delete":{"operationId":123}},
    "/pets/{name}":{"post":{}}
  }}`;
  const result = parseOpenApiYaml(yaml, existing);
  expect(result).toEqual(parseOpenApiOperations(json, existing));
  expect(result.operations[0]).toMatchObject({ key: "GET /pets/new", shadowedBy: 0 });
  expect(parseOpenApiOperations(yaml).issues).toEqual([{ code: "json" }]);
});

it("ignores schemas and servers, skips refs at the route boundary and never fetches", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const result = parseOpenApiYaml(`openapi: 3.1.0
servers: [{ url: 'https://example.invalid' }]
paths:
  /remote: { $ref: 'https://example.invalid/path' }
  /local:
    post: { $ref: '#/paths/x' }
    get:
      responses: { 200: { $ref: 'https://example.invalid/schema' } }
components:
  schemas:
    Loop: { $ref: '#/components/schemas/Loop' }
    __proto__: { openapiPolluted: true }
`);
  expect(result.operations.map((op) => op.key)).toEqual(["GET /local"]);
  expect(result.issues).toEqual([
    { code: "ref", path: "/remote" },
    { code: "ref", path: "/local", method: "POST" },
  ]);
  expect(fetch).not.toHaveBeenCalled();
  expect(Object.prototype).not.toHaveProperty("openapiPolluted");
});

it.each([
  ["comments only", "# no document"],
  ["second document", valid + "---\n" + valid],
  ["empty trailing document", valid + "---\n"],
  ["empty leading document", "---\n---\n" + valid],
  ["syntax", valid + "broken: ["],
  ["duplicate key", valid + "paths: {}"],
  ["duplicate quoted key", valid + "definitions: {a: {}, 'a': {}}"],
  ["duplicate numeric response", valid + "responses: {200: ok, '200': no}"],
  ["complex key", valid + "? [one, two]\n: value"],
  ["extension tag", valid + "x: !include local.yaml"],
  ["unresolved alias", valid + "x: *unknown"],
])("rejects %s without returning source text or partial matches", (_, text) => {
  expect(parseOpenApiYaml(text)).toEqual(rejected);
});

it("accepts repeated small aliases across independent anchors", () => {
  const groups = Array.from(
    { length: 60 },
    (_, i) => "x-" + i + ": [&r" + i + " {code: ok}, *r" + i + ", *r" + i + "]\n",
  );
  expect(parseOpenApiYaml(valid + groups.join("")).operations).toHaveLength(1);
});

it("caps raw aliases as well as multiplicative expansion in ignored data", () => {
  const refs = (name: string, n: number) =>
    Array(n)
      .fill("*" + name)
      .join(", ");
  expect(parseOpenApiYaml(valid + `x: &x {}\ny: [${refs("x", 2001)}]`)).toEqual(overBudget);
  expect(parseOpenApiYaml(valid + `x: &x [1]\ny: &y [${refs("x", 10)}]\nz: [${refs("y", 10)}]`)).toEqual(rejected);
});

it("bounds dense token streams before composing a tree and skips scalar payloads", () => {
  expect(parseOpenApiYaml(valid + "#\n".repeat(YAML_LIMITS.maxNodes * 5 + 1))).toEqual(overBudget);
  const lines = Array.from({ length: YAML_LIMITS.maxAliasCount + 1 }, (_, i) => "x-" + i + ": |-\n  *literal\n");
  expect(parseOpenApiYaml(valid + lines.join("")).operations).toHaveLength(1);
});

it("counts graph depth and nodes even for compact aliased data", () => {
  const deep = (count: number) => valid + "components: " + "[".repeat(count) + "]".repeat(count);
  expect(parseOpenApiYaml(deep(YAML_LIMITS.maxDepth - 1)).operations).toHaveLength(1);
  expect(parseOpenApiYaml(deep(YAML_LIMITS.maxDepth))).toEqual(overBudget);
  expect(parseOpenApiYaml(deep(YAML_LIMITS.maxDepth + 1))).toEqual(overBudget);
  expect(parseOpenApiYaml(valid + "components: &a [*a]")).toEqual(overBudget);
  const many = Array(3000).fill("1").join(",");
  const copies = Array(70).fill("*x").join(",");
  expect(parseOpenApiYaml(valid + `x: &x [${many}]\ny: [${copies}]`)).toEqual(overBudget);
  expect(yamlBudgetProblem(Array(YAML_LIMITS.maxNodes - 1).fill(null))).toBeUndefined();
  expect(yamlBudgetProblem(Array(YAML_LIMITS.maxNodes).fill(null))).toBe("nodes");
});

it("checks UTF-8 bytes before parsing and retains shared work limits", () => {
  expect(parseOpenApiYaml(valid + "#" + "é".repeat(OPEN_API_LIMITS.bytes / 2)).issues).toEqual([{ code: "tooLarge" }]);
  const source = (count: number, key: string) =>
    "openapi: 3.1.0\npaths:\n" + Array.from({ length: count }, (_, i) => `  ${key}${i}: {get: {}}\n`).join("");
  expect(parseOpenApiYaml(source(OPEN_API_LIMITS.operations + 1, "/"))).toEqual({
    operations: [],
    issues: [{ code: "limit" }],
  });
  expect(parseOpenApiYaml(source(OPEN_API_LIMITS.entries + 1, "x-"))).toEqual({
    operations: [],
    issues: [{ code: "entries" }],
  });
});

it("reports the shared version and paths diagnostics after successful parsing", () => {
  expect(parseOpenApiYaml("openapi: 2.0.0").issues).toEqual([{ code: "version" }]);
  expect(parseOpenApiYaml("openapi: 3.1.0\npaths: []").issues).toEqual([{ code: "paths" }]);
});

it("accepts block fields with enough indentation and comments to exceed four tokens per value", () => {
  const fields = Array.from({ length: 30 }, (_, i) => "    key" + i + ": title # field\n").join("");
  const schemas = Array.from({ length: 3000 }, (_, i) => "  Model" + i + ":\n" + fields).join("");
  expect(parseOpenApiYaml(valid + "components:\n" + schemas).operations).toHaveLength(1);
});
