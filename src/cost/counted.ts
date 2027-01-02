import type { CostNote } from "./usage";

// Every setting a file can have, and what Monthly use does with it. When playback learns to use a new one, a test
// (./counted.test.ts) fails until it has an answer here:
//
//   "counted"      the numbers follow it, and the comparison with playback has diagrams that use it
//                  (./playback.heavy.test.ts, ./fixtures/randomSetup.ts);
//   a note         the numbers don't follow it, and a row whose numbers it changes says so;
//   "panel"        the same, said once at the top of the panel, because it's about the whole simulation;
//   "no effect"    it changes neither how many messages go where nor how long a component works on one.
//
// A path ending in ** answers for everything below it. `Limits` only matter once something is full, and most of the
// time nothing is: "overloaded" stands for that note, for "readersBehind" on a queue whose readers are full, for
// "behind" on what comes after, and for "busy" when it's close.

export type Answer = "counted" | "panel" | "no effect" | CostNote;

const LIMIT = "overloaded";

/** An API's behaviour, a component's own or one endpoint's. */
const api = (at: string): Record<string, Answer> => ({
  [at]: "counted",
  [`${at}.latencyMs`]: "counted",
  [`${at}.errorRate`]: "counted",
  [`${at}.quotas.**`]: LIMIT,
  [`${at}.maxInFlight`]: LIMIT,
  [`${at}.sharedConcurrency`]: LIMIT,
  // What a request takes out of a quota. A model's tokens are billed, but don't move messages.
  [`${at}.costPerRequest.**`]: LIMIT,
});

const props: Record<string, Answer> = {
  // Import history describes a previous measurement. Only the current settings affect the estimate.
  "traced.**": "no effect",
  "": "counted",
  // What the bill multiplies by, and the prices. They're in the numbers, but not in the traffic.
  "costInputs.**": "no effect",
  "cache.**": "cache",
  "queue.**": LIMIT,
  // What an instance can do, and how many there are: their hours follow it, the traffic doesn't.
  "resources.**": LIMIT,
  "autoscaling.**": "autoscaled",
  "resumeAutoscaling.**": "no effect",
  ...api("api"),
  endpoints: "counted",
  "endpoints[].id": "counted",
  // Two of Stripe's endpoints with the same method and path share its quota for one (src/sim/defaults.ts).
  "endpoints[].method": LIMIT,
  "endpoints[].path": LIMIT,
  ...api("endpoints[].behaviour"),
  scaling: LIMIT,
  maxConcurrency: LIMIT,
  // They fill in other settings, which are read with what they filled in.
  preset: "no effect",
  presetRevision: "no effect",
  // Known, and billed where a vendor does, but playback doesn't hold anything to them.
  connections: "no effect",
  // A database's, from p4-w5.
  querySlots: LIMIT,
  // What it skips, and nothing behind it gets.
  idempotent: "skips",
  ingestUnits: "no effect",
  ratePerSec: "counted",
  latencyMs: "counted",
  concurrency: LIMIT,
  replicas: LIMIT,
  // Work goes by its average. Where the average isn't enough, the row says so: a timeout that some answers miss, a
  // breaker's limit for slow calls ("breaker"), and the slowest of several calls or a least billed time ("time").
  jitter: "timeout",
  failureRate: "counted",
  retry: "counted",
  retryBackoffMs: "counted",
  maxDeliveryCount: "counted",
  deadLetter: "counted",
  redeliveryMs: "counted",
  partitions: LIMIT,
  // Which reader a message goes to, so how much gets through.
  hotKeyShare: LIMIT,
  messageType: "counted",
  "emits.**": "counted",
  // A network device's size, and what it carries: how much gets through.
  size: LIMIT,
  gbps: LIMIT,
  messageKB: LIMIT,
  ha: LIMIT,
  // Nothing goes down in the month that's counted.
  failoverMs: "no effect",
  healthChecks: "no effect",
  "trafficMix.**": "counted",
  routeTable: "counted",
  "routeTable.rules": "counted",
  "routeTable.rules[].id": "no effect",
  "routeTable.rules[].label": "no effect",
  "routeTable.rules[].match.**": "counted",
  "routeTable.rules[].targets.**": "counted",
  "routeTable.rules[].quotas.**": LIMIT,
  "routeTable.default": "counted",
  "routeTable.default.targets.**": "counted",
  "routeTable.default.quotas.**": LIMIT,
};

const caller: Record<string, Answer> = {
  "": "counted",
  onMiss: "cache",
  // Who holds a thread while waiting: how much a component can take. The wait itself is billed either way.
  wait: LIMIT,
  replyMs: "counted",
  deadlineMs: "counted",
  retry: "counted",
  "retry.maxAttempts": "counted",
  "retry.backoffMs": "counted",
  "retry.maxBackoffMs": "counted",
  "retry.budget.**": "counted",
  "retry.strategy": "counted",
  "retry.jitter": "counted",
  "retry.retryOn": "counted",
  "retry.idempotent": "no effect",
  "breaker.**": "breaker",
  "fallback.**": "counted",
  poolConnections: LIMIT,
};

