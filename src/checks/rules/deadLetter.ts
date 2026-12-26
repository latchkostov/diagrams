import type { DiagramOp } from "../../ai";
import type { DiagramNode } from "../../model/types";
import { acceptsType, type CompiledEdge } from "../../sim/topology";
import { isBroker, listNames, type CheckContext } from "../context";
import type { CheckFix, CheckRule, Finding } from "../types";
import type { RouteGap } from "../words";
import { rereads } from "../../model/deliveryPolicy";
import { deliveryLimit } from "../../sim/retryPolicy";
import { deadLetterFor } from "../../stencils/deadLetter";
import { resolveNodeProps } from "../../sim/defaults";

export { deadLetterFor };

// 1. dead-letter: a broker whose consumers' failed messages are dropped, because it has no effective
// dead-letter route: playback sends a message that runs out of deliveries down the broker's own first
// dead-letter route when that route's filter takes its type, and drops it otherwise, whether the consumer
// requeues or retries in place (deadLetterRoutes, src/sim/topology.ts). A consumer's own dead-letter edge
// catches nothing. A Warning when a consumer can fail in this diagram (a failure rate; see failureEvidence); a
// Suggestion for a queue without that evidence; nothing for a topic or stream without it (projections and
// connectors replay from the log, so a missing DLT is often deliberate). From p4 (model/deliveryPolicy) a broker
// with a built-in dead-letter queue (Service Bus, Storage Queue) loses nothing, so it isn't reported. A redrive
// broker (SQS, Pub/Sub) without a dead-letter route redelivers instead of dropping: a Warning when a consumer can fail,
// because a message that always fails is received again until retention ends. A log (`skip`, Kafka) without a
// dead-letter topic commits past a record that runs out of deliveries: it stays in the log but is never processed.
// From p4-w4 a Lambda function that reads a log (Kinesis, Kafka) retries a failed record until it expires: a Warning
// when it can fail, also with a dead-letter route where the default never uses that (Kinesis).

const pct = (rate: number) => `${Math.round(rate * 100)}%`;
const formatSeconds = (ms: number) => (ms % 1000 ? `${ms} ms` : `${ms / 1000} s`);
const positive = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;

/** `why` as data, for the UI's words. */
interface Failure {
  why: string;
  rate?: number;
  simulation?: string;
}

/**
 * Why consumer `id` can fail messages in this diagram, in words, or undefined when nothing says it can: a
 * failure rate on the node, or one a saved simulation sets (in its setup or on its timeline). A consumer
 * that's down or paused isn't evidence: the broker holds its messages (lag, not loss), in the simulation as
 * on a real broker.
 */
export function failureEvidence(ctx: CheckContext, id: string): Failure | undefined {
  const node = ctx.nodes.get(id)!;
  if (positive(node.props?.failureRate)) {
    const rate = node.props!.failureRate as number;
    return { why: `fails ${pct(rate)} of messages`, rate };
  }
  for (const sim of ctx.diagram.simulations ?? []) {
    const fails =
      positive(sim.setup?.props?.[id]?.failureRate) ||
      (sim.timeline ?? []).some(({ action: a }) => a.do === "props" && a.node === id && positive(a.props.failureRate));
    if (fails) return { why: `fails messages in “${sim.title}”`, simulation: sim.title };
  }
  return undefined;
}

/** Add a broker of the same family, connected by a dead-letter route: one batch, one undo step. */
export function addDeadLetterQueue(ctx: CheckContext, broker: DiagramNode): CheckFix {
  const dlq = deadLetterFor(broker);
  const node = ctx.freshKey("new-dlq");
  const route = ctx.freshKey("new-dlq-route");
  const ops: DiagramOp[] = [
    {
      op: "add_node",
      kind: dlq.kind,
      label: dlq.label,
      ...(dlq.sublabel ? { sublabel: dlq.sublabel } : {}),
      key: node,
    },
    { op: "connect", from: broker.id, to: node, kind: "async", label: "dead letters", key: route },
    { op: "update", target: route, props: { dlq: true } },
  ];
  return { label: "Add dead-letter queue", words: { kind: "add-dlq" }, ops };
}

const DLQ_WORDS = /dlq|dead.?letter/i;
/** A broker that is itself a dead-letter queue: a DLQ route's target, marked as one, or named like one. */
export function isDeadLetterQueue(ctx: CheckContext, id: string): boolean {
  const node = ctx.nodes.get(id)!;
  return (
    ctx.incoming(id).some((e) => e.dlq) ||
    node.props?.isDeadLetter === true ||
    DLQ_WORDS.test(`${node.label} ${node.sublabel ?? ""}`)
  );
}

