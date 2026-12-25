// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { challenges } from "./catalog";
import { readDraft, recordSolved, saveDraft, solvedChallenges, subscribeChallenges } from "./progress";
import { challengeStart } from "./rules";

const KEY = "diagrams.challenges.v1";
const [one, two] = challenges;
beforeEach(() => localStorage.clear());

it("remembers what was solved, also after the problem got a new version", () => {
  recordSolved(one, 5);
  expect([...solvedChallenges()]).toEqual([one.id]);
  recordSolved({ ...two, version: 1 }, 5);
  expect(solvedChallenges().has(two.id)).toBe(true);
});

it("keeps one attempt per challenge, and forgets it at the start or in a new version", () => {
  const diagram = challengeStart(one);
  saveDraft(one, diagram);
  saveDraft(two, challengeStart(two));
  expect(readDraft(one)?.nodes.map((n) => n.id)).toEqual(diagram.nodes.map((n) => n.id));
  expect(readDraft({ ...one, version: one.version + 1 })).toBeUndefined();
  saveDraft(one, null);
  expect(readDraft(one)).toBeUndefined();
  expect(readDraft(two)).toBeDefined();
});

it.each(["", "[]", "null", "{", '{"solved":[],"drafts":7}', `{"drafts":{"${one.id}":{"version":1,"diagram":{}}}}`])(
  "opens the start when storage holds %s",
  (raw) => {
    localStorage.setItem(KEY, raw);
    expect(readDraft(one)).toBeUndefined();
    expect(solvedChallenges().size).toBe(0);
    recordSolved(one, 2);
    expect(solvedChallenges().size).toBe(1);
  },
);

it("tells the list", () => {
  const heard = vi.fn();
  const off = subscribeChallenges(heard);
  recordSolved(one, 2);
  off();
  recordSolved(two, 2);
  expect(heard).toHaveBeenCalledTimes(1);
});
