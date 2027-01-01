import type { Replay } from "../checks/outageReplay";
import { OUTAGE_MS, SMALL_SHARE, shownShare, targetOf, watchedMs } from "../checks/outagePlan";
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
import { assumedTraffic, joined, joinedSentences, labelled, madeWith, note, p, words } from "./parts";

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

/** Queues, expectations and moments of trouble before the rest is left to the totals: this is one page. */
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

export function buildDrillSheet(s: DrillSource): ReportDocument {
  const { diagram: d, outcome: o, plan, moments } = s;
  const called = outageNames(d);
  const component = (id: string) => called(id);
  const isCut = !!o.connection;
  const full = drillName(d, s);
  const own = isolate(full);
  const names = (ids: readonly string[]) => formatList(someNames(ids, component));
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
              ? t("drillSheet.targetBoundary", { name: own, names: names(o.boundary.down) })
              : t("drillSheet.targetComponent", { name: own }),
          !!o.boundary?.keeps.length && t("drillSheet.keeps", { names: names(o.boundary.keeps) }),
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
        timed(isCut ? t("drillSheet.stepCut", { name: own }) : t("drillSheet.stepDown", { name: own })),
        [t("drillSheet.stepCompare")],
        timed(t("drillSheet.stepBack", { section: title.stop })),
        timed(t("drillSheet.stepEnd")),
      ],
      { ordered: true },
    );

  const expected = (): Block[] => {
    const together = new Map<number, string[]>();
    for (const { node, fromMs } of moments.noticed) together.set(fromMs, [...(together.get(fromMs) ?? []), node]);
    const end = OUTAGE_MS + watchedMs(plan);
    const at = [
      { ms: 0, text: isCut ? t("drillSheet.atCut", { name: own }) : t("drillSheet.atDown", { name: own }) },
      ...[...together]
        .slice(0, MOST_ROWS)
        .map(([ms, nodes]) => ({ ms, text: t("drillSheet.atNoticed", { names: names(nodes) }) })),
      ...moments.queues.slice(0, MOST_ROWS).map((q) => ({
        ms: q.mostMs,
        text: t("drillSheet.atMost", { name: isolate(component(q.node)), count: q.most }),
      })),
      { ms: OUTAGE_MS, text: o.recoveredMs === 0 ? t("drillSheet.atBackNormal") : t("drillSheet.atBack") },
      ...(o.recoveredMs === null
        ? [{ ms: end, text: t("drillSheet.atEnd") }]
        : o.recoveredMs
          ? [{ ms: OUTAGE_MS + o.recoveredMs, text: t("drillSheet.atNormal") }]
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
    const rows: [label: string, value: string | false][] = [
      // Without one, the lost messages below are what there is to go by.
      [t("whatBreaks.shareTitle"), o.missing !== null && outageShareShort(o)],
      [t("drillSheet.lost"), count(o.lost)],
      [t("drillSheet.deadLettered"), !!o.deadLettered && count(o.deadLettered)],
      [t("drillSheet.refused"), !!o.refused && count(o.refused)],
      // So few that it's back to normal: they are only on their way.
      [t("drillSheet.heldUp"), o.recoveredMs === null && !!o.waiting && count(o.waiting)],
      [t("drillSheet.noticed"), noticed.length ? names(noticed) : t("drillSheet.nobody")],
      [t("drillSheet.fallback"), !!o.fallback.length && fallbackNames(o, component)],
      ...moments.queues
        .slice(0, MOST_ROWS)
        .map(({ node, most, usual, clearMs }): [string, string] => [
          t("drillSheet.waiting", { name: isolate(component(node)) }),
          joined([
            usual
              ? t("drillSheet.waitingUpTo", { most: count(most), usual: count(usual) })
              : t("drillSheet.waitingUpToNone", { most: count(most) }),
            clearMs === null
              ? t("drillSheet.waitingLeft")
              : clearMs
                ? t("drillSheet.waitingGone", { seconds: seconds(clearMs) })
                : t("drillSheet.waitingGoneAtOnce"),
          ]),
        ]),
      [
        t("drillSheet.answers"),
        !!moments.answers &&
          t("drillSheet.answersTook", { before: ms(moments.answers.before), during: ms(moments.answers.during) }),
      ],
      ...o.failed
        .slice(0, MOST_ROWS)
        .map((label): [string, string] => [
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
      // More than all of it can't go missing, and without a share there's only what was lost.
      o.missing === null
        ? !o.lost && t("drillSheet.stopAnyLost")
        : o.missing === 0
          ? t("drillSheet.stopAnyShare")
          : share < 100 && t("drillSheet.stopShare", { percent: percent(share || SMALL_SHARE) }),
      !noticed.length
        ? t("drillSheet.stopAnybody")
        : noticed.length > FEW_NAMES
          ? t("drillSheet.stopOthersListed", { section: title.watch })
          : t("drillSheet.stopOthers", { names: names(noticed) }),
    ];
    const gone = moments.queues.find((q) => q.clearMs !== null);
    return [
      p(t("drillSheet.stopNow")),
      list([...worse.flatMap((text) => (text ? [[text]] : [])), fillIn(t("drillSheet.ownLimit"))]),
      p(t("drillSheet.afterwards")),
      list([
        o.recoveredMs === null
          ? [
              t("drillSheet.noRecovery", { seconds: seconds(watchedMs(plan)) }),
              " ",
              ...fillIn(t("drillSheet.agreedTime")),
            ]
          : o.recoveredMs
            ? [t("drillSheet.slowRecovery", { seconds: seconds(o.recoveredMs) })]
            : [t("drillSheet.slowRecoveryAtOnce")],
        ...(gone ? [[t("drillSheet.keepsGrowing", { name: isolate(component(gone.node)) })]] : []),
        fillIn(t("drillSheet.whomToCall")),
      ]),
      note(t("drillSheet.notSafe")),
    ];
  };

  const saved = d.simulations?.find((x) => x.id === s.traffic)?.title;
  const traffic =
    assumedTraffic(d, plan.simulation, s.traffic === null ? undefined : (saved ?? plan.simulation.title)) ??
    t("whatBreaks.ownRates");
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
