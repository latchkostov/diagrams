// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { judgeAnswer } from "./incident";
import { incidents } from "./incidents";
import { createInvestigation, isOpen } from "./investigation";
import { challengesKept, forgetChallenges, readTrail, recordSolved, saveTrail, solvedChallenges } from "./progress";

const KEY = "diagrams.challenges.v1";
const [slow] = incidents;
const diagram = slow.start();
beforeEach(() => localStorage.clear());

function setup(incident = slow) {
  const onFound = vi.fn();
  const open = () =>
    createInvestigation(incident, incident.start(), {
      trail: readTrail(incident),
      save: (trail) => saveTrail(incident, trail),
      onFound,
    });
  return { investigation: open(), again: open, onFound };
}

it("is right only with the place and what's wrong there", () => {
  expect(judgeAnswer(slow, diagram, slow.cause)).toEqual({ found: true });
  expect(judgeAnswer(slow, diagram, { at: "stock", trouble: "errors" })).toEqual({
    found: false,
    place: true,
    clue: slow.nearly(),
  });
  const wrong = (at: string) => judgeAnswer(slow, diagram, { at, trouble: "slow" });
  expect(wrong("shop")).toMatchObject({ place: false, clue: slow.clues.at.shop() });
  expect(wrong("search")).toMatchObject({ place: false, clue: slow.clues.others("Search") });
  expect(wrong("shop-search")).toMatchObject({ place: false, clue: slow.clues.lines() });
});

it("asks for the half that's missing, and doesn't count that as an answer", () => {
  const { investigation, onFound } = setup();
  investigation.answer();
  expect(investigation.getSnapshot().missing).toBe("place");
  investigation.look("stock");
  expect(investigation.getSnapshot().missing).toBeUndefined();
  investigation.answer();
  expect(investigation.getSnapshot()).toMatchObject({ missing: "trouble" });
  expect(investigation.getSnapshot().finding).toBeUndefined();
  investigation.say("slow");
  investigation.answer();
  expect(isOpen(investigation.getSnapshot())).toBe(true);
  expect(onFound).toHaveBeenCalledOnce();
});

it("counts what you looked at once, and not after the end", () => {
  const { investigation } = setup();
  for (const id of ["shop", "stock", "shop", "nowhere"]) investigation.look(id);
  expect(investigation.getSnapshot()).toMatchObject({ opened: ["shop", "stock"], looking: "shop" });
  for (let i = 0; i <= slow.hints.length; i++) investigation.hint();
  // Being shown puts the ring on the cause.
  expect(investigation.getSnapshot()).toMatchObject({ shown: true, looking: "stock" });
  investigation.look("search");
  expect(investigation.getSnapshot()).toMatchObject({ opened: ["shop", "stock"], looking: "search" });
});

it("comes back to where you left, and keeps no word about whether you were right", () => {
  const { investigation, again } = setup();
  investigation.look("shop");
  investigation.say("slow");
  investigation.answer();
  investigation.hint();
  const kept = localStorage.getItem(KEY)!;
  expect(JSON.parse(kept).trails).toEqual({
    "slow-pages": { version: 1, opened: ["shop"], hints: 1, answer: { at: "shop", trouble: "slow" } },
  });
  expect(again().getSnapshot()).toMatchObject({
    looking: "shop",
    trouble: "slow",
    hints: 1,
    finding: { found: false, name: "Shop", clue: slow.clues.at.shop() },
  });
});

it("starts over, and Undo brings it back", () => {
  const { investigation, again } = setup();
  investigation.look("stock");
  investigation.say("slow");
  investigation.answer();
  const undo = investigation.startOver();
  expect(investigation.getSnapshot()).toEqual({ opened: [], hints: 0 });
  expect(readTrail(slow)).toBeUndefined();
  undo();
  expect(isOpen(investigation.getSnapshot())).toBe(true);
  expect(isOpen(again().getSnapshot())).toBe(true);
});

it("puts back exactly what Start over took, whatever you did since", () => {
  const { investigation, again } = setup();
  investigation.look("shop");
  investigation.hint();
  const before = investigation.getSnapshot();
  const stored = again().getSnapshot();
  const undo = investigation.startOver();
  investigation.look("search");
  investigation.say("errors");
  investigation.answer();
  undo();
  // Nothing of the newer attempt stays: no answer, no clue about it, no choice you hadn't made.
  expect(investigation.getSnapshot()).toEqual(before);
  expect(again().getSnapshot()).toEqual(stored);

  // Undo of starting over from nothing keeps nothing.
  const fresh = setup(incidents[1]).investigation;
  const back = fresh.startOver();
  fresh.look("payments");
  back();
  expect(fresh.getSnapshot()).toEqual({ opened: [], hints: 0 });
  expect(readTrail(incidents[1])).toBeUndefined();
});

it.each([
  '{"trails":7}',
  '{"trails":{"slow-pages":3}}',
  '{"trails":{"slow-pages":{"version":2,"opened":["shop"],"hints":2}}}',
])("starts fresh when storage holds %s", (raw) => {
  localStorage.setItem(KEY, raw);
  expect(setup().investigation.getSnapshot()).toEqual({ opened: [], hints: 0 });
});

it("reads only what fits from storage", () => {
  const trail = { version: 1, opened: ["shop", 4, "gone"], hints: 99, answer: { at: "gone", trouble: "slow" } };
  localStorage.setItem(KEY, JSON.stringify({ trails: { "slow-pages": trail } }));
  expect(setup().investigation.getSnapshot()).toEqual({ opened: ["shop"], hints: slow.hints.length });
  localStorage.setItem(
    KEY,
    JSON.stringify({ trails: { "slow-pages": { ...trail, answer: { at: "shop", trouble: "toString" } } } }),
  );
  expect(readTrail(slow)?.answer).toBeUndefined();
});

it("goes with Reset progress, and comes back with its Undo", () => {
  saveTrail(slow, { opened: ["shop"], hints: 0 });
  recordSolved(slow);
  expect(challengesKept()).toBe(true);
  const undo = forgetChallenges();
  expect(challengesKept()).toBe(false);
  undo();
  expect(readTrail(slow)?.opened).toEqual(["shop"]);
  expect(solvedChallenges().has(slow.id)).toBe(true);
});
