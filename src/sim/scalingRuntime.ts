import { evaluateCloud, onDemand, resetCloud, shiftCloud } from "./cloudScalers";
import { evaluateHpa } from "./hpa";
import { evaluateKeda, resetKeda } from "./keda";
import { installScalingRuntime } from "./scalingBridge";

// The scaling policies, installed for the engine (./scalingBridge.ts).
installScalingRuntime({
  reset(f, c, now, node, reads) {
    if (c.kind === "keda") resetKeda(f, c, now);
    else if (c.kind !== "hpa") resetCloud(f, c, now, node, reads);
  },
  evaluate(f, c, r, now, reads, node, multiplier, scale, concurrency) {
    if (c.kind === "keda") return evaluateKeda(f, c, r, now, reads.broker, multiplier, scale);
    if (c.kind === "hpa") return evaluateHpa(f, c, r, now, multiplier, scale);
    return evaluateCloud(f, c, r, now, reads, node, multiplier, scale, concurrency);
  },
  onDemand,
  shiftCloud,
});
