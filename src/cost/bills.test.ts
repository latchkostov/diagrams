import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramFile } from "../model/types";
import { RULED_STENCILS, costRule, unitOf } from "./rules";
import { costReport } from "./usage";

// One bill per rule, worked out by hand in the unit the vendor's page quotes: type the price as it's quoted there, and
// the month has to come out as the vendor would bill it. A wrong unit (hours for seconds, GB for TiB) fails here.
// Amounts are the pages' own on 2026-12-24 where they print one, and otherwise only there to multiply.

const MONTH = 2_628_000; // 730 hours of seconds
const MiB = 1048.576; // in the diagram's kB of 1,000 bytes

interface Bill {
  /** Messages a second into the component. */
  rate: number;
  props?: Record<string, unknown>;
  /** What it sends to, by stencil. */
  to?: string[];
  reader?: Record<string, unknown>;
  /** Driver → the quoted price and how many units it's for, as the page has it. */
  prices: Record<string, [price: number, per: number]>;
  bill: number;
}
const M = 1_000_000;
const machine = (cpuRequestMilli: number, memoryRequestMiB: number, replicas: number) => ({
  replicas,
  resources: { cpuRequestMilli, memoryRequestMiB },
});

const BILLS: Record<string, Bill[]> = {
  // Lambda pricing, web application example: 3 million requests, 120 ms, 1,536 MB = 540,000 GB-s.
  "aws.lambda": [
    {
      rate: (3 * M) / MONTH,
      props: { latencyMs: 120, costInputs: { memoryMB: 1536 } },
      prices: { requests: [0.2, M], gbSeconds: [0.0000166667, 1] },
      bill: 0.6 + 540_000 * 0.0000166667,
    },
  ],
  // Functions pricing example: 3 million executions of a second at 512 MB = 1.5 million GB-s. Then the 100 ms minimum.
  "azure.functions": [
    {
      rate: (3 * M) / MONTH,
      props: { latencyMs: 1000, costInputs: { memoryMB: 512 } },
      prices: { requests: [0.2, M], gbSeconds: [0.000016, 1] },
      bill: 0.6 + 1_500_000 * 0.000016,
    },
    {
      rate: (3 * M) / MONTH,
      props: { latencyMs: 20, costInputs: { memoryMB: 1024 } },
      prices: { requests: [0, M], gbSeconds: [0.000016, 1] },
      bill: 3 * M * 0.1 * 0.000016,
    },
  ],
  // "An API action with a 1 MiB payload is billed as 16 requests": one send and one receive of 16, a tenth of a delete.
  "aws.sqs": [
    {
      rate: 1,
      props: { messageKB: MiB },
      to: ["aws.lambda"],
      reader: { costInputs: { batch: 10 } },
      prices: { operations: [0.4, M] },
      bill: 2.628 * (16 + 16 + 0.1) * 0.4,
    },
    // Ten of 600 KB don't fit in a call's 1 MiB: one at a time, ten 64 KB parts each way.
    {
      rate: 1,
      props: { messageKB: 600 },
      to: ["aws.lambda"],
      reader: { costInputs: { batch: 10 } },
      prices: { operations: [0.4, M] },
      bill: 2.628 * (10 + 10 + 0.1) * 0.4,
    },
    // Ten of 20 KB do: 200 KB is four parts for the ten together.
    {
      rate: 1,
      props: { messageKB: 20 },
      to: ["aws.lambda"],
      reader: { costInputs: { batch: 10 } },
      prices: { operations: [0.4, M] },
      bill: 2.628 * (1 + 0.4 + 0.1) * 0.4,
    },
  ],
  // "A 96-KB message sent will be billed as two operations"; reading with a lock and completing are two more calls.
  "azure.service-bus.queue": [
    {
      rate: 1,
      props: { messageKB: 96 },
      to: ["azure.functions"],
      prices: { operations: [0.05, M] },
      bill: 2.628 * (2 + 2 + 1) * 0.05,
    },
  ],
  "azure.service-bus.topic": [
    {
      rate: 1,
      props: { messageKB: 8 },
      to: ["azure.functions", "azure.functions", "azure.functions"],
      prices: { operations: [0.8, M] },
      bill: 2.628 * (1 + 3 * 2) * 0.8,
    },
  ],
  "azure.storage-queue": [
    { rate: 1, to: ["azure.functions"], prices: { operations: [0.004, 10_000] }, bill: 262.8 * 3 * 0.004 },
  ],
  "azure.event-grid": [
    {
      rate: 1,
      props: { messageKB: 100 },
      to: ["azure.functions", "azure.functions"],
      prices: { operations: [0.6, M] },
      bill: 2.628 * (2 + 2 * 2) * 0.6,
    },
  ],
  // "A single publish with a 1 MiB payload is billed as 16 requests", and a notification of it as 16 deliveries.
  "aws.sns": [
    {
      rate: 1,
      props: { messageKB: MiB },
      to: ["service.node"],
      prices: { requests: [0.5, M], deliveries: [0.6, M] },
      bill: 2.628 * 16 * (0.5 + 0.6),
    },
    // Free deliveries: no line, and nothing more to price.
    {
      rate: 1,
      props: { messageKB: MiB },
      to: ["aws.sqs", "aws.lambda"],
      prices: { requests: [0.5, M] },
      bill: 2.628 * 16 * 0.5,
    },
  ],
  // The Classic bus: 5 million events are $5.00, and "an event with a 256 KB payload is billed as 4 events".
  "aws.eventbridge": [
    { rate: (5 * M) / MONTH, prices: { events: [1, M] }, bill: 5 },
    { rate: (5 * M) / MONTH, props: { messageKB: 256 }, prices: { events: [1, M] }, bill: 20 },
  ],
  // The page's own table: 10 MiB/s with one subscription is about $2,000 a month, with two about $3,000.
  "gcp.pubsub": [1, 2].map((subscriptions) => ({
    rate: 1000,
    props: { messageKB: (10 * MiB) / 1000 },
    to: Array.from({ length: subscriptions }, () => "service.node"),
    prices: { tib: [40, 1] as [number, number] },
    bill: ((10 * MONTH) / 1024 / 1024) * (1 + subscriptions) * 40,
  })),
  // "A 45 KB record contains two PUT Payload Units."
  "aws.kinesis": [
    {
      rate: 1,
      props: { partitions: 3, messageKB: 45 },
      prices: { shardHours: [0.015, 1], events: [0.014, M] },
      bill: 3 * 730 * 0.015 + 2.628 * 2 * 0.014,
    },
  ],
  "azure.event-hubs": [
    {
      rate: 1,
      props: { ingestUnits: 2, messageKB: 96 },
      prices: { unitHours: [0.03, 1], events: [0.028, M] },
      bill: 2 * 730 * 0.03 + 2.628 * 2 * 0.028,
    },
  ],
  // 10,000 page loads a minute; the page's 30 days make 432 million, 730 hours make 438 million.
  "aws.api-gateway": [{ rate: 10_000 / 60, prices: { requests: [1, M] }, bill: 438 }],
  "azure.api-management": [{ rate: 1, prices: { requests: [0.042, 10_000] }, bill: 262.8 * 0.042 }],
  "aws.elb": [{ rate: 1, prices: { instanceHours: [0.0225, 1] }, bill: 730 * 0.0225 }],
  "aws.cloudfront": [
    {
      rate: 1,
      props: { messageKB: 1000 },
      prices: { requests: [0.01, 10_000], gb: [0.085, 1] },
      bill: 262.8 * 0.01 + 2628 * 0.085,
    },
  ],
  "azure.front-door": [
    {
      rate: 1,
      props: { messageKB: 1000 },
      prices: { requests: [0.009, 10_000], gb: [0.083, 1] },
      bill: 262.8 * 0.009 + 2628 * 0.083,
    },
  ],
  fastly: [
    {
      rate: 1,
      props: { messageKB: 1000 },
      prices: { requests: [0.01, 10_000], gb: [0.12, 1] },
      bill: 262.8 * 0.01 + 2628 * 0.12,
    },
  ],
  // The page's five tasks of 1 vCPU and 2 GB, all month, at its hourly prices.
  "aws.ecs": [
    {
      rate: 1,
      props: machine(1000, 2048, 5),
      prices: { vcpuHours: [0.04048, 1], gbHours: [0.004445, 1] },
      bill: 730 * 5 * (0.04048 + 2 * 0.004445),
    },
  ],
  // Quoted per vCPU-second and GiB-second.
  "gcp.cloud-run": [
    {
      rate: 1,
      props: machine(1000, 512, 1),
      prices: { vcpuSeconds: [0.000018, 1], gibSeconds: [0.000002, 1] },
      bill: MONTH * (0.000018 + 0.5 * 0.000002),
    },
  ],
  "azure.container-apps": [
    {
      rate: 1,
      props: machine(500, 1024, 2),
      prices: { vcpuSeconds: [0.000024, 1], gibSeconds: [0.000003, 1] },
      bill: MONTH * 2 * (0.5 * 0.000024 + 0.000003),
    },
  ],
  "aws.aurora": [{ rate: 1, props: { replicas: 2 }, prices: { instanceHours: [0.29, 1] }, bill: 2 * 730 * 0.29 }],
  "gcp.cloud-sql": [{ rate: 1, prices: { instanceHours: [0.0525, 1] }, bill: 730 * 0.0525 }],
  ...Object.fromEntries(
    (
      [
        ["aws.dynamodb", 0.125, 0.625, M],
        ["gcp.firestore", 0.03, 0.09, 100_000],
        ["aws.s3", 0.0004, 0.005, 1000],
        ["azure.blob-storage", 0.004, 0.05, 10_000],
        ["gcp.cloud-storage", 0.0004, 0.005, 1000],
        ["cloudflare.r2", 0.36, 4.5, M],
      ] as const
    ).map(([id, read, write, per]): [string, Bill[]] => [
      id,
      [
        {
          rate: 1,
          props: { costInputs: { writePercent: 25 } },
          prices: { reads: [read, per], writes: [write, per] },
          bill: (MONTH / per) * (0.75 * read + 0.25 * write),
        },
      ],
    ]),
  ),
  ...Object.fromEntries(
    ["openai", "anthropic.claude"].map((id): [string, Bill[]] => [
      id,
      [
        {
          rate: 0.1,
          props: { costInputs: { inputTokens: 1000, outputTokens: 500 } },
          prices: { inputTokens: [2, M], outputTokens: [10, M] },
          bill: 0.2628 * (1000 * 2 + 500 * 10),
        },
      ],
    ]),
  ),
};

