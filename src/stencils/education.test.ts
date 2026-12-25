import { describe, expect, it } from "vitest";
import en from "../i18n/en";
import { catalogBucket } from "../../scripts/i18n-plugin";
import { ADMISSION_PRESETS } from "../model/admissionPresets";
import { resourceWorkload } from "../model/autoscaling";
import { cacheCapable } from "../model/caching";
import { newPlanningProps } from "../model/planning";
import { routeTableCapable } from "../model/requestRouting";
import type { DiagramFile, PlanningModel } from "../model/types";
import { resolveProps } from "../sim/defaults";
import { createEngine } from "../sim/engine";
import { DEFAULT_FAILOVER_MS, DEFAULT_MESSAGE_KB, DEVICE_SPECS, deviceSpec, isFirewallStencil } from "./netDevices";
import { familyOf } from "./profileFamilies";
import { FALLBACK_STENCIL, getStencil, stencils } from "./registry";
import { educationIdFor, hasStencilEducation, STENCIL_EDUCATION_IDS, type StencilEducationId } from "./educationIds";
import { STENCIL_SUMMARIES, stencilEducationSummary } from "./educationSummary";
import { STENCIL_EDUCATION, stencilEducation } from "./education";
import { stencilRelation } from "./relations";
import { stencilRole } from "./roles";
import { baseStencilId, VENDOR_PARENTS } from "./vendorParents";

type NodeProps = NonNullable<DiagramFile["nodes"][number]["props"]>;

const planning: PlanningModel = { revision: "p4-w3", requestRoutes: [] };
const FIELDS = ["does", "limits", "fix"] as const;
const fmtNum = (n: number) => n.toLocaleString("en-US");

/** What a component just added from the library runs with (`createNodes`), not only the engine's own defaults. */
const newNode = (id: string, props: NodeProps = {}) => {
  const s = getStencil(id);
  return resolveProps(s.simRole, s.label, { ...newPlanningProps(s.simRole, planning, id), ...props }, id, planning);
};

/** Every stencil whose About shows one of these guides: each claim has to hold for all of them. */
const readersOf = (...ids: StencilEducationId[]) =>
  stencils.flatMap((s) => {
    const guide = educationIdFor(s.id);
    return guide && ids.includes(guide) ? [{ id: s.id, ...STENCIL_EDUCATION[guide] }] : [];
  });

describe("stencil About guides", () => {
  it("gives every stencil a guide, and uses every guide", () => {
    expect(stencils.filter((s) => !hasStencilEducation(s.id)).map((s) => s.id)).toEqual([]);
    const used = new Set(stencils.map((s) => educationIdFor(s.id)));
    expect(STENCIL_EDUCATION_IDS.filter((id) => !used.has(id))).toEqual([]);
    expect(Object.keys(STENCIL_EDUCATION).sort()).toEqual([...STENCIL_EDUCATION_IDS].sort());
    for (const id of STENCIL_EDUCATION_IDS) {
      expect(getStencil(id), id).not.toBe(FALLBACK_STENCIL);
      expect(baseStencilId(id), id).toBe(id);
      expect(educationIdFor(id), id).toBe(id);
    }
  });

  it("gives a vendor's stencil the guide of the stencil it inherits from", () => {
    for (const [vendor, parent] of Object.entries(VENDOR_PARENTS))
      expect(stencilEducation(vendor), vendor).toBe(stencilEducation(parent));
  });

  it("has no guide for an unknown stencil", () => {
    expect(hasStencilEducation("generic.unknown")).toBe(false);
    expect(stencilEducation("generic.unknown")).toBeUndefined();
    expect(stencilEducationSummary(FALLBACK_STENCIL, (s) => s.description)).toBe(FALLBACK_STENCIL.description);
  });

  it("shows a stencil's own description on tiles and tooltips unless its guide is about that component", () => {
    const summary = (id: string) => stencilEducationSummary(getStencil(id), (s) => s.description);
    expect(summary("postgres")).toBe(en["stencil.education.postgres.does"]);
    expect(summary("square")).toBe(en["stencil.education.genericExternalApi.does"]);
    // These read a family's guide in About, and would all look alike on their tiles.
    for (const id of ["generic.database", "node.service", "mongodb", "vault", "kafka.cluster"])
      expect(summary(id), id).toBe(getStencil(id).description);
  });

  it("downloads the guides with About, and only the tile summaries with the library", () => {
    const summaries = new Set(Object.values(STENCIL_SUMMARIES).map((text) => text()));
    const shown = new Set(Object.values(STENCIL_EDUCATION).flatMap((entry) => FIELDS.map((field) => entry[field]())));
    for (const [key, text] of Object.entries(en).filter(([k]) => k.startsWith("stencil.education."))) {
      expect(catalogBucket(key), key).toBe(summaries.has(text) ? "stencils" : "stencilAbout");
      if (!key.endsWith("Heading")) expect(shown.has(text), `${key} is not shown anywhere`).toBe(true);
    }
  });

  it("keeps every text short enough to read in the inspector", () => {
    const longest = { does: 132, limits: 304, fix: 238 };
    for (const id of STENCIL_EDUCATION_IDS)
      for (const field of FIELDS)
        expect(STENCIL_EDUCATION[id][field]().length, `${id}.${field}`).toBeLessThanOrEqual(longest[field]);
  });
});

