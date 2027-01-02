import type { Replay } from "../checks/outageReplay";
import { NEARLY_ALL, OUTAGE_MS, SMALL_SHARE, shownShare, targetOf, watchedMs } from "../checks/outagePlan";
import {
  fallbackNames,
  outageHead,
  outageNames,
  outageShareShort,
  percent,
  seconds,
  someNames,
} from "../checks/outageWords";
import { getLocale, t } from "../i18n";
import { formatDate, formatNumber } from "../i18n/format";
import { formatList } from "../i18n/list";
import { isRtl } from "../i18n/load";
import { isolate } from "../live/bidi";
import type { DiagramFile } from "../model/types";
import { cleanReport, cleanText } from "./clean";
import type { Block, DrillSectionId, Inline, List, ReportDocument } from "./document";
import { joined, joinedSentences, labelled, madeWith, note, p, playedTraffic, words } from "./parts";
import { everyName } from "./sheetNames";

// The drill sheet (docs/research/drill-sheet.md): one outage of What breaks first? as a page to run a drill with. What is
// on it was measured in the simulation, and says so, or is the same for every drill, or is an empty line. It says what the
// simulation had and never what the real system will do, and it never names a command, a person or a place.

export interface DrillSource extends Replay {
  /** As it was when the outage was played. */
  diagram: DiagramFile;
  /** The boundary to name with it (src/checks/outageWords.ts, outageBoundary). */
  within?: string;
  /** The saved simulation whose traffic it was, or null for the diagram's own rates. */
  traffic: string | null;
  /** The diagram has changed since. */
  changed: boolean;
  now: Date;
  build: string;
}

/** Queues, and moments of trouble, that have a row of their own in the order of time. The table after it has them all. */
const MOST_ROWS = 4;
/** Names in a stop condition, before it points at the list instead. */
const FEW_NAMES = 4;

const blank = (): Inline => ({ blank: t("drillSheet.blank") });
const fillIn = (label: string) => labelled(label, blank());
const count = (n: number) => isolate(formatNumber(n));
const ms = (n: number) => isolate(formatNumber(n, { maximumFractionDigits: 0 }));
const list = (items: Inline[][], more: Omit<List, "items"> = {}): Block => ({
  kind: "list",
  items: items.map((text) => ({ text })),
  ...more,
});

/** What the outage is called: on the sheet, and in its file's name. */
export function drillName(diagram: DiagramFile, { outcome, within }: Pick<DrillSource, "outcome" | "within">): string {
  const { id, kind } = targetOf(outcome);
  return outageHead(outageNames(diagram)(id, kind), within === undefined ? undefined : cleanText(within));
}

/** A table whose last column is there to write in. */
const toFill = (label: string, first: string, rows: Inline[][][]): Block => ({
  kind: "table",
  label,
  columns: [{ title: first }, { title: t("drillSheet.inSimulation") }, { title: t("drillSheet.inDrill") }],
  rows: rows.map((row) => [...row, []]),
});

/** Trouble starts in the outage or after it, and is over when everything is back to normal. */
export function inOrder({ outcome: { recoveredMs }, moments: { noticed, lastMs } }: DrillSource): boolean {
  const first = Math.min(...noticed.map((n) => n.fromMs));
  if (!noticed.length) return lastMs === undefined;
  return (
    lastMs !== undefined &&
    first >= 0 &&
    noticed.every((n) => n.fromMs <= lastMs) &&
    (typeof recoveredMs !== "number" || lastMs <= OUTAGE_MS + recoveredMs)
  );
}

