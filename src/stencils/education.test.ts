import { describe, expect, it } from "vitest";
import en from "../i18n/en";
import { catalogBucket } from "../../scripts/i18n-plugin";
import { ADMISSION_PRESETS } from "../model/admissionPresets";
import { DELIVERY_POLICIES, LESSON_DELIVERY } from "../model/deliveryPolicy";
import { resolveProps } from "../sim/defaults";
import { DEFAULT_FAILOVER_MS, DEFAULT_MESSAGE_KB, DEVICE_SPECS } from "./netDevices";
import { FALLBACK_STENCIL, getStencil, stencils } from "./registry";
import {
  educationIdFor,
  hasStencilEducation,
  STENCIL_EDUCATION_EXCEPTIONS,
  STENCIL_EDUCATION_IDS,
  type StencilEducationId,
} from "./educationIds";
import { STENCIL_EDUCATION_DOES, stencilEducationSummary } from "./educationSummary";
import { STENCIL_EDUCATION, stencilEducation } from "./education";
import { baseStencilId, VENDOR_PARENTS } from "./vendorParents";

const P8_IDS: readonly StencilEducationId[] = [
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
];

const fmtNum = (n: number) => n.toLocaleString("en-US");

describe("stencil education (P8 + P9 catalogue coverage)", () => {
  const registryIds = new Set(stencils.map((s) => s.id));

  it("defines the 10 P8 entries plus at most 45 new canonical entries, all valid base stencils", () => {
    expect(STENCIL_EDUCATION_IDS.length).toBeLessThanOrEqual(P8_IDS.length + 45);
    expect(Object.keys(STENCIL_EDUCATION)).toEqual([...STENCIL_EDUCATION_IDS]);
    expect(Object.keys(STENCIL_EDUCATION_DOES)).toEqual([...STENCIL_EDUCATION_IDS]);
    for (const id of P8_IDS) expect(STENCIL_EDUCATION_IDS).toContain(id);
    for (const id of STENCIL_EDUCATION_IDS) {
      expect(registryIds.has(id), `missing from registry: ${id}`).toBe(true);
      expect(getStencil(id)).not.toBe(FALLBACK_STENCIL);
      expect(baseStencilId(id), `${id} should be a base stencil id`).toBe(id);
    }
  });

  it("covers every stencil in the catalogue (or explains it in STENCIL_EDUCATION_EXCEPTIONS) and leaves no entry unused", () => {
    const used = new Set<StencilEducationId>();
    const missing: string[] = [];
    for (const s of stencils) {
      const resolved = educationIdFor(s.id);
      if (resolved) {
        used.add(resolved);
        expect(hasStencilEducation(s.id), s.id).toBe(true);
        expect(stencilEducation(s.id), s.id).toBe(STENCIL_EDUCATION[resolved]);
        expect(
          stencilEducationSummary(s, (x) => x.description),
          s.id,
        ).toBe(STENCIL_EDUCATION_DOES[resolved].does());
      } else {
        const base = baseStencilId(s.id);
        const reason = STENCIL_EDUCATION_EXCEPTIONS[base];
        if (!reason?.trim()) missing.push(s.id);
      }
    }
    expect(missing).toEqual([]);
    const unused = STENCIL_EDUCATION_IDS.filter((id) => !used.has(id));
    expect(unused).toEqual([]);
  });

  it("maps does keys to stencils and headings/limits/fix keys to the lazy stencilAbout bucket", () => {
    expect(catalogBucket("inspector.about")).toBe("core");
    for (const heading of [
      "stencil.education.doesHeading",
      "stencil.education.limitsHeading",
      "stencil.education.fixHeading",
    ] as const) {
      expect(en[heading].trim().length, heading).toBeGreaterThan(0);
      expect(catalogBucket(heading), heading).toBe("stencilAbout");
    }

    for (const [id, entry] of Object.entries(STENCIL_EDUCATION)) {
      for (const [field, key, getter, expectedBucket] of [
        ["does", entry.doesKey, entry.does, "stencils"],
        ["limits", entry.limitsKey, entry.limits, "stencilAbout"],
        ["fix", entry.fixKey, entry.fix, "stencilAbout"],
      ] as const) {
        expect(Object.hasOwn(en, key), `${id}.${field} missing in en.ts: ${key}`).toBe(true);
        expect(en[key].trim().length, `${id}.${field} empty in en.ts`).toBeGreaterThan(0);
        expect(getter(), `${id}.${field} getter`).toBe(en[key]);
        expect(catalogBucket(key), `${id}.${field} bucket`).toBe(expectedBucket);
      }
    }
  });

  it("keeps every text within 1.2x of the longest existing P8 entry for its field", () => {
    const maxP8 = (field: "does" | "limits" | "fix") =>
      Math.max(...P8_IDS.map((id) => STENCIL_EDUCATION[id][field]().length));
    const caps = {
      does: Math.floor(maxP8("does") * 1.2),
      limits: Math.floor(maxP8("limits") * 1.2),
      fix: Math.floor(maxP8("fix") * 1.2),
    };
    const over: string[] = [];
    for (const id of STENCIL_EDUCATION_IDS) {
      for (const field of ["does", "limits", "fix"] as const) {
        const len = STENCIL_EDUCATION[id][field]().length;
        if (len > caps[field]) over.push(`${id}.${field}: ${len} > ${caps[field]}`);
      }
    }
    expect(over).toEqual([]);
  });

  it("routes inherited vendor stencils to their base stencil's education entry", () => {
    for (const [vendorId, parentId] of Object.entries(VENDOR_PARENTS)) {
      expect(educationIdFor(vendorId), vendorId).toBe(educationIdFor(parentId));
      expect(stencilEducation(vendorId), vendorId).toBe(stencilEducation(parentId));
    }
  });

  it("returns undefined and falls back for unknown stencil ids", () => {
    expect(hasStencilEducation("generic.unknown")).toBe(false);
    expect(stencilEducation("generic.unknown")).toBeUndefined();
    expect(stencilEducationSummary(FALLBACK_STENCIL, (s) => s.description)).toBe(FALLBACK_STENCIL.description);
  });

  it("keeps every quoted simulation default aligned with src/sim/defaults.ts and presets", () => {
    const p4w2 = { revision: "p4-w2" as const };
    const resolve = (id: StencilEducationId, props: Record<string, unknown> = {}) => {
      const s = getStencil(id);
      return resolveProps(s.simRole, s.label, props, id, p4w2);
    };

    // Processor defaults (1 replica × 4 slots / 250 ms = 16/s)
    for (const id of [
      "generic.service",
      "generic.batch-job",
      "generic.rate-limiter",
      "opentelemetry",
      "generic.saga",
      "flink",
      "k8s.deployment",
    ] as const) {
      const r = resolve(id);
      const rps = Math.round((r.replicas * r.concurrency * 1000) / r.latencyMs);
      expect(STENCIL_EDUCATION[id].limits(), id).toContain(
        `default: ${r.replicas} replica × ${r.concurrency} slots / ${r.latencyMs} ms = ${rps}/s`,
      );
    }

    // AWS API Gateway preset (10,000 req/s, 5,000 burst, 60 ms)
    {
      const r = resolve("aws.api-gateway");
      const q = r.admission?.api.quotas?.[0];
      expect(STENCIL_EDUCATION["aws.api-gateway"].limits()).toContain(
        `${fmtNum(q!.amount)} req/s with ${fmtNum(q!.burst!)} burst`,
      );
      expect(STENCIL_EDUCATION["aws.api-gateway"].limits()).toContain(`default ${r.latencyMs} ms`);
    }

    // AWS Lambda preset (1,000 max in-flight, 250 ms)
    {
      const r = resolve("aws.lambda");
      expect(STENCIL_EDUCATION["aws.lambda"].limits()).toContain(
        `${fmtNum(r.admission!.api.maxInFlight!)} max in-flight`,
      );
      expect(STENCIL_EDUCATION["aws.lambda"].limits()).toContain(`default ${r.latencyMs} ms`);
    }

    // Stripe live & sandbox presets (100 req/s global, 50 max in-flight, 25 req/s endpoint, 250 ms; sandbox 25 req/s)
    {
      const r = resolve("stripe", {
        endpoints: [{ id: "ep-1", method: "POST", path: "/v1/charges" }],
      });
      const globalQ = r.admission!.api.quotas![0]!;
      const epQ = r.admission!.endpoints[0]!.behaviour!.quotas![0]!;
      const sandboxQ = ADMISSION_PRESETS["stripe-sandbox"].api!.quotas![0]!;
      const text = STENCIL_EDUCATION.stripe.limits();
      expect(text).toContain(`${globalQ.amount} req/s global`);
      expect(text).toContain(`${r.admission!.api.maxInFlight} max in-flight`);
      expect(text).toContain(`${epQ.amount} req/s per declared endpoint`);
      expect(text).toContain(`${r.latencyMs} ms latency`);
      expect(text).toContain(`sandbox: ${sandboxQ.amount} req/s`);
    }

    // Managed APIs / serverless without preset (default 250 ms)
    for (const id of ["generic.external-api", "azure.functions", "generic.llm"] as const) {
      const r = resolve(id);
      expect(STENCIL_EDUCATION[id].limits(), id).toContain(`default ${r.latencyMs} ms`);
    }

    // Gateways without device presets (default 60 ms)
    for (const id of [
      "kong",
      "graphql",
      "generic.cdn",
      "load-balancer",
      "istio",
      "generic.dns",
      "generic.firewall",
    ] as const) {
      const r = resolve(id);
      expect(STENCIL_EDUCATION[id].limits(), id).toContain(`default ${r.latencyMs} ms`);
    }

    // Stores (default 40 ms)
    for (const id of [
      "postgres",
      "redis.cache",
      "mongodb",
      "aws.dynamodb",
      "generic.file",
      "generic.search-index",
      "generic.vector-db",
      "generic.warehouse",
    ] as const) {
      const r = resolve(id);
      expect(STENCIL_EDUCATION[id].limits(), id).toContain(`default ${r.latencyMs} ms`);
    }

    // Sources (default 2 msg/s)
    for (const id of [
      "client.browser",
      "client.mobile",
      "generic.webhook",
      "generic.scheduler",
      "github-actions",
    ] as const) {
      const r = resolve(id);
      expect(STENCIL_EDUCATION[id].limits(), id).toContain(`default ${r.ratePerSec} msg/s`);
    }

    // Zero-latency terminal / wrapper nodes
    for (const id of ["looker", "kafka.cluster"] as const) {
      const r = resolve(id);
      expect(STENCIL_EDUCATION[id].limits(), id).toContain(`${r.latencyMs} ms`);
    }

    // Partitioned logs (default 3 partitions/shards)
    for (const id of ["kafka.topic", "aws.kinesis", "generic.event-store"] as const) {
      const r = resolve(id);
      expect(STENCIL_EDUCATION[id].limits(), id).toContain(`default ${r.partitions}`);
    }

    // Broker delivery policies (vendor defaults & lesson default)
    {
      const sqs = resolve("aws.sqs");
      expect(STENCIL_EDUCATION["aws.sqs"].limits()).toContain(`default ${sqs.redeliveryMs! / 1000} s`);
      expect(STENCIL_EDUCATION["aws.sqs"].limits()).toContain(`${sqs.maxDeliveryCount} deliveries`);

      const kafka = resolve("kafka.topic");
      expect(STENCIL_EDUCATION["kafka.topic"].limits()).toContain(`default ${kafka.maxDeliveryCount} deliveries`);

      const pubsub = resolve("gcp.pubsub");
      expect(STENCIL_EDUCATION["gcp.pubsub"].limits()).toContain(`${pubsub.maxDeliveryCount} deliveries`);

      for (const id of ["azure.service-bus.topic", "azure.service-bus.queue"] as const) {
        const sb = resolve(id);
        expect(sb.deadLetter).toBe(DELIVERY_POLICIES[id].policy.deadLetter);
        expect(STENCIL_EDUCATION[id].limits(), id).toContain(`${sb.maxDeliveryCount} times`);
      }

      const storageQ = resolve("azure.storage-queue");
      expect(STENCIL_EDUCATION["azure.storage-queue"].limits()).toContain(`${storageQ.maxDeliveryCount} times`);

      const rabbitQ = resolve("rabbitmq.queue");
      expect(STENCIL_EDUCATION["rabbitmq.queue"].limits()).toContain(`${rabbitQ.maxDeliveryCount} times`);

      for (const id of ["aws.kinesis", "generic.event-store", "generic.topic", "generic.queue"] as const) {
        const b = resolve(id);
        expect(b.maxDeliveryCount).toBe(LESSON_DELIVERY.maxDeliveryCount);
        expect(STENCIL_EDUCATION[id].limits(), id).toContain(`${b.maxDeliveryCount} times`);
      }
      expect(STENCIL_EDUCATION["generic.event-store"].limits()).toContain(`${LESSON_DELIVERY.redeliveryMs} ms delay`);
      expect(STENCIL_EDUCATION["rabbitmq.exchange"].limits()).toContain(
        `${LESSON_DELIVERY.maxDeliveryCount} immediate retries`,
      );
    }

    // Network device presets (64 kB, 3 s failover, transit latency)
    for (const id of ["generic.adc", "generic.ngfw", "generic.router"] as const) {
      const r = resolve(id);
      const spec = DEVICE_SPECS[id];
      const preset = spec.presets[spec.size]!;
      const text = STENCIL_EDUCATION[id].limits();
      expect(text, id).toContain(`${DEFAULT_MESSAGE_KB} kB`);
      expect(text, id).toContain(`default ${DEFAULT_FAILOVER_MS / 1000} s`);
      expect(text, id).toContain(`default ${preset.latencyMs} ms`);
      expect(r.device?.messageKB).toBe(DEFAULT_MESSAGE_KB);
      expect(r.device?.failoverMs).toBe(DEFAULT_FAILOVER_MS);
      expect(r.latencyMs).toBe(preset.latencyMs);
    }
    expect(STENCIL_EDUCATION["generic.router"].fix()).toContain(`${DEFAULT_MESSAGE_KB} kB`);
  });
});
