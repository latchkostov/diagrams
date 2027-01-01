import { expect, it } from "vitest";
import { validateDiagram } from "../../interop/native";
import { propertyRuns, propertyTimeout } from "../../test/fastCheck";
import { plainly, type Claim, type PlainReading } from "../../test/plainTraffic";
import { random } from "../../test/randomSystems";
import { randomTraffic } from "../../test/randomTraffic";
import { answerOf, levelsFor, nextRun, verdictOf, type Level, type Reading, type TryPlan } from "./plan";
import { planTry, playLevel, simulationAt } from "./play";
import { aboutWords, tryWords } from "./words";

// The judge of Try it in the simulation against a plain one (src/test/plainTraffic.ts), over random diagrams. It may say
// that it can't tell, but never the opposite of what plainly happened, in any single run, and it may not say that it
// can't tell too often. The diagrams are numbered, so a failure can be played again: the same ones every time, and more of
// them in Nightly (FC_RUN_MULTIPLIER).

interface Judged {
  name: string;
  says: ReturnType<typeof verdictOf>;
  outage: boolean;
  /** Undefined: it couldn't follow each message, because too much is sent at once. */
  plain?: PlainReading;
}

/** One run of a random diagram; `scale`: real messages per dot. The plain judge always has one. */
function judge(seed: number, busy: number, scale: number, run = 0): Judged[] {
  const { diagram, simulation } = randomTraffic(seed, busy);
  const plan = planTry(diagram, simulation, false);
  if (!plan) return [];
  const sim = { ...simulationAt(diagram, plan, plan.start, run), scale };
  const steps = playLevel(diagram, plan, sim, () => false);
  let step = steps.next();
  while (!step.done) step = steps.next();
  const outage = !plan.judged.length && !!simulation.timeline?.some((s) => s.action.do === "status");
  const name = `randomTraffic(${seed}, ${busy}) at ${scale}, run ${run}`;
  return [{ name, says: verdictOf(plan, step.value!), outage, plain: plainly(diagram, sim) }];
}

const wrongOf = (all: readonly Judged[]) =>
  all.flatMap(({ name, says, plain }) => {
    const why = says === "unclear" ? undefined : plain?.wrong[says satisfies Claim];
    return why ? [`${name}: ${says}, but ${why}`] : [];
  });
const share = (all: readonly Judged[], is: (j: Judged) => unknown) => all.filter(is).length / all.length;
const unclear = ({ says }: Judged) => says === "unclear";
/** What the plain judge has no doubt about, and the other couldn't tell. */
const overlooked = (j: Judged) => unclear(j) && j.plain?.sure;
/** For the report: how often there's no answer. */
const shares = (all: readonly Judged[]) =>
  `${all.length} runs: couldn't tell ${(100 * share(all, unclear)).toFixed(1)}%, and in ${(100 * share(all, overlooked)).toFixed(1)}% the plain judge could`;

/** Each got a wrong answer once; 20665 in its second run. */
const FOUND = [37, 121, 127, 161, 208, 256, 273, 337, 341, 471, 656, 882, 1854, 2358, 2490, 3303, 3353, 20665];
/** The same with six times the traffic. */
const FOUND_BUSY = [54, 10225];
/** And these with eight times the traffic, and several messages a dot. */
const FOUND_COARSE = [24, 52, 83, 108, 111];
/** At that traffic these get an answer, and the plain judge can follow them. */
const FOLLOWED = [13, 17, 22, 27, 29, 45, 63, 70, 100, 103, 125];

const numbers = (count: number) => Array.from({ length: propertyRuns(count) }, (_, i) => 1001 + i);

it("never says the opposite of a plain count", { timeout: propertyTimeout(60_000) }, async ({ annotate }) => {
  const all = [
    ...[...FOUND, ...numbers(160)].flatMap((seed) => judge(seed, 1, 1)),
    ...judge(20665, 1, 1, 1),
    ...[...FOUND_BUSY, ...numbers(20)].flatMap((seed) => judge(seed, 6, 1)),
  ];
  await annotate(shares(all));
  expect(wrongOf(all)).toEqual([]);
  // It has to say something, too, and the plain one has to have followed it. An outage's own damage can't be told apart.
  expect(share(all, (j) => j.plain)).toBeGreaterThan(0.85);
  for (const says of ["holds", "fails"]) expect(share(all, (j) => j.says === says)).toBeGreaterThan(0.25);
  const usual = all.filter((j) => !j.outage);
  expect(share(usual, unclear), shares(usual)).toBeLessThan(0.2);
  expect(share(all, overlooked), shares(all)).toBeLessThan(0.05);
});

it("nor where a dot is several messages", { timeout: propertyTimeout(60_000) }, async ({ annotate }) => {
  const seeds = [...FOUND_COARSE, ...FOLLOWED, ...numbers(3)];
  const all = seeds.flatMap((seed) => [...judge(seed, 8, 6), ...judge(seed, 8, 2, 1)]);
  await annotate(shares(all));
  expect(wrongOf(all)).toEqual([]);
  expect(all.filter((j) => j.plain && !unclear(j)).length).toBeGreaterThan(20);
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
    { ...good, unsure: { why: "rising" } },
    { ...good, unsure: { why: "few", node: "api" } },
  ];
  const plan: TryPlan = {
    base: { id: "s", title: "S", traffic: [] },
    own: false,
    ...levelsFor(1),
    peak: 1,
    judged: [0],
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
