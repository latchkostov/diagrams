import type { DiagramGroup, EdgeRelation, PlanningModel } from "../../model/types";
import type { FormatId } from "../formats";
import type { ArgList } from "../../i18n";

/** Language-neutral diagnostics. File content (labels, subtitles) stays separate. */
type DiagnosticCode = keyof typeof import("../ui/importMessages").messages;
export interface ImportList {
  list: readonly ImportText[];
  /** Keep the reader's English separators; other languages use Intl's conjunction. */
  english?: "and" | "comma";
}
type Deferred<T> = T extends string
  ? ImportText | ImportList
  : T extends number
    ? number
    : { [P in keyof T]: Deferred<T[P]> };
export type ImportMessage = { [K in DiagnosticCode]: { code: K; args: Deferred<ArgList<K>> } }[DiagnosticCode];
/** Raw names and pre-existing reader diagnostics are literal data, never translated at import time. */
export type ImportText = string | ImportMessage;
export function diagnostic<K extends DiagnosticCode>(code: K, ...args: Deferred<ArgList<K>>): ImportMessage {
  return { code, args } as ImportMessage;
}
export const diagnosticKey = (text: ImportText): string => (typeof text === "string" ? text : JSON.stringify(text));

// The intermediate graph every infrastructure reader builds (docs/research/imports.md § Pipeline). Readers
// only describe what they found; shared code (resolveStencil, map.ts, layout.ts) turns hints into stencils,
// links into relationships and groups into boundaries. Values from the files never get here: only names.

/** What a reader knows about a component's kind, for resolveStencil. */
export interface StencilHint {
  /** The component's own name ("orders-api"). */
  name: string;
  /** A container image ("postgres:16", "ghcr.io/acme/web:4.2"). */
  image?: string;
  /** Setting names (never values) that hint at a language: SPRING_*, NODE_ENV… */
  env?: readonly string[];
  /** The stencil when nothing else says what it is (a Kubernetes workload: Kubernetes Deployment). */
  fallback?: string;
}

export interface ImportComponent {
  key: string;
  label: string;
  sublabel?: string;
  hint: StencilHint;
  /** A stencil the reader is sure of (a topic, the Users entry): resolveStencil is skipped. */
  stencil?: string;
  /** The reader's `stencil` is a guess (an MQTT-like protocol drawn as a Topic): listed with these chips. */
  guess?: { evidence?: string; alternatives: string[] };
  /** An ImportGroup's key. */
  group?: string;
  /** Starts the node's id ("configmap-", "secret-"), so a ConfigMap named like its workload keeps a readable id. */
  idPrefix?: string;
  /**
   * Where it lives (a Kubernetes namespace). With more than one boundary, report rows name it, "orders (shop)",
   * so two workloads with one name can be told apart; the canvas label stays short.
   */
  context?: string;
  props?: Record<string, unknown>;
  /** What traces measured of it, for the report. */
  measured?: Measurement;
  /** The service's `service.namespace`, for telling two of one name apart (src/tracesUpdate). */
  namespace?: string;
  /** What its numbers rest on, for telling a change from chance (src/tracesUpdate). */
  sample?: TraceSample;
}

export interface TraceSample {
  /** Requests, calls or messages behind the numbers. */
  calls: number;
  /** The standard deviation of the times, in ms. */
  spread?: number;
  /** Instances seen. Missing when the traces don't name them. */
  instances?: number;
}

/** Numbers from traces. One that's missing had too few requests behind it, or doesn't apply. */
export interface Measurement {
  /** Requests, calls or messages counted. */
  calls: number;
  ratePerSec?: number;
  /** Average milliseconds of its own. */
  ms?: number;
  p95?: number;
  /** 0..1. */
  errorRate?: number;
}

/** Why a link was drawn: the setting name (never its value), or the file's own key. */
export interface Evidence {
  /**
   * "setting": inferred from a setting's value; "resource": a resource that is a connection (a Terraform
   * subscription or grant), listed with its address. The rest are the file's own structure.
   */
  source: "setting" | "resource" | "depends_on" | "secrets" | "configs" | "ports" | "spec";
  /** The setting's name ("SPRING_DATASOURCE_URL"). */
  name?: string;
  /** "reads", "writes", "couldn't tell what it reads or writes"… */
  note?: ImportText;
  /** Direction guessed (a `*_TOPIC` that doesn't say whether it's read or written). */
  guess?: boolean;
}

export interface ImportLink {
  from: string;
  to: string;
  relation: EdgeRelation;
  /** The stencils at its ends gave the relationship; the file only says there is a connection. */
  inferred?: true;
  /** Shown on the connection: how a dependency is reached ("managed identity"). */
  label?: string;
  /** Flows only: Message (async) or Request (sync). */
  kind?: "async" | "sync";
  props?: Record<string, unknown>;
  evidence: Evidence;
  /** From traces: how many requests of the caller its share rests on, and the calls per request. */
  sample?: { requests: number; calls: number; perRequest: number };
}