/** Deliveries for a log that Lambda reads, where its own default is no limit at all. */
const GIVE_UP_AFTER = 5;
function giveUp(ctx: CheckContext, broker: DiagramNode, gap: ReturnType<typeof deadLetterGap>): CheckFix {
  const route = gap?.route;
  const takeAll = route && ctx.name(route.to);
  const ops: DiagramOp[] = [{ op: "update", target: broker.id, props: { maxDeliveryCount: GIVE_UP_AFTER } }];
  if (route) ops.push({ op: "update", target: route.id, props: { filter: null } });
  else if (gap) ops.push(...addDeadLetterQueue(ctx, broker).ops!);
  return {
    label:
      `Give up after ${GIVE_UP_AFTER} deliveries, to a dead-letter queue` +
      (takeAll ? `. Send every failed message to ${takeAll}` : ""),
    words: { kind: "give-up", count: GIVE_UP_AFTER, ...(takeAll ? { takeAll } : {}) },
    ops,
  };
}

/**
 * Which failed messages the broker's dead-letter route misses, as playback routes them: undefined when it
 * catches every type that reaches the broker (in free play or a saved simulation); otherwise the route (if
 * any) and the types it lets drop.
 */
export function deadLetterGap(ctx: CheckContext, id: string): { route?: CompiledEdge; missed: string[] } | undefined {
  const route = ctx.deadLetterRoute(id);
  if (!route) return { missed: [] };
  if (!route.filter) return undefined;
  const types = [...ctx.typesAt(id)];
  // No known traffic: a filter that takes nothing still takes nothing; any other gets the benefit of the doubt.
  if (!types.length) return route.filter.length ? undefined : { route, missed: [] };
  const missed = types.filter((type) => !acceptsType(route.filter, type));
  return missed.length ? { route, missed } : undefined;
}

