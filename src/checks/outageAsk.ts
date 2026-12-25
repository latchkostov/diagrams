import { resolveRef } from "../ai/refs";
import type { DiagramFile } from "../model/types";
import type { OutageTarget } from "./outagePlan";
import { findSimulation, outageReport, sendsOnly, type AgentRanking } from "./outageReport";
import { OutageRuns, type NoResult } from "./outageRuns";
import { sendsTraffic } from "./outageWords";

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
  const kind = diagram.nodes.some((n) => n.id === id)
    ? "component"
    : diagram.edges.some((e) => e.id === id)
      ? "connection"
      : "boundary";
  const target = { kind, id } as const;
  if (sendsOnly(diagram, target))
    throw new Error("That one sends the traffic, or has none, so it isn't taken down. Ask for one messages reach.");
  return target;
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
