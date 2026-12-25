import { useEffect, useId, useMemo, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { t, useLocale } from "../../i18n";
import { formatList } from "../../i18n/list";
import { formatNumber } from "../../i18n/number";
import { notify } from "../../interop/ui/toast";
import { isolate } from "../../live/bidi";
import { uniqueSimId } from "../../live/storm";
import type { DiagramFile } from "../../model/types";
import { paletteHost } from "../../palette/host";
import { resolveNodeProps } from "../../sim/defaults";
import { stencilRole } from "../../stencils/roles";
import {
  harmful,
  OUTAGE_MS,
  outageOrder,
  outageSimulation,
  shownShare,
  SMALL_SHARE,
  type OutageOutcome,
} from "../outagePlan";
import { outageRunsOf, type NoResult, type OutageView } from "../outageRuns";
import { readingRank } from "../readingRank";
import type { RowHost, RowState } from "./FindingRow";

// What breaks first, in the Checks card, under Run simulations: one quiet link until it's asked for. It takes each
// component down in turn (src/checks/outageSweep.ts, in workers) and lists them worst first, in words.

const PAGE = 8;
const NAMES = 6;

const percent = (whole: number) => isolate(formatNumber(whole / 100, { style: "percent" }));
const seconds = (ms: number) => isolate(formatNumber(ms / 1000, { maximumFractionDigits: 1 }));

export interface WhatBreaksViewProps {
  view: OutageView;
  /** The result isn't about the diagram as it is now. */
  stale: boolean;
  /** Saved simulations to pick from, and the traffic the next run uses (null: the diagram's own rates). */
  simulations: readonly { id: string; title: string }[];
  traffic: string | null;
  /** The traffic the result used. */
  used: string | null;
  name(id: string): string;
  /** The boundary to name with it in the ranking, when that helps to tell or find it. */
  within?(id: string): string | undefined;
  rank(id: string): number;
  onTraffic(id: string | null): void;
  onRun(): void;
  onStop(): void;
  onSelect(id: string): void;
  onPlay(id: string): void;
}

/** The percentage as a sentence, or why there isn't one. */
const share = (o: OutageOutcome) =>
  o.missing === null
    ? t("whatBreaks.noShare")
    : o.missing === 0 || shownShare(o)
      ? t("whatBreaks.missing", { percent: percent(o.missing) })
      : t("whatBreaks.missingSmall", { percent: percent(SMALL_SHARE) });

/** The same in the column of percentages. */
const shareShort = (o: OutageOutcome) =>
  o.missing === null
    ? t("whatBreaks.shareNone")
    : o.missing === 0 || shownShare(o)
      ? percent(o.missing)
      : t("whatBreaks.shareSmall", { percent: percent(SMALL_SHARE) });

/** The outcome's sentences, most important first. */
function words(o: OutageOutcome, name: (id: string) => string): { key: string; text: string }[] {
  const callers = o.callers.slice(0, NAMES).map((id) => isolate(name(id)));
  if (o.callers.length > NAMES) callers.push(t("whatBreaks.callersRest", { count: o.callers.length - NAMES }));
  // So few that it's back to normal: they are only on their way.
  const waiting = o.recoveredMs === null ? o.waiting : 0;
  return [
    ...(o.missing !== 0 || o.lost || waiting || o.deadLettered || o.refused
      ? [{ key: "missing", text: share(o) }]
      : []),
    { key: "lost", text: t("whatBreaks.lost", { count: o.lost }) },
    ...(o.deadLettered ? [{ key: "dead", text: t("whatBreaks.deadLettered", { count: o.deadLettered }) }] : []),
    ...(o.refused ? [{ key: "refused", text: t("whatBreaks.refused", { count: o.refused }) }] : []),
    ...(waiting ? [{ key: "waiting", text: t("whatBreaks.waiting", { count: waiting }) }] : []),
    {
      key: "callers",
      text: callers.length ? t("whatBreaks.callers", { names: formatList(callers) }) : t("whatBreaks.noCallers"),
    },
    ...(o.fallback.length
      ? [
          {
            key: "fallback",
            text: t("whatBreaks.fallback", {
              names: o.fallback
                .slice(0, NAMES)
                .map((f) => t("whatBreaks.fallbackCaller", { name: isolate(name(f.node)), count: f.requests }))
                .join("; "),
            }),
          },
        ]
      : []),
    ...o.failed.map((label, i) => ({
      key: `failed-${i}`,
      text: t("whatBreaks.failedExpectation", { label: isolate(label) }),
    })),
  ];
}

const headed = ({ name, within }: Pick<WhatBreaksViewProps, "name" | "within">, id: string) => {
  const boundary = within?.(id);
  return boundary === undefined
    ? name(id)
    : t("whatBreaks.inBoundary", { name: isolate(name(id)), boundary: isolate(boundary) });
};

const recovery = (o: OutageOutcome, afterMs: number) =>
  o.recoveredMs === null
    ? t("whatBreaks.notRecovered", { seconds: seconds(afterMs) })
    : o.recoveredMs === 0
      ? t("whatBreaks.recoveredAtOnce")
      : t("whatBreaks.recovered", { seconds: seconds(o.recoveredMs) });

const nothing = (why: NoResult, saved: boolean) =>
  why === "traffic"
    ? saved
      ? t("whatBreaks.noTrafficHere")
      : t("whatBreaks.noTraffic")
    : why === "tooBig"
      ? t("whatBreaks.tooBig")
      : why === "unsupported"
        ? t("whatBreaks.unsupported")
        : t("whatBreaks.failed");

/** Arrow keys, Home and End move between the rows' heads, as in the findings below. */
function onRowKeys(e: KeyboardEvent<HTMLOListElement>) {
  if (!(e.target instanceof HTMLElement) || !e.target.hasAttribute("data-breaks-head")) return;
  const heads = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-breaks-head]")];
  const at = heads.indexOf(e.target);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: heads.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  heads[Math.max(0, Math.min(heads.length - 1, to))].focus();
}

