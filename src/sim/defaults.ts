import { emitsMapping } from "../model/emitsMapping";
import { queueSchema } from "../model/simProps";
import { checkJsonSchema } from "../model/jsonSchema";
import { revisionAtLeast } from "../model/revisions";
import { autoscalingProblem, checkAutoscaling } from "../model/autoscalingSchema";
import type { ComputeResources, AutoscalingConfig } from "../model/autoscaling";
import { resourceWorkload } from "../model/autoscaling";
import type { DiagramFile, DiagramNode, SimRole } from "../model/types";
import { stencilRole } from "../stencils/roles";
import {
  DEFAULT_FAILOVER_MS,
  DEFAULT_MESSAGE_KB,
  deviceSpec,
  isDeviceHa,
  presetOf,
  sizeOf,
  messagesPerSec,
  type DeviceHa,
  type DeviceKind,
  type DevicePreset,
  type DeviceSize,
} from "../stencils/netDevices";
import { brokerSpec, hasKeys, type BrokerSpec } from "../model/brokers";
import {
  LESSON_DELIVERY,
  deliveryPolicyEnabled,
  keepsRefusedDeliveries,
  runsDeadLetterMode,
  vendorDelivery,
} from "../model/deliveryPolicy";
import type { NodeSimProps } from "./types";
import { profileOf, resolvePreset, FAMILIES, type ResolutionEvidence } from "../stencils/profiles";
import type { PlanningModel } from "../model/types";
import type { AdmissionPolicy } from "./admission";
import { admissionPresetFor, ADMISSION_REVISION } from "../model/admissionPresets";
import { validAdmissionData } from "../model/admissionSchema";
import { checkTrafficMix, routingEnabled, type TrafficMix } from "../model/requestRouting";

/** A valid rates-mode mix's total rate on a routed document; undefined otherwise (shares use ratePerSec). */
export function mixTotal(planning: PlanningModel | undefined, mix: unknown): number | undefined {
  if (!routingEnabled(planning) || (mix as TrafficMix | undefined)?.mode !== "rates") return undefined;
  try {
    checkTrafficMix(mix);
  } catch {
    return undefined;
  }
  return (mix as Extract<TrafficMix, { mode: "rates" }>).entries.reduce((sum, entry) => sum + entry.ratePerSec, 0);
}

/** Only these roles spend service time, including paused and resumed work. */
export const hasServiceTime = (role: SimRole): boolean =>
  role === "processor" || role === "store" || role === "gateway";
const metadataNumber = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

/** A database whose queries at once (`querySlots`) playback holds to a limit: from p4-w5. */
export const takesQueryLimit = (stencil: string | undefined, planning: PlanningModel | undefined): boolean =>
  revisionAtLeast(planning?.revision, "p4-w5") && isDatabase(stencil);
export const isDatabase = (stencil: string | undefined): boolean =>
  ["sql", "nosql"].includes(profileOf(stencil)?.family ?? "");

/** A component that may be told to do a message only once (`idempotent`, docs/research/duplicate-work.md): from p4-w6. */
export const mayBeIdempotent = (role: SimRole, props: Record<string, unknown>): boolean =>
  (role === "processor" || role === "store") && props.cache === undefined;

type DeviceKey = "size" | "gbps" | "messageKB" | "ha" | "failoverMs" | "healthChecks";

/** A network device's settings, its size preset's values under the node's own. */
export interface ResolvedDevice {
  /** Undefined for a gateway that only has an explicit `gbps`. */
  kind?: DeviceKind;
  size?: DeviceSize;
  preset?: DevicePreset;
  gbps: number;
  messageKB: number;
  ha: DeviceHa;
  failoverMs: number;
  /** Real messages per second one unit carries. */
  perUnit: number;
}

export type ResolvedProps = Required<
  Omit<
    NodeSimProps,
    | "costInputs"
    | "queue"
    | "cache"
    | "resources"
    | "autoscaling"
    | "resumeAutoscaling"
    | "api"
    | "endpoints"
    | "scaling"
    | "maxConcurrency"
    | "emits"
    | DeviceKey
    | "preset"
    | "presetRevision"
    | "connections"
    | "querySlots"
    | "idempotent"
    | "ingestUnits"
    | "trafficMix"
    | "routeTable"
    | "deadLetter"
    | "redeliveryMs"
    | "hotKeyShare"
  >
