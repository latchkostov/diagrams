import { baseStencilId } from "./vendorParents";
import { PROFILES } from "./profileFamilies";
import { BROKERS, type BrokerSpec } from "../model/brokers";
import type { SimRole } from "../model/types";
import type { NodeSimProps } from "../sim/types";
import { PROCESSOR_VALUES, deviceValues } from "../model/planningPresets";
import { ADMISSION_PRESETS, ADMISSION_REVISION, admissionPresetFor } from "../model/admissionPresets";

/** Behavioural families; no role inference for unknown stencil ids. P1 retains legacy dispatch. */
export type FamilyId =
  | "log"
  | "queue"
  | "pubsub"
  | "service"
  | "serverless"
  | "workflow"
  | "stream-processor"
  | "sql"
  | "nosql"
  | "cache"
  | "search"
  | "object"
  | "warehouse"
  | "api-gateway"
  | "proxy"
  | "edge"
  | "dns"
  | "mesh"
  | "device"
  | "external-api"
  | "model-api"
  | "client"
  | "scheduler"
  | "telemetry"
  | "dependency";
/** What a preset's values come from is in ./presetEvidence.ts: only the inspector says it. */
export interface Preset {
  id: string;
  revision: string;
  values: Partial<NodeSimProps>;
}
export interface StencilProfile {
  family: FamilyId;
  broker?: BrokerSpec;
}
export interface FamilySpec {
  roles: SimRole[];
  defaults: Partial<NodeSimProps>;
}
export interface ResolutionEvidence {
  family?: FamilyId;
  revision:
    | "legacy"
    | "p1"
    | "p2"
    | "p3"
    | "p3-a1"
    | "p3-w1"
    | "p3-w2"
    | "p3-w3"
    | "p4"
    | "p4-w2"
    | "p4-w3"
    | "p4-w4"
    | "p4-w5"
    | "p4-w6";
  preset?: string;
  presetRevision?: string;
  units: "real";
}

/** Explicit catalogue coverage, maintained rather than guessed from a vendor name or dispatch role. */
export { PROFILES } from "./profileFamilies";

/** P1 publishes existing lesson assumptions only. No unverified vendor numbers become defaults. */
export const PROCESSOR_LESSON: Preset = {
  id: "processor-lesson",
  revision: "1",
  values: PROCESSOR_VALUES,
};
const compute: FamilySpec = { roles: ["processor"], defaults: PROCESSOR_LESSON.values };
const runs = (...roles: SimRole[]): FamilySpec => ({ roles, defaults: {} });
const store = runs("store");
const routing = runs("gateway");
const source = runs("source");
export const FAMILIES: Record<FamilyId, FamilySpec> = {
  service: compute,
  serverless: compute,
  workflow: compute,
  "stream-processor": compute,
  "model-api": compute,
  log: runs("topic", "stream"),
  queue: runs("queue"),
  pubsub: runs("topic"),
  sql: store,
  nosql: store,
  cache: store,
  search: store,
  object: store,
  warehouse: store,
  "api-gateway": routing,
  proxy: routing,
  edge: routing,
  dns: routing,
  mesh: routing,
  device: routing,
  "external-api": runs("sink"),
  client: source,
  scheduler: source,
  telemetry: runs("sink", "processor"),
  dependency: runs("none", "processor", "source"),
};
export function profileOf(stencil: string | undefined): StencilProfile | undefined {
  stencil = stencil && baseStencilId(stencil);
  return stencil && Object.hasOwn(PROFILES, stencil)
    ? { ...PROFILES[stencil], ...(BROKERS[stencil] ? { broker: BROKERS[stencil] } : {}) }
    : undefined;
}
export function resolvePreset(
  stencil: string | undefined,
  id: unknown,
  revision: unknown,
  size?: unknown,
): Preset | undefined {
  stencil = stencil && baseStencilId(stencil);
  const family = profileOf(stencil)?.family;
  if (
    typeof id === "string" &&
    Object.hasOwn(ADMISSION_PRESETS, id) &&
    revision === ADMISSION_REVISION &&
    (id === "managed-measured" ||
      id === admissionPresetFor(stencil) ||
      (stencil === "stripe" && id === "stripe-sandbox"))
  ) {
    return { id, revision, values: ADMISSION_PRESETS[id] };
  }
  if (family === "device" && id === "device-size" && revision === "1") {
    const values = deviceValues(stencil, size);
    if (values) return { id, revision, values };
  }
  return family &&
    FAMILIES[family]?.roles.includes("processor") &&
    id === PROCESSOR_LESSON.id &&
    revision === PROCESSOR_LESSON.revision
    ? PROCESSOR_LESSON
    : undefined;
}
