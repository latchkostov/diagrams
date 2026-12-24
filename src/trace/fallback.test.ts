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
