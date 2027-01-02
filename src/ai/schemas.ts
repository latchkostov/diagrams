import { METRIC_FIELDS } from "../model/types";
import { faultSchema, DRILL_PRESETS } from "../model/faults";
import { requestRoutesSchema } from "../model/requestRouting";
// JSON Schema draft 2020-12. Shared by paste, WebMCP and static schema generation.
import { aiNodePropsSchema, simPropsPatchSchema } from "../model/aiSimProps";
import { CHECK_RULES } from "../model/checks";
import { pricesSchema } from "../model/prices";
import { EDGE_RELATIONS } from "../model/relations";
import type { PatternId } from "../patterns/catalog";
export type { JsonSchema } from "../model/jsonSchema";
import type { JsonSchema } from "../model/jsonSchema";
/** Every pattern of src/patterns/catalog.ts, by name: this file loads before the patterns are wanted. */
const PATTERN_IDS = [
  "load-levelling",
  "dead-letter-queue",
  "outbox",
  "publish-subscribe",
  "saga",
  "cache-aside",
  "circuit-breaker",
  "rate-limiter",
  "autoscaled-workers",
  "cqrs",
  "strangler",
  "failover",
] satisfies PatternId[];

/** An agent's note for the person, on every tool that changes the diagram: shown with the change. */
const summaryField = {
  type: "string",
  maxLength: 200,
  description:
    "One short sentence for the person, e.g. 'Added a Redis cache in front of orders-db'. Shown with the change in the app's AI panel.",
} as const;

