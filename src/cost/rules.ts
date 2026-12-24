import { baseStencilId } from "../stencils/vendorParents";
import { familyOf } from "../stencils/profileFamilies";
import { stencilRole } from "../stencils/roles";

// How each kind of component is billed: which quantities, in which unit, and where that's written down. No
// amounts of money: vendors change those, and this app has no way to know. Each vendor's rule was read on its own
// page on RULES_READ; docs/research/planning-model.md (P12) has the same table with what each rule leaves out.

export const RULES_READ = "2026-12-24";

export type DriverId =
  | "requests"
  | "operations"
  | "reads"
  | "writes"
  | "deliveries"
  | "gbSeconds"
  | "instanceHours"
  | "vcpuHours"
  | "gbHours"
  | "vcpuSeconds"
  | "gibSeconds"
  | "shardHours"
  | "unitHours"
  | "events"
  | "gb"
  | "tib"
  | "inputTokens"
  | "outputTokens";

export type CostKind =
  | "function"
  | "queue"
  | "topic"
  | "stream"
  | "gateway"
  | "balancer"
  | "cdn"
  | "service"
  | "database"
  | "store"
  | "model";

const MILLION = 1_000_000;

export interface CostRule {
  kind: CostKind;
  /** The quantities shown, each in the unit the vendor's page quotes and with how many of it a price is for. */
  drivers: Partial<Record<DriverId, number>>;
  /**
   * Drivers that make a whole bill. With one set, the lines shown are the bill: each needs a price, and a line that
   * isn't there (deliveries nobody pays for) asks for nothing. With several, the vendor sells it several ways, and
   * the prices for all of one set price the component.
   */
  bills: DriverId[][];
  /** Payload each billed operation covers, in the vendor's KB (1,024 bytes): bigger messages count more than once. */
  chunkKB?: number;
  /** One receive (and one delete) may carry this many messages. Default 1. */
  receiveBatch?: number;
  deleteBatch?: number;
  /** What one receive carries at most, all its messages together, in KB of 1,024 bytes. */
  receiveKB?: number;
  /** Hands each reader one message at a time, whatever batch the reader could take. */
  single?: true;
  /** A call is billed as at least this long. */
  leastMs?: number;
  /** Billed calls after a message is received: every delivery is settled, or only a handled one is deleted. */
  settles?: "delivery" | "success";
  /** Topics: what counts besides publishing. `outside` = deliveries to anything but the vendor's queues and functions. */
  delivers?: "operations" | "outside" | "volume";
  source?: string;
}

const perMillion = (...ids: DriverId[]) => Object.fromEntries(ids.map((id) => [id, MILLION]));
const FUNCTION: CostRule = {
  kind: "function",
  drivers: { requests: MILLION, gbSeconds: 1 },
  bills: [["requests", "gbSeconds"]],
};
const QUEUE: CostRule = {
  kind: "queue",
  drivers: perMillion("operations"),
  bills: [["operations"]],
  settles: "delivery",
};
const TOPIC: CostRule = {
  kind: "topic",
  drivers: perMillion("operations"),
  bills: [["operations"]],
  delivers: "operations",
};
const GATEWAY: CostRule = { kind: "gateway", drivers: perMillion("requests"), bills: [["requests"]] };
const BALANCER: CostRule = { kind: "balancer", drivers: { instanceHours: 1 }, bills: [["instanceHours"]] };
const CDN: CostRule = { kind: "cdn", drivers: { requests: 10_000, gb: 1 }, bills: [["requests", "gb"]] };
const SERVICE: CostRule = {
  kind: "service",
  drivers: { instanceHours: 1, vcpuHours: 1, gbHours: 1 },
  bills: [["instanceHours"], ["vcpuHours", "gbHours"]],
};
/** Containers sold by the second: the instance itself has no price once its size is known. */
const CONTAINERS: CostRule = {
  kind: "service",
  drivers: { instanceHours: 1, vcpuSeconds: 1, gibSeconds: 1 },
  bills: [["instanceHours"], ["vcpuSeconds", "gibSeconds"]],
};
const DATABASE: CostRule = {
  kind: "database",
  drivers: { instanceHours: 1, ...perMillion("operations", "reads", "writes") },
  bills: [["instanceHours"]],
};
const store = (per: number, source?: string): CostRule => ({
  kind: "store",
  drivers: { operations: per, reads: per, writes: per },
  bills: [["operations"], ["reads", "writes"]],
  source,
});
const MODEL: CostRule = {
  kind: "model",
  drivers: { ...perMillion("inputTokens", "outputTokens"), requests: MILLION },
  bills: [["inputTokens", "outputTokens"], ["requests"]],
};
const aws = (path: string) => `https://aws.amazon.com/${path}/pricing/`;
const azure = (path: string) => `https://azure.microsoft.com/en-us/pricing/details/${path}/`;