> &
  Pick<NodeSimProps, "emits"> & {
    /** P4 delivery policy: present only on brokers in p4 and later documents, so older resolutions are unchanged. */
    deadLetter?: NonNullable<NodeSimProps["deadLetter"]>;
    redeliveryMs?: number;
    /** Only where the topic can have one and it is above 0. */
    hotKeyShare?: number;
    /** p4-w6, and only where it's switched on. */
    idempotent?: true;
    /** p4-w4: a Lambda function reads this log's failed records again (VendorDelivery.lambda, deliveryLimit). */
    lambdaDeliveries?: number;
    queue?: NodeSimProps["queue"];
    resources?: ComputeResources;
    autoscaling?: AutoscalingConfig;
    autoscalingProblem?: string;
    healthChecks: boolean;
    /** Gateways with a throughput ceiling: network device stencils, or any gateway given `gbps`. */
    device?: ResolvedDevice;
    /** Metadata only: never changes dispatch or sampling units. */
    profile: ResolutionEvidence;
    broker?: BrokerSpec & { messageKB?: number; ingestUnits?: number };
    admission?: AdmissionPolicy;
  };

/** Ignore malformed free-form diagram props rather than poisoning the clock. `stencil` adds a device's presets. */
export function resolveProps(
  role: SimRole,
  label: string,
  props: Record<string, unknown>,
  stencil: string | undefined,
  planning: PlanningModel | undefined,
  previousAdmission?: AdmissionPolicy,
): ResolvedProps {
  const authored = props;
  const profile = profileOf(stencil);
  const compatible = !!profile && FAMILIES[profile.family].roles.includes(role);
  const pinned =
    !!planning && compatible
      ? resolvePreset(
          stencil,
          props.preset ?? (revisionAtLeast(planning.revision, "p3") ? admissionPresetFor(stencil) : undefined),
          props.presetRevision ??
            (revisionAtLeast(planning.revision, "p3") && !props.preset ? ADMISSION_REVISION : undefined),
          props.size,
        )
      : undefined;
  props = {
    ...(!!planning && compatible && profile ? FAMILIES[profile.family].defaults : {}),
    ...pinned?.values,
    ...props,
  };
  const number = (key: string, fallback: number, min = 0, max = Infinity) => {
    const value = props[key];
    return typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
  };
  const device = role === "gateway" ? resolveDevice(props, number, stencil) : undefined;
  const ha = device?.ha ?? "standalone";
  const broker = brokerSpec(stencil, role, planning);
  // P4: vendor delivery defaults, and the authored policy keys, execute only from p4 (older files keep the lesson).
  const vendor = vendorDelivery(stencil, role, planning);
  const delivery = vendor?.policy ?? LESSON_DELIVERY;
  const policyEnabled = deliveryPolicyEnabled(planning);
  const deadLetter = runsDeadLetterMode(props.deadLetter, planning) ? props.deadLetter : delivery.deadLetter;
  const managed =
    revisionAtLeast(planning?.revision, "p3") &&
    ((compatible &&
      (profile?.family === "serverless" ||
        profile?.family === "external-api" ||
        profile?.family === "model-api" ||
        profile?.family === "api-gateway")) ||
      ((props.api !== undefined || props.endpoints !== undefined) && (hasServiceTime(role) || role === "sink")));
  const invalidAdmission =
    previousAdmission?.invalid ?? (managed && !previousAdmission && !validAdmissionData(props.api, props.endpoints));
  const api =
    managed && !invalidAdmission && props.api && typeof props.api === "object" && !Array.isArray(props.api)
      ? (props.api as NonNullable<NodeSimProps["api"]>)
      : {};
  const allocation = metadataNumber(props.maxConcurrency);
  const fixedWorker = role === "processor" && profile?.family !== "model-api";
  const automatic = profile?.family === "serverless" && props.scaling === "auto";
  // From p4-w3 an allocation alone is the function's limit. Before, the default of 4 calls still held it back.
  const allocationAlone =
    profile?.family === "serverless" &&
    !automatic &&
    keepsRefusedDeliveries(planning) &&
    { ...pinned?.values, ...authored }.concurrency === undefined;
  const concurrency = Math.max(0, allocationAlone && allocation ? allocation : number("concurrency", 4));
  // Fleet slots are derived after capacity multiplication and partition assignment.
  const effectiveSlots = fixedWorker ? allocation : undefined;
  const endpoints =
    !invalidAdmission && Array.isArray(props.endpoints)
      ? (props.endpoints as NonNullable<NodeSimProps["endpoints"]>)
      : [];
  const stripeScope =
    stencil === "stripe" && pinned?.id?.startsWith("stripe-")
      ? api.quotas?.find((q) => q.sharedGroup)?.sharedGroup
      : undefined;
  const resolvedEndpoints =
    previousAdmission?.endpoints ??
    endpoints.map((endpoint) =>
      stripeScope && endpoint.behaviour?.quotas === undefined
        ? {
            ...endpoint,
            behaviour: {
              ...endpoint.behaviour,
              quotas: [
                {
                  id: "endpoint-rate",
                  unit: "requests" as const,
                  amount: 25,
                  windowMs: 1000,
                  algorithm: "token-bucket" as const,
                  sharedGroup: `${stripeScope}:${endpoint.method}:${endpoint.path}`,
                },
              ],
            },
          }
        : endpoint,
    );
  const metadata = (key: string) =>
    typeof props[key] === "number" && Number.isFinite(props[key]) && props[key] > 0 ? props[key] : undefined;
  const a1 =
    revisionAtLeast(planning?.revision, "p3-a1") &&
    role === "processor" &&
    resourceWorkload(
      stencil,
      profile?.family,
      (props.resources as ComputeResources | undefined)?.modelRevision ?? "a1",
    );
  let validResources = true;
  try {
    checkAutoscaling(props.resources);
  } catch {
    validResources = false;
  }
  const problem =
    revisionAtLeast(planning?.revision, "p3-a1") && (props.resources || props.autoscaling)
      ? a1
        ? autoscalingProblem(props.resources, props.autoscaling)
        : "Native managed allocation owns scaling; HPA requires a service workload."
      : undefined;
  return {
    ...(role === "processor" && !managed && revisionAtLeast(planning?.revision, "p3-w2") && validQueue(props.queue)
      ? { queue: props.queue }
      : {}),
    autoscalingProblem: problem,
    ...(a1
      ? {
          resources: validResources ? (props.resources as ComputeResources | undefined) : undefined,
          autoscaling: problem ? undefined : (props.autoscaling as AutoscalingConfig | undefined),
          autoscalingProblem: problem,
        }
      : {}),
    ...(managed
      ? {
          admission: {
            ...(invalidAdmission ? { invalid: true } : {}),
            requirementsPolicy: previousAdmission?.requirementsPolicy ?? previousAdmission,
            api: previousAdmission?.api ?? api,
            endpoints: resolvedEndpoints,
            slots: effectiveSlots,
            ...(keepsRefusedDeliveries(planning)
              ? {
                  holds: true as const,
                  ...(role === "processor" && (profile?.family === "serverless" || profile?.family === "model-api")
                    ? { lanes: true as const }
                    : {}),
                }
              : {}),
            fixedSlotsPerReplica: fixedWorker && !automatic ? concurrency : undefined,
            accountConcurrency:
              pinned?.values.api?.sharedConcurrency === api.sharedConcurrency
                ? pinned?.values.api?.maxInFlight
                : undefined,
          },
        }
      : {}),
    broker: broker
      ? {
          ...broker,
          ...(metadata("messageKB") !== undefined ? { messageKB: metadata("messageKB") } : {}),
          ...(metadata("ingestUnits") !== undefined ? { ingestUnits: metadata("ingestUnits") } : {}),
        }
      : undefined,
    profile: {
      family: profile?.family,
      revision: planning?.revision ?? "legacy",
      preset: pinned?.id,
      presetRevision: pinned?.revision,
      units: "real",
    },
    // A rates-mode traffic mix supplies the total (its stored ratePerSec stays dormant until the mix is removed).
    ratePerSec:
      role === "source" ? (mixTotal(planning, props.trafficMix) ?? number("ratePerSec", 2)) : number("ratePerSec", 2),
    latencyMs:
      hasServiceTime(role) || managed
        ? number(
            "latencyMs",
            device?.preset
              ? device.preset.latencyMs
              : role === "processor"
                ? 250
                : role === "gateway"
                  ? 60
                  : role === "store"
                    ? 40
                    : managed
                      ? 250
                      : 0,
          )
        : 0,
    // A database's queries at once (docs/research/database-limits.md); nothing else but a service has a limit here.
    concurrency:
      role === "processor"
        ? Math.floor(concurrency)
        : (takesQueryLimit(stencil, planning) && Math.floor(metadata("querySlots") ?? 0)) || Infinity,
    // An HA pair or cluster starts at two units.
    replicas: Math.max(1, Math.floor(number("replicas", ha === "standalone" ? 1 : 2, 1))),
    jitter: number("jitter", 0.2, 0, 1),
    retry: props.retry === "inplace" ? "inplace" : "requeue",
    retryBackoffMs: number("retryBackoffMs", 0),
    failureRate: number("failureRate", 0, 0, 1),
    maxDeliveryCount: Math.floor(number("maxDeliveryCount", delivery.maxDeliveryCount, 1)),
    ...(policyEnabled && (role === "queue" || role === "topic" || role === "stream")
      ? {
          deadLetter,
          redeliveryMs: number("redeliveryMs", delivery.redeliveryMs),
        }
      : {}),
    ...(vendor?.lambda &&
    deadLetter === "skip" &&
    revisionAtLeast(planning?.revision, "p4-w4") &&
    !number("maxDeliveryCount", 0)
      ? { lambdaDeliveries: vendor.lambda }
      : {}),
    partitions: Math.floor(number("partitions", 3, 1)),
    ...(broker && number("hotKeyShare", 0) && hasKeys(stencil, planning)
      ? { hotKeyShare: number("hotKeyShare", 0, 0, 1) }
      : {}),
    ...(props.idempotent === true && revisionAtLeast(planning?.revision, "p4-w6") && mayBeIdempotent(role, props)
      ? { idempotent: true }
      : {}),
    emits: emitsMapping(props.emits),
    messageType: typeof props.messageType === "string" ? props.messageType : label || "Message",
    healthChecks:
      typeof props.healthChecks === "boolean" ? props.healthChecks : role === "gateway" && device?.kind === "adc",
    ...(device ? { device } : {}),
  };
}

