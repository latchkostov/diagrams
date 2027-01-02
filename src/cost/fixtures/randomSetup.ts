import { validateDiagram } from "../../interop/native";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation } from "../../model/types";
import { mulberry32 } from "../../sim/rng";
import { stencilRole } from "../../stencils/roles";

// Random diagrams and simulations for Monthly use's comparison with playback (../playback.heavy.test.ts). They use
// every setting ../counted.ts says is counted; ../counted.test.ts checks that.

const REVISIONS = [undefined, "p2", "p3-w1", "p3-w2", "p4", "p4-w2", "p4-w3"] as const;
const BROKERS = [
  "aws.sqs",
  "azure.service-bus.queue",
  "generic.queue",
  "aws.sns",
  "azure.service-bus.topic",
  "kafka.topic",
  "aws.kinesis",
];
const ORDER = ["p1", "p2", "p3", "p3-a1", "p3-w1", "p3-w2", "p3-w3", "p4", "p4-w2", "p4-w3", "p4-w4", "p4-w5", "p4-w6"];
const at = (revision: string | undefined, since: string) => ORDER.indexOf(revision ?? "") >= ORDER.indexOf(since);

/** Ways to tell the three requests below apart. */
const MATCHES = [
  { methods: ["GET"] },
  { methods: ["POST"] },
  { path: { kind: "prefix", value: "/a" } },
  { hosts: ["shop.example.com"] },
  { headers: { tier: "gold" } },
  { query: { v: "2" } },
];
const REQUESTS = [
  { id: "get", address: { method: "GET", path: "/a", host: "shop.example.com", query: { v: "2" } } },
  { id: "post", address: { method: "POST", path: "/a", headers: { tier: "gold" } } },
  { id: "lost", address: { method: "POST", path: "/nowhere" } },
];

export const atLeast = (d: DiagramFile, since: string) => at(d.planning?.revision, since);

export interface Setup {
  diagram: DiagramFile;
  simulation: Simulation;
}