/** A table's rows under another path. */
const under = (at: string, rows: Record<string, Answer>) =>
  Object.fromEntries(Object.entries(rows).map(([path, answer]) => [path ? `${at}.${path}` : at, answer]));

export const COUNTED: Readonly<Record<string, Answer>> = {
  format: "no effect",
  planning: "counted",
  // Which of the settings below playback uses at all.
  "planning.revision": "counted",
  "planning.requestRoutes": "counted",
  "planning.requestRoutes[].id": "counted",
  "planning.requestRoutes[].label": "no effect",
  "planning.requestRoutes[].address.**": "counted",
  "planning.requestRoutes[].appearance.**": "no effect",
  "planning.sharedQuotas.**": LIMIT,
  "planning.sharedAllocations.**": LIMIT,
  title: "no effect",
  description: "no effect",
  color: "no effect",
  direction: "no effect",
  "groups.**": "no effect",
  "annotations.**": "no effect",
  layerOrder: "no effect",
  private: "no effect",
  "checks.**": "no effect",
  "prices.**": "no effect",
  "comments.**": "no effect",

  nodes: "counted",
  "nodes[].id": "counted",
  "nodes[].stencil": "counted",
  // A source without a message type sends messages named after itself, and a queue named "DLQ" is one.
  "nodes[].label": "counted",
  "nodes[].sublabel": "counted",
  "nodes[].description": "no effect",
  "nodes[].x": "no effect",
  "nodes[].y": "no effect",
  "nodes[].group": "no effect",
  ...under("nodes[].props", props),

  edges: "counted",
  "edges[].id": "counted",
  "edges[].from": "counted",
  "edges[].to": "counted",
  "edges[].label": "no effect",
  "edges[].kind": "counted",
  // Only a flow carries messages.
  "edges[].relation": "counted",
  "edges[].relationOrigin": "no effect",
  "edges[].sourceSide": "no effect",
  "edges[].targetSide": "no effect",
  "edges[].waypoints.**": "no effect",
  "edges[].props": "counted",
  // Who is served first when there isn't room for all.
  "edges[].props.priority": LIMIT,
  "edges[].props.requestRouteId": "counted",
  "edges[].props.requestFilter.**": "counted",
  "edges[].props.endpointId": "counted",
  ...under("edges[].props.caller", caller),
  "edges[].props.group": "counted",
  "edges[].props.groupOrigin": "no effect",
  "edges[].props.share": "counted",
  "edges[].props.dlq": "counted",
  // How long a dot takes to cross the screen.
  "edges[].props.travelMs": "no effect",
  "edges[].props.networkDelayMs": "counted",
  "edges[].props.emits": "counted",
  "edges[].props.filter": "counted",
  "edges[].props.deny": "counted",
  "edges[].props.settings.**": "no effect",
  "edges[].props.traced.**": "no effect",

  simulations: "counted",
  "simulations[].id": "no effect",
  "simulations[].title": "no effect",
  "simulations[].description": "no effect",
  "simulations[].seed": "no effect",
  "simulations[].scale": "no effect",
  "simulations[].multipliers": "counted",
  "simulations[].multipliers.traffic": "counted",
  "simulations[].multipliers.capacity": LIMIT,
  "simulations[].durationMs": "no effect",
  "simulations[].setup": "counted",
  "simulations[].setup.status.**": "down",
  "simulations[].setup.props": "counted",
  ...under("simulations[].setup.props.*", props),
  "simulations[].setup.edges": "counted",
  ...under("simulations[].setup.edges.*.caller", caller),
  "simulations[].traffic": "counted",
  "simulations[].traffic[].id": "no effect",
  "simulations[].traffic[].node": "counted",
  "simulations[].traffic[].messageType": "counted",
  "simulations[].traffic[].label": "no effect",
  "simulations[].traffic[].shape": "counted",
  "simulations[].traffic[].shape.kind": "counted",
  "simulations[].traffic[].shape.ratePerSec": "counted",
  // Traffic that comes and goes counts at the rate it settles at.
  "simulations[].traffic[].shape.count": "panel",
  "simulations[].traffic[].shape.atMs": "panel",
  "simulations[].traffic[].shape.spreadMs": "panel",
  "simulations[].traffic[].shape.fromMs": "panel",
  "simulations[].traffic[].shape.durationMs": "panel",
  "simulations[].traffic[].shape.startRate": "panel",
  "simulations[].traffic[].shape.stages.**": "panel",
  "simulations[].traffic[].shape.baseRate": "panel",
  "simulations[].traffic[].shape.peakRate": "panel",
  "simulations[].traffic[].shape.peakMs": "panel",
  "simulations[].timeline.**": "panel",
  "simulations[].expectations.**": "no effect",
};

/** What the table says of a setting; undefined when it says nothing. */
export function answerFor(path: string): Answer | undefined {
  if (Object.hasOwn(COUNTED, path)) return COUNTED[path];
  for (let at = path; at; at = at.replace(/(\[\]|\.[^.[]+)$/, "")) {
    const below = `${at}.**`;
    if (Object.hasOwn(COUNTED, below)) return COUNTED[below];
    if (!/(\[\]|\.[^.[]+)$/.test(at)) return undefined;
  }
  return undefined;
}
