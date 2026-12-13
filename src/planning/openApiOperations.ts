import {
  checkRouteMatch,
  HTTP_METHODS,
  ROUTING_LIMITS,
  type HttpMethod,
  type RouteMatch,
} from "../model/requestRouting";
import { coversPath, pathPattern } from "../model/routeCoverage";
import { OPEN_API_LIMITS } from "./openApiLimits";

export interface OpenApiOperation {
  key: string;
  method: HttpMethod;
  path: string;
  operationId?: string;
  shadowedBy?: number;
  match: RouteMatch;
}

export interface OpenApiIssue {
  code:
    | "read"
    | "tooLarge"
    | "json"
    | "yaml"
    | "yamlBudget"
    | "version"
    | "paths"
    | "limit"
    | "entries"
    | "ref"
    | "path"
    | "method"
    | "operation"
    | "duplicate";
  path?: string;
  method?: string;
}

export interface OpenApiPreview {
  operations: OpenApiOperation[];
  issues: OpenApiIssue[];
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const metadata = new Set(["summary", "description", "servers", "parameters"]);
export const failure = (code: OpenApiIssue["code"]): OpenApiPreview => ({ operations: [], issues: [{ code }] });

// The matcher treats each parameter as one nonempty segment, regardless of its name.
const keyFor = (method: HttpMethod, path: string) => `${method} ${path.replace(/\{[^}]+\}/gu, "{}")}`;

export function openApiTooLarge(text: string): boolean {
  return (
    text.length > OPEN_API_LIMITS.bytes ||
    (text.length * 3 > OPEN_API_LIMITS.bytes && new TextEncoder().encode(text).length > OPEN_API_LIMITS.bytes)
  );
}

export function parseOpenApiOperations(json: string, existing: readonly RouteMatch[] = []): OpenApiPreview {
  if (openApiTooLarge(json)) return failure("tooLarge");
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch {
    return failure("json");
  }
  return previewOpenApiOperations(doc, existing);
}

/**
 * Preview inline method/path matches only. Never follow refs or traverse schemas, servers or parameters.
 * Each skipped entry also counts toward the preview cap. Overflow rejects the whole preview to preserve priority.
 * The editor chooses a subset within its remaining rule budget, supplies targets and appends a single batch.
 */
export function previewOpenApiOperations(doc: unknown, existing: readonly RouteMatch[]): OpenApiPreview {
  if (!record(doc) || typeof doc.openapi !== "string" || !/^3\.[01]\.\d+$/u.test(doc.openapi))
    return failure("version");
  if (!record(doc.paths)) return failure("paths");
  if ("$ref" in doc || "$ref" in doc.paths) return failure("ref");

  const seen = new Set<string>();
  const prior = existing.flatMap(({ methods, path, hosts, headers, query }, index) => {
    if (hosts || Object.keys(headers ?? {}).length || Object.keys(query ?? {}).length) return [];
    if (path && path.kind !== "prefix")
      for (const method of methods ?? HTTP_METHODS) seen.add(keyFor(method, path.value));
    return [{ methods, path: pathPattern(path), index }];
  });
  const byParameters = new Map<number, OpenApiOperation[]>();
  const issues: OpenApiIssue[] = [];
  // Empty path items and extensions cost work even when they yield no operations.
  let entries = 0;
  let count = 0;
  for (const path in doc.paths) {
    if (++entries > OPEN_API_LIMITS.entries) return failure("entries");
    if (path.startsWith("x-")) continue;
    const item = doc.paths[path];
    if (!record(item) || "$ref" in item || path.length > ROUTING_LIMITS.text) {
      if (++count > OPEN_API_LIMITS.operations) return failure("limit");
      issues.push({ code: record(item) && "$ref" in item ? "ref" : "path", path: path.slice(0, ROUTING_LIMITS.text) });
      continue;
    }
    for (const name in item) {
      if (++entries > OPEN_API_LIMITS.entries) return failure("entries");
      if (metadata.has(name) || name.startsWith("x-")) continue;
      if (++count > OPEN_API_LIMITS.operations) return failure("limit");
      const method =
        name.length <= ROUTING_LIMITS.name && HTTP_METHODS.find((m) => m.toLowerCase() === name.toLowerCase());
      if (!method) {
        issues.push({ code: "method", path, method: name.slice(0, ROUTING_LIMITS.name) });
        continue;
      }
      const operation = item[name];
      if (!record(operation) || "$ref" in operation) {
        issues.push({ code: record(operation) ? "ref" : "operation", path, method });
        continue;
      }
      const { operationId } = operation;
      if (
        operationId !== undefined &&
        (typeof operationId !== "string" || operationId.length > ROUTING_LIMITS.text || !operationId.trim())
      ) {
        issues.push({ code: "operation", path, method });
        continue;
      }
      const kind = path.includes("{") ? "template" : "exact";
      const match: RouteMatch = { methods: [method], path: { kind, value: path } };
      try {
        checkRouteMatch(match, "match");
      } catch {
        issues.push({ code: "path", path, method });
        continue;
      }
      const key = keyFor(method, path);
      if (seen.has(key)) {
        issues.push({ code: "duplicate", path, method });
        continue;
      }
      seen.add(key);
      const pattern = pathPattern(match.path);
      const earlier = prior.find((r) => (!r.methods || r.methods.includes(method)) && coversPath(r.path, pattern));
      // A broader template can cover a narrower one only if it has more
      // parameter segments. Keep file order within each specificity level.
      const parameters = path.split("{").length - 1;
      const group = byParameters.get(parameters) ?? [];
      byParameters.set(parameters, group);
      group.push({
        key,
        method,
        path,
        operationId,
        match,
        shadowedBy: earlier?.index,
      });
    }
  }
  const operations = [...byParameters].sort(([a], [b]) => a - b).flatMap(([, group]) => group);
  return { operations, issues };
}
