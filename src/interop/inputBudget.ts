/** Shared by native validation and YAML imports, including isolated workers. */
export const MAX_INPUT_DEPTH = 48;

export const YAML_LIMITS = {
  maxAliasCount: 100,
  maxDocuments: 2_000,
  maxNodes: 200_000,
  maxDepth: MAX_INPUT_DEPTH,
} as const;

/** Count each appearance of an alias. Charge children before stacking them so cycles and wide
 * repeated collections cannot grow the work queue beyond the budget. */
export function yamlBudgetProblem(value: unknown): "nodes" | "depth" | undefined {
  const stack: [unknown, number][] = [[value, 0]];
  let count = 1;
  while (stack.length) {
    const [v, depth] = stack.pop()!;
    if (typeof v !== "object" || v === null) continue;
    if (depth >= YAML_LIMITS.maxDepth) return "depth";
    for (const child of Array.isArray(v) ? v : Object.values(v)) {
      if (++count > YAML_LIMITS.maxNodes) return "nodes";
      stack.push([child, depth + 1]);
    }
  }
}
