import { resolveRef } from "../ai/refs";
import type { DiagramFile } from "../model/types";
import type { OutageTarget } from "./outagePlan";
import { canProbeEdge, canProbeNode } from "../model/outageEligibility";
import { findSimulation, outageReport, type AgentRanking } from "./outageReport";
import { OutageRuns, sendsTraffic, type NoResult } from "./outageRuns";

// rank_outages (src/ai/webmcp/tools.ts): the Checks card's sweep, with its workers, its limits and its traffic when
// none is asked for, for one call of an agent. The card's own result isn't touched.

/** The card's words, always in English. */
const NOTHING: Record<NoResult, string> = {
  traffic:
    "No messages to lose yet. Add a source that sends to a component, or a simulation with traffic, then try again.",
  tooBig: "This traffic is too big to play here.",
  failed: "Couldn't play the outages.",
  unsupported: "This browser can't play the outages in the background.",
};
const NOTHING_HERE = "This traffic sends nothing to a component in its first 45 seconds. Pick other traffic.";

function targetFor(diagram: DiagramFile, ref: string): OutageTarget {
  const id = resolveRef(diagram, ref, undefined, undefined, ["node", "edge", "group"]);
  const node = diagram.nodes.find((n) => n.id === id);
  const edge = diagram.edges.find((e) => e.id === id);
  if (!node && !edge && !diagram.groups?.some((g) => g.id === id))
    throw new Error("Choose a component, boundary or traffic connection to try.");
  if (node && !canProbeNode(node.stencil))
    throw new Error(
      "A sender, monitor or non-simulated component isn't taken down. Ask for a component that handles traffic.",
    );
  if (edge && !canProbeEdge(edge, diagram.nodes.find((n) => n.id === edge.to)?.stencil))
    throw new Error(
      "This connection isn't taken down. Choose a traffic flow other than a denied, dead-letter or monitoring route.",
    );
  return { kind: node ? "component" : edge ? "connection" : "boundary", id };
}

export interface Asked {
  reply: AgentRanking | { ok: false; error: string };
  /** Whether a simulation of `diagram` would no longer be the one that was played. */
  isStale(diagram: DiagramFile): boolean;
}

export async function askOutages(
  diagram: DiagramFile,
  { simulation, target, signal }: { simulation?: string; target?: string; signal?: AbortSignal },
  runs = new OutageRuns(),
): Promise<Asked> {
  if (signal?.aborted) throw new Error("The call was cancelled.");
  const own = simulation === undefined && sendsTraffic(diagram);
  const saved = simulation === undefined ? diagram.simulations?.[0] : findSimulation(diagram, simulation);
  const traffic = own ? undefined : saved;
  const only = target === undefined ? undefined : targetFor(diagram, target);
  const view = await new Promise<ReturnType<OutageRuns["get"]>>((resolve, reject) => {
    const cancel = () => {
      leave();
      runs.stop();
      reject(new Error("The call was cancelled."));
    };
    const leave = runs.subscribe(() => {
      const view = runs.get();
      if (view.status === "running") return;
      leave();
      signal?.removeEventListener("abort", cancel);
      resolve(view);
    });
    if (signal?.aborted) return cancel();
    signal?.addEventListener("abort", cancel, { once: true });
    runs.start(diagram, traffic?.id ?? null, only);
  });
  const isStale = (now: DiagramFile) => runs.isStale(now);
  if (view.status === "done") return { reply: outageReport(diagram, view, traffic?.title ?? null), isStale };
  const why = view.status === "none" ? view.why : "failed";
  return { reply: { ok: false, error: why === "traffic" && traffic ? NOTHING_HERE : NOTHING[why] }, isStale };
}
