import { readFileSync } from "node:fs";
import type { ImportReport } from "../interop/infra/graph";
import { importTraces } from "../interop/traces/import";
import { formatImportMessage } from "../interop/ui/importMessages";
import type { DiagramFile } from "../model/types";

// Small trace files for tests, in each format, and what's read back from the import. All made up.

export const fixture = (name: string) => readFileSync(`tests/fixtures/imports/traces/${name}`, "utf8");

export function imported(text: string, name = "traces.json"): { diagram: DiagramFile; report: ImportReport } {
  const outcome = importTraces([{ name, text }]);
  if (outcome.ok !== true) throw new Error(outcome.ok === false ? outcome.error : "unexpected outcome");
  return { diagram: outcome.diagram, report: outcome.report! };
}
export const notes = (r: ImportReport) => r.notes.map(formatImportMessage);
export const node = (d: DiagramFile, id: string) => d.nodes.find((n) => n.id === id);
/** `from → to`, with the label. */
export const lines = (d: DiagramFile) =>
  d.edges.map((e) => `${e.from} ${e.kind === "async" ? "~>" : "->"} ${e.to}${e.label ? ` [${e.label}]` : ""}`).sort();

export type Values = Record<string, string | number | boolean>;
export interface TestSpan {
  service: string;
  id: string;
  parent?: string;
  trace?: string;
  kind?: "internal" | "server" | "client" | "producer" | "consumer";
  name?: string;
  /** Milliseconds. */
  at: [number, number];
  values?: Values;
  resource?: Values;
  error?: boolean;
  state?: string;
  links?: { id: string; trace?: string }[];
}
export const hex = (s: string, length: number) => Buffer.from(s).toString("hex").padStart(length, "0").slice(-length);
export const attributes = (values: Values = {}) =>
  Object.entries(values).map(([key, v]) => ({
    key,
    value:
      typeof v === "number" ? { intValue: String(v) } : typeof v === "boolean" ? { boolValue: v } : { stringValue: v },
  }));
export const T = 1_790_000_000_000;
export const otlp = (spans: TestSpan[]) =>
  JSON.stringify({
    resourceSpans: spans.map((s) => ({
      resource: { attributes: attributes({ "service.name": s.service, ...s.resource }) },
      scopeSpans: [
        {
          spans: [
            {
              traceId: hex(s.trace ?? "t", 32),
              spanId: hex(s.id, 16),
              ...(s.parent ? { parentSpanId: hex(s.parent, 16) } : {}),
              name: s.name ?? "work",
              kind: ["", "internal", "server", "client", "producer", "consumer"].indexOf(s.kind ?? "server"),
              startTimeUnixNano: `${T + s.at[0]}000000`,
              endTimeUnixNano: `${T + s.at[1]}000000`,
              ...(s.state ? { traceState: s.state } : {}),
              attributes: attributes(s.values),
              links: (s.links ?? []).map((l) => ({ traceId: hex(l.trace ?? "t", 32), spanId: hex(l.id, 16) })),
              status: s.error ? { code: 2 } : {},
            },
          ],
        },
      ],
    })),
  });
export const ownMs = (d: DiagramFile, id: string) => node(d, id)?.props?.latencyMs;

export interface BraveSpan {
  service: string;
  id: string;
  parent?: string;
  kind?: "CLIENT" | "SERVER" | "PRODUCER" | "CONSUMER";
  remote?: string;
  at: [number, number];
  tags?: Record<string, string>;
}
export const zipkin = (spans: BraveSpan[]) =>
  JSON.stringify([
    spans.map((s) => ({
      traceId: "00000000000000aa",
      id: hex(s.id, 16),
      ...(s.parent ? { parentId: hex(s.parent, 16) } : {}),
      ...(s.kind ? { kind: s.kind } : {}),
      name: "work",
      timestamp: (T + s.at[0]) * 1000,
      duration: (s.at[1] - s.at[0]) * 1000,
      localEndpoint: { serviceName: s.service },
      ...(s.remote ? { remoteEndpoint: { serviceName: s.remote } } : {}),
      ...(s.tags ? { tags: s.tags } : {}),
    })),
  ]);
export const jaeger = (spans: { service: string; id: string; parent?: string; tags: Values }[]) =>
  JSON.stringify({
    data: [
      {
        traceID: "aa",
        processes: Object.fromEntries(spans.map((s) => [s.service, { serviceName: s.service, tags: [] }])),
        spans: spans.map((s) => ({
          traceID: "aa",
          spanID: hex(s.id, 16),
          operationName: "work",
          references: s.parent ? [{ refType: "CHILD_OF", traceID: "aa", spanID: hex(s.parent, 16) }] : [],
          startTime: T * 1000,
          duration: 10_000,
          processID: s.service,
          tags: Object.entries(s.tags).map(([key, value]) => ({ key, value })),
        })),
      },
    ],
  });