describe("what the guides say matches what a new component does, for every stencil that shows them", () => {
  it("services and jobs: replicas × slots / latency", () => {
    for (const { id, limits } of readersOf(
      "generic.service",
      "generic.batch-job",
      "generic.rate-limiter",
      "opentelemetry",
      "generic.saga",
      "flink",
      "k8s.deployment",
    )) {
      const r = newNode(id);
      const rate = Math.round((r.replicas * r.concurrency * 1000) / r.latencyMs);
      expect(limits(), id).toContain(
        `default: ${r.replicas} replica × ${r.concurrency} slots / ${r.latencyMs} ms = ${rate}/s`,
      );
    }
  });

  it("latency of gateways, managed APIs and stores", () => {
    for (const { id, limits } of readersOf(
      "generic.external-api",
      "aws.api-gateway",
      "aws.lambda",
      "azure.functions",
      "generic.llm",
      "generic.cdn",
      "load-balancer",
      "istio",
      "generic.dns",
      "generic.firewall",
      "postgres",
      "redis.cache",
      "mongodb",
      "aws.dynamodb",
      "generic.file",
      "generic.search-index",
      "generic.vector-db",
      "generic.warehouse",
    ))
      expect(limits(), id).toContain(`default ${newNode(id).latencyMs} ms`);
    for (const { id, limits } of readersOf("kong", "graphql"))
      expect(limits(), id).toContain(`${newNode(id).latencyMs} ms on a new node`);
    for (const { id, limits } of readersOf("looker", "kafka.cluster"))
      expect(limits(), id).toContain(`(${newNode(id).latencyMs} ms)`);
  });

  it("limits of managed APIs", () => {
    const gateway = newNode("aws.api-gateway").admission!.api.quotas![0]!;
    expect(STENCIL_EDUCATION["aws.api-gateway"].limits()).toContain(
      `${fmtNum(gateway.amount)} req/s with ${fmtNum(gateway.burst!)} burst`,
    );
    expect(STENCIL_EDUCATION["aws.lambda"].limits()).toContain(
      `${fmtNum(newNode("aws.lambda").admission!.api.maxInFlight!)} max in-flight`,
    );

    const stripe = newNode("stripe", { endpoints: [{ id: "ep-1", method: "POST", path: "/v1/charges" }] });
    const text = STENCIL_EDUCATION.stripe.limits();
    expect(text).toContain(`${stripe.admission!.api.quotas![0]!.amount} req/s and`);
    expect(text).toContain(`${stripe.admission!.api.maxInFlight} concurrent calls`);
    expect(text).toContain(`${stripe.admission!.endpoints[0]!.behaviour!.quotas![0]!.amount} req/s for each endpoint`);
    expect(text).toContain(`${stripe.latencyMs} ms by default`);
    expect(text).toContain(`sandbox allows ${ADMISSION_PRESETS["stripe-sandbox"].api!.quotas![0]!.amount} req/s`);

    // "No vendor limit is filled in".
    for (const { id } of readersOf("kong", "graphql", "generic.llm")) {
      expect(newNode(id).admission?.api.quotas ?? [], id).toEqual([]);
      expect(newNode(id).admission?.api.maxInFlight, id).toBeUndefined();
    }
  });

  it("serverless functions reject requests over their limit, and leave a queue's messages waiting", () => {
    for (const { id, limits } of readersOf("azure.functions")) {
      const slots = newNode(id).concurrency;
      expect(limits(), id).toContain(`concurrent calls (default ${slots})`);
      const node = (name: string, stencil: string, props?: NodeProps) => ({
        id: name,
        stencil,
        label: name,
        x: 0,
        y: 0,
        props: { ...newPlanningProps(stencilRole(stencil), planning, stencil), ...props },
      });
      const run = (edges: [string, string][]) => {
        const engine = createEngine({ seed: 7, maxParticles: 0 });
        engine.load({
          format: "diagrams/v2",
          title: "Queue in front of a function",
          planning,
          nodes: [
            node("orders", "generic.webhook", { ratePerSec: 100 }),
            node("queue", "generic.queue"),
            node("fn", id),
          ],
          edges: edges.map(([from, to]) => ({ id: to, from, to, kind: "async" })),
        });
        engine.setTraffic(true);
        for (let ms = 0; ms < 5000; ms += 10) engine.step(10);
        return engine.snapshot().nodes;
      };
      expect(run([["orders", "fn"]]).fn.rejected, id).toBeGreaterThan(100);
      const behind = run([
        ["orders", "queue"],
        ["queue", "fn"],
      ]);
      expect(behind.fn.rejected ?? 0, id).toBe(0);
      expect(behind.queue.backlog, id).toBeGreaterThan(100);
    }
  });

  it("traffic sources", () => {
    for (const { id, limits } of readersOf(
      "client.browser",
      "client.mobile",
      "generic.webhook",
      "generic.scheduler",
      "github-actions",
    )) {
      expect(getStencil(id).simRole, id).toBe("source");
      expect(limits(), id).toContain(`default ${newNode(id).ratePerSec} msg/s`);
    }
  });

  it("partitions, deliveries and dead letters of brokers", () => {
    for (const { id, limits } of readersOf("kafka.topic", "aws.kinesis", "generic.event-store"))
      expect(limits(), id).toContain(`default ${newNode(id).partitions}`);

    for (const { id, limits } of readersOf(
      "aws.kinesis",
      "generic.event-store",
      "generic.topic",
      "azure.service-bus.topic",
      "rabbitmq.exchange",
      "generic.queue",
      "azure.service-bus.queue",
      "azure.storage-queue",
      "rabbitmq.queue",
    )) {
      const r = newNode(id);
      expect(limits(), id).toContain(`up to ${r.maxDeliveryCount} deliveries`);
      // Where the text says a failing message is kept without a dead-letter route, the broker keeps it itself.
      expect(limits().includes("not lost"), id).toBe(r.deadLetter === "built-in");
    }
    expect(STENCIL_EDUCATION["gcp.pubsub"].limits()).toContain(
      `${newNode("gcp.pubsub").maxDeliveryCount} deliveries by default`,
    );
    expect(STENCIL_EDUCATION["kafka.topic"].limits()).toContain(
      `default ${newNode("kafka.topic").maxDeliveryCount} deliveries`,
    );
    const sqs = newNode("aws.sqs");
    expect(STENCIL_EDUCATION["aws.sqs"].limits()).toContain(`default ${sqs.redeliveryMs! / 1000} s`);
    expect(STENCIL_EDUCATION["aws.sqs"].limits()).toContain(`${sqs.maxDeliveryCount} deliveries`);
  });

  it("network devices", () => {
    for (const { id, limits } of readersOf("generic.adc", "generic.ngfw", "generic.router")) {
      const r = newNode(id);
      expect(r.device, id).toMatchObject({ messageKB: DEFAULT_MESSAGE_KB, failoverMs: DEFAULT_FAILOVER_MS });
      expect(limits(), id).toContain(`${DEFAULT_MESSAGE_KB} kB`);
      expect(limits(), id).toContain(`default ${DEFAULT_FAILOVER_MS / 1000} s`);
    }
    for (const id of ["generic.adc", "generic.ngfw", "generic.router"] as const) {
      const spec = DEVICE_SPECS[id];
      expect(STENCIL_EDUCATION[id].limits(), id).toContain(`default ${spec.presets[spec.size]!.latencyMs} ms`);
    }
  });

  it("connections that carry no messages by default", () => {
    for (const [guide, end, relation, name] of [
      ["datadog", "in", "telemetry", "Telemetry"],
      ["generic.secret-store", "in", "secret", "Secret"],
      ["generic.config-store", "in", "config", "Config"],
      ["generic.identity-provider", "in", "identity", "Identity"],
      ["github-actions", "out", "deploy", "Deploys"],
    ] as const)
      for (const { id, limits } of readersOf(guide)) {
        expect(stencilRelation(id)[end], id).toBe(relation);
        expect(limits(), id).toContain(`start as ${name} connections`);
      }
    // "Plain DNS stencils take Depends on connections. Route 53 and Traffic Manager take Requests."
    const requests = readersOf("generic.dns").filter(({ id }) => stencilRelation(id).in !== "depends");
    expect(requests.map(({ id }) => id).sort()).toEqual(["aws.route53", "azure.traffic-manager"]);
  });

  it("controls the advice points to", () => {
    for (const { id } of readersOf("kong")) expect(routeTableCapable(id, getStencil(id).simRole), id).toBe(true);
    for (const { id } of readersOf("generic.cdn")) expect(cacheCapable(id, getStencil(id).simRole), id).toBe(true);
    for (const { id } of readersOf("generic.firewall", "generic.ngfw")) expect(isFirewallStencil(id), id).toBe(true);
    for (const { id } of readersOf("generic.adc")) expect(deviceSpec(id)?.kind, id).toBe("adc");
    // "Only the Kubernetes Deployment stencil supports autoscaling."
    const scales = readersOf("k8s.deployment").filter(({ id }) => resourceWorkload(id, familyOf(id), "a2"));
    expect(scales.map(({ id }) => id)).toEqual(["k8s.deployment"]);
  });

  it("stencils the advice points to, by the name in the library", () => {
    for (const [id, name] of [
      ["generic.adc", "ADC"],
      ["generic.ngfw", "Firewall (NGFW)"],
      ["generic.external-api", "External API"],
      ["opentelemetry", "OpenTelemetry Collector"],
      ["kafka.topic", "Kafka Topic"],
      ["k8s.deployment", "Kubernetes Deployment"],
    ] as const) {
      expect(getStencil(id).label).toBe(name);
      const named = Object.values(STENCIL_EDUCATION).some((entry) => `${entry.limits()} ${entry.fix()}`.includes(name));
      expect(named, name).toBe(true);
    }
  });
});