export const deadLetter: CheckRule = {
  id: "dead-letter",
  name: "Failed messages are dropped",
  about:
    "A message that keeps failing is redelivered up to the broker's delivery limit, then dropped unless there's a dead-letter route. " +
    "Fires for a broker with consumers and no dead-letter route that takes their failed messages: a warning when a consumer can fail in this diagram, a suggestion for a queue. " +
    "A broker that redelivers until a message expires (SQS, Pub/Sub) gets a warning when a consumer can fail; one with a built-in dead-letter queue (Service Bus) gets none.",
  detect(ctx) {
    const out: Finding[] = [];
    for (const broker of ctx.diagram.nodes) {
      const id = broker.id;
      if (!isBroker(ctx, id) || isDeadLetterQueue(ctx, id)) continue;
      const consumers = [
        ...new Set(
          ctx
            .routes(id)
            .map((e) => e.to)
            .filter((to) => ctx.role(to) === "processor"),
        ),
      ];
      if (!consumers.length) continue;
      const gap = deadLetterGap(ctx, id);
      const policy = resolveNodeProps(ctx.diagram, broker);
      if (!gap && !policy.lambdaDeliveries) continue;
      // Built-in keeps whatever a route misses.
      if (policy.deadLetter === "built-in") continue;
      const failing = consumers.flatMap((c) => {
        const failure = failureEvidence(ctx, c);
        return failure ? [{ id: c, ...failure }] : [];
      });
      const name = ctx.name(id);
      const dlq = ctx.deadLetterRoute(id);
      const endless = failing.filter(
        (f) =>
          policy.lambdaDeliveries &&
          rereads(ctx.nodes.get(f.id)!.stencil) &&
          deliveryLimit({ props: policy, dlq }, "aws.lambda") === Infinity,
      );
      let deliveries = policy.maxDeliveryCount;
      const words = (policyKind: "redrive" | "blocked" | "skip" | "drop", missing: RouteGap): Finding["words"] => ({
        kind: "dead-letter",
        broker: name,
        policy: policyKind,
        failing: {
          name: ctx.name(failing[0].id),
          rate: failing[0].rate,
          simulation: failing[0].simulation,
          more: failing.length - 1,
        },
        gap: missing,
        deliveries,
        ...(policy.redeliveryMs ? { redeliveryMs: policy.redeliveryMs } : {}),
      });
      const more =
        failing.length > 1 ? ` (and ${failing.length - 1} more consumer${failing.length > 2 ? "s" : ""} can fail)` : "";
      // A record that Lambda never gives up on holds its partition, whatever else reads the log.
      if (endless.length) {
        failing.splice(0, failing.length, ...endless);
        out.push({
          id: `dead-letter:${id}`,
          rule: "dead-letter",
          severity: "warning",
          target: id,
          elements: [id, ...failing.map((f) => f.id)],
          title: "A failed record holds up its partition",
          message: `${ctx.name(failing[0].id)} ${failing[0].why}${failing.length > 1 ? ` (and ${failing.length - 1} more consumer${failing.length > 2 ? "s" : ""} can fail)` : ""}, and Lambda reads a failed record from ${name} again until it expires: one that always fails keeps every record after it in its partition waiting.`,
          words: words("blocked", { route: "none" }),
          rationale:
            "By default Lambda retries a failed record from Kinesis or Kafka until the record expires, which can take a week. With a limit on deliveries and a dead-letter queue, one bad record is set aside and the rest go on.",
          fix: giveUp(ctx, broker, gap),
        });
        continue;
      }
      if (!gap) continue;
      // The consumer the message names may get more of them than the broker's own limit (Lambda and Kafka: 11, not 10).
      if (failing.length)
        deliveries = deliveryLimit({ props: policy, dlq: true }, ctx.nodes.get(failing[0].id)!.stencil);
      // Redrive without a route never runs out of deliveries: nothing is lost, but a poison message comes back forever.
      if (policy.deadLetter === "redrive" && !gap.route) {
        if (!failing.length) continue;
        const first = failing[0];
        const wait = policy.redeliveryMs ? ` every ${formatSeconds(policy.redeliveryMs)}` : "";
        out.push({
          id: `dead-letter:${id}`,
          rule: "dead-letter",
          severity: "warning",
          target: id,
          elements: [id, ...failing.map((f) => f.id)],
          title: "Failed messages come back until they expire",
          message: `${ctx.name(first.id)} ${first.why}${more}, and ${name} has no dead-letter queue: a message that always fails is received again${wait} until the broker's retention ends, taking consumer time on each try.`,
          words: words("redrive", { route: "none" }),
          rationale:
            "Without a redrive policy the broker keeps redelivering a message its consumers can't handle. A dead-letter queue with a receive limit sets it aside to inspect and replay.",
          fix: addDeadLetterQueue(ctx, broker),
        });
        continue;
      }
      const skipped = policy.deadLetter === "skip";
      const rationale = skipped
        ? "A failed record can't go back into a log: its consumer retries in place, holding the partition, then publishes the record to a dead-letter topic, or commits past it when there isn't one (or the route's filter doesn't take it). A dead-letter topic keeps it to inspect and replay."
        : "A message that keeps failing is redelivered up to the broker's delivery limit, then goes to the broker's dead-letter route, or is dropped when there isn't one (or its filter doesn't take the message). A dead-letter queue keeps it to inspect and replay.";
      // A route that takes only some types: let it take every failed message (a second route would never be used).
      const route = gap.route;
      const what = route
        ? `${name}'s dead-letter route doesn't take ${gap.missed.length ? listNames(gap.missed.map((t) => `“${t}”`)) : "any message"}`
        : `${name} has no dead-letter queue`;
      const missing: RouteGap = !route
        ? { route: "none" }
        : gap.missed.length
          ? { route: "some", types: gap.missed }
          : { route: "any" };
      const fix: CheckFix = route
        ? {
            label: `Send every failed message to ${ctx.name(route.to)}`,
            words: { kind: "take-all", name: ctx.name(route.to) },
            ops: [{ op: "update", target: route.id, props: { filter: null } }],
          }
        : addDeadLetterQueue(ctx, broker);
      if (failing.length) {
        const first = failing[0];
        out.push({
          id: `dead-letter:${id}`,
          rule: "dead-letter",
          severity: "warning",
          target: id,
          elements: [id, ...failing.map((f) => f.id), ...(route ? [route.id] : [])],
          title: skipped ? "Failed records are skipped" : "Failed messages are dropped",
          message: `${ctx.name(first.id)} ${first.why}${more}, and ${what}: ${skipped ? `records that fail ${deliveries === 1 ? "once" : `${deliveries} times`} are skipped and never processed.` : `messages that run out of deliveries (${deliveries}) are lost.`}`,
          words: words(skipped ? "skip" : "drop", missing),
          rationale,
          fix,
        });
      } else if (ctx.role(id) === "queue") {
        out.push({
          id: `dead-letter:${id}`,
          rule: "dead-letter",
          severity: "suggestion",
          target: id,
          elements: [id, ...consumers, ...(route ? [route.id] : [])],
          title: route
            ? `Some failed messages in ${name} are ${skipped ? "skipped" : "dropped"}`
            : `${name} has no dead-letter queue`,
          message: `If ${listNames(consumers.map(ctx.name))} can't handle a message, it's ${skipped ? "skipped" : "dropped"} after ${deliveries} ${deliveries === 1 ? "delivery" : "deliveries"}${route ? `: ${what}` : ""}. A command queue is where losing messages hurts most.`,
          words: {
            kind: "dead-letter-queue",
            broker: name,
            policy: skipped ? "skip" : "drop",
            consumers: consumers.map(ctx.name),
            gap: missing,
            deliveries,
          },
          rationale,
          fix,
        });
      }
    }
    return out;
  },
};
