import { deviceSpec } from "./netDevices";
import { familyOf } from "./profileFamilies";
import { stencilRelation } from "./relations";
import { baseStencilId } from "./vendorParents";
import type { FamilyId } from "./profiles";

/**
 * Canonical base stencil ids that ship with built-in education entries (10 P8 + 45 P9 = 55).
 * Kept small and free of i18n prose so surfaces like the inspector can decide whether to
 * render a collapsed About section without downloading education text upfront.
 */
export const STENCIL_EDUCATION_IDS = [
  // P8 first ten
  "generic.service",
  "aws.api-gateway",
  "f5.bigip",
  "aws.sqs",
  "kafka.topic",
  "postgres",
  "redis.cache",
  "aws.lambda",
  "client.browser",
  "generic.external-api",
  // P9 families and product overrides (45)
  "generic.batch-job",
  "generic.rate-limiter",
  "opentelemetry",
  "azure.functions",
  "generic.saga",
  "flink",
  "generic.scheduler",
  "github-actions",
  "aws.kinesis",
  "generic.event-store",
  "generic.topic",
  "gcp.pubsub",
  "azure.service-bus.topic",
  "rabbitmq.exchange",
  "generic.queue",
  "azure.service-bus.queue",
  "azure.storage-queue",
  "rabbitmq.queue",
  "mongodb",
  "aws.dynamodb",
  "generic.file",
  "generic.search-index",
  "generic.vector-db",
  "generic.warehouse",
  "kong",
  "graphql",
  "generic.cdn",
  "load-balancer",
  "istio",
  "generic.dns",
  "generic.adc",
  "generic.firewall",
  "generic.ngfw",
  "generic.router",
  "datadog",
  "looker",
  "generic.secret-store",
  "generic.config-store",
  "generic.identity-provider",
  "kafka.cluster",
  "k8s.deployment",
  "client.mobile",
  "generic.webhook",
  "stripe",
  "generic.llm",
] as const;

export type StencilEducationId = (typeof STENCIL_EDUCATION_IDS)[number];

/** Stencils intentionally excluded from education (currently empty: full catalogue covered). */
export const STENCIL_EDUCATION_EXCEPTIONS: Readonly<Record<string, string>> = {};

const EDUCATION_ID_SET: ReadonlySet<string> = new Set(STENCIL_EDUCATION_IDS);

/** Sub-family mappings for base stencils whose canonical entry differs from their profile family default. */
const EDUCATION_OVERRIDES: Readonly<Record<string, StencilEducationId>> = {
  "confluent.cloud": "kafka.topic",
  "aws.msk": "kafka.topic",
  "client.react": "client.browser",
  "client.vue": "client.browser",
  "client.angular": "client.browser",
  "client.svelte": "client.browser",
  "client.nextjs": "client.browser",
  "client.nuxt": "client.browser",
  github: "generic.webhook",
  debezium: "generic.webhook",
  pinecone: "generic.vector-db",
  tableau: "looker",
  "generic.projection": "flink",
  "kafka.schema-registry": "kafka.cluster",
  "azure.aks": "k8s.deployment",
  "gcp.gke": "k8s.deployment",
  terraform: "github-actions",
  argocd: "github-actions",
};

/** Default canonical education entry per behavioural profile family (device and dependency resolve by kind/relation). */
const FAMILY_EDUCATION: Readonly<Partial<Record<FamilyId, StencilEducationId>>> = {
  service: "generic.service",
  serverless: "azure.functions",
  workflow: "generic.saga",
  "stream-processor": "flink",
  scheduler: "generic.scheduler",
  log: "generic.event-store",
  pubsub: "generic.topic",
  queue: "generic.queue",
  sql: "postgres",
  nosql: "mongodb",
  cache: "redis.cache",
  object: "generic.file",
  search: "generic.search-index",
  warehouse: "generic.warehouse",
  "api-gateway": "kong",
  edge: "generic.cdn",
  proxy: "load-balancer",
  mesh: "istio",
  dns: "generic.dns",
  "external-api": "generic.external-api",
  "model-api": "generic.llm",
  telemetry: "datadog",
  client: "client.mobile",
};

/** Resolve `stencilId` to its canonical education entry id, or undefined for unknown/excluded stencils. */
export function educationIdFor(stencilId: string): StencilEducationId | undefined {
  const base = baseStencilId(stencilId);
  if (Object.hasOwn(STENCIL_EDUCATION_EXCEPTIONS, base)) return undefined;
  if (EDUCATION_ID_SET.has(base)) return base as StencilEducationId;
  if (Object.hasOwn(EDUCATION_OVERRIDES, base)) return EDUCATION_OVERRIDES[base];
  const device = deviceSpec(base);
  if (device) {
    if (device.kind === "firewall") return "generic.ngfw";
    if (device.kind === "adc") return "generic.adc";
    return "generic.router";
  }
  const rel = stencilRelation(base).in;
  if (rel === "secret") return "generic.secret-store";
  if (rel === "config") return "generic.config-store";
  if (rel === "identity") return "generic.identity-provider";
  const family = familyOf(base);
  return family ? FAMILY_EDUCATION[family] : undefined;
}

/** Whether `stencilId` resolves to a built-in education entry. */
export function hasStencilEducation(stencilId: string): boolean {
  return educationIdFor(stencilId) !== undefined;
}
