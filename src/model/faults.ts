import type { JsonSchema } from "./jsonSchema";

/** Runtime overlays: clearing a fault reveals the current configuration, without overwriting it. */
export type Fault =
  | { kind: "boundary"; boundary: string; down: boolean }
  /** One node (a data store or outside dependency) down over its underlying status; restoring reveals that status. */
  | { kind: "node"; node: string; down: boolean }
  | { kind: "slow"; node: string; factor: 1 | 2 | 5 | 10 }
  | { kind: "fail"; node: string; rate: 0 | 0.1 | 0.5 }
  | { kind: "purge"; node: string; rule?: string; mode?: "hard" | "soft"; reason?: "purge" | "deploy" }
  | { kind: "link"; edge: string; cut: boolean }
  | DeployFault;

/** A new version of a component going out (docs/research/deployments.md). What is absent uses DEPLOY_DEFAULTS. */
export interface DeployFault {
  kind: "deploy";
  node: string;
  /** `undo` rolls back the deployment that is under way, or the bad version it left. */
  strategy: "rolling" | "canary" | "blue-green" | "all-at-once" | "undo";
  /** How many times longer the new version takes. */
  factor?: 1 | 2 | 5 | 10;
  /** The share of its requests the new version fails, 0 to 1. */
  rate?: number;
  /** Roll back once more than this percent of the new version's requests failed. Absent: never by itself. */
  rollbackAt?: number;
  /** Roll back once it takes more than this many times as long as the old version. Absent: never for being slow. */
  rollbackSlower?: number;
  /** How long the new version serves before it is judged, and how long each step of a canary lasts. */
  watchMs?: number;
  /** How long an instance takes to start; a component with compute resources has its own. */
  startMs?: number;
  /** The canary's share of requests, in percent. */
  share?: number;
  /** A canary that grows: its shares in percent, each larger than the one before. Instead of `share`. */
  steps?: number[];
  /** Its instances start and never get ready. */
  neverReady?: true;
  /** Roll back once a new instance isn't ready after this long. Absent: never, it stays half-way. */
  deadlineMs?: number;
  /** Rolling: instances above, and instances missing from, the wanted number, in percent. */
  surge?: number;
  unavailable?: number;
}

export const DRILL_PRESETS = [
  "zone-outage",
  "region-connectivity",
  "dependency-outage",
  "slow-dependency",
  "error-spike",
  "cold-cache",
  "deployment",
] as const;
export type DrillPreset = (typeof DRILL_PRESETS)[number];

export const faultTarget = (fault: Fault): string =>
  fault.kind === "boundary" ? fault.boundary : fault.kind === "link" ? fault.edge : fault.node;
/** The numbers a deployment may set, and their ranges. */
const DEPLOY_RANGES: Record<string, readonly [number, number]> = {
  rate: [0, 1],
  rollbackAt: [0, 100],
  rollbackSlower: [1, 100],
  watchMs: [0, 600_000],
  startMs: [0, 600_000],
  deadlineMs: [1, 600_000],
  share: [1, 100],
  surge: [0, 100],
  unavailable: [0, 100],
};
const STRATEGIES = ["rolling", "canary", "blue-green", "all-at-once"];
export const MAX_STEPS = 20;
/** Shares that rise from step to step, as `steps` wants them. */
export const isSteps = (steps: unknown): steps is number[] =>
  Array.isArray(steps) &&
  steps.length > 0 &&
  steps.length <= MAX_STEPS &&
  steps.every((share, i) => typeof share === "number" && share <= 99 && share >= 1 && !(share <= steps[i - 1]));