export function buildDrillSheet(s: DrillSource): ReportDocument {
  const { diagram: d, outcome: o, plan, moments } = s;
  // That holds by how they're worked out. If it ever doesn't, no time is better than a wrong one.
  const isOrdered = inOrder(s);
  const recoveredMs = isOrdered ? o.recoveredMs : "unknown";
  const { usual } = moments;
  /** Attempts only where no message was lost, in the outage or anyway: never one beside the other. */
  const onlyTries = !o.lost && !usual.lost && !!(o.attempts || usual.attempts);
  const called = outageNames(d);
  const component = (id: string) => called(id);
  const isCut = !!o.connection;
  const full = drillName(d, s);
  const own = isolate(full);
  /** Some of them, where the rest is said elsewhere, */
  const names = (ids: readonly string[]) => formatList(someNames(ids, component));
  /** and all, each told from the others, where somebody has to go by it. */
  const every = everyName(d);
  const all = (ids: readonly string[]) => formatList(every(ids));
  /** What keeps going in a boundary: then its name alone says too much. */
  const keeps = o.boundary?.keeps.length ? all(o.boundary.keeps) : undefined;
  const title = {
    before: t("drillSheet.before"),
    steps: t("drillSheet.steps"),
    expected: t("drillSheet.expected"),
    watch: t("drillSheet.watch"),
    stop: t("drillSheet.stop"),
    happened: t("drillSheet.happened"),
    basis: t("report.limits"),
  } satisfies Record<DrillSectionId, string>;
  const noticed = moments.noticed.map(({ node }) => node);
  const section = (id: DrillSectionId, ...blocks: (Block | false)[]) => ({
    id,
    title: title[id],
    blocks: blocks.filter((b) => b !== false),
  });

  const target = (): Block =>
    p(
      ...labelled(
        { bold: [t("drillSheet.target")] },
        joinedSentences(
          isCut
            ? t("drillSheet.targetConnection", { name: own })
            : o.boundary
              ? keeps
                ? t("drillSheet.targetPart", { name: own, names: all(o.boundary.down) })
                : t("drillSheet.targetBoundary", { name: own, names: all(o.boundary.down) })
              : t("drillSheet.targetComponent", { name: own }),
          keeps && t("drillSheet.keeps", { names: keeps }),
        ),
      ),
    );

  const before = (): Block =>
    list(
      [
        t("drillSheet.where"),
        t("drillSheet.when"),
        t("drillSheet.who"),
        t("drillSheet.stopper"),
        t("drillSheet.tell"),
        t("drillSheet.how"),
        t("drillSheet.back"),
      ].map(fillIn),
      { tasks: true },
    );

  const timed = (step: string): Inline[] => [step, " ", ...fillIn(t("drillSheet.doneAt"))];
  const steps = (): Block =>
    list(
      [
        [t("drillSheet.stepPlace")],
        [t("drillSheet.stepNormal", { section: title.watch })],
        timed(
          isCut
            ? t("drillSheet.stepCut", { name: own })
            : keeps
              ? t("drillSheet.stepDownPart", { name: own, title: t("drillSheet.target") })
              : t("drillSheet.stepDown", { name: own }),
        ),
        [t("drillSheet.stepCompare")],
        timed(t("drillSheet.stepBack", { section: title.stop })),
        timed(t("drillSheet.stepEnd")),
      ],
      { ordered: true },
    );

  const expected = (): Block[] => {
    const together = new Map<number, string[]>();
    for (const { node, fromMs } of isOrdered ? moments.noticed : [])
      together.set(fromMs, [...(together.get(fromMs) ?? []), node]);
    const firsts = [...together];
    const each = firsts.length > MOST_ROWS ? firsts.slice(0, MOST_ROWS - 1) : firsts;
    const later = firsts.slice(each.length);
    const end = OUTAGE_MS + watchedMs(plan);
    const at = [
      {
        ms: 0,
        text: isCut
          ? t("drillSheet.atCut", { name: own })
          : keeps
            ? t("drillSheet.atDownPart", { name: own, names: keeps })
            : t("drillSheet.atDown", { name: own }),
      },
      ...each.map(([ms, nodes]) => ({ ms, text: t("drillSheet.atNoticed", { names: names(nodes) }) })),
      ...later.slice(0, 1).map(([ms]) => ({
        ms,
        text: t("drillSheet.atNoticedLater", { names: names(later.flatMap(([, nodes]) => nodes)) }),
      })),
      ...moments.queues.slice(0, MOST_ROWS).map((q) => ({
        ms: q.mostMs,
        text: t("drillSheet.atMost", { name: isolate(component(q.node)), count: q.most }),
      })),
      { ms: OUTAGE_MS, text: recoveredMs === 0 ? t("drillSheet.atBackNormal") : t("drillSheet.atBack") },
      ...(typeof recoveredMs !== "number"
        ? [{ ms: end, text: recoveredMs === null ? t("drillSheet.atEnd") : t("drillSheet.atEndUnknown") }]
        : recoveredMs
          ? [{ ms: OUTAGE_MS + recoveredMs, text: t("drillSheet.atNormal") }]
          : []),
    ].sort((a, b) => a.ms - b.ms);
    return [
      p(t("drillSheet.longer", { seconds: seconds(OUTAGE_MS) })),
      toFill(
        title.expected,
        t("drillSheet.fromStart"),
        at.map(({ ms, text }) => [[t("latency.seconds", { value: seconds(ms) })], [text]]),
      ),
    ];
  };

  const watch = (): (Block | false)[] => {
    /** Every number is on top of what goes wrong anyway: where anything does, it says so. */
    const more = (n: number, usually: number) =>
      !usually
        ? count(n)
        : n > 0
          ? t("drillSheet.moreThanUsual", { count: count(n), usual: count(usually) })
          : t("drillSheet.noMoreThanUsual", { usual: count(usually) });
    /** More calls answered from a fallback, but no more requests: nothing to see. */
    const stoodIn = o.fallback.filter((f) => f.requests);
    const clean = !usual.lost && !usual.attempts && !usual.deadLettered && !usual.refused;
    const rows: [label: string, value: string | false][] = [
      // Without one, the lost messages below are what there is to go by.
      [
        t("whatBreaks.shareTitle"),
        o.missing !== null &&
          (clean ? outageShareShort(o) : t("drillSheet.shareOfNormal", { share: outageShareShort(o) })),
      ],
      // As in the ranking: attempts, where no message was lost in the end.
      onlyTries
        ? [t("drillSheet.attemptsFailed"), more(o.attempts ?? 0, usual.attempts ?? 0)]
        : [t("drillSheet.lost"), more(o.lost, usual.lost)],
      [t("drillSheet.deadLettered"), !!o.deadLettered && more(o.deadLettered, usual.deadLettered)],
      [t("drillSheet.refused"), !!o.refused && more(o.refused, usual.refused)],
      // Counted, where the ranking says how many of each kind are held up. Some always are, when it's back to normal.
      [
        t("drillSheet.onTheWay"),
        typeof recoveredMs !== "number" &&
          !!(moments.open.more || moments.open.usual) &&
          more(moments.open.more, moments.open.usual),
      ],
      [t("drillSheet.noticed"), noticed.length ? all(noticed) : t("drillSheet.nobody")],
      [t("drillSheet.fallback"), !!stoodIn.length && fallbackNames({ ...o, fallback: stoodIn }, component, Infinity)],
      ...moments.queues.map(({ node, most, usual, left }): [string, string] => [
        t("drillSheet.waiting", { name: isolate(component(node)) }),
        joined([
          usual
            ? t("drillSheet.waitingUpTo", { most: count(most), usual: count(usual) })
            : t("drillSheet.waitingUpToNone", { most: count(most) }),
          left && t("drillSheet.waitingLeft"),
        ]),
      ]),
      [
        t("drillSheet.answers", { name: moments.answers ? isolate(component(moments.answers.node)) : "" }),
        !!moments.answers &&
          t("drillSheet.answersTook", { before: ms(moments.answers.before), during: ms(moments.answers.during) }),
      ],
      ...o.failed.map((label): [string, string] => [
        t("drillSheet.expectation", { label: isolate(cleanText(label)) }),
        t("drillSheet.notMet"),
      ]),
    ];
    return [
      // As in the ranking: one or the other, and that the percentages are rough matters more.
      plan.baselinePilesUp ? p(t("whatBreaks.pilesUp")) : plan.baselineLoses && p(t("drillSheet.losesAnyway")),
      toFill(
        title.watch,
        title.watch,
        rows.flatMap(([label, value]) => (value === false ? [] : [[[label], [value]]])),
      ),
      !!moments.answers &&
        Math.round(moments.answers.during) < Math.round(moments.answers.before) &&
        note(t("drillSheet.answersFaster")),
      moments.scale > 1 && note(t("drillSheet.scaled", { count: moments.scale })),
    ];
  };

  const stop = (): Block[] => {
    const share = shownShare(o);
    const worse: (string | false)[] = [
      // No more than all of it can go missing, or than nearly all be told from it, and without a share there's only what was lost.
      o.missing === null
        ? !o.lost && t("drillSheet.stopAnyLost")
        : o.missing === 0
          ? t("drillSheet.stopAnyShare")
          : share < NEARLY_ALL && t("drillSheet.stopShare", { percent: percent(share || SMALL_SHARE) }),
      !noticed.length
        ? t("drillSheet.stopAnybody")
        : noticed.length > FEW_NAMES
          ? t("drillSheet.stopOthersListed", { section: title.watch, list: t("drillSheet.noticed") })
          : t("drillSheet.stopOthers", { names: all(noticed) }),
    ];
    const gone = moments.queues.find((q) => !q.left);
    return [
      p(t("drillSheet.stopNow")),
      list([...worse.flatMap((text) => (text ? [[text]] : [])), fillIn(t("drillSheet.ownLimit"))]),
      p(t("drillSheet.afterwards")),
      list([
        typeof recoveredMs !== "number"
          ? [
              recoveredMs === null
                ? t("drillSheet.noRecovery", { seconds: seconds(watchedMs(plan)) })
                : t("drillSheet.unknownRecovery"),
              " ",
              ...fillIn(t("drillSheet.agreedTime")),
            ]
          : recoveredMs
            ? [t("drillSheet.slowRecovery", { seconds: seconds(recoveredMs) })]
            : [t("drillSheet.slowRecoveryAtOnce")],
        ...(gone ? [[t("drillSheet.keepsGrowing", { name: isolate(component(gone.node)) })]] : []),
        fillIn(t("drillSheet.whomToCall")),
      ]),
      note(t("drillSheet.notSafe")),
    ];
  };

  const saved = d.simulations?.find((x) => x.id === s.traffic)?.title;
  const traffic = playedTraffic(d, plan, s.traffic === null ? undefined : (saved ?? plan.simulation.title));
  const revision = d.planning?.revision;
  const locale = getLocale();
  const date = formatDate(s.now, { day: "numeric", month: "long", year: "numeric" });
  return cleanReport({
    locale,
    rtl: isRtl(locale),
    sheet: true,
    title: isCut ? t("drillSheet.cutTitle", { name: own }) : t("drillSheet.downTitle", { name: own }),
    intro: [
      note({ name: words(d.title) || t("report.untitled") }),
      ...(d.private ? [p({ bold: [t("drillSheet.private")] })] : []),
      ...(s.changed ? [p({ bold: [t("drillSheet.stale")] })] : []),
      p({ bold: [t("drillSheet.disclaimer")] }),
      p(
        t("drillSheet.simulated", {
          date: isolate(date),
          seconds: seconds(OUTAGE_MS),
          before: seconds(plan.startMs),
          after: seconds(watchedMs(plan)),
        }),
        " ",
        ...labelled(t("report.trafficAssumed"), traffic),
      ),
      target(),
    ],
    sections: [
      section("before", before()),
      section("steps", steps()),
      section("stop", ...stop()),
      section("expected", ...expected()),
      section("watch", ...watch()),
      section(
        "happened",
        list([t("drillSheet.asExpected"), t("drillSheet.different"), t("drillSheet.toChange")].map(fillIn)),
      ),
      section(
        "basis",
        list(
          [
            t("drillSheet.aboutWords"),
            isCut ? t("drillSheet.aboutCut") : t("drillSheet.aboutDown"),
            ...(plan.cut ? [t("whatBreaks.aboutCut")] : []),
            t("report.notModelled"),
          ].map((text) => [text]),
        ),
        madeWith(
          s.build,
          [
            `${t("report.seed", { seed: String(plan.simulation.seed ?? 1) })}.`,
            revision && t("report.model", { revision: isolate(revision) }),
          ]
            .filter(Boolean)
            .join(" "),
        ),
      ),
    ],
  });
}
