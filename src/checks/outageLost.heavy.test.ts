import { expect, it } from "vitest";
import { examples, loadExample } from "../examples";
import { accounts, planOf, sweep } from "../test/outages";
import type { DiagramFile } from "../model/types";
import { buildContext } from "./context";
import type { Account } from "./outageDamage";
import type { OutageTarget } from "./outagePlan";

// Every row of What breaks first? against what the engine reports as lost at each component, in a run of its own. A call
// isn't counted there: whoever waited for it tries again, or is lost itself. One message can be lost at several components,
// so a row says at least as many as the component that lost most, and at most all of them together.

/** Slow to play one by one: their own traffic is left out here, and the rows below are the ones that were wrong once. */
const SLOW = [
  "black-friday-commerce",
  "cell-based-bookings",
  "delivery-dispatch",
  "ev-charging-network",
  "hybrid-enterprise-network",
  "observability-pipeline",
  "payments-ledger",
  "recommendations-feature-store",
];

/** Some have no traffic but that of their simulations. */
function plays(d: DiagramFile): boolean {
  try {
    return !!planOf(d);
  } catch {
    return false;
  }
}

function compare(d: DiagramFile, simulation?: string, only?: OutageTarget) {
  const { outcomes } = sweep(d, { simulation, componentsOnly: false, ...(only && { only }) });
  const { play, normal, plan } = accounts(d, simulation);
  const sync = new Set(buildContext(d).topology.edges.flatMap((e) => (e.sync ? [e.id] : [])));
  const waits = (d.planning?.revision ?? "") >= "p3-w1";
  const scale = plan.simulation.scale ?? 1;
  /** By component: how much of each message it lost that nobody waited for. */
  const lostAt = ({ losses }: Account) => {
    const all = new Map<string, Map<number, number>>();
    for (const { origin = -1, node, via, dots } of losses) {
      if (waits && via !== undefined && sync.has(via)) continue;
      const here = all.get(node) ?? new Map<number, number>();
      all.set(node, here.set(origin, Math.min(1, (here.get(origin) ?? 0) + dots)));
    }
    return (id: string) => [...(all.get(id)?.values() ?? [])].reduce((sum, dots) => sum + dots, 0);
  };
  const usually = lostAt(normal);
  const wrong = outcomes.flatMap((o) => {
    // With nothing missing, others got through in their place: that isn't called lost.
    if (o.missing === 0) return o.lost ? [`${o.node}: ${o.lost}, nothing missing`] : [];
    const now = lostAt(play(o));
    const more = d.nodes.map(({ id }) => scale * (now(id) - usually(id)));
    const sum = (some: number[]) => some.reduce((all, n) => all + n, 0);
    const most = sum(more.filter((n) => n > 0));
    // What is normally lost further on can now be lost sooner: that only moved.
    const least = Math.max(0, ...more) + sum(more.filter((n) => n < 0));
    return o.lost < least - 1 || o.lost > most + 1 ? [`${o.node}: ${o.lost}, engine ${least} to ${most}`] : [];
  });
  return { outcomes, wrong };
}

it.each(examples.flatMap(({ slug, localOnly }) => (localOnly || SLOW.includes(slug) ? [] : [slug])))(
  "%s says what the engine lost",
  async (slug) => {
    const d = await loadExample(slug);
    const { outcomes, wrong } = compare(d, plays(d) ? undefined : d.simulations?.[0].id);
    expect(outcomes.length).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  },
  60_000,
);

it.each([
  // Handed to the other consumer of the queue afterwards, where all of them arrived.
  ["black-friday-commerce", "poison-deploy", "boundary", "delivery-partners", 0],
  // Split by a quota: each part is tried several times, and some parts go to a dead-letter queue.
  ["black-friday-commerce", "partner-quota", "component", "status-cache", 1482],
  ["black-friday-commerce", "partner-quota", "component", "shipments", 606],
  // Others write the same message to the same store.
  ["recommendations-feature-store", undefined, "connection", "artwork--online-store", 2850],
] as const)(
  "%s, %s: %s %s",
  async (slug, simulation, kind, id, lost) => {
    const { outcomes, wrong } = compare(await loadExample(slug), simulation, { kind, id });
    expect(wrong).toEqual([]);
    expect(outcomes.map((o) => o.lost)).toEqual([lost]);
  },
  60_000,
);
