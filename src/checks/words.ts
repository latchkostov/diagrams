// What a finding and its fix say, as language-neutral data beside their English. `title`, `message`, `rationale` and
// `label` stay deterministic English for agents, workers and goldens; the UI words these descriptors in the person's
// language at render time (src/checks/rulePresentation.ts). Names are the diagram's own, never translated.

import type { DeviceSize } from "../stencils/netDevices";

/** What a broker's dead-letter route misses: nothing drawn, every type, or these. */
export type RouteGap = { route: "none" } | { route: "any" } | { route: "some"; types: string[] };

export type FindingWords =
  | {
      kind: "dead-letter";
      broker: string;
      /** redrive: redelivered until retention ends; skip: a log commits past the record; drop: lost. */
      policy: "redrive" | "blocked" | "skip" | "drop";
      /** The consumer that can fail, and why: its failure rate, or a saved simulation that makes it fail. */
      failing: { name: string; rate?: number; simulation?: string; more: number };
      gap: RouteGap;
      deliveries: number;
      redeliveryMs?: number;
    }
  | {
      kind: "dead-letter-queue";
      broker: string;
      policy: "skip" | "drop";
      consumers: string[];
      gap: RouteGap;
      deliveries: number;
    }
  | { kind: "dropped-broker"; broker: string; failing: string[]; cause: "route" | "self" | "none" }
  | { kind: "dropped-node"; name: string; requests: boolean }
  | { kind: "dead-letters-unread"; broker: string }
  | {
      kind: "no-reader";
      broker: string;
      producers: string[];
      /** A queue's messages pile up; a topic or stream keeps them. */
      queue: boolean;
      /** Its only routes out are this many deny rules. */
      denied: number;
    }
  | { kind: "sync-cycle"; path: string[]; services?: number; deadlock: boolean }
  | { kind: "sync-chain"; path: string[]; hops: number; services: number; head: string; tail: string }
  | { kind: "shared-database"; user: string; store: string; boundary: string; owners: string[] }
  | {
      kind: "entry-gateway";
      callers: string[];
      service: string;
      door: string;
      /** Why there's no one-click fix: its connections carry settings, or every gateway also routes elsewhere. */
      manual?: "settings" | "shared";
    }
  | { kind: "outage"; name: string; status: "down" | "paused"; brokers: string[] }
  | {
      kind: "capacity";
      name: string;
      /** Whose rates are the default: none, every source's, or only the unset ones'. */
      unset?: { rate: number; all: boolean };
      offered: number;
      /** Undefined: it can't handle any. */
      capacity?: number;
      percent?: number;
      idle?: { replicas: number; of: number };
      /** A database over its limit of queries at once. */
      database?: true;
      estimate: boolean;
    }
  | {
      kind: "hot-partition";
      name: string;
      unset?: { rate: number; all: boolean };
      offered: number;
      capacity?: number;
      percent?: number;
      /** What it would handle with its messages spread evenly. */
      even: number;
      /** The reader of the busiest partition (NodeCapacity.hotRead). */
      read?: { gets: number; takes: number; keyFull: boolean };
      /** The numbers are with autoscaled readers at their maximum. */
      scales: boolean;
      /** Something before it can't keep up either. */
      heldBack: boolean;
    }
  | {
      kind: "single-point";
      name: string;
      entries: string[];
      device: boolean;
      /** Percent busy, when that made it a warning. */
      busy?: number;
      /** More replicas alone can bring it under its limit. */
      enough: boolean;
    }
  | {
      kind: "secret-identity";
      services: string[];
      stores: string[];
      cloud?: "azure" | "aws" | "gcp";
      /** Why the fix isn't one identity each: too many for one edit. */
      limit?: "all" | "each";
    }
  | {
      kind: "schema-registry";
      formats: string[];
      topic: string;
      moreTopics: number;
      writers: string[];
      readers: string[];
      manual: boolean;
    };

export type FixWords =
  | { kind: "add-dlq" | "add-registry" | "ha-pair" }
  | { kind: "take-all" | "through" | "in-front" | "ask" | "message"; name: string }
  | { kind: "reader"; name: string; id: string; deadLetters: boolean }
  | { kind: "give-up"; count: number; takeAll?: string }
  | { kind: "replicas"; to: number }
  | { kind: "size"; size: DeviceSize; model: string }
  /** Replicas and partitions, in order; a change with broker vocabulary is the fix's next `brokerChanges` entry. */
  | { kind: "sizing"; changes: ({ replicas: number } | { partitions: number; name: string } | { broker: number })[] }
  | { kind: "identity"; cloud?: "azure" | "aws" | "gcp"; count: number; shared: boolean };
