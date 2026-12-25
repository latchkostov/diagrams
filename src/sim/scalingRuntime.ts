import { evaluateCloud, onDemand, resetCloud, shiftCloud } from "./cloudScalers";
import { commitScalingChange, evaluateHpa } from "./hpa";
import { evaluateKeda, resetKeda } from "./keda";
import { installScalingRuntime } from "./scalingBridge";
import { createDrillRecorder } from "./drillReport";
import { apply, handled, pace, readRollout, take, tick } from "./rollout";

// The scaling policies, installed for the engine (./scalingBridge.ts).
installScalingRuntime({
  rollout: { apply, tick, take, handled, pace, readRollout },
  drills: createDrillRecorder,
  reset(f, c, now, node, reads) {
    if (c.kind === "keda") resetKeda(f, c, now);
    else if (c.kind !== "hpa") resetCloud(f, c, now, node, reads);
  },
  scale(f, c, r, now, reads, node, multiplier, scale, concurrency, cloud, reconcile) {
    const polls = c.kind === "keda" || c.kind === "aca";
    const poll = polls ? f.keda?.nextPoll : undefined;
    const due = poll === undefined ? f.nextSync : f.desired === 0 ? poll : Math.min(f.nextSync, poll);
    const requested = cloud && onDemand(f, cloud, now, reads, multiplier, concurrency);
    if (now < due && !requested) return false;
    const decision =
      requested ??
      (c.kind === "keda"
        ? evaluateKeda(f, c, r, now, reads.broker, multiplier, scale)
        : c.kind === "hpa"
          ? evaluateHpa(f, c, r, now, multiplier, scale)
          : evaluateCloud(f, c, r, now, reads, node, multiplier, scale, concurrency));
    if (!decision) return false;
    const previous = f.desired;
    if (!reconcile(decision.desired)) {
      decision.desired = f.desired;
      decision.reason = "policy";
    } else if (polls && decision.reason === "inactive") {
      // A successful KEDA zero transition ends this active HPA epoch.
      f.recommendations = [];
      f.changes = [];
    } else if (decision.reason !== "activation" && decision.reason !== "request") commitScalingChange(f, previous, now);
    return true;
  },
  waiting(node, groups) {
    // Held deliveries are in this node's queue or work; the rest of its queue is pushed requests. O(groups + work).
    let held = 0;
    for (const group of groups) held += group.heldByNode.get(node.id) ?? 0;
    let working = 0;
    for (const work of node.working) if (work.delivery) working++;
    for (const work of node.takeovers) if (work.delivery) working++;
    working += node.heldBrokerCalls;
    return Math.max(0, node.pending.length - (held - working));
  },
  shift(f, duration) {
    if (f.keda) {
      f.keda.createdAt += duration;
      if (f.keda.lastActive !== undefined) f.keda.lastActive += duration;
    }
    if (f.cloud) shiftCloud(f, duration);
  },
});