function month(stencil: string, { rate, props, to = [], reader, prices }: Bill) {
  const readers = to.map((s, i) => ({ id: `r${i}`, stencil: s, label: `r${i}`, x: 400, y: i * 200, props: reader }));
  const edge = (id: string, from: string, target: string): DiagramEdge => ({ id, from, to: target, kind: "async" });
  const d: DiagramFile = {
    format: "diagrams/v1",
    title: "Bill",
    nodes: [
      { id: "app", stencil: "client.browser", label: "app", x: 0, y: 0, props: { ratePerSec: rate } },
      { id: "it", stencil, label: "it", x: 200, y: 0, ...(props ? { props } : {}) },
      ...readers,
    ],
    edges: [edge("in", "app", "it"), ...readers.map((r) => edge(r.id, "it", r.id))],
    prices: {
      currency: "USD",
      asOf: "2026-12-24",
      // As the page's "Add price" would save it: the quoted number, for the rule's own unit.
      stencils: {
        [stencil]: Object.fromEntries(
          Object.entries(prices).map(([driver, [price]]) => [driver, { price, per: unitOf(stencil, driver) }]),
        ),
      },
    },
  };
  return costReport(d).rows.find((r) => r.id === "it")!;
}

describe("a price typed as the vendor quotes it gives the vendor's bill", () => {
  it.each(Object.entries(BILLS).flatMap(([id, bills]) => bills.map((bill, i) => [id, i + 1, bill] as const)))(
    "%s (%i)",
    (id, _, bill) => {
      for (const [driver, [, per]] of Object.entries(bill.prices)) expect(unitOf(id, driver), driver).toBe(per);
      const row = month(id, bill);
      expect(row.cost).toBeCloseTo(bill.bill, 6);
      expect(row.complete).toBe(true);
    },
  );

  it("covers every rule that came from a vendor's page", () => {
    expect(RULED_STENCILS.filter((id) => costRule(id)!.source && !BILLS[id])).toEqual([]);
  });

  it("doesn't call a CDN priced while the bytes it sends have no price", () => {
    const [bill] = BILLS["aws.cloudfront"];
    const requests = { ...bill, prices: { requests: bill.prices.requests } };
    expect(month("aws.cloudfront", requests).complete).toBe(false);
    expect(month("aws.cloudfront", { ...requests, props: {} }).complete).toBe(true);
  });

  it("wants both halves of a container's bill, or a price for the whole machine", () => {
    const [bill] = BILLS["aws.ecs"];
    expect(month("aws.ecs", { ...bill, prices: { vcpuHours: [0.04, 1] } }).complete).toBe(false);
    expect(month("aws.ecs", { ...bill, prices: { instanceHours: [0.1, 1] } }).complete).toBe(true);
  });

  it("knows no unit for a driver that is only a name every object has", () => {
    expect(unitOf("aws.lambda", "constructor")).toBe(1);
  });
});
