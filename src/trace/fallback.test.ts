import { expect, it } from "vitest";
import { fallbackFixture } from "../lab/fallbackFixture";
import { buildScript, frameAt } from "../live/slowmo/script";
import { stencilRole } from "../stencils/roles";
import { traceOnce } from "./headless";
import { buildJourney } from "./journey";
import { toMermaid } from "./mermaid";
import { buildSequence } from "./sequence";
import { fallbackReason } from "./fallbackWords";

const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, "");

it("a followed request shows the fallback's answer and why, in the journey, the sequence and slow motion", () => {
  // Reviews takes 500 ms and the page waits 100: the call times out, and the page answers anyway.
  const diagram = fallbackFixture({ deadlineMs: 100 });
  diagram.nodes.find((n) => n.id === "reviews")!.props!.latencyMs = 500;
  const trace = traceOnce(diagram, { from: "source" })!;
  expect(trace.done).toBe(true);

  const journey = buildJourney(trace, diagram);
  const row = journey.rows.find((r) => r.kind === "fallback");
  expect(row).toMatchObject({ node: "page", edge: "call" });
  expect(plain(fallbackReason(row && "edge" in row ? row.edge : undefined, "deadline", diagram))).toBe(
    "Reviews timed out",
  );

  const sequence = buildSequence(trace, diagram);
  expect(plain(toMermaid(sequence))).toContain("Answered from a fallback: Reviews timed out");

  const stencils = new Map(diagram.nodes.map((n) => [n.id, n.stencil]));
  const script = buildScript({ trace, diagram, roleOf: (id) => stencilRole(stencils.get(id) ?? "") });
  const captions = new Set<string>();
  for (let t = 0; t <= script.duration; t += 20) captions.add(plain(JSON.stringify(frameAt(script, t, diagram))));
  expect([...captions].some((c) => c.includes("Product page · answered from a fallback: Reviews timed out"))).toBe(
    true,
  );
});

it.each([
  ["callee-down", "Reviews is down"],
  ["deadline", "Reviews timed out"],
  ["upstream-timeout", "Reviews timed out"],
  ["quota", "Reviews is throttling"],
  ["shed", "Reviews is overloaded"],
  ["breaker-open", "the breaker for Reviews is open"],
  ["error", "Reviews failed"],
])("words the cause %s", (cause, words) => {
  expect(plain(fallbackReason("call", cause, fallbackFixture()))).toBe(words);
});

it("a request its fallback answered ends degraded, not dropped or rejected, in every view of its journey", () => {
  const run = (edit: (d: ReturnType<typeof fallbackFixture>) => void) => {
    const diagram = fallbackFixture();
    edit(diagram);
    const trace = traceOnce(diagram, { from: "source" })!;
    const stencils = new Map(diagram.nodes.map((n) => [n.id, n.stencil]));
    const script = buildScript({ trace, diagram, roleOf: (id) => stencilRole(stencils.get(id) ?? "") });
    return {
      journey: buildJourney(trace, diagram),
      sequence: buildSequence(trace, diagram),
      ending: script.beats.at(-1)!,
    };
  };
  const failing = (d: ReturnType<typeof fallbackFixture>) => (d.nodes[2].props!.failureRate = 1);
  const throttled = (d: ReturnType<typeof fallbackFixture>) => {
    d.nodes[2].stencil = "generic.external-api";
    d.nodes[2].props = { jitter: 0, api: { latencyMs: 400, maxInFlight: 0 } };
  };
  const dropped = run(failing);
  expect(dropped.journey).toMatchObject({ done: true, dropped: 0, fallbacks: 1 });
  expect(dropped.journey.rows.find((r) => r.kind === "drop")).toMatchObject({ node: "reviews", recovered: true });
  expect(plain(dropped.sequence.summary)).toMatch(/ · Answered from a fallback$/);
  expect(dropped.sequence.items).toContainEqual(expect.objectContaining({ over: "reviews", tone: "neutral" }));
  expect(plain(dropped.ending.caption!)).toMatch(/^Answered from a fallback · /);
  const rejected = run(throttled);
  expect(rejected.journey.rejected).toBeUndefined();
  expect(rejected.journey.fallbacks).toBe(1);
  expect(plain(rejected.ending.caption!)).toMatch(/^Answered from a fallback · /);
  // Without the fallback the same journey is lost, as before.
  const lost = run((d) => {
    failing(d);
    delete d.edges[1].props!.caller;
  });
  expect(lost.journey.dropped).toBe(3);
  expect(lost.sequence.summary).toContain("3 dropped");
});
