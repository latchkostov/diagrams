import { expect, it } from "vitest";
import { isDlqEdge } from "../model/brokerRoutes";
import type { DiagramEdge } from "../model/types";
import { createEngine } from "../sim/engine";
import { createSimulationRun } from "../sim/simulation";
import { stencilRole } from "../stencils/roles";
import { atLeast as at, randomSetup, type Setup } from "./fixtures/randomSetup";
import { trafficOf } from "./traffic";

// Monthly use against playback: what the report says flows along every connection, is tried and fails in every
// component and is given up by every broker, and what the simulation counts when the same diagram runs. The seeds are
// fixed, so a failure names a diagram to look at. A component whose row says its numbers are uncertain isn't compared;
// every other one is, so a row that ought to say so and doesn't is a failure here.

const WARM_UP = 20;
const SECONDS = 120;

function play({ diagram, simulation }: Setup, seed: number, warmUp: number, seconds: number) {
  const saved = simulation.traffic.length > 0;
  const run = saved ? createSimulationRun(diagram, simulation, { seed }) : undefined;
  const engine = run?.engine ?? createEngine({ seed, maxParticles: 0 });
  if (!run) {
    engine.load(diagram);
    engine.setTraffic(true);
  }
  const busy = new Map<string, number>();
  let samples = 0;
  // Looked at often, and never in step with the sources.
  const forward = (count: number, look = false) => {
    for (let left = count * 1000; left > 0; left -= 370) {
      (run ?? engine).step(Math.min(left, 370));
      if (!look) continue;
      samples++;
      for (const n of Object.values(engine.snapshot().nodes))
        busy.set(n.id, (busy.get(n.id) ?? 0) + n.inFlight + (n.threads?.inFlight ?? 0));
    }
    return engine.snapshot();
  };
  return { before: forward(warmUp), after: forward(seconds, true), busy, samples };
}

