import { t } from "../../i18n";
import { formatList } from "../../i18n/list";
import { formatNumber } from "../../i18n/number";
import { isolate } from "../bidi";
import {
  answerOf,
  numbersOf,
  playedTwice,
  shownRun,
  TRY_LIMITS,
  verdictOf,
  type Next,
  type Reading,
  type Sign,
  type Unsure,
  multiplierText,
} from "./plan";
import type { NoAnswer, TryView } from "./tryRuns";

// What Try it in the simulation measured, in words. Only settings that were played are ever named.

type Done = Extract<TryView, { status: "done" }>;
/** What a component is called, with the collapsed boundary it's in. */
export type NameOf = (id: string) => string;

/** What is shorter than a tenth of one isn't rounded to it: the engine's steps are 10 ms. */
const seconds = (ms: number) => isolate(formatNumber(ms / 1000, { maximumFractionDigits: ms < 100 ? 2 : 1 }));
/** Never rounded up to all of it, and small ones with a decimal. */
const percent = (share = 0) =>
  isolate(
    formatNumber(share < 1 ? Math.min(share, 0.999) : 1, {
      style: "percent",
      maximumFractionDigits: share < 0.1 || share > 0.99 ? 1 : 0,
    }),
  );
const levelOf = (view: Done, i: number) => isolate(multiplierText(view.plan.levels[i]));

const firstAlone = (name: string, { atMs, afterMs }: Sign) =>
  afterMs !== undefined
    ? t("tryTraffic.firstAfter", { name, seconds: seconds(afterMs) })
    : atMs
      ? t("tryTraffic.first", { name, seconds: seconds(atMs) })
      : t("tryTraffic.firstAtOnce", { name });
const firstTogether = (names: string, { atMs, afterMs }: Sign) =>
  afterMs !== undefined
    ? t("tryTraffic.firstTogetherAfter", { names, seconds: seconds(afterMs) })
    : t("tryTraffic.firstTogether", { names, seconds: seconds(atMs) });

/** How one component gave way. */
function how({ what, count, share, because, failed }: Sign, name: NameOf): string {
  const others = because?.length ? formatList(because.map((id) => isolate(name(id)))) : undefined;
  switch (what) {
    case "waiting":
      return t("tryTraffic.waiting", { count });
    case "refused":
      return t("tryTraffic.refused", { percent: percent(share) });
    case "lost":
      if (failed && others) return t("tryTraffic.failed", { percent: percent(share), names: others });
      return others
        ? t("tryTraffic.lostFor", { percent: percent(share), names: others })
        : t("tryTraffic.lost", { percent: percent(share) });
    case "dead":
      return share === undefined
        ? t("tryTraffic.deadCount", { count })
        : t("tryTraffic.dead", { percent: percent(share) });
  }
}

/** Why something waits there: who reads the queue, or who it waits for itself. */
function waitsFor({ what, because }: Sign, isQueue: (id: string) => boolean, node: string, name: NameOf): string[] {
  if (what !== "waiting" || !because?.length) return [];
  const names = formatList(because.map((id) => isolate(name(id))));
  return [isQueue(node) ? t("tryTraffic.readers", { names }) : t("tryTraffic.waitsFor", { names })];
}

export interface TryWords {
  headline: string;
  /** What gave way and how that was seen. */
  lines: string[];
  /** What the answer doesn't say. */
  notes: string[];
}

/** Why a run couldn't tell. */
function doubt(unsure: Unsure, traffic: string, name: NameOf): string {
  switch (unsure.why) {
    case "tooBig":
      return t("tryTraffic.unsure.tooBig", { traffic });
    case "few":
      return t("tryTraffic.unsure.few", { traffic, name: isolate(name(unsure.node)) });
    case "coarse":
      return t("tryTraffic.unsure.coarse", { traffic, name: isolate(name(unsure.node)) });
    case "none":
      return t("tryTraffic.unsure.none", { traffic });
    case "pending":
      return t("tryTraffic.unsure.pending", { label: isolate(unsure.label) });
    case "unmeasured":
      return t("tryTraffic.unsure.unmeasured", { traffic, label: isolate(unsure.label) });
    case "close":
      return t("tryTraffic.unsure.close", { traffic, label: isolate(unsure.label) });
    case "lost":
    case "anyway": {
      const { node, of, deliveries: count } = unsure;
      const where = { traffic, name: isolate(name(node)) };
      const anyway = unsure.why === "anyway";
      if (of)
        return anyway
          ? t("tryTraffic.unsure.anyway", { ...where, ...of })
          : unsure.few
            ? t("tryTraffic.unsure.lostFew", { ...where, ...of })
            : t("tryTraffic.unsure.lost", { ...where, ...of });
      if (count !== undefined)
        return anyway
          ? t("tryTraffic.unsure.gaveUpAnyway", { ...where, count })
          : t("tryTraffic.unsure.gaveUp", { ...where, count });
      return anyway ? t("tryTraffic.unsure.attemptsAnyway", where) : t("tryTraffic.unsure.attempts", where);
    }
    case "lucky":
      return t("tryTraffic.unsure.lucky", { traffic, name: isolate(name(unsure.node)) });
    case "fallback":
      return t("tryTraffic.unsure.fallback", { traffic, name: isolate(name(unsure.node)) });
    case "rising":
      return t("tryTraffic.unsure.rising", { traffic });
    case "outage":
      return t("tryTraffic.unsure.outage");
    case "scaling":
      return t("tryTraffic.unsure.scaling", { traffic });
  }
}