export function WhatBreaksView(p: WhatBreaksViewProps) {
  useLocale();
  const { view, stale } = p;
  const id = useId();
  const running = view.status === "running";
  const otherTraffic = () =>
    t("whatBreaks.otherTraffic", {
      traffic: isolate(p.simulations.find((s) => s.id === p.traffic)?.title ?? t("whatBreaks.ownRates")),
    });
  const status = ((): string => {
    switch (view.status) {
      case "idle":
        return view.stopped === "edit" ? t("whatBreaks.edited") : view.stopped ? t("whatBreaks.stoppedEarly") : "";
      case "running":
        return view.total === undefined
          ? t("whatBreaks.starting")
          : t("whatBreaks.running", { done: view.done, total: view.total });
      case "none":
        return stale ? "" : p.traffic !== p.used ? otherTraffic() : nothing(view.why, p.used !== null);
      case "done": {
        const tried = { done: view.outcomes.length, total: view.plan.candidates.length };
        if (stale) return view.early === "edit" ? t("whatBreaks.edited") : t("whatBreaks.stale");
        if (p.traffic !== p.used) return otherTraffic();
        if (view.early === "time") return t("whatBreaks.outOfTime", tried);
        if (view.early === "tooBig") return t("whatBreaks.tooBigEarly", tried);
        if (view.early) return t("whatBreaks.stopped", tried);
        return view.outcomes.some(harmful)
          ? t("whatBreaks.done", { count: tried.done })
          : t("whatBreaks.nothing", { count: tried.done });
      }
    }
  })();
  const label = running
    ? t("whatBreaks.stop")
    : view.status === "idle" || (view.status === "none" && stale)
      ? t("whatBreaks.open")
      : t("whatBreaks.again");
  return (
    <div className="checks-sims checks-breaks" data-testid="checks-breaks" data-status={view.status} data-stale={stale}>
      <div className="checks-sims-row">
        {/* No spinner: anything animated in this blurred card repaints the canvas behind it every frame. */}
        <p className="checks-sims-text" role="status" aria-live="polite" data-testid="checks-breaks-status">
          {status}
        </p>
        {/* One button that changes its words, so focus stays on it from the first run to Stop to Run again. */}
        <button
          type="button"
          className="link-btn checks-sims-action"
          data-testid={running ? "checks-breaks-stop" : "checks-breaks-run"}
          title={running ? t("whatBreaks.stopHint") : t("whatBreaks.openHint")}
          onClick={running ? p.onStop : p.onRun}
        >
          {label}
        </button>
      </div>
      {(view.status === "done" || view.status === "none") && p.simulations.length > 0 && (
        <label className="checks-breaks-traffic" htmlFor={id}>
          {t("whatBreaks.traffic")}
          <select
            id={id}
            data-testid="checks-breaks-traffic"
            value={p.traffic === null ? "" : `sim:${p.traffic}`}
            onChange={(e) => p.onTraffic(e.currentTarget.value ? e.currentTarget.value.slice(4) : null)}
          >
            <option value="">{t("whatBreaks.ownRates")}</option>
            {p.simulations.map((s) => (
              <option key={s.id} value={`sim:${s.id}`} dir="auto">
                {s.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {view.status === "done" && <Result {...p} view={view} />}
    </div>
  );
}

function Result(p: WhatBreaksViewProps & { view: Extract<OutageView, { status: "done" }> }) {
  const { plan, outcomes } = p.view;
  const [open, setOpen] = useState<string | null>();
  const [shown, setShown] = useState(PAGE);
  const order = outageOrder(p.rank);
  const worst = outcomes.filter(harmful).sort(order);
  const safe = outcomes.filter((o) => !harmful(o)).sort((a, b) => p.rank(a.node) - p.rank(b.node));
  const tried = new Set(outcomes.map((o) => o.node));
  // The worst one starts open: the first thing to read is what it costs, not where to click.
  const expanded = open === undefined ? worst[0]?.node : open;
  const saved = p.simulations.find((s) => s.id === p.used);
  const afterMs = (plan.simulation.durationMs ?? 0) - plan.startMs - OUTAGE_MS;
  return (
    <>
      <p className="checks-breaks-note" data-testid="checks-breaks-assumption">
        {p.used === null
          ? t("whatBreaks.assumeOwn", { seconds: OUTAGE_MS / 1000 })
          : t("whatBreaks.assumeSaved", {
              seconds: OUTAGE_MS / 1000,
              start: seconds(plan.startMs),
              simulation: isolate(saved?.title ?? plan.simulation.title),
            })}
      </p>
      {/* One or the other: with both, that the percentages are rough is what matters for reading them. */}
      {plan.baselinePilesUp && worst.length > 0 ? (
        <p className="checks-breaks-note" data-testid="checks-breaks-piles-up">
          {t("whatBreaks.pilesUp")}
        </p>
      ) : (
        plan.baselineLoses && (
          <p className="checks-breaks-note" data-testid="checks-breaks-loses-anyway">
            {t("whatBreaks.losesAnyway")}
          </p>
        )
      )}
      {worst.length > 0 && <p className="checks-breaks-note checks-breaks-column">{t("whatBreaks.shareTitle")}</p>}
      {worst.length > 0 && (
        // An explicit role keeps list semantics in Safari once list-style is none. The list only passes arrow keys on
        // between its buttons.
        // eslint-disable-next-line jsx-a11y/no-redundant-roles, jsx-a11y/no-noninteractive-element-interactions
        <ol
          role="list"
          className="checks-breaks-rows"
          aria-label={t("whatBreaks.ranking")}
          data-testid="checks-breaks-rows"
          onKeyDown={onRowKeys}
        >
          {worst.slice(0, shown).map((o, i) => (
            <li key={o.node} className="checks-breaks-row" data-testid={`checks-breaks-row-${o.node}`}>
              <button
                type="button"
                className="check-row-head checks-breaks-head"
                data-breaks-head
                data-testid={`checks-breaks-head-${o.node}`}
                aria-expanded={o.node === expanded}
                title={t("whatBreaks.select")}
                onClick={() => {
                  setOpen(o.node);
                  p.onSelect(o.node);
                }}
              >
                <span className="checks-breaks-number">{formatNumber(i + 1)}</span>
                <strong>
                  <bdi>{headed(p, o.node)}</bdi>
                </strong>
                {/* On its own a percentage says nothing: a screen reader hears the sentence. */}
                <span className="checks-breaks-share" aria-hidden="true" data-testid={`checks-breaks-share-${o.node}`}>
                  {shareShort(o)}
                </span>
                <span className="sr-only"> {share(o)}</span>
              </button>
              {o.node === expanded && (
                <div className="checks-breaks-detail" data-testid={`checks-breaks-detail-${o.node}`}>
                  <ul>
                    {words(o, p.name).map((w) => (
                      <li key={w.key}>{w.text}</li>
                    ))}
                    <li>{recovery(o, afterMs)}</li>
                  </ul>
                  <button
                    type="button"
                    className="btn checks-breaks-play"
                    data-testid={`checks-breaks-play-${o.node}`}
                    disabled={p.stale}
                    title={p.stale ? t("whatBreaks.playStale") : t("whatBreaks.playHint")}
                    onClick={() => p.onPlay(o.node)}
                  >
                    {t("whatBreaks.play")}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {worst.length > shown && (
        <button
          type="button"
          className="link-btn checks-sims-action"
          data-testid="checks-breaks-more"
          onClick={() => setShown(shown + PAGE)}
        >
          {t("whatBreaks.more", { count: Math.min(PAGE, worst.length - shown) })}
        </button>
      )}
      <Names
        {...p}
        testId="safe"
        label={t("whatBreaks.safe")}
        ids={safe.flatMap((o) => (o.fallback.length ? [] : [o.node]))}
      />
      <Names
        {...p}
        testId="fallback"
        label={t("whatBreaks.fallbackOnly")}
        ids={safe.flatMap((o) => (o.fallback.length ? [o.node] : []))}
      />
      <Names
        {...p}
        testId="untried"
        label={t("whatBreaks.untried")}
        ids={plan.candidates.filter((node) => !tried.has(node))}
      />
      <Names {...p} testId="rare" label={t("whatBreaks.rare")} ids={plan.rare} />
      <Names {...p} testId="idle" label={t("whatBreaks.idle")} ids={plan.idle} />
      <details className="checks-breaks-about">
        <summary data-testid="checks-breaks-about">{t("whatBreaks.about")}</summary>
        <p>{t("whatBreaks.aboutArrived")}</p>
        <p>{t("whatBreaks.aboutShare", { seconds: OUTAGE_MS / 1000 })}</p>
        <p>{t("whatBreaks.aboutRank")}</p>
        <p>{t("whatBreaks.aboutLost")}</p>
        <p>{t("whatBreaks.aboutBaseline")}</p>
        {(plan.baselineLoses || plan.baselinePilesUp) && <p>{t("whatBreaks.aboutBaselineLoses")}</p>}
        <p>{t("whatBreaks.aboutLeftOut")}</p>
        {plan.cut && <p>{t("whatBreaks.aboutCut")}</p>}
      </details>
    </>
  );
}

/** A short list of components in words, each a button that selects it. */
function Names({
  testId,
  label,
  ids,
  name,
  onSelect,
}: Pick<WhatBreaksViewProps, "name" | "onSelect"> & { testId: string; label: string; ids: readonly string[] }) {
  const [all, setAll] = useState(false);
  if (!ids.length) return null;
  const listed = all ? ids : ids.slice(0, NAMES);
  return (
    <div className="checks-breaks-names" data-testid={`checks-breaks-${testId}`}>
      <span>{label}</span>
      {listed.map((id): ReactNode => (
        <button
          key={id}
          type="button"
          className="check-chip"
          data-testid={`checks-breaks-${testId}-${id}`}
          title={t("whatBreaks.select")}
          onClick={() => onSelect(id)}
        >
          <bdi>{name(id)}</bdi>
        </button>
      ))}
      {ids.length > listed.length && (
        <button
          type="button"
          className="link-btn"
          data-testid={`checks-breaks-${testId}-more`}
          onClick={() => setAll(true)}
        >
          {t("whatBreaks.more", { count: ids.length - listed.length })}
        </button>
      )}
    </div>
  );
}

const sends = (diagram: DiagramFile) =>
  diagram.nodes.some(
    (n) => stencilRole(n.stencil) === "source" && (resolveNodeProps(diagram, n, {}).ratePerSec ?? 0) > 0,
  );

/** Filled while What breaks first shows: how the canvas stops it (Esc) and tells it of edits. */
export interface SweepSlot {
  current: { stop(): boolean; changed(): void } | null;
}

export function WhatBreaks({
  editor,
  state,
  reveal,
  sweepRef,
}: Pick<RowHost, "editor" | "reveal"> & { state: RowState; sweepRef: SweepSlot }) {
  const runs = outageRunsOf(editor);
  const view = useSyncExternalStore(runs.subscribe, runs.get);
  const stale = useSyncExternalStore(runs.subscribe, runs.shownStale);
  // Names, order and the traffic to pick from: read again when the card gets a new `state` (the diagram changed, and
  // again once it has been checked), not while someone types.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const diagram = useMemo(() => editor.getDiagram(), [editor, state]);
  const rank = readingRank(diagram);
  const labels = useMemo(() => new Map(diagram.nodes.map((n) => [n.id, n.label.trim() || n.id])), [diagram]);
  const within = useMemo(() => {
    const boundaries = new Map(diagram.groups?.map((g) => [g.id, g.label.trim()]));
    const own = new Map(diagram.nodes.map((n) => [n.id, n.group]));
    const times = new Map<string, number>();
    for (const label of labels.values()) times.set(label, (times.get(label) ?? 0) + 1);
    // Where it is, when it can't be seen on the canvas or its name alone doesn't say which one it is.
    return (id: string) => {
      const at = editor.summary?.cardOf(id) ?? (times.get(labels.get(id) ?? "")! > 1 ? own.get(id) : undefined);
      const name = at === undefined ? undefined : boundaries.get(at);
      return name === "" ? t("chrome.untitledBoundary") : name;
    };
  }, [diagram, labels, editor]);
  useEffect(() => {
    // It may have changed while the card was closed.
    runs.lookNow(editor.getDiagram);
    sweepRef.current = { stop: () => runs.stop(), changed: () => runs.changed(editor.getDiagram) };
    return () => {
      sweepRef.current = null;
      runs.stopLooking();
      // Closing the card, or leaving editing, stops it: nothing plays where nobody can see it or stop it.
      runs.stop();
    };
  }, [runs, editor, sweepRef]);
  const simulations = diagram.simulations ?? [];
  const name = (id: string) => labels.get(id) ?? state.name(id) ?? id;
  return (
    <WhatBreaksView
      view={view}
      stale={stale}
      simulations={simulations}
      traffic={runs.traffic(diagram, sends(diagram))}
      used={runs.usedTraffic()}
      name={name}
      within={within}
      rank={rank}
      onTraffic={(id) => runs.pick(id)}
      onRun={() => {
        // The diagram as it is at this moment: an edit since the last check counts.
        const now = editor.getDiagram();
        runs.start(now, runs.traffic(now, sends(now)));
      }}
      onStop={() => runs.stop()}
      onSelect={(id) => reveal([id])}
      onPlay={(id) => {
        const now = editor.getDiagram();
        if (view.status !== "done" || runs.isStale(now)) return runs.lookNow(() => now);
        const sim = outageSimulation(view.plan, id, {
          // Saved from Live, it must not replace one saved before.
          id: uniqueSimId(
            `outage-${id}`,
            (now.simulations ?? []).map((s) => s.id),
          ),
          title: t("whatBreaks.simulation", { name: name(id), seconds: OUTAGE_MS / 1000 }),
        });
        if (!paletteHost.runSimulation(sim.id, undefined, sim)) notify(t("whatBreaks.playUnavailable"));
      }}
    />
  );
}
