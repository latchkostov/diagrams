import { plainly, type Claim, type PlainReading } from "./plainTraffic";
import { randomTraffic } from "./randomTraffic";
import { verdictOf, type Reading } from "../live/tryTraffic/plan";
import { planTry, playLevel, simulationAt } from "../live/tryTraffic/play";

// The judge of Try it in the simulation against a plain one (src/test/plainTraffic.ts), over random diagrams. It may say
// that it can't tell, but never the opposite of what plainly happened, in any single run, and it may not say that it
// can't tell too often. The diagrams are numbered, so a failure can be played again. What once went wrong is played with
// every change (judge.property.test.ts), and many more in the slow tests (judge.property.heavy.test.ts).

export interface Judged {
  name: string;
  reading: Reading;
  says: ReturnType<typeof verdictOf>;
  outage: boolean;
  /** Undefined: it couldn't follow each message, because too much is sent at once. */
  plain?: PlainReading;
}

/** One run of a random diagram; `scale`: real messages per dot. The plain judge always has one. */
export function judge(seed: number, busy: number, scale: number, run = 0): Judged[] {
  const { diagram, simulation } = randomTraffic(seed, busy);
  const plan = planTry(diagram, simulation, false);
  if (!plan) return [];
  const sim = { ...simulationAt(diagram, plan, plan.start, run), scale };
  const steps = playLevel(diagram, plan, sim, () => false);
  let step = steps.next();
  while (!step.done) step = steps.next();
  const outage = !plan.judged.length && !!simulation.timeline?.some((s) => s.action.do === "status");
  const name = `randomTraffic(${seed}, ${busy}) at ${scale}, run ${run}`;
  const says = verdictOf(plan, step.value!);
  return [{ name, reading: step.value!, says, outage, plain: plainly(diagram, sim, says) }];
}

export const wrongOf = (all: readonly Judged[]) =>
  all.flatMap(({ name, says, plain }) => {
    const why = says === "unclear" ? undefined : plain?.wrong[says satisfies Claim];
    return why ? [`${name}: ${says}, but ${why}`] : [];
  });
/** What can't be: more lost than there was, by this judge's own count or by the plain one's. */
export const miscountedOf = (all: readonly Judged[]) =>
  all.flatMap(({ name, reading: { signs, unsure, scale }, plain }) => {
    const wrong = signs.flatMap((s) => (s.share! > 1 + 1e-9 ? [`${s.node} ${s.what} ${s.share}`] : []));
    if (unsure && "of" in unsure && unsure.of) {
      const { count, total } = unsure.of;
      const sent = scale === 1 ? plain?.lost?.[unsure.node]?.all : undefined;
      if (count > total || total !== (sent ?? total)) wrong.push(`${unsure.node} ${count} of ${total}, sent ${sent}`);
    }
    return wrong.map((w) => `${name}: ${w}`);
  });
export const share = (all: readonly Judged[], is: (j: Judged) => unknown) => all.filter(is).length / all.length;
export const unclear = ({ says }: Judged) => says === "unclear";
/** What the plain judge has no doubt about, and the other couldn't tell. */
export const overlooked = (j: Judged) => unclear(j) && j.plain?.sure;
/** For the report: how often there's no answer. */
export const shares = (all: readonly Judged[]) =>
  `${all.length} runs: couldn't tell ${(100 * share(all, unclear)).toFixed(1)}%, and in ${(100 * share(all, overlooked)).toFixed(1)}% the plain judge could`;