export function randomSetup(seed: number): Setup {
  const random = mulberry32(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const chance = (p: number) => random() < p;
  const drawn = pick(REVISIONS);
  // Half of the newest, so that every other seed keeps its design.
  const revision = drawn === "p4-w3" && seed % 2 ? "p4-w4" : drawn;
  const waits = at(revision, "p3-w1");
  const retries = at(revision, "p3-w2");
  const routed = waits && chance(0.4);
  const nodes: DiagramNode[] = [];
  const labels = new Map<string, string>();
  const edges: DiagramEdge[] = [];
  const add = (stencil: string, props: Record<string, unknown> = {}) => {
    const id = `n${nodes.length}`;
    nodes.push({
      id,
      stencil,
      label: labels.get(id) ?? id,
      x: nodes.length * 200,
      y: 0,
      props,
    });
    return id;
  };
  const link = (from: string, to: string, kind: DiagramEdge["kind"], props: Record<string, unknown> = {}) => {
    edges.push({ id: `e${edges.length}`, from, to, kind, props: { travelMs: 10, ...props } });
    return edges.at(-1)!.id;
  };
  const filters = () => ({
    ...(chance(0.2) ? { filter: pick([["A"], ["B"], ["A", "B"]]) } : {}),
    ...(routed && chance(0.2) ? { requestFilter: pick(MATCHES) } : {}),
  });
  const output = () => ({
    ...filters(),
    ...(chance(0.15) ? { share: pick([0.25, 0.5, 0.75]) } : {}),
    ...(chance(0.1) ? { emits: pick(["A", "C"]) } : {}),
  });
  const errors = () => ({
    failureRate: pick([0, 0, 0.1, 0.3, 0.5]),
    ...(waits && chance(0.3)
      ? { api: { errorRate: pick([0, 0.2, 0.5, 1]), ...(chance(0.3) ? { latencyMs: 30 } : {}) } }
      : {}),
    ...(waits && chance(0.2)
      ? {
          endpoints: [
            {
              id: "slow",
              method: "GET",
              path: "/slow",
              behaviour: { latencyMs: 80, errorRate: pick([0, 0.4]) },
            },
          ],
        }
      : {}),
  });
  const worker = (more: Record<string, unknown> = {}) =>
    add(pick(["service.node", "aws.lambda", "azure.functions"]), {
      latencyMs: pick([0, 10, 20, 50]),
      concurrency: 200,
      replicas: 2,
      ...errors(),
      ...(chance(0.2) ? { retry: "inplace", ...(chance(0.5) ? { retryBackoffMs: pick([20, 300]) } : {}) } : {}),
      ...(chance(0.2) ? { emits: pick(["C", { A: "B" }, [{ id: "m", receives: "A", sends: "B" }]]) } : {}),
      ...more,
    });
  const store = () =>
    add(pick(["aws.dynamodb", "aws.aurora", "aws.s3"]), {
      latencyMs: pick([10, 500]),
      ...(waits && chance(0.3) ? { api: { errorRate: pick([0.2, 1]) } } : {}),
    });
  const broker = () => {
    const kind = pick(BROKERS);
    const stencil = kind === "aws.kinesis" && at(revision, "p4-w4") && chance(0.3) ? "azure.event-hubs" : kind;
    // Unset, a log's own default counts, which is no limit at all for a Lambda function.
    const unset = at(revision, "p4-w4") && stencilRole(stencil) !== "queue" && chance(0.5);
    return add(stencil, {
      ...(unset ? {} : { maxDeliveryCount: pick([1, 2, 3, 5]) }),
      partitions: 4,
      ...(at(revision, "p4") ? { redeliveryMs: stencilRole(stencil) === "queue" ? pick([0, 990]) : 0 } : {}),
      ...(at(revision, "p4") && chance(0.2) ? { deadLetter: pick(["route", "redrive"]) } : {}),
      // Its reader keeps a failed message, and waits before each new attempt.
      ...(stencil === "kafka.topic" && at(revision, "p4-w2") && chance(0.5)
        ? { deadLetter: "skip", redeliveryMs: pick([0, 40]) }
        : {}),
    });
  };
  /** A rule that lets nothing through, now and then. */
  const denied = (often = 0.06) => (chance(often) ? { deny: true } : {});
  const caller = (timeouts: readonly number[] = [30_000]) => ({
    ...(chance(0.1) ? { networkDelayMs: 20 } : {}),
    ...(waits && chance(0.7)
      ? {
          caller: {
            ...(chance(0.4) ? { deadlineMs: pick(timeouts) } : {}),
            ...(chance(0.2) ? { wait: pick(["blocking", "non-blocking"]), replyMs: 10 } : {}),
            ...(retries && chance(0.6)
              ? {
                  retry: {
                    maxAttempts: pick([2, 3]),
                    backoffMs: 10,
                    ...(chance(0.3)
                      ? { strategy: "exponential", jitter: 0.5, maxBackoffMs: 100 }
                      : { strategy: "fixed" }),
                    retryOn: pick([["transient"], ["timeout"], ["transient", "timeout"]]),
                    ...(chance(0.3)
                      ? { budget: { percent: pick([10, 50]), ...(chance(0.5) ? { minPerSec: pick([0, 5]) } : {}) } }
                      : {}),
                  },
                }
              : {}),
            ...(retries && chance(0.2) ? { fallback: { latencyMs: 10 } } : {}),
            ...(retries && chance(0.15)
              ? { breaker: pick([{}, { failurePercent: 80 }, { slowCallMs: 300, slowPercent: 50 }]) }
              : {}),
          },
        }
      : {}),
  });
  const endpointOf = (id: string) =>
    nodes.find((n) => n.id === id)?.props?.endpoints && chance(0.7) ? { endpointId: "slow" } : {};
  const address = () => (routed && chance(0.2) ? { requestRouteId: pick(["get", "post", "lost"]) } : {});
  /** Well above or below a store's reply time, and now and then just about it. */
  const STORE = [200, 30_000, 200, 30_000, 520];
  /** A gateway in front of one or two services, with rules when requests have addresses. */
  const gateway = () => {
    const id = add(pick(["aws.api-gateway", "nginx"]), { latencyMs: 10 });
    const targets = [worker(), ...(chance(0.5) ? [worker()] : [])].map((to) =>
      link(id, to, "sync", { ...endpointOf(to), ...(targetsDenied() ? { deny: true } : {}) }),
    );
    if (routed && chance(0.7)) {
      const weights = targets.map((edgeId) => ({ edgeId, weight: pick([5, 50, 95]) }));
      nodes.find((n) => n.id === id)!.props!.routeTable = {
        rules: [{ id: "r", match: pick(MATCHES), targets: weights }],
        ...(chance(0.4) ? { default: { targets: [weights[0]] } } : {}),
      };
    }
    return id;
  };
  const targetsDenied = () => chance(0.08);

  const sources: string[] = ["A", "B"].slice(0, pick([1, 2])).map((messageType) => {
    const ratePerSec = pick([20, 40]);
    // Without a type, its messages are named after it.
    const named = chance(0.2);
    if (named) labels.set(`n${nodes.length}`, messageType);
    return add("client.browser", {
      ratePerSec,
      ...(named ? {} : { messageType }),
      ...(routed
        ? {
            // Playback deals routes out in a fixed order. Halves would give each of two readers one route only.
            trafficMix: chance(0.5)
              ? {
                  mode: "shares",
                  entries: [
                    { routeId: "get", share: 0.4 },
                    { routeId: "post", share: 0.6 },
                  ],
                }
              : {
                  mode: "rates",
                  entries: [
                    { routeId: "get", ratePerSec: 12 },
                    { routeId: "post", ratePerSec: 21 },
                  ],
                },
          }
        : {}),
    });
  });
  const workers: string[] = [];
  /** Readers that fail as often as the one beside them, so they make no calls that could fail. */
  const twins = new Set<string>();
  const brokers: string[] = [];
  for (let i = pick([1, 2, 3]); i > 0; i--) {
    const from = workers.length && chance(0.4) ? pick(workers) : pick(sources);
    if (chance(0.3)) {
      const direct = chance(0.3) ? gateway() : worker();
      link(from, direct, "sync", { ...output(), ...caller(), ...endpointOf(direct), ...address() });
      if (stencilRole(nodes.find((n) => n.id === direct)!.stencil) === "processor") workers.push(direct);
      continue;
    }
    const b = broker();
    brokers.push(b);
    link(from, b, "async", output());
    const role = stencilRole(nodes.at(-1)!.stencil);
    const readers = pick([1, 1, 2]);
    const together = role !== "queue" && chance(0.4) ? { group: "together" } : {};
    for (let j = readers; j > 0; j--) {
      // Now and then a second reader with little room, which leaves the rest to the first.
      const small = readers === 2 && j === 1 && chance(0.6);
      // Often as unreliable as the first: with a different one, which of them gets a repeat depends on playback's turns.
      const first = nodes.at(-1)!;
      const { failureRate, api, retry, retryBackoffMs } = first.props!;
      const alike = j < readers && chance(0.7);
      const errorRate = (api as { errorRate?: number } | undefined)?.errorRate;
      const w = worker({
        ...(alike ? { failureRate, retry, retryBackoffMs } : {}),
        ...(alike || small ? { api: alike && errorRate !== undefined ? { errorRate } : undefined } : {}),
        ...(small ? { concurrency: 1, replicas: 1, latencyMs: pick([100, 200]) } : {}),
      });
      if (alike) twins.add(w).add(first.id);
      link(b, w, "async", { ...(role === "queue" ? {} : filters()), ...together, ...denied() });
      workers.push(w);
    }
  }
  for (const w of [...workers]) {
    // One at most: playback deals each gateway's turns out in a fixed order, so two of them would go in step.
    let gateways = edges.filter(
      (e) => e.from === w && stencilRole(nodes.find((n) => n.id === e.to)!.stencil) === "gateway",
    ).length;
    for (let i = twins.has(w) ? 0 : pick([0, 1, 1, 2]); i > 0; i--) {
      if (chance(0.3)) {
        const next = worker();
        link(w, next, "sync", { ...output(), ...caller(), ...endpointOf(next) });
        if (chance(0.5)) link(next, store(), "sync", caller(STORE));
      } else if (random() < 0.3 && !gateways++) link(w, gateway(), "sync", { ...caller(), ...address() });
      else link(w, store(), "sync", { ...output(), ...caller(STORE), ...denied(0.15) });
    }
  }
  for (const b of brokers) {
    if (!chance(0.7)) continue;
    if (chance(0.2)) {
      link(b, store(), "async", { dlq: true, ...filters() });
      continue;
    }
    const shared = brokers.filter((other) => other !== b);
    const dead = shared.length && chance(0.2) ? pick(shared) : broker();
    // A queue named after what it's for needs no setting.
    const called = !shared.includes(dead) && chance(0.2);
    if (called) nodes.find((n) => n.id === dead)!.sublabel = "DLQ";
    link(b, dead, "async", { ...(called ? {} : { dlq: true }), ...filters(), ...denied() });
    if (shared.includes(dead)) continue;
    const reader = worker();
    link(dead, reader, "async");
    if (chance(0.3)) link(reader, b, "async", chance(0.3) ? { share: 0.5 } : {});
  }
  // Beside all that, one of the setups that chance seldom puts together, or only among others that hide it.
  const plain = { latencyMs: 20, concurrency: 200, replicas: 2, failureRate: 0 };
  const service = (more: Record<string, unknown> = {}) => add("service.node", { ...plain, ...more });
  const source = () => {
    const mix = [
      { routeId: "get", share: 0.4 },
      { routeId: "post", share: 0.6 },
    ];
    const id = add("client.browser", {
      ratePerSec: pick([20, 40]),
      messageType: "A",
      ...(routed ? { trafficMix: { mode: "shares", entries: mix } } : {}),
    });
    sources.push(id);
    return id;
  };
  /** Behind a queue that waits before it delivers again, so that repeats don't go in step with a gateway's turns. */
  const reader = () => {
    const queue = add("aws.sqs", {
      maxDeliveryCount: 3,
      ...(at(revision, "p4") ? { redeliveryMs: 990, deadLetter: "route" } : {}),
    });
    link(source(), queue, "async");
    const id = service();
    link(queue, id, "async");
    return id;
  };
  const failing = (errorRate: number) => add("aws.dynamodb", { latencyMs: 10, api: { errorRate } });
  const retry = (retryOn: string[], more: Record<string, unknown> = {}) => ({
    retry: { maxAttempts: 3, backoffMs: 10, strategy: "fixed", retryOn, ...more },
  });
  const scenes: (() => void)[] = [
    ...(waits
      ? [
          // A call that some requests make and others don't, on either side of the caller's timeout.
          () => {
            const slow = service();
            link(slow, add("aws.dynamodb", { latencyMs: 500 }), "sync", { share: 0.5 });
            link(reader(), slow, "sync", { caller: { deadlineMs: 200, ...(retries ? retry(["timeout"]) : {}) } });
          },
          // A call's own message type decides what the other end does with it.
          () => {
            const next = service();
            link(next, failing(pick([0.3, 1])), "sync", { filter: [pick(["A", "C"])] });
            link(reader(), next, "sync", { emits: "C", ...(retries ? { caller: retry(["transient"]) } : {}) });
          },
        ]
      : []),
    ...(retries
      ? [
          () => {
            const budget = { percent: pick([10, 50]), minPerSec: 0 };
            link(reader(), failing(pick([0.5, 1])), "sync", { caller: retry(["transient"], { budget }) });
          },
          () =>
            link(reader(), add("aws.dynamodb", { latencyMs: 500 }), "sync", {
              caller: { deadlineMs: 200, ...retry(pick([["timeout"], ["transient"]])) },
            }),
          // Two calls side by side: the first to give up ends the other.
          () => {
            const id = reader();
            for (let i = 0; i < 2; i++) link(id, failing(0.5), "sync", { caller: retry(["transient"]) });
          },
        ]
      : []),
    ...(routed
      ? [
          // A canary, or a target that a deny rule closes.
          () => {
            const id = add("nginx", { latencyMs: 10 });
            const bad = pick([true, false]);
            const targets = [service(), service(bad ? { failureRate: 1 } : {})].map((to, i) => ({
              edgeId: link(id, to, "sync", !bad && i ? { deny: true } : {}),
              weight: i ? pick([5, 20]) : 95,
            }));
            nodes.find((n) => n.id === id)!.props!.routeTable = { rules: [], default: { targets } };
            link(reader(), id, "sync", {});
          },
        ]
      : []),
    ...(routed && retries
      ? [
          // Dead letters that are sent again, each still on its own route.
          () => {
            const queue = add("aws.sqs", {
              maxDeliveryCount: 2,
              ...(at(revision, "p4") ? { redeliveryMs: 990, deadLetter: "route" } : {}),
            });
            link(source(), queue, "async");
            const id = service({ failureRate: 0.6 });
            link(queue, id, "async");
            link(id, failing(0.3), "sync", { caller: retry(["transient"]) });
            link(id, service(), "async", { requestFilter: { methods: ["GET"] } });
            const dead = add("generic.queue", { maxDeliveryCount: 1 });
            link(queue, dead, "async", { dlq: true });
            const again = service({ emits: "B" });
            link(dead, again, "async");
            link(again, queue, "async");
          },
        ]
      : []),
  ];
  if (scenes.length) pick(scenes)();
  // Work that takes longer now and then, and breakers whose limit for a slow call is near what a call takes.
  const vary = mulberry32(seed + 1_000_000);
  const one = <T>(list: readonly T[]) => list[Math.floor(vary() * list.length)];
  if (retries && vary() < 0.5) {
    const id = service();
    link(source(), id, "sync");
    link(id, add("aws.dynamodb", { latencyMs: one([100, 190]) }), "sync", { caller: { breaker: {} } });
  }
  for (const n of nodes) n.props!.jitter = one([0, 0, 0.2, 0.5, 1]);
  for (const e of edges) {
    const { breaker } = (e.props!.caller ?? {}) as { breaker?: object };
    const { latencyMs } = nodes.find((n) => n.id === e.to)!.props as { latencyMs: number };
    if (breaker && vary() < 0.7)
      Object.assign(breaker, {
        slowCallMs: Math.round(latencyMs * one([0.7, 1, 1.2, 1.4])),
        slowPercent: one([10, 25, 50, 80]),
        minimumCalls: 10,
      });
  }
  // A log's reader that waits between attempts holds its partition meanwhile, and no capacity counts that yet
  // (docs/backlog/2026-12-25-redelivery-followups.md): without a limit on deliveries it can fill the log.
  if (revision === "p4-w4")
    for (const n of nodes)
      if (["topic", "stream"].includes(stencilRole(n.stencil)))
        for (const e of edges) if (e.from === n.id) delete nodes.find((to) => to.id === e.to)!.props?.retryBackoffMs;
  // Not a flow, so nothing travels along it.
  if (workers.length > 1 && chance(0.2)) {
    link(workers[0], workers[1], "async");
    edges.at(-1)!.relation = "config";
  }
  const checked = validateDiagram({
    format: revision ? "diagrams/v2" : "diagrams/v1",
    title: `Seed ${seed}`,
    nodes,
    edges,
    ...(revision
      ? {
          planning: {
            revision,
            ...(routed
              ? {
                  requestRoutes: REQUESTS,
                }
              : {}),
          },
        }
      : {}),
  });
  // Checked like a file, because both sides leave out what isn't valid.
  if (!checked.ok) throw new Error(`${seed}: ${checked.error}`);
  const diagram = checked.diagram;
  const simulation: Simulation = { id: "s", title: "Random", traffic: [] };
  if (chance(0.4)) {
    simulation.traffic = sources.map((node) => ({
      id: node,
      node,
      ...(chance(0.3) ? { messageType: "C" } : {}),
      shape: { kind: "constant", ratePerSec: pick([15, 30]), durationMs: 200_000 },
    }));
    simulation.multipliers = { traffic: pick([1, 2]) };
    simulation.setup = {
      props: { [pick(workers.length ? workers : sources)]: { failureRate: 0.2 } },
      ...(waits
        ? {
            edges: Object.fromEntries(
              edges
                .filter((e) => e.kind === "sync" && chance(0.3))
                .map((e) => [
                  e.id,
                  { caller: { deadlineMs: 30_000, ...(retries && chance(0.5) ? { retry: null } : {}) } },
                ]),
            ),
          }
        : {}),
    } as Simulation["setup"];
  }
  return { diagram, simulation };
}