export interface ImportGroup {
  key: string;
  label: string;
  tone?: DiagramGroup["tone"];
}

/** One report row: a name and a fixed reason ("only in profile “debug”", "not among the files you opened"). */
export interface ReportLine {
  name: ImportText;
  reason: ImportText;
}

export interface ImportGraph {
  /** "docker-compose": the format as the report and the toast name it. */
  format: string;
  /** The same in the reader's language, when it has a translated name. */
  formatName?: ImportText;
  title: string;
  /** Kept in the diagram: where it comes from, when its numbers need that said. */
  description?: string;
  /** The simulation model its settings are for; without one, the importer's usual choice. */
  planning?: PlanningModel["revision"];
  /** The file names, for the report's title. */
  source: string;
  components: ImportComponent[];
  links: ImportLink[];
  groups: ImportGroup[];
  notDrawn: ReportLine[];
  unread: ReportLine[];
  /** Placement notes ("orders-api is on frontend and backend; shown in backend"). */
  notes: ImportText[];
  /** Entry traffic for an "Imported traffic" simulation: where messages start, so Go live shows them flow. */
  traffic?: ImportTraffic[];
  /** That simulation's Traffic multiplier, for traffic too slow to watch. */
  trafficTimes?: number;
  /** From traces: what the file covers. */
  coverage?: TraceCoverage;
  /** The report's heading for inferred connections, when they don't come from settings. */
  connectionsTitle?: ImportText;
}

export interface TraceCoverage {
  /** When the first span started and the last one ended, in ms since 1970. */
  from: number;
  to: number;
  /** The time covered, in ms, without the gaps between exports. */
  ms: number;
  /** Requests that enter the system. */
  requests: number;
  traces: number;
  services: number;
  /** Whether the rates are measured, and whether the file says how it was sampled. */
  rates: "none" | "all" | "scaled" | "mixed" | "unknown";
  /** What to say about the rates. */
  note: ImportText;
}

export interface ImportTraffic {
  /** A component's key. */
  key: string;
  messageType?: string;
  ratePerSec: number;
}

/** A node drawn as a guess: its best stencil, with the alternatives offered as chips. */
export interface ReportGuess {
  nodeId: string;
  label: string;
  stencil: string;
  /** What the guess rests on ("storefront:4.2.0 · NODE_ENV"). */
  evidence?: string;
  alternatives: string[];
}

/** A connection found in a setting: the variable that implied it, never its value. */
export interface ReportConnection {
  fromId: string;
  toId: string;
  from: string;
  to: string;
  evidence: string;
  note?: ImportText;
  guess?: boolean;
}

/** One boundary of a big import, in the report's picker. */
export interface PickGroup {
  /** An ImportGroup's key. */
  key: string;
  label: string;
  /** Its members (the loose nodes it brings along aren't counted). */
  nodes: number;
  /** Flows to, from or inside it. */
  flows: number;
  /** In the drawing now. */
  drawn: boolean;
}

/** Selected boundaries together with the bindings omitted from their dependency closure. */
export interface SelectionPlan {
  keys: readonly string[];
  /** Policies deliberately left unresolved after automatic dependency work exhausted. */
  unresolved?: ReadonlySet<string>;
}

/** A partial import's current drawing and whole graph, kept for choosing another set. */
export interface ImportPick {
  format: FormatId;
  /** Nodes in the whole import. */
  total: number;
  /** The most flows first. */
  groups: PickGroup[];
  /** The whole import, as data: names and connections, never the source text. */
  graph: ImportGraph;
  /** The exact current drawing, including degraded dependency bindings. */
  selection: SelectionPlan;
  /** Terraform: the import's Draw everything graph, so a picked diagram's report still offers it. */
  everything?: ImportGraph;
}

/**
 * The Import report: kept in memory while the diagram stays open in this tab. Never in the file, a share
 * link or an export.
 */
export interface ImportReport {
  /** The import toast: “Imported “shop” from docker-compose: 15 nodes, 17 connections. 2 guesses.” */
  summary: ImportText;
  format: string;
  source: string;
  title: string;
  nodes: number;
  connections: number;
  boundaries: number;
  guesses: ReportGuess[];
  inferred: ReportConnection[];
  notDrawn: ReportLine[];
  unread: ReportLine[];
  notes: ImportText[];
  /** The "Imported traffic" simulation's entry points, so the report says where messages start and how fast. */
  traffic?: { nodeId: string; label: string; messageType?: string; ratePerSec: number; seconds: number }[];
  /** What traces measured, a row per component. */
  measured?: ({ nodeId: string; label: string } & Measurement)[];
  /** Rows of it past the report's limit: counted, not listed. */
  measuredMore?: number;
  /** "Connections found in settings" unless the source says otherwise ("…from subscriptions, mappings and grants"). */
  connectionsTitle?: ImportText;
  /** Too big to draw at once: the boundaries drawn, and the rest to pick from. */
  pick?: ImportPick;
}