const RULES: Readonly<Record<string, CostRule>> = {
  "aws.lambda": { ...FUNCTION, source: aws("lambda") },
  "azure.functions": { ...FUNCTION, leastMs: 100, source: azure("functions") },

  "aws.sqs": {
    ...QUEUE,
    chunkKB: 64,
    receiveBatch: 10,
    receiveKB: 1024,
    deleteBatch: 10,
    settles: "success",
    source: aws("sqs"),
  },
  "azure.service-bus.queue": { ...QUEUE, chunkKB: 64, source: azure("service-bus") },
  "azure.storage-queue": {
    ...QUEUE,
    drivers: { operations: 10_000 },
    receiveBatch: 32,
    settles: "success",
    source: azure("storage/queues"),
  },
  "generic.queue": QUEUE,

  "azure.service-bus.topic": { ...TOPIC, chunkKB: 64, settles: "delivery", source: azure("service-bus") },
  "azure.event-grid": { ...TOPIC, chunkKB: 64, source: azure("event-grid") },
  "aws.sns": {
    kind: "topic",
    drivers: perMillion("requests", "deliveries"),
    bills: [["requests", "deliveries"]],
    chunkKB: 64,
    delivers: "outside",
    single: true,
    source: aws("sns"),
  },
  "aws.eventbridge": {
    kind: "topic",
    drivers: perMillion("events"),
    bills: [["events"]],
    chunkKB: 64,
    single: true,
    source: aws("eventbridge"),
  },
  "gcp.pubsub": {
    kind: "topic",
    drivers: { tib: 1 },
    bills: [["tib"]],
    delivers: "volume",
    source: "https://cloud.google.com/pubsub/pricing",
  },
  "generic.topic": TOPIC,

  "aws.kinesis": {
    kind: "stream",
    drivers: { shardHours: 1, ...perMillion("events") },
    bills: [["shardHours", "events"]],
    chunkKB: 25,
    source: aws("kinesis/data-streams"),
  },
  "azure.event-hubs": {
    kind: "stream",
    drivers: { unitHours: 1, ...perMillion("events") },
    bills: [["unitHours", "events"]],
    chunkKB: 64,
    source: azure("event-hubs"),
  },

  "aws.api-gateway": { ...GATEWAY, source: aws("api-gateway") },
  "azure.api-management": {
    ...GATEWAY,
    drivers: { requests: 10_000 },
    source: azure("api-management"),
  },
  "aws.elb": { ...BALANCER, source: aws("elasticloadbalancing") },
  "load-balancer": BALANCER,
  // Software you run yourself: the machines are the bill.
  nginx: BALANCER,
  kong: BALANCER,
  envoy: BALANCER,
  haproxy: BALANCER,
  traefik: BALANCER,

  "generic.cdn": CDN,
  fastly: { ...CDN, source: "https://www.fastly.com/pricing" },
  "aws.cloudfront": { ...CDN, source: "https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/" },
  "azure.front-door": { ...CDN, source: azure("frontdoor") },

  "aws.ecs": { ...SERVICE, source: aws("fargate") },
  "gcp.cloud-run": { ...CONTAINERS, source: "https://cloud.google.com/run/pricing" },
  "azure.container-apps": { ...CONTAINERS, source: azure("container-apps") },

  "aws.aurora": { ...DATABASE, source: aws("rds/aurora") },
  "gcp.cloud-sql": { ...DATABASE, source: "https://cloud.google.com/sql/pricing" },

  "aws.dynamodb": store(MILLION, "https://aws.amazon.com/dynamodb/pricing/on-demand/"),
  "gcp.firestore": store(100_000, "https://cloud.google.com/firestore/pricing"),
  "aws.s3": store(1000, aws("s3")),
  "azure.blob-storage": store(10_000, azure("storage/blobs")),
  "gcp.cloud-storage": store(1000, "https://cloud.google.com/storage/pricing"),
  "cloudflare.r2": store(MILLION, "https://developers.cloudflare.com/r2/pricing/"),
  "generic.file": store(MILLION),

  openai: { ...MODEL, source: "https://platform.openai.com/docs/pricing" },
  "anthropic.claude": { ...MODEL, source: "https://docs.claude.com/en/docs/about-claude/pricing" },
  "generic.llm": MODEL,
};

// Billed some other way (a plan, compute credits, a transition per step), so the family's rule would be wrong.
const OTHER_BILLING = new Set([
  "azure.cosmos-db",
  "azure.static-web-apps",
  "supabase",
  "firebase",
  "pinecone",
  "sqlite",
  "vercel",
  "netlify",
  "generic.batch-job",
]);

/** Self-run software is paid for by the machine it runs on; the family says which kind of machine. */
const FAMILY_RULES: Readonly<Record<string, CostRule>> = {
  service: SERVICE,
  sql: DATABASE,
  nosql: DATABASE,
  cache: DATABASE,
  search: DATABASE,
};

/** How a stencil is billed, or undefined when this version has no rule for it ("not counted"). */
export function costRule(stencil: string): CostRule | undefined {
  if (OTHER_BILLING.has(stencil)) return undefined;
  if (Object.hasOwn(RULES, stencil)) return RULES[stencil];
  // A vendor's stencil borrows behaviour from its generic parent, never a bill nobody read up on: only the kinds
  // where the vendor doesn't matter (a self-run database, a model paid by the token) pass on.
  const parent = baseStencilId(stencil);
  if (parent === "generic.llm") return MODEL;
  const role = stencilRole(stencil);
  if (role !== "processor" && role !== "store") return undefined;
  const family = familyOf(stencil);
  return family && Object.hasOwn(FAMILY_RULES, family) ? FAMILY_RULES[family] : undefined;
}

/** The inspector offers Monthly use here: there's a rule, or there's one for its generic kind and it says so. */
export const showsCost = (stencil: string): boolean => !!(costRule(stencil) ?? costRule(baseStencilId(stencil)));

/** Every stencil with a rule of its own, for the docs table and its test. */
export const RULED_STENCILS = Object.keys(RULES);

/** How many units a price for this driver is for, unless the price itself says otherwise. */
export function unitOf(stencil: string, driver: string): number {
  const drivers = costRule(stencil)?.drivers;
  return drivers && Object.hasOwn(drivers, driver) ? drivers[driver as DriverId]! : 1;
}