/**
 * The run Play opens, which is the one the numbers are from: of the level that didn't hold, else of the lowest that
 * can't be told, else of the highest that held.
 */
export function shown({ plan, played }: Done): Next | undefined {
  const { holds, fails, unsure, mixed } = answerOf(plan, played);
  for (const level of [fails, unsure, mixed[0], holds]) {
    if (level === undefined) continue;
    const runs = played.get(level);
    const doubtful = runs?.findIndex((r) => r?.unsure && r.playedMs) ?? -1;
    const run = doubtful < 0 ? shownRun(runs) : doubtful;
    if (runs?.[run]?.playedMs) return { level, run };
  }
  return undefined;
}

const EARLY: Partial<Record<NonNullable<Done["early"]>, () => string>> = {
  time: () => t("tryTraffic.early.time"),
  stop: () => t("tryTraffic.early.stop"),
  failed: () => t("tryTraffic.early.failed"),
};

/** What is known, in a headline and a few lines. */
export function tryWords(
  view: Done,
  name: NameOf,
  isQueue: (id: string) => boolean,
  calculated: number | null | undefined,
): TryWords {
  const { plan, played, early } = view;
  const { holds, fails, mixed, unsure, sure } = answerOf(plan, played);
  const traffic = (i: number) => levelOf(view, i);
  const levels = [...played.keys()].sort((a, b) => a - b);
  const at = { holds: holds === undefined ? "" : traffic(holds), fails: fails === undefined ? "" : traffic(fails) };
  /** A lower one that was played didn't hold, or can't be told. */
  const lower = levels.some((i) => i < (holds ?? 0) && played.get(i)!.some((r) => r && verdictOf(plan, r) !== "holds"));
  /** Not one level held or can't be told. */
  const never = levels.every((i) => played.get(i)!.every((r) => !r || verdictOf(plan, r) === "fails"));
  const headline =
    holds !== undefined && fails !== undefined
      ? sure
        ? t("tryTraffic.holdsNot", at)
        : t("tryTraffic.soFar.holdsNot", at)
      : holds !== undefined
        ? !sure
          ? t("tryTraffic.soFar.holds", at)
          : mixed.length || unsure !== undefined
            ? t("tryTraffic.holdsSoFar", at)
            : lower
              ? t("tryTraffic.holds", at)
              : t("tryTraffic.holdsAll", at)
        : fails !== undefined
          ? !sure
            ? t("tryTraffic.soFar.fails", at)
            : never && levels.length > 1
              ? t("tryTraffic.failsAll", { lowest: traffic(levels[0]), highest: traffic(levels.at(-1)!) })
              : t("tryTraffic.fails", at)
          : t("tryTraffic.unclear");

  const lines: string[] = [];
  const broken = fails === undefined ? undefined : numbersOf(played.get(fails));
  if (broken) {
    lines.push(...gaveWay(broken));
    // Which one is first can depend on luck too.
    const [first] = played.get(fails!)!;
    const other = first !== broken ? first?.signs[0]?.node : undefined;
    if (other && broken.signs[0] && ![broken.signs[0].node, ...(broken.signs[0].beside ?? [])].includes(other))
      lines.push(t("tryTraffic.otherRun", { name: isolate(name(other)) }));
  }
  function gaveWay({ signs, missed }: Reading): string[] {
    const [first] = signs;
    const words = (s: Sign) => [how(s, name), ...waitsFor(s, isQueue, s.node, name)].join(" ");
    const together = first?.beside && [first, ...first.beside.map((id) => signs.find((s) => s.node === id)!)];
    return [
      ...missed.slice(0, 3).map(({ label }) => t("tryTraffic.missed", { label: isolate(label) })),
      ...(together
        ? [
            firstTogether(formatList(together.map((s) => isolate(name(s.node)))), first),
            ...together.map((s) => t("tryTraffic.each", { name: isolate(name(s.node)), how: words(s) })),
          ]
        : first
          ? [firstAlone(isolate(name(first.node)), first), words(first)]
          : missed.length
            ? [
                missed[0].node
                  ? t("tryTraffic.noSignAt", { name: isolate(name(missed[0].node)) })
                  : t("tryTraffic.noSign"),
              ]
            : []),
    ];
  }

  // Met expectations don't mean that nothing went wrong: say so at the highest traffic that passes for holding.
  const fine = holds === undefined ? undefined : numbersOf(played.get(holds));
  if (plan.judged.length && fine?.signs.length)
    lines.push(
      t("tryTraffic.allTheSame", {
        traffic: traffic(holds!),
        name: isolate(name(fine.signs[0].node)),
        how: how(fine.signs[0], name),
      }),
    );
  const unclear = (played.get(unsure ?? -1) ?? []).find((r) => r?.unsure);
  const doubts = unclear && doubt(unclear.unsure!, traffic(unsure!), name);
  // Between a level that held and one that didn't it's a detail. Otherwise it's part of the answer.
  const between = holds !== undefined && fails !== undefined;
  if (doubts && !between) {
    lines.push(doubts);
    const wrong = gaveWay(unclear);
    if (wrong.length && unclear.unsure!.why !== "scaling") lines.push(t("tryTraffic.seen"));
    lines.push(...wrong);
  }
  const notes: string[] = [];
  if (doubts && between) notes.push(doubts);
  if (mixed.length) notes.push(t("tryTraffic.mixed", { levels: formatList(mixed.map(traffic)) }));
  else if (!doubts && between) notes.push(t("tryTraffic.between", { holds: traffic(holds), fails: traffic(fails) }));
  if (lower) notes.push(t("tryTraffic.lower"));
  if (!sure && early) notes.push(EARLY[early]?.() ?? "");
  if (!sure) notes.push(t("tryTraffic.once"));
  const [first] = broken?.signs ?? [];
  if (first?.brief) notes.push(t("tryTraffic.brief", { name: isolate(name(first.node)) }));
  const lasted = [...played.values()].flat().flatMap((r) => (r?.playedMs ? [r.playedMs] : []));
  const [from, to] = [Math.min(...lasted), Math.max(...lasted)];
  if (lasted.length)
    notes.push(
      from === to
        ? t("tryTraffic.lasted", { seconds: seconds(to) })
        : t("tryTraffic.lastedRange", { from: seconds(from), to: seconds(to) }),
    );
  const limit = fails === undefined ? undefined : plan.levels[fails];
  // "No overload" and "holds" agree, and so does a limit above what was played.
  if (calculated === null ? limit !== undefined : calculated !== undefined && calculated !== limit)
    if (limit !== undefined || calculated! <= plan.levels[holds ?? 0])
      notes.push(
        calculated === null
          ? t("tryTraffic.calculatedNone")
          : t("tryTraffic.calculated", { traffic: isolate(multiplierText(calculated!)) }),
      );
  return { headline, lines, notes: notes.filter(Boolean) };
}

