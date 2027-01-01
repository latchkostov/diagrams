import { expect, it } from "vitest";
import { validateDiagram } from "../../interop/native";
import { propertyRuns, propertyTimeout } from "../../test/fastCheck";
import { plainly, type Claim } from "../../test/plainTraffic";
import { random } from "../../test/randomSystems";
import { randomTraffic } from "../../test/randomTraffic";
import { answerOf, levelsFor, nextRun, verdictOf, type Level, type Reading, type TryPlan } from "./plan";
import { breaksThings, planTry, playLevel, simulationAt } from "./play";
import { aboutWords, tryWords } from "./words";

// The judge of Try it in the simulation against a plain one (src/test/plainTraffic.ts), over random diagrams. It may say
// that it can't tell, but never the opposite of what plainly happened. The diagrams are numbered, so a failure can be
// played again: the same ones every time, and more of them in Nightly (FC_RUN_MULTIPLIER).

/** What the runs of one level say, and which of it is wrong; `scales`: real messages per dot in each run. */
function judge(seed: number, busy: number, scales: readonly number[]) {
  const { diagram, simulation } = randomTraffic(seed, busy);
  const plan = planTry(diagram, simulation, false);
  if (!plan || (!plan.judged.length && breaksThings(simulation))) return undefined;
  return scales.map((scale, run) => {
    const sim = { ...simulationAt(diagram, plan, plan.start, run), scale };
    const steps = playLevel(diagram, plan, sim, () => false);
    let step = steps.next();
    while (!step.done) step = steps.next();
    const says = verdictOf(plan, step.value!);
    const plain = says === "unclear" ? undefined : plainly(diagram, sim, plan.judged);
    const wrong = plain?.wrong[says as Claim];
    return { says, checked: !!plain, wrong: wrong && `${says}, but ${wrong}` };
  });
}

/** Each got a wrong answer once; the last one in its second run. */
const FOUND = [37, 127, 161, 208, 256, 273, 337, 341, 471, 20665];
/** The same with six times the traffic. */
const FOUND_BUSY = [10225];
/** And these with eight times the traffic, and several messages a dot. */
const FOUND_COARSE = [24, 52, 83, 108, 111];
/** At that traffic these get an answer from both runs, and the plain judge can follow them. */
const FOLLOWED = [13, 17, 22, 27, 29, 45, 63, 70, 100, 103, 125];

it("never says the opposite of a plain count", { timeout: propertyTimeout(60_000) }, () => {
  const said = { holds: 0, fails: 0, unclear: 0 };
  const wrong: string[] = [];
  let checked = 0;
  const numbers = (count: number) => Array.from({ length: propertyRuns(count) }, (_, i) => 1001 + i);
  const diagrams = [
    ...[...FOUND, ...numbers(120)].map((seed) => [seed, 1]),
    ...[...FOUND_BUSY, ...numbers(25)].map((seed) => [seed, 6]),
  ];
  for (const [seed, busy] of diagrams) {
    const runs = judge(seed, busy, seed === 20665 ? [1, 1] : [1]) ?? [];
    said[runs[0]?.says ?? "unclear"]++;
    if (runs[0]?.checked) checked++;
    for (const run of runs) if (run.wrong) wrong.push(`randomTraffic(${seed}, ${busy}): ${run.wrong}`);
  }
  expect(wrong).toEqual([]);
  // It has to say something, too, and the plain one has to have followed it: it can't where too much is sent at once.
  expect(checked / (said.holds + said.fails)).toBeGreaterThan(0.8);
  expect(said.holds).toBeGreaterThan(20);
  expect(said.fails).toBeGreaterThan(20);
  expect(said.unclear / diagrams.length).toBeLessThan(0.4);
});

it("nor where a dot is several messages, when both runs agree", { timeout: propertyTimeout(60_000) }, () => {
  const wrong: string[] = [];
  let checked = 0;
  for (const seed of [...FOUND_COARSE, ...FOLLOWED, ...Array.from({ length: propertyRuns(3) }, (_, i) => 1001 + i)]) {
    const runs = judge(seed, 8, [6, 2]);
    if (runs?.every((r) => r.checked)) checked++;
    if (runs?.every((r) => r.wrong)) wrong.push(`randomTraffic(${seed}, 8): ${runs[0].wrong}`);
  }
  expect(wrong).toEqual([]);
  expect(checked).toBeGreaterThan(8);
});

it("plays random diagrams that the app would open", () => {
  for (let seed = 1; seed <= 100; seed++) expect(validateDiagram(randomTraffic(seed).diagram).ok, `${seed}`).toBe(true);
});

it("says nothing in words that its runs don't say", () => {
  const good: Reading = { signs: [], missed: [], scale: 1, playedMs: 60_000 };
  const kinds: Reading[] = [
    good,
    { ...good, missed: [{ label: "Enough", atMs: 1, more: true }] },
    { ...good, missed: [{ label: "Quick", atMs: 1 }] },
    { ...good, unsure: { why: "rising", node: "api" } },
    { ...good, unsure: { why: "few", node: "api" } },
  ];
  const plan: TryPlan = {
    base: { id: "s", title: "S", traffic: [] },
    own: false,
    ...levelsFor(1),
    peak: 1,
    judged: ["quick"],
    exact: [],
    fromMs: 0,
  };
  const seen = { all: 0, none: 0, some: 0 };
  for (let seed = 1; seed <= propertyRuns(2000); seed++) {
    const next = random(seed);
    // What the search would play, of a system that mostly holds or mostly doesn't, each level by its own luck.
    const mostly = next() < 0.7 ? kinds[0] : kinds[2];
    const clear = next() ** 0.3;
    const played = new Map<number, Level>();
    for (let to; (to = nextRun(plan, played));) {
      const found = next() < clear ? mostly : kinds[Math.floor(next() * kinds.length)];
      const runs = played.get(to.level) ?? [undefined, undefined];
      played.set(
        to.level,
        runs.map((r, i) => (i === to.run ? found : r)),
      );
    }
    const view = { status: "done" as const, plan, played };
    const { headline } = tryWords(
      view,
      (id) => id,
      () => false,
      undefined,
    );
    const levels = [...played];
    const says = levels.map(([, runs]) => runs.flatMap((r) => (r ? [verdictOf(plan, r)] : [])));
    const { holds, fails } = answerOf(plan, played);
    const [all, none] = [headline.includes("holds at all"), headline.includes("at any traffic")];
    seen[all ? "all" : none ? "none" : "some"]++;
    if (all) expect(new Set(says.flat()), `${seed}`).toEqual(new Set(["holds"]));
    if (none) expect(new Set(says.flat()), `${seed}`).toEqual(new Set(["fails"]));
    if (aboutWords(view, "S").join(" ").includes("other luck"))
      for (const i of [holds, fails]) if (i !== undefined) expect(played.get(i)![1], `${seed}`).toBeDefined();
  }
  expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(100);
});
