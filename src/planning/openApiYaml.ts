import { CST, Lexer, isMap, isSeq, isScalar, parseDocument } from "yaml";
import { YAML_LIMITS, yamlBudgetProblem } from "../interop/inputBudget";
import type { RouteMatch } from "../model/requestRouting";
import { failure, openApiTooLarge, previewOpenApiOperations, type OpenApiPreview } from "./openApiOperations";

// Block-style keys use several tokens for indentation, separators and whitespace.
// Limit alias lookups across the whole document separately from expansion per anchor.
const maxTokens = YAML_LIMITS.maxNodes * 10;
const maxAliases = 2_000;

// Bound the token stream before the parser allocates a tree. An alias to an empty
// collection can cost zero under the library's expansion check, so cap uses too.
function withinTokenBudget(text: string): boolean {
  let tokens = 0;
  let aliases = 0;
  let flowDepth = 0;
  let scalar = false;
  for (const token of new Lexer().lex(text)) {
    if (++tokens > maxTokens) return false;
    if (scalar) {
      scalar = false;
      continue;
    }
    scalar = token === CST.SCALAR;
    if (CST.tokenType(token) === "alias" && ++aliases > maxAliases) return false;
    if ((token === "[" || token === "{") && ++flowDepth > YAML_LIMITS.maxDepth) return false;
    if (token === "]" || token === "}") flowDepth--;
  }
  return true;
}

// The library checks each key against all earlier keys, which is quadratic
// on large path maps. Check decoded string keys once per mapping before
// converting to plain objects. The second budget check counts expanded aliases.
function treeProblem(root: unknown): "yaml" | "yamlBudget" | undefined {
  const pending: [unknown, number][] = [[root, 0]];
  let nodes = 1;
  while (pending.length) {
    const [value, depth] = pending.pop()!;
    if (isMap(value)) {
      nodes += value.items.length;
      if (depth >= YAML_LIMITS.maxDepth || nodes > YAML_LIMITS.maxNodes) return "yamlBudget";
      const keys = new Set<string>();
      for (const { key, value: child } of value.items) {
        if (!isScalar(key) || typeof key.value !== "string" || keys.has(key.value)) return "yaml";
        keys.add(key.value);
        pending.push([child, depth + 1]);
      }
    } else if (isSeq(value)) {
      nodes += value.items.length;
      if (depth >= YAML_LIMITS.maxDepth || nodes > YAML_LIMITS.maxNodes) return "yamlBudget";
      for (const child of value.items) pending.push([child, depth + 1]);
    }
  }
}

export function parseOpenApiYaml(text: string, existing: readonly RouteMatch[] = []): OpenApiPreview {
  if (openApiTooLarge(text)) return failure("tooLarge");
  let value: unknown;
  try {
    if (!withinTokenBudget(text)) return failure("yamlBudget");
    // Unlike readYaml, reject extra documents even when empty. OpenAPI keys are
    // strings. No complex-key stringification, merge expansion or extension tags.
    const doc = parseDocument(text, {
      schema: "core",
      stringKeys: true,
      uniqueKeys: false,
      merge: false,
      resolveKnownTags: false,
      prettyErrors: false,
    });
    if (doc.errors.length || doc.warnings.length || !doc.contents) return failure("yaml");
    const problem = treeProblem(doc.contents);
    if (problem) return failure(problem);
    value = doc.toJS({ maxAliasCount: YAML_LIMITS.maxAliasCount });
    if (yamlBudgetProblem(value)) return failure("yamlBudget");
  } catch {
    return failure("yaml");
  }
  return previewOpenApiOperations(value, existing);
}
