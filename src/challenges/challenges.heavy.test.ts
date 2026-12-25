import { describe, expect, it } from "vitest";
import { collectEvidence } from "../checks/evidence";
import { validateDiagram } from "../interop/native";
import { answered, answers } from "./answers.fixture";
import { challenges } from "./catalog";
import { talliesFor, testDiagram, verdict } from "./judge";
import { challengeStart, problems, restore, SEEDS } from "./rules";
import type { Challenge } from "./types";
import type { DiagramFile } from "../model/types";

// The proof behind every challenge, in the real engine and on the seeds the app's own test uses: the start fails, each
// wrong fix in the book of answers fails for the reason it should, and each right one passes. CHALLENGE_SEEDS=7,11,42
// adds seeds, to see that none of it is luck; CHALLENGE_MEASURE=1 prints what was measured.
const OTHER_SEEDS = (process.env.CHALLENGE_SEEDS ?? "").split(",").filter(Boolean).map(Number);

function judge(challenge: Challenge, diagram: DiagramFile, seeds: readonly number[]) {
  const restored = restore(challenge, diagram);
  expect(restored.diagram, "a known answer changes no fact").toBe(diagram);
  const problem = problems(challenge, restored.diagram);
  if (problem) return { failed: [problem.kind], said: [], values: [] };
  const evidence = collectEvidence(testDiagram(challenge, restored.diagram, seeds), {
    values: true,
    tallies: talliesFor(challenge, restored.diagram),
    wallMs: 120_000,
  });
  const result = verdict(challenge, restored.diagram, evidence, seeds);
  if (result.kind !== "played") throw new Error(`${challenge.id}: ${result.kind}`);
  return {
    failed: result.goals.filter((g) => !g.held).map((g) => g.id),
    said: result.goals.map((g) => g.why?.()),
    values: evidence.expectationSummaries!.map((s) => [
      ...s.values!.map((v) => Math.round(v.value * 10) / 10),
      ...s.tallies!,
      s.standIns,
    ]),
  };
}

describe.each(challenges.map((c) => [c.id, c] as const))("%s", (id, challenge) => {
  const start = challengeStart(challenge);
  it("is a valid diagram", () => {
    expect(validateDiagram(start).ok).toBe(true);
    // A part and its copies are told apart by their stencil, so what the work must pass has one of its own.
    for (const { part } of challenge.rules.through) {
      const { stencil } = start.nodes.find((n) => n.id === part)!;
      expect(start.nodes.filter((n) => n.stencil === stencil)).toHaveLength(1);
    }
    // A new challenge brings its own book of answers.
    expect(Object.keys(answers[id].solutions).length).toBeGreaterThanOrEqual(5);
    expect(Object.keys(answers[id].wrong).length).toBeGreaterThanOrEqual(5);
  });

  const seeds = [...SEEDS, ...OTHER_SEEDS];
  it.each(Object.entries(answers[id].solutions))("solved by %s", (name, answer) => {
    const result = judge(challenge, answered(start, answer), seeds);
    if (process.env.CHALLENGE_MEASURE) console.log(id, "|", name, "|", JSON.stringify(result.values));
    expect(result).toMatchObject({ failed: [] });
  });
  it.each(Object.entries(answers[id].wrong))("not solved by %s", (name, { answer, fails }) => {
    const result = judge(challenge, answered(start, answer), seeds);
    if (process.env.CHALLENGE_MEASURE)
      console.log(id, "| WRONG", name, "|", result.failed.join(), "|", JSON.stringify(result.values));
    expect(result.failed).toEqual(fails);
    // The replica goal says it in its own words, and a broken rule in the rule's.
    expect(result.said.filter(Boolean)).toHaveLength(
      result.said.length && fails.filter((f) => f !== "replicas").length,
    );
  });
});