/** Resolve a node in its document; overrides remain partial updates. */
export function resolveNodeProps(
  d: DiagramFile,
  node: DiagramNode,
  overrides?: Record<string, unknown>,
): ResolvedProps {
  return resolveProps(stencilRole(node.stencil), node.label, { ...node.props, ...overrides }, node.stencil, d.planning);
}

/** Explicit legacy resolution for old-format probes and migration. */
export function resolveLegacyProps(role: SimRole, label: string, props: Record<string, unknown>, stencil?: string) {
  return resolveProps(role, label, props, stencil, undefined);
}

function resolveDevice(
  props: Record<string, unknown>,
  number: (key: string, fallback: number, min?: number, max?: number) => number,
  stencil: string | undefined,
): ResolvedDevice | undefined {
  const spec = deviceSpec(stencil);
  const explicit = typeof props.gbps === "number" && Number.isFinite(props.gbps);
  if (!spec && !explicit) return undefined;
  const size = spec ? sizeOf(spec, props.size) : undefined;
  const preset = spec && size ? presetOf(spec, size) : undefined;
  const gbps = number("gbps", preset?.gbps ?? 0);
  const messageKB = number("messageKB", DEFAULT_MESSAGE_KB, 0.01);
  return {
    ...(spec ? { kind: spec.kind, size, preset } : {}),
    gbps,
    messageKB,
    ha: isDeviceHa(props.ha) ? props.ha : "standalone",
    failoverMs: number("failoverMs", DEFAULT_FAILOVER_MS),
    // Zero Gbps carries nothing; the ceiling is real messages per second.
    perUnit: messagesPerSec(gbps, messageKB),
  };
}

function validQueue(value: unknown): value is NonNullable<NodeSimProps["queue"]> {
  if (value === undefined) return false;
  try {
    checkJsonSchema(value, queueSchema, "queue");
    return true;
  } catch {
    return false;
  }
}