/** Every setting that was played, lowest first, and what its runs did. */
export const levelWords = ({ plan, played }: Done) =>
  [...played]
    .sort(([a], [b]) => a - b)
    .map(([i, level]) => {
      const runs = level.filter((r): r is Reading => !!r).map((r) => verdictOf(plan, r));
      const traffic = isolate(multiplierText(plan.levels[i]));
      if (runs.includes("unclear")) return t("tryTraffic.level.unclear", { traffic });
      if (runs.some((v) => v !== runs[0])) return t("tryTraffic.level.mixed", { traffic });
      const held = runs[0] === "holds";
      if (playedTwice(level))
        return held ? t("tryTraffic.level.heldTwice", { traffic }) : t("tryTraffic.level.failedTwice", { traffic });
      return held ? t("tryTraffic.level.held", { traffic }) : t("tryTraffic.level.failed", { traffic });
    });

/** How it was measured: what was played, what counted, and what the runs take for granted. */
export function aboutWords({ plan, played }: Done, title: string | null): string[] {
  const { holds, fails, sure } = answerOf(plan, played);
  const readings = [...played.values()].flat().filter((r): r is Reading => !!r);
  const biggest = Math.max(...readings.map((r) => r.scale));
  // The setting in use is always played. One that was too big sent nothing that counts.
  const { busiest } = numbersOf(played.get(plan.start)) ?? {};
  return [
    title === null ? t("tryTraffic.about.own") : t("tryTraffic.about.saved", { simulation: isolate(title) }),
    ...(busiest
      ? [t("tryTraffic.about.busiest", { traffic: isolate(multiplierText(plan.levels[plan.start])), count: busiest })]
      : []),
    ...(plan.own
      ? [
          plan.fromMs > TRY_LIMITS.warmMs
            ? t("tryTraffic.about.warmScaling", { seconds: seconds(plan.fromMs) })
            : t("tryTraffic.about.warm", { seconds: seconds(plan.fromMs) }),
        ]
      : []),
    plan.judged.length
      ? t("tryTraffic.about.expectations", { count: plan.judged.length })
      : t("tryTraffic.about.losses"),
    ...(plan.exact.length
      ? [t("tryTraffic.about.exact", { labels: formatList(plan.exact.map((label) => `“${isolate(label)}”`)) })]
      : []),
    ...(sure && (holds ?? fails) !== undefined ? [t("tryTraffic.about.luck")] : []),
    t("tryTraffic.about.between"),
    ...(biggest > 1 ? [t("tryTraffic.about.dots", { count: Math.ceil(biggest) })] : []),
    t("tryTraffic.about.fresh"),
  ];
}

export const noAnswer = (reason: NoAnswer): string =>
  reason === "traffic"
    ? t("tryTraffic.none.traffic")
    : reason === "time"
      ? t("tryTraffic.none.time")
      : reason === "unsupported"
        ? t("tryTraffic.none.unsupported")
        : t("tryTraffic.none.failed");