export const sharedDefs = {
  Ref: {
    type: "string",
    minLength: 1,
    maxLength: 200,
    description:
      "An element: id from describe_diagram (preferred), a key set earlier in this call, an exact label, 'label (sublabel)', or for a connection 'From -> To'.",
  },
  NodeProps: aiNodePropsSchema,
  Tone: {
    type: "string",
    enum: ["azure", "aws", "gcp", "k8s", "onprem", "neutral"],
  },
  Collapsed: {
    type: "boolean",
    description:
      "Boundaries only: true shows it as one card with its connections rolled up, false opens it. It's how this person sees the diagram, not a change to it: no undo step, and nobody else in the room sees it.",
  },
  PropsPatch: simPropsPatchSchema,
  Side: { type: "string", enum: ["top", "right", "bottom", "left"] },
};
export const describe_diagramSchema: JsonSchema = {
  ...{
    type: "object",
    properties: {
      format: {
        type: "string",
        enum: ["text", "json"],
        default: "text",
      },
      focus: {
        type: "array",
        items: {
          $ref: "#/$defs/Ref",
        },
        maxItems: 20,
        description: "Only these elements and their direct neighbours.",
      },
      limit: {
        type: "integer",
        minimum: 10,
        maximum: 500,
        default: 150,
        description: "Max lines.",
      },
      cost: {
        type: ["boolean", "string"],
        description:
          "Adds what each component uses in a month (requests, GB-seconds, instance hours, operations, tokens): true for the diagram's own rates, or a saved simulation's id or title. Money appears only where the person typed prices.",
      },
    },
  },
  $defs: sharedDefs,
};
export const check_diagramSchema: JsonSchema = {
  ...{
    type: "object",
    properties: {
      rules: {
        type: "array",
        items: { type: "string", enum: [...CHECK_RULES] },
        maxItems: CHECK_RULES.length,
        description:
          "Only these checks (default: all): dead-letter (failed messages are dropped), no-reader (nobody reads a topic or queue), sync-cycle (requests go round in a circle), message-loop (a message type is forwarded around a processor cycle; retries and broker redelivery excluded), sync-chain (requests chained too deep), shared-database (a service uses another's database), entry-gateway (a client goes around the gateway), capacity (a service can't keep up at the diagram's rates), hot-partition (one key's messages overload a topic's partition), blocked-threads (waiting calls exhaust threads), scaling-blind (CPU scaling misses waiting threads), call-timeout (an outside or model API call has no deadline), retry-backoff (retries arrive in waves), retry-budget (unbounded added load), retry-idempotency (unsafe repeated side effects), retry-layers (more than tenfold amplification), call-breaker (failing dependency without a breaker), queue-limit (work outlives the caller), retry-storm (up to three configured-rate slowdown probes; only one replay-proven fix; skipped calls in notChecked.retryStorm), cache-stampede (harmful hot-item expiry; replay-proven policy and options), cache-cold-start (origin overload without recovery within 10 s of purge), cache-ttl-short (low reuse; replay-confirmed longer lifetime), cache-method (non-GET/HEAD requests never store); Cold cache probes: at most three caching nodes, hard purge at 5 s, replay to 20 s at configured rates; skipped caches in notChecked.cache; single-point (every request goes through one replica), secret-identity (services read secrets without an identity), schema-registry (Avro or Protobuf on Kafka without a schema registry), dropped (messages a saved simulation loses that no other check explains; only with simulations: true, and never with a fix).",
      },
      include: {
        type: "string",
        enum: ["warnings", "all"],
        default: "all",
        description: "warnings: likely real problems only; all: suggestions too.",
      },
      simulations: {
        type: "boolean",
        default: false,
        description:
          "Also play the diagram's saved simulations (each at most 60 s of simulated time, all within about 15 s) and report the messages they lose: counts on findings, and dropped findings. Losses a simulation causes on purpose aren't findings.",
      },
      drills: {
        type: "boolean",
        default: false,
        description:
          "Play the saved simulations and also return `drills`: what each fault window cost (failedAttempts, callers hit, requests answered from a fallback, p95 before and during, recovery; for a deployment, what its new version handled and failed, and when and why it was undone), to compare runs.",
      },
    },
  },
  $defs: sharedDefs,
};
export const rank_outagesSchema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    simulation: {
      type: "string",
      maxLength: 300,
      description:
        "The saved simulation whose traffic to use, by id or title, without its own outages. Default: the diagram's own rates, or its first simulation when no source sends anything.",
    },
    target: {
      $ref: "#/$defs/Ref",
      description:
        "Try only this component, boundary or connection. Default: every component, then the 12 busiest boundaries and connections.",
    },
  },
  $defs: sharedDefs,
};
export const find_stencilsSchema: JsonSchema = {
  ...{
    type: "object",
    required: ["query"],
    properties: {
      query: {
        type: "string",
        minLength: 1,
        maxLength: 100,
        description: "Free text, e.g. '.NET consumer', 'service bus queue'.",
      },
      category: {
        type: "string",
        enum: ["messaging", "compute", "data", "network", "onprem", "observability", "security", "clients", "generic"],
      },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: 10,
        default: 5,
      },
    },
  },
  $defs: sharedDefs,
};
export const edit_diagramSchema: JsonSchema = {
  ...{
    type: "object",
    required: ["ops"],
    properties: {
      ops: {
        type: "array",
        minItems: 0,
        description: "Use an empty list only with layout: full to rearrange the existing diagram.",
        maxItems: 100,
        items: {
          oneOf: [
            {
              type: "object",
              required: ["op", "kind", "label"],
              additionalProperties: false,
              properties: {
                op: {
                  const: "add_node",
                },
                kind: {
                  type: "string",
                  maxLength: 100,
                  description: "Plain words or a stencil id, e.g. 'Kafka topic', 'service.dotnet'.",
                },
                label: {
                  type: "string",
                  maxLength: 200,
                },
                sublabel: {
                  type: "string",
                  maxLength: 200,
                  description: "Second line, e.g. a topic name 'orders.created'.",
                },
                key: {
                  type: "string",
                  maxLength: 50,
                  description: "Name to refer to this node later in the same call.",
                },
                in: {
                  $ref: "#/$defs/Ref",
                  description: "Boundary to place it in.",
                },
                props: {
                  $ref: "#/$defs/NodeProps",
                },
              },
            },
            {
              type: "object",
              required: ["op", "from", "to"],
              additionalProperties: false,
              properties: {
                op: {
                  const: "connect",
                },
                from: {
                  $ref: "#/$defs/Ref",
                },
                to: {
                  $ref: "#/$defs/Ref",
                },
                label: {
                  type: "string",
                  maxLength: 200,
                },
                kind: {
                  type: "string",
                  enum: ["async", "sync"],
                  description:
                    "async = messages/events; sync = request/response, writes to a database. Left out: sync into a database, gateway, outside or model API, or out of a client or gateway; async into or out of a queue, topic or stream, and otherwise.",
                },
                relation: {
                  type: "string",
                  enum: EDGE_RELATIONS,
                  description:
                    "Left out: infer from the stencils as in the editor (e.g. into Key Vault: secret; otherwise a flow). An explicit relation wins; flow carries traffic, while config, secret, identity, telemetry, deploy and depends are dotted dependencies with no traffic.",
                },
                fromSide: { $ref: "#/$defs/Side", description: "Fix the source end to this side." },
                toSide: { $ref: "#/$defs/Side", description: "Fix the target end to this side." },
                key: {
                  type: "string",
                  minLength: 1,
                  maxLength: 50,
                },
              },
            },
            {
              type: "object",
              required: ["op", "from", "to", "kind", "label"],
              additionalProperties: false,
              description:
                "Put a new node on the connection from -> to: it becomes from -> new -> to. Both new connections keep the old one's kind, relation and props; its label and source side go on the first, its target side on the second. Hand-shaped routes are reset.",
              properties: {
                op: {
                  const: "insert_between",
                },
                from: {
                  $ref: "#/$defs/Ref",
                },
                to: {
                  $ref: "#/$defs/Ref",
                },
                kind: {
                  type: "string",
                  maxLength: 100,
                  description: "Plain words or a stencil id, e.g. 'Redis cache'.",
                },
                label: {
                  type: "string",
                  maxLength: 200,
                },
                sublabel: {
                  type: "string",
                  maxLength: 200,
                },
                key: {
                  type: "string",
                  maxLength: 50,
                  description: "Name to refer to the new node later in the same call.",
                },
              },
            },
            {
              type: "object",
              required: ["op", "pattern"],
              additionalProperties: false,
              description:
                "Add a small working architecture pattern (3-8 connected nodes with simulation settings). With from: it joins that node; a service takes the part that does the work (keeps the cache, writes to the outbox), anything else the sample caller's. With from and to: it goes on their connection; circuit-breaker only sets it, cache-aside adds a cache beside it. With neither: it stands by itself. The result says which nodes were added (rename them to fit), which part each of yours took, and the connection as it is now.",
              properties: {
                op: {
                  const: "add_pattern",
                },
                pattern: { type: "string", enum: PATTERN_IDS },
                from: {
                  $ref: "#/$defs/Ref",
                },
                to: {
                  $ref: "#/$defs/Ref",
                  description: "Needs from: the pattern goes on the connection there already is between the two.",
                },
                key: {
                  type: "string",
                  maxLength: 50,
                  description:
                    "Name to refer to the result's id later in the same call: the sample caller, with from the first node added, or the connection when only that was changed.",
                },
              },
            },
            {
              type: "object",
              required: ["op", "target"],
              additionalProperties: false,
              properties: {
                op: {
                  const: "update",
                },
                target: {
                  $ref: "#/$defs/Ref",
                },
                label: {
                  type: "string",
                  maxLength: 200,
                },
                sublabel: {
                  type: ["string", "null"],
                  maxLength: 200,
                },
                kind: {
                  type: "string",
                  maxLength: 100,
                  description:
                    "Nodes: change the stencil; its connections' relationships follow, as on the canvas (a flow into what becomes a config store turns config; an inferred dependency into what stops being one turns back into a flow), listed in the result's relations. Connections: 'async' or 'sync'.",
                },
                in: {
                  type: ["string", "null"],
                  description: "Move into this boundary; null removes it from its boundary.",
                },
                props: {
                  $ref: "#/$defs/PropsPatch",
                },
                members: {
                  type: "array",
                  items: {
                    $ref: "#/$defs/Ref",
                  },
                },
                tone: {
                  $ref: "#/$defs/Tone",
                },
                collapsed: {
                  $ref: "#/$defs/Collapsed",
                },
                fromSide: {
                  anyOf: [{ $ref: "#/$defs/Side" }, { type: "null" }],
                  description: "Connections only: source side; null restores automatic side selection.",
                },
                toSide: {
                  anyOf: [{ $ref: "#/$defs/Side" }, { type: "null" }],
                  description: "Connections only: target side; null restores automatic side selection.",
                },
                route: {
                  type: "string",
                  enum: ["auto"],
                  description: "Connections only: reset a hand-shaped route. Agents never write bend coordinates.",
                },
              },
            },
            {
              type: "object",
              required: ["op", "targets"],
              additionalProperties: false,
              properties: {
                op: {
                  const: "remove",
                },
                targets: {
                  type: "array",
                  minItems: 1,
                  maxItems: 100,
                  items: {
                    $ref: "#/$defs/Ref",
                  },
                  description: "Nodes, connections ('A -> B'), boundaries (contents are kept) or notes.",
                },
              },
            },
            {
              type: "object",
              required: ["op", "label", "members"],
              additionalProperties: false,
              properties: {
                op: {
                  const: "add_boundary",
                },
                label: {
                  type: "string",
                  maxLength: 200,
                },
                members: {
                  type: "array",
                  minItems: 1,
                  items: {
                    $ref: "#/$defs/Ref",
                  },
                },
                tone: {
                  $ref: "#/$defs/Tone",
                },
                collapsed: {
                  $ref: "#/$defs/Collapsed",
                },
                key: {
                  type: "string",
                  maxLength: 50,
                },
              },
            },
            {
              type: "object",
              required: ["op", "text"],
              additionalProperties: false,
              properties: {
                op: {
                  const: "add_note",
                },
                text: {
                  type: "string",
                  maxLength: 2000,
                },
                style: {
                  type: "string",
                  enum: ["note", "text"],
                  default: "note",
                },
                near: {
                  $ref: "#/$defs/Ref",
                },
                key: {
                  type: "string",
                  minLength: 1,
                  maxLength: 50,
                },
              },
            },
            {
              type: "object",
              required: ["op"],
              additionalProperties: false,
              properties: {
                op: {
                  const: "set_meta",
                },
                title: {
                  type: "string",
                  maxLength: 200,
                },
                description: {
                  type: "string",
                  maxLength: 2000,
                },
                direction: {
                  type: "string",
                  enum: ["LR", "TB"],
                },
                requestRoutes: {
                  ...requestRoutesSchema,
                  description:
                    "Request routing (current planning model): the diagram's complete list of request routes, each an id and a method/path address. Replaces the list; mixes (props.trafficMix), caller addresses (connection props.requestRouteId) and route tables (props.routeTable on an HTTP router) refer to these ids.",
                },
                prices: {
                  anyOf: [pricesSchema, { type: "null" }],
                  description:
                    "Prices for the monthly cost hints, replacing the whole set (null removes it): 'price' for every 'per' units, by stencil id and cost driver (describe_diagram's cost names the drivers), with their currency and the day they're from. Write only prices the person gave you: never remembered or estimated ones.",
                },
              },
            },
          ],
        },
      },
      layout: {
        type: "string",
        enum: ["auto", "full", "none"],
        default: "auto",
      },
      dryRun: {
        type: "boolean",
        default: false,
        description: "Validate and report without changing the diagram.",
      },
      summary: summaryField,
    },
  },
  $defs: sharedDefs,
};
export const set_simulationSchema: JsonSchema = {
  ...{
    type: "object",
    required: ["title", "traffic"],
    properties: {
      title: {
        type: "string",
        maxLength: 200,
      },
      summary: summaryField,
      replace: {
        $ref: "#/$defs/Ref",
        description: "Existing simulation id or title to overwrite; omitted = add new.",
      },
      durationSec: {
        type: "number",
        minimum: 1,
        maximum: 3600,
      },
      traffic: {
        type: "array",
        minItems: 0,
        maxItems: 20,
        items: {
          type: "object",
          required: ["from", "pattern"],
          additionalProperties: false,
          properties: {
            from: {
              $ref: "#/$defs/Ref",
            },
            pattern: {
              type: "string",
              enum: ["constant", "burst", "ramp", "spike"],
            },
            ratePerSec: {
              type: "number",
              minimum: 0,
              description: "constant; ramp start; spike base.",
            },
            toRatePerSec: {
              type: "number",
              minimum: 0,
              description: "ramp target; spike peak.",
            },
            count: {
              type: "integer",
              minimum: 1,
              description: "burst size.",
            },
            startSec: {
              type: "number",
              minimum: 0,
              default: 0,
            },
            durationSec: {
              type: "number",
              minimum: 0,
              description: "constant/ramp/spike length; burst spread.",
            },
            peakSec: {
              type: "number",
              minimum: 0,
              description: "spike: how long the peak lasts.",
            },
            messageType: {
              type: "string",
            },
            label: {
              type: "string",
            },
          },
        },
      },
      faults: {
        type: "array",
        maxItems: 50,
        description:
          "Saved drill timeline: boundary outages, node outages ({kind:'node', node, down}: take a data store or outside API down), node slowdown/failure overlays and cut flows (edge: any flow between two nodes). Restore with down/cut false, factor 1 or rate 0. Or a new version going out ({kind:'deploy', node, strategy}: rolling, canary, blue-green or all-at-once, on a node that runs the person's own code; factor and rate say how much slower it is and what share of its requests it fails, rollbackAt the error percent that rolls it back after watchMs, absent for never; rollbackSlower rolls it back when its p95 handling time is more than that many times the old version's, absent for never; a canary has one share or rising steps such as [5, 25, 50], each watched for watchMs; neverReady: true for instances that never get ready, with deadlineMs to roll them back; it ends by itself, and strategy undo rolls it back at a set time). Targets are ids or exact labels from describe_diagram. Requests over cut links fail; brokers retain queued messages.",
        items: {
          type: "object",
          required: ["atSec", "fault"],
          additionalProperties: false,
          properties: {
            atSec: { type: "number", minimum: 0 },
            fault: faultSchema,
            drill: { enum: [...DRILL_PRESETS] },
            note: { type: "string", maxLength: 300 },
          },
        },
      },
      events: {
        type: "array",
        maxItems: 50,
        items: {
          type: "object",
          required: ["atSec", "node", "do"],
          additionalProperties: false,
          properties: {
            atSec: {
              type: "number",
              minimum: 0,
            },
            node: {
              $ref: "#/$defs/Ref",
            },
            do: {
              type: "string",
              enum: ["down", "up", "pause", "slow", "set", "purge"],
            },
            mode: { enum: ["hard", "soft"], description: "For purge; defaults to hard." },
            rule: {
              type: "string",
              maxLength: 200,
              description: "For purge: one cache rule id; omitted means all rules.",
            },
            reason: { enum: ["purge", "deploy"], description: "For purge narration." },
            latencyMs: {
              type: "number",
              minimum: 0,
              description: "for 'slow'.",
            },
            props: {
              $ref: "#/$defs/NodeProps",
              description: "for 'set'.",
            },
            note: {
              type: "string",
              maxLength: 300,
              description: "Optional narration shown at this time.",
            },
          },
        },
      },
      expectations: {
        type: "array",
        maxItems: 20,
        items: {
          type: "object",
          required: ["label", "metric", "op", "value"],
          additionalProperties: false,
          properties: {
            label: {
              type: "string",
            },
            node: {
              $ref: "#/$defs/Ref",
              description: "Omit with metric 'inSystem'.",
            },
            metric: {
              type: "string",
              enum: [...METRIC_FIELDS, "inSystem"],
            },
            op: {
              type: "string",
              enum: ["<", "<=", "==", ">=", ">"],
            },
            value: {
              type: "number",
            },
            when: {
              type: "string",
              enum: ["always", "eventually", "end"],
              default: "end",
            },
          },
        },
      },
    },
  },
  $defs: sharedDefs,
};
export const new_diagramSchema: JsonSchema = {
  ...{
    type: "object",
    properties: {
      title: {
        type: "string",
        maxLength: 200,
      },
      direction: {
        type: "string",
        enum: ["LR", "TB"],
        default: "LR",
      },
      summary: summaryField,
    },
  },
  $defs: sharedDefs,
};
export const get_share_linkSchema: JsonSchema = {
  ...{
    type: "object",
    properties: {},
  },
  $defs: sharedDefs,
};
export const toolSchemas = {
  describe_diagram: describe_diagramSchema,
  check_diagram: check_diagramSchema,
  rank_outages: rank_outagesSchema,
  find_stencils: find_stencilsSchema,
  edit_diagram: edit_diagramSchema,
  set_simulation: set_simulationSchema,
  new_diagram: new_diagramSchema,
  get_share_link: get_share_linkSchema,
};
export const toolDescriptions = {
  describe_diagram:
    "Read the current diagram as compact text: nodes with ids, kinds, labels and arriving message types, carried types per connection, waiting callers' threads, hold time including retries and backoff, and ceiling; p3-w2 Request resilience policies/amplification and processor queue limits; connections, boundaries (marked when the person has them collapsed to one card) and simulations. Call before editing an existing diagram.",
  check_diagram:
    "Find likely design problems in the current diagram (failed messages that are dropped, topics nobody reads, message types forwarded around a processor loop, requests that go round in a circle or chain too deep, a service using another's database, a client going around the gateway, a service that can't keep up or that every request goes through, threads exhausted by calls, CPU scaling blind to waits, outside/model API calls with no timeout, retry safety and amplification, missing breakers, unbounded queues, or retry storms under a bounded slowdown probe), each naming its elements and, where one exists, a fix as edit_diagram ops. Read-only: apply a fix by sending its ops to edit_diagram. Findings the person ignored aren't listed; only the person can ignore one. With simulations: true it also plays the saved simulations and counts the messages they lose: what happened and where, never a fix (slower: seconds on a large diagram).",
  rank_outages:
    "What breaks first: takes each component down for 10 s in turn, then whole boundaries, then cuts connections, on simulated traffic, and ranks them worst first. missingPercent is the share of the traffic each one normally meets that hadn't arrived 15 s after it came back (null: no share to give); lost, refused and heldUp are messages on top of what the same run loses with nothing down; each lost message counts once; failedAttempts takes the place of lost where no message was lost in the end; recoveredSec is null when it wasn't back to normal by the end, \"unknown\" when the simulation ends too soon to tell. Takes seconds, at most a minute; complete is false when something wasn't tried, and summary says why: never present that as the whole ranking. It simulates the diagram, not the real system. Read-only. To show one to the person, save it with set_simulation (faults: node, boundary or link).",
  find_stencils:
    "Search the stencil catalog (Kafka, Azure, AWS, GCP, databases, services…). Use when edit_diagram reported low confidence for a kind.",
  edit_diagram:
    "Add, connect, change or remove diagram elements in one atomic step (one undo). Describe kinds in plain words ('.NET consumer', 'Kafka topic'); the app picks the icon and position. Put a whole request in one call. Collapsed boundaries can be edited like any other: one you change something in opens, so the person sees it, unless the same call sets collapsed: true on it. To give an overview of a big diagram, collapse its boundaries.",
  set_simulation:
    "Create or replace a simulation in plain units: who sends how much traffic, what breaks when, and what should hold true. Times are seconds. Use faults for named drills: zone-outage, region-connectivity, dependency-outage (take a node down, then restore it with another step), slow-dependency, error-spike, cold-cache or deployment (a new version going out). Purge a caching node with hard/soft mode, optional rule and deploy reason; events also accept do: purge. Other faults can take down a boundary or a node, slow a node, inject failures or cut any flow between two nodes; use another fault step to restore it.",
  new_diagram: "Start a new, empty diagram. The current one stays in the library.",
  get_share_link:
    "Get a link that opens the current diagram. The diagram is stored in the link itself; nothing is uploaded.",
};
export const opsSchema = edit_diagramSchema;
const variants = (edit_diagramSchema.properties as Record<string, Record<string, unknown>>).ops.items as {
  oneOf: { properties: Record<string, unknown> }[];
};
export const flatOpsSchema: JsonSchema = {
  ...edit_diagramSchema,
  properties: {
    ...(edit_diagramSchema.properties as object),
    ops: {
      type: "array",
      items: {
        type: "object",
        required: ["op"],
        additionalProperties: false,
        properties: {
          ...Object.assign({}, ...variants.oneOf.map((v) => v.properties)),
          op: { type: "string", enum: variants.oneOf.map((v) => (v.properties.op as { const: string }).const) },
          kind: { type: "string", maxLength: 100 },
        },
      },
    },
  },
};

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  untrustedContentHint?: boolean;
  consequentialHint?: boolean;
}
/** Decision 8: labels are user-authored, so anything echoing them is untrusted content. */
export const toolAnnotations: Record<keyof typeof toolSchemas, ToolAnnotations> = {
  describe_diagram: { readOnlyHint: true, untrustedContentHint: true },
  check_diagram: { readOnlyHint: true, untrustedContentHint: true },
  rank_outages: { readOnlyHint: true, untrustedContentHint: true },
  find_stencils: { readOnlyHint: true },
  edit_diagram: { untrustedContentHint: true },
  set_simulation: {},
  new_diagram: { consequentialHint: true },
  get_share_link: { readOnlyHint: true },
};

export { diagramV1Schema } from "../model/diagramSchema";