export function faultProblem(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "a fault needs a kind and target";
  const f = value as Record<string, unknown>;
  const fields =
    f.kind === "boundary"
      ? ["kind", "boundary", "down"]
      : f.kind === "link"
        ? ["kind", "edge", "cut"]
        : f.kind === "node"
          ? ["kind", "node", "down"]
          : f.kind === "slow"
            ? ["kind", "node", "factor"]
            : f.kind === "purge"
              ? ["kind", "node", "rule", "mode", "reason"]
              : f.kind === "deploy"
                ? [
                    "kind",
                    "node",
                    "strategy",
                    ...(f.strategy === "undo" ? [] : ["factor", "steps", "neverReady", ...Object.keys(DEPLOY_RANGES)]),
                  ]
                : ["kind", "node", "rate"];
  if (Object.keys(f).some((key) => !fields.includes(key))) return "unexpected fault property";
  const target = f.kind === "boundary" ? f.boundary : f.kind === "link" ? f.edge : f.node;
  if (typeof target !== "string" || !target.length) return "a fault needs a target id";
  if ((f.kind === "boundary" || f.kind === "node") && typeof f.down === "boolean") return;
  if (f.kind === "link" && typeof f.cut === "boolean") return;
  if (f.kind === "slow" && [1, 2, 5, 10].includes(f.factor as number)) return;
  if (f.kind === "fail" && [0, 0.1, 0.5].includes(f.rate as number)) return;
  if (
    f.kind === "purge" &&
    (f.rule === undefined || typeof f.rule === "string") &&
    (f.mode === undefined || f.mode === "hard" || f.mode === "soft") &&
    (f.reason === undefined || f.reason === "purge" || f.reason === "deploy")
  )
    return;
  if (f.steps !== undefined && (f.strategy !== "canary" || f.share !== undefined || !isSteps(f.steps)))
    return `steps are a canary's shares instead of share: 1 to ${MAX_STEPS} rising percents from 1 to 99`;
  if (
    f.kind === "deploy" &&
    (f.neverReady === undefined || f.neverReady === true) &&
    (f.strategy === "undo" || STRATEGIES.includes(f.strategy as string)) &&
    (f.factor === undefined || [1, 2, 5, 10].includes(f.factor as number)) &&
    Object.entries(DEPLOY_RANGES).every(([key, [min, max]]) => {
      const value = f[key];
      return value === undefined || (typeof value === "number" && value >= min && value <= max);
    })
  )
    return;
  return "invalid fault kind or magnitude";
}

const deployRanges = (without?: string): Record<string, JsonSchema> =>
  Object.fromEntries(
    Object.entries(DEPLOY_RANGES).flatMap(([key, [minimum, maximum]]) =>
      key === without ? [] : [[key, { type: "number", minimum, maximum }]],
    ),
  );
export const faultSchema: JsonSchema = {
  oneOf: [
    {
      type: "object",
      required: ["kind", "node"],
      additionalProperties: false,
      properties: {
        kind: { const: "purge" },
        node: { type: "string", minLength: 1 },
        rule: { type: "string" },
        mode: { enum: ["hard", "soft"] },
        reason: { enum: ["purge", "deploy"] },
      },
    },
    {
      type: "object",
      required: ["kind", "boundary", "down"],
      additionalProperties: false,
      properties: {
        kind: { const: "boundary" },
        boundary: { type: "string", minLength: 1 },
        down: { type: "boolean" },
      },
    },
    {
      type: "object",
      required: ["kind", "node", "down"],
      additionalProperties: false,
      properties: { kind: { const: "node" }, node: { type: "string", minLength: 1 }, down: { type: "boolean" } },
    },
    {
      type: "object",
      required: ["kind", "node", "factor"],
      additionalProperties: false,
      properties: { kind: { const: "slow" }, node: { type: "string", minLength: 1 }, factor: { enum: [1, 2, 5, 10] } },
    },
    {
      type: "object",
      required: ["kind", "node", "rate"],
      additionalProperties: false,
      properties: { kind: { const: "fail" }, node: { type: "string", minLength: 1 }, rate: { enum: [0, 0.1, 0.5] } },
    },
    {
      type: "object",
      required: ["kind", "edge", "cut"],
      additionalProperties: false,
      properties: { kind: { const: "link" }, edge: { type: "string", minLength: 1 }, cut: { type: "boolean" } },
    },
    {
      type: "object",
      required: ["kind", "node", "strategy"],
      additionalProperties: false,
      properties: {
        kind: { const: "deploy" },
        node: { type: "string", minLength: 1 },
        strategy: { enum: STRATEGIES },
        factor: { enum: [1, 2, 5, 10] },
        neverReady: { const: true },
        ...deployRanges(),
      },
    },
    // Steps are a canary's, and instead of its one share.
    {
      type: "object",
      required: ["kind", "node", "strategy", "steps"],
      additionalProperties: false,
      properties: {
        kind: { const: "deploy" },
        node: { type: "string", minLength: 1 },
        strategy: { const: "canary" },
        factor: { enum: [1, 2, 5, 10] },
        neverReady: { const: true },
        steps: {
          type: "array",
          minItems: 1,
          maxItems: MAX_STEPS,
          items: { type: "number", minimum: 1, maximum: 99 },
        },
        ...deployRanges("share"),
      },
    },
    {
      type: "object",
      required: ["kind", "node", "strategy"],
      additionalProperties: false,
      properties: { kind: { const: "deploy" }, node: { type: "string", minLength: 1 }, strategy: { const: "undo" } },
    },
  ],
};