it.each([
  [1, 45],
  [46, 90],
  [91, 135],
  [136, 180],
])(
  "counts what playback counts, seeds %i to %i",
  (first, last) => {
    const problems: string[] = [];
    let compared = 0;
    let unsure = 0;
    let quirks = 0;
    let timed = 0;
    const skipped = { endless: 0, loop: 0, slow: 0 };
    for (let seed = first; seed <= last; seed++) {
      const setup = randomSetup(seed);
      const { diagram: d, simulation } = setup;
      const report = trafficOf(d, simulation);
      const { counted, deliveries, endless, failing } = report;
      const grave = (e: DiagramEdge) => {
        const to = d.nodes.find((n) => n.id === e.to)!;
        return isDlqEdge(e, stencilRole(d.nodes.find((n) => n.id === e.from)!.stencil), to, stencilRole(to.stencil));
      };
      const from = (id: string) => d.edges.filter((e) => e.from === id);

      // Failed messages come back forever, or a loop feeds itself: the report gives no number, and playback has none.
      const forever = [...deliveries].filter(([, r]) => r.deliveries === Infinity || r.attempts === Infinity);
      const room = (id: string) => {
        const { to } = d.edges.find((e) => e.id === id)!;
        return !report.full.has(to) && !report.unsure.breaker.has(to);
      };
      if (forever.length || endless.size) {
        skipped.endless++;
        const { before, after } = play(setup, seed, 0, 20);
        for (const [id, r] of forever)
          // A Lambda function that reads a log keeps one that always fails, and those behind it wait.
          if (r.deliveries < Infinity) {
            const { from: log } = d.edges.find((e) => e.id === id)!;
            if (r.rate > 1 && !(after.nodes[log].backlog > before.nodes[log].backlog))
              problems.push(`${seed}: ${id} is said to be held up forever`);
          } else if (r.rate > 1 && room(id) && after.edges[id].delivered - before.edges[id].delivered < r.rate * 20 * 2)
            problems.push(`${seed}: ${id} is said to come back forever`);
        continue;
      }
      if (!counted.converged) {
        skipped.loop++;
        // Somewhere it carries more and more, until something is full and it piles up there.
        const early = play(setup, seed, 5, 10);
        const late = play(setup, seed, 40, 10);
        const grows = d.edges.some((e) => {
          const [first, last] = [early, late].map(
            (p) => (p.after.edges[e.id]?.delivered ?? 0) - (p.before.edges[e.id]?.delivered ?? 0),
          );
          return last > first * 1.2 + 10;
        });
        const piles = (n: { id: string }) =>
          late.after.nodes[n.id].backlog > early.after.nodes[n.id].backlog * 1.2 + 10;
        // (Unless a call may answer in time or not: whether the loop settles then hangs on how many do.)
        if (
          !grows &&
          !report.unsure.timeout.size &&
          !d.nodes.some((n) => piles(n) || (late.after.nodes[n.id].rejected ?? 0) > 0)
        )
          problems.push(`${seed}: called a loop, but playback settles`);
        continue;
      }
      // One that lets nearly everything back takes playback longer to fill than there's time for here.
      const sent = d.nodes.reduce(
        (sum, n) => sum + (stencilRole(n.stencil) === "source" ? counted.nodes[n.id].offered : 0),
        0,
      );
      if (Object.values(counted.nodes).some((n) => n.offered > 30 * sent)) {
        skipped.slow++;
        continue;
      }
      const { time, ...rates } = report.unsure;
      const doubts = new Set(Object.values(rates).flatMap((ids) => [...ids]));
      // A message that fails and comes back at once goes to the reader whose turn is next, or back to the one that has
      // just come free. The report has any of them take it, which is what real queues do (docs/COST.md).
      const quirk = new Set(
        d.nodes.flatMap((n) => {
          const role = stencilRole(n.stencil);
          if (n.props?.redeliveryMs) return [];
          const readers = from(n.id).filter((e) => !grave(e) && (role === "queue" || e.props?.group));
          const chances = readers.map((e) => (e.props?.deny ? -1 : failing(e.to)));
          return ["queue", "topic", "stream"].includes(role) && chances.some((c) => Math.abs(c - chances[0]) > 1e-9)
            ? [n.id]
            : [];
        }),
      );
      // A gateway's turns come in a fixed order too, so what is tried again at once gets the other target.
      const roleOf = (id: string) => stencilRole(d.nodes.find((n) => n.id === id)!.stencil);
      const propsOf = (id: string) => d.nodes.find((n) => n.id === id)!.props ?? {};
      for (const { id } of d.nodes) {
        const chances = from(id).map((e) => (e.props?.deny ? -1 : failing(e.to)));
        if (roleOf(id) !== "gateway" || chances.every((c) => Math.abs(c - chances[0]) < 1e-9)) continue;
        const above = new Set([id]);
        let repeats = false;
        for (const to of above)
          for (const e of d.edges) {
            if (e.to !== to || grave(e)) continue;
            const broker = !["source", "processor", "gateway"].includes(roleOf(e.from));
            const caller = { ...(e.props?.caller as object), ...(simulation.setup?.edges?.[e.id]?.caller as object) };
            if ("retry" in caller && caller.retry) repeats = true;
            if (broker && (!propsOf(e.from).redeliveryMs || propsOf(to).retry === "inplace")) repeats = true;
            if (roleOf(e.from) !== "source") above.add(e.from);
          }
        if (repeats) for (const each of above) quirk.add(each);
      }
      // A function reading a stream takes one message at a time from each partition. Playback's clock adds up to 30 ms to
      // one that waits for calls (see `ticks` below), so a reader with less than that to spare falls behind there.
      for (const { id } of d.nodes) {
        const { laneRate, waits } = counted.nodes[id];
        if (laneRate === undefined || !waits || waits.threadHoldMs <= waits.workMs || report.full.has(id)) continue;
        const read = [...deliveries.values()].filter((r) => r.to === id);
        const attempts = counted.nodes[id].offered + read.reduce((sum, r) => sum + r.rate * (r.attempts - 1), 0);
        if (attempts * (report.runs(id).ms + 30) > laneRate * waits.threadHoldMs) quirk.add(id);
      }
      for (const id of quirk) for (const e of from(id)) quirk.add(e.to);
      const { before, after, busy, samples } = play(setup, seed, WARM_UP, SECONDS);
      const grew = (id: string, what: "processed" | "failed" | "deadLettered" | "dropped") =>
        (after.nodes[id][what] ?? 0) - (before.nodes[id][what] ?? 0);
      // Said to get more than it can handle: then messages pile up at it or in front of it, or it turns them away.
      for (const id of [...report.full, ...report.stuck]) {
        const at = [id, ...d.edges.flatMap((e) => (e.to === id && !grave(e) ? [e.from] : []))];
        const piled = (when: typeof after) => at.reduce((sum, each) => sum + (when.nodes[each]?.backlog ?? 0), 0);
        if (
          roleOf(id) === "processor" &&
          // An open breaker may keep the messages away, and a call that may be cut off may take less of its time.
          !report.unsure.breaker.has(id) &&
          !report.unsure.timeout.has(id) &&
          piled(after) < 10 &&
          !after.nodes[id].rejected &&
          !at.some((each) => after.nodes[each]?.blocked)
        )
          problems.push(`${seed}: ${id} is said to be full`);
      }
      const compare = (what: string, ids: string[], rate: number, count: number) => {
        if (ids.some((id) => doubts.has(id))) return void unsure++;
        if (ids.some((id) => quirk.has(id))) return void quirks++;
        compared++;
        const expected = rate * SECONDS;
        // Four standard deviations. A message that fails brings its repeats with it, and in a loop its rounds, so
        // counts vary more than by their root. A few more were under way at either end.
        const slack = 4 * Math.sqrt(Math.max(expected, 1) * Math.max(3, rate / 20)) + 6;
        if (Math.abs(expected - count) > slack)
          problems.push(
            `${seed} ${d.planning?.revision}: ${what} ${expected.toFixed(0)} ≠ ${count} (±${slack.toFixed(0)})`,
          );
      };
      for (const e of d.edges) {
        const rate = (counted.connections[e.id] ?? 0) * (deliveries.get(e.id)?.deliveries ?? 1);
        // (Playback has no figures for a connection that is no flow.)
        const count = (after.edges[e.id]?.delivered ?? 0) - (before.edges[e.id]?.delivered ?? 0);
        compare(`${e.id} ${e.from}→${e.to}${grave(e) ? " dead letters" : ""}`, [e.to], rate, count);
      }
      for (const n of d.nodes) {
        const role = stencilRole(n.stencil);
        const read = [...deliveries]
          .filter(([id]) => d.edges.some((e) => e.id === id && e.to === n.id))
          .map(([, r]) => r);
        if (role === "processor") {
          const attempts = counted.nodes[n.id].offered + read.reduce((sum, r) => sum + r.rate * (r.attempts - 1), 0);
          compare(`${n.id} attempts`, [n.id], attempts, grew(n.id, "processed") + grew(n.id, "failed"));
          // In work at any moment: what arrives times how long it takes. From p3-w1 playback waits for replies as well.
          const { ms } = report.runs(n.id);
          // For a call that leaves its thread free, playback shows the attempts under way and no pauses between them.
          const free = from(n.id).filter(
            (e) => (e.props?.caller as { wait?: string } | undefined)?.wait === "non-blocking",
          );
          const shown =
            !free.length || (from(n.id).length === 1 && !(free[0].props!.caller as { retry?: unknown }).retry);
          if (at(d, "p3-w1") && !time.has(n.id) && shown && attempts * ms > 0) {
            const expected = (attempts * ms) / 1000;
            const seen = (busy.get(n.id) ?? 0) / samples;
            if (!doubts.has(n.id) && !quirk.has(n.id)) {
              timed++;
              // Its clock goes by 10 ms, at either end of a call, of the calls behind it and of a pause, and work that varies
              // is rounded up to it.
              const kept = read.some((r) => r.attempts > r.deliveries);
              const varies = !!propsOf(n.id).jitter;
              const ticks =
                (ms > report.runs(n.id).workMs ? attempts * 0.03 : kept ? attempts * 0.01 : 0) +
                (varies ? attempts * 0.005 : 0);
              const slack = 0.1 * expected + 6 * Math.sqrt(expected / samples) + 0.005;
              if (seen < expected - slack || seen > expected + slack + ticks)
                problems.push(
                  `${seed} ${d.planning?.revision}: ${n.id} in work ${expected.toFixed(2)} ≠ ${seen.toFixed(2)}`,
                );
            }
          }
          compare(`${n.id} failures`, [n.id], attempts * failing(n.id), grew(n.id, "failed"));
        } else if (["queue", "topic", "stream"].includes(role) && !from(n.id).some((e) => e.props?.deny)) {
          // (Playback counts what a deny rule stops as blocked.)
          const lost = from(n.id).reduce((sum, e) => {
            const r = deliveries.get(e.id);
            return r ? sum + r.rate * (1 - r.handled) : sum;
          }, 0);
          compare(`${n.id} given up`, [n.id], lost, grew(n.id, "deadLettered") + grew(n.id, "dropped"));
        }
      }
    }
    expect(problems).toEqual([]);
    // Enough is compared, and most of it: a report that called everything uncertain would agree with anything.
    const all = compared + unsure + quirks;
    expect(compared, `of ${all}, ${unsure} uncertain and ${quirks} playback's own`).toBeGreaterThan(all / 2);
    expect(timed).toBeGreaterThan(30);
    expect(skipped.endless + skipped.loop + skipped.slow).toBeLessThan(10);
  },
  120_000,
);
