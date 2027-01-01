import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { checksPanel } from "../../canvas/checks/checksPanel";
import { Segmented } from "../../canvas/inspector/fields";
import { GROUP_PREFIX } from "../../canvas/types";
import { t, useLocale } from "../../i18n";
import { formatNumber } from "../../i18n/number";
import { notify } from "../../interop/ui/toast";
import { isolate } from "../../live/bidi";
import { TrafficOffers } from "../../live/TrafficOfferButtons";
import { sendTraffic, trafficOffers, type TrafficOffer } from "../../live/trafficOffers";
import { uniqueSimId } from "../../live/simIds";
import { paletteHost } from "../../palette/host";
import { outageLevel, showOutageMarks } from "../outageMarks";
import {
  harmful,
  OUTAGE_MS,
  outageSimulation,
  rankOutages,
  shownShare,
  targetKey,
  targetOf,
  type OutageKind,
  type OutageOutcome,
  type OutageTarget,
} from "../outagePlan";
import { outageRunsOf, sendsTraffic, type OutageFocus, type OutageView } from "../outageRuns";
import {
  endedEarly,
  NAMES,
  noOutages,
  outageAssumption,
  outageBoundary,
  outageHead,
  outageNames,
  outageRecovery,
  outageShare,
  outageShareShort,
  outageWords,
} from "../outageWords";
import { readingRank } from "../readingRank";
import { DrillSheet } from "./DrillSheet";
import type { RowHost, RowState } from "./FindingRow";
import { WhatHelps } from "./WhatHelps";

// What breaks first, in the Checks card, under Run simulations: one quiet link until it's asked for. It takes each
// component down in turn, then whole boundaries, then cuts connections (src/checks/outageSweep.ts, in workers), and
// lists each kind worst first, in words. The canvas marks what the open list has (src/checks/outageMarks.ts).

const PAGE = 8;
type Done = Extract<OutageView, { status: "done" }>;

const plannedOf = ({ plan }: Done): Record<OutageKind, readonly string[]> => ({
  component: plan.candidates,
  boundary: plan.boundaries,
  connection: plan.connections,
});
const KINDS: readonly OutageKind[] = ["component", "boundary", "connection"];
const kindName = (kind: OutageKind) =>
  kind === "component"
    ? t("whatBreaks.components")
    : kind === "boundary"
      ? t("whatBreaks.boundaries")
      : t("whatBreaks.connections");
/** The rankings there are to show. */
const kindsOf = (view: Done) => {
  const tried = new Set(view.outcomes.map((o) => targetOf(o).kind));
  const planned = plannedOf(view);
  return KINDS.filter((kind) => tried.has(kind) || (view.early !== "only" && planned[kind].length > 0));
};
/** The ranking that shows, and which of its rows is open: the worst one, unless another was chosen. */
function shownOf(view: Done, focus: OutageFocus | undefined, rank: (id: string) => number) {
  const kinds = kindsOf(view);
  const kind = kinds.find((kind) => kind === focus?.kind) ?? kinds[0] ?? "component";
  const chosen = focus?.kind === kind ? focus.open : undefined;
  const ranked = rankOutages(view.outcomes, kind, rank, chosen);
  const open = chosen !== undefined ? chosen : (ranked.worst[0]?.node ?? null);
  return { kinds, kind, open, ...ranked };
}

export interface WhatBreaksViewProps {
  view: OutageView;
  /** The result isn't about the diagram as it is now. */
  stale: boolean;
  /** Saved simulations to pick from, and the traffic the next run uses (null: the diagram's own rates). */
  simulations: readonly { id: string; title: string }[];
  traffic: string | null;
  /** The traffic the result used. */
  used: string | null;
  /** What a component is called, or a boundary or connection. */
  name(id: string, kind?: OutageKind): string;
  /** The boundary to name with it in the ranking, when that helps to tell or find it. */
  within?(id: string, kind: OutageKind): string | undefined;
  rank(id: string): number;
  /** When nothing sends traffic: where it could come from (src/live/trafficOffers.ts). */
  offers?: readonly TrafficOffer[];
  /** Whether it was done: a collapsed boundary, for one, refuses it. */
  onSend?(offer: TrafficOffer): boolean;
  /** Which ranking shows, and which of its rows is open. Without it, the view keeps that itself. */
  focus?: OutageFocus;
  onFocus?(focus: OutageFocus): void;
  onTraffic(id: string | null): void;
  onRun(): void;
  onStop(): void;
  onSelect(id: string, kind: OutageKind): void;
  onPlay(outcome: OutageOutcome): void;
  /** In an open row, beside Play: a page to run it as a drill (./DrillSheet.tsx). */
  sheet?(outcome: OutageOutcome): ReactNode;
  /** Under an open row: what would help (./WhatHelps.tsx). */
  help?(outcome: OutageOutcome): ReactNode;
}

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
  const button = useRef<HTMLButtonElement>(null);
  const running = view.status === "running";
  /** There was no traffic to lose, and this is the diagram's own: offer some. */
  const offers =
    view.status === "none" && view.why === "traffic" && !stale && p.used === null && p.traffic === null
      ? (p.offers ?? [])
      : [];
  const otherTraffic = () =>
    t("whatBreaks.otherTraffic", {
      traffic: isolate(p.simulations.find((s) => s.id === p.traffic)?.title ?? t("whatBreaks.ownRates")),
    });
  const called = ({ id, kind }: OutageTarget) => p.name(id, kind);
  /** The components' sentence, and one for what came after them. */
  const complete = ({ outcomes }: Done) => {
    const components = outcomes.filter((o) => targetOf(o).kind === "component");
    const more = outcomes.length - components.length;
    return [
      components.some(harmful)
        ? t("whatBreaks.done", { count: components.length })
        : t("whatBreaks.nothing", { count: components.length }),
      ...(more ? [t("whatBreaks.alsoTried", { count: more })] : []),
    ].join(" ");
  };
  const status = ((): string => {
    switch (view.status) {
      case "idle":
        return view.stopped === "edit" ? t("whatBreaks.edited") : view.stopped ? t("whatBreaks.stoppedEarly") : "";
      case "running":
        if (view.total === undefined) return t("whatBreaks.starting");
        if (view.only) return t("whatBreaks.runningOne", { name: isolate(called(view.only)) });
        return view.more && view.done === view.total
          ? t("whatBreaks.runningMore", view.more)
          : t("whatBreaks.running", { done: view.done, total: view.total });
      case "none":
        if (stale) return "";
        if (p.traffic !== p.used) return otherTraffic();
        return offers.length ? t("whatBreaks.nothingSends") : noOutages(view.why, p.used !== null);
      case "done": {
        if (stale) return view.early === "edit" ? t("whatBreaks.edited") : t("whatBreaks.stale");
        if (p.traffic !== p.used) return otherTraffic();
        return view.nothing || view.early ? endedEarly(view, called) : complete(view);
      }
    }
  })();
  // What ended before everything was tried can go on, unless it's about something else by now.
  const goesOn = view.status === "done" && !!view.early && view.early !== "tooBig" && !stale && p.traffic === p.used;
  const label = running
    ? t("whatBreaks.stop")
    : view.status === "idle" || (view.status === "none" && stale)
      ? t("whatBreaks.open")
      : goesOn
        ? t("whatBreaks.rest")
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
          ref={button}
          type="button"
          className="link-btn checks-sims-action"
          data-testid={running ? "checks-breaks-stop" : "checks-breaks-run"}
          title={running ? t("whatBreaks.stopHint") : goesOn ? t("whatBreaks.restHint") : t("whatBreaks.openHint")}
          onClick={running ? p.onStop : p.onRun}
        >
          {label}
        </button>
      </div>
      {offers.length > 0 && (
        <TrafficOffers
          offers={offers}
          onSend={(offer) => {
            // The offer goes once it's taken; this button stays, and becomes Stop.
            if (p.onSend?.(offer)) button.current?.focus();
          }}
        />
      )}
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
  const { plan, outcomes, early } = p.view;
  const [own, setOwn] = useState<OutageFocus>();
  const [pages, setPages] = useState<Partial<Record<OutageKind, number>>>({});
  const focus = p.focus ?? own;
  const look = p.onFocus ?? setOwn;
  const { kinds, kind, open, worst, safe, same } = shownOf(p.view, focus, p.rank);
  const tried = new Set(outcomes.map((o) => targetKey(targetOf(o))));
  const shown = Math.max(pages[kind] ?? PAGE, worst.findIndex((o) => o.node === open) + 1);
  const saved = p.simulations.find((s) => s.id === p.used);
  const list = useRef<HTMLOListElement>(null);
  const fromCanvas = focus?.onCanvas ? open : null;
  useEffect(() => {
    if (fromCanvas) list.current?.querySelector('[aria-expanded="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [fromCanvas]);
  // With only one asked for, that nothing else was tried is what the status says.
  const all = early !== "only";
  const beyond = kind === "component" ? 0 : plan.beyond[kind === "boundary" ? "boundaries" : "connections"];
  return (
    <>
      <p className="checks-breaks-note" data-testid="checks-breaks-assumption">
        {outageAssumption(plan, p.used === null ? null : (saved?.title ?? plan.simulation.title))}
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
      {kinds.length > 1 && (
        <Segmented
          value={kind}
          label={t("whatBreaks.kinds")}
          testId="checks-breaks-kinds"
          options={kinds.map((value) => ({ value, label: kindName(value) }))}
          onChange={(kind) => look({ kind })}
        />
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
          ref={list}
          onKeyDown={onRowKeys}
        >
          {worst.slice(0, shown).map((o, i) => (
            <li key={o.node} className="checks-breaks-row" data-testid={`checks-breaks-row-${o.node}`}>
              <button
                type="button"
                className="check-row-head checks-breaks-head"
                data-breaks-head
                data-testid={`checks-breaks-head-${o.node}`}
                aria-expanded={o.node === open}
                title={t("whatBreaks.select")}
                onClick={() => {
                  look({ kind, open: o.node });
                  p.onSelect(o.node, kind);
                }}
              >
                <span className="checks-breaks-number">{formatNumber(i + 1)}</span>
                <strong>
                  <bdi>{outageHead(p.name(o.node, kind), p.within?.(o.node, kind))}</bdi>
                </strong>
                {/* On its own a percentage says nothing: a screen reader hears the sentence. */}
                <span className="checks-breaks-share" aria-hidden="true" data-testid={`checks-breaks-share-${o.node}`}>
                  {outageShareShort(o)}
                </span>
                <span className="sr-only"> {outageShare(o)}</span>
              </button>
              {o.node === open && (
                <div className="checks-breaks-detail" data-testid={`checks-breaks-detail-${o.node}`}>
                  <ul>
                    {outageWords(o, p.name).map((w) => (
                      <li key={w.key}>{w.text}</li>
                    ))}
                    <li>{outageRecovery(o, plan)}</li>
                  </ul>
                  <div className="checks-breaks-acts">
                    <button
                      type="button"
                      className="btn checks-breaks-play"
                      data-testid={`checks-breaks-play-${o.node}`}
                      disabled={p.stale}
                      title={p.stale ? t("whatBreaks.playStale") : t("whatBreaks.playHint")}
                      onClick={() => p.onPlay(o)}
                    >
                      {t("whatBreaks.play")}
                    </button>
                    {p.sheet?.(o)}
                  </div>
                  {p.help?.(o)}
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
          onClick={() => setPages({ ...pages, [kind]: shown + PAGE })}
        >
          {t("whatBreaks.more", { count: Math.min(PAGE, worst.length - shown) })}
        </button>
      )}
      <Names {...p} kind={kind} testId="same" label={t("whatBreaks.sameAsTarget")} ids={same.map((o) => o.node)} />
      <Names
        {...p}
        kind={kind}
        testId="safe"
        label={t("whatBreaks.safe")}
        ids={safe.flatMap((o) => (o.fallback.length ? [] : [o.node]))}
      />
      <Names
        {...p}
        kind={kind}
        testId="fallback"
        label={t("whatBreaks.fallbackOnly")}
        ids={safe.flatMap((o) => (o.fallback.length ? [o.node] : []))}
      />
      {all && (
        <Names
          {...p}
          kind={kind}
          testId="untried"
          label={t("whatBreaks.untried")}
          ids={plannedOf(p.view)[kind].filter((id) => !tried.has(targetKey({ kind, id })))}
        />
      )}
      {all && beyond > 0 && (
        <p className="checks-breaks-note" data-testid="checks-breaks-beyond">
          {kind === "boundary"
            ? t("whatBreaks.beyondBoundaries", { count: beyond })
            : t("whatBreaks.beyondConnections", { count: beyond })}
        </p>
      )}
      {all && kind === "component" && (
        <>
          <Names {...p} kind={kind} testId="rare" label={t("whatBreaks.rare")} ids={plan.rare} />
          <Names {...p} kind={kind} testId="idle" label={t("whatBreaks.idle")} ids={plan.idle} />
        </>
      )}
      <details className="checks-breaks-about">
        <summary data-testid="checks-breaks-about">{t("whatBreaks.about")}</summary>
        <p>{t("whatBreaks.aboutArrived")}</p>
        <p>{t("whatBreaks.aboutShare", { seconds: OUTAGE_MS / 1000 })}</p>
        <p>{t("whatBreaks.aboutRank")}</p>
        <p>{t("whatBreaks.aboutLost")}</p>
        <p>{t("whatBreaks.aboutBaseline")}</p>
        {(plan.baselineLoses || plan.baselinePilesUp) && <p>{t("whatBreaks.aboutBaselineLoses")}</p>}
        {kind === "component" && <p>{t("whatBreaks.aboutLeftOut")}</p>}
        {kind === "boundary" && <p>{t("whatBreaks.aboutBoundaries")}</p>}
        {kind === "connection" && <p>{t("whatBreaks.aboutConnections")}</p>}
        {plan.cut && <p>{t("whatBreaks.aboutCut")}</p>}
      </details>
    </>
  );
}

/** A short list of components, boundaries or connections, each a button that selects it. */
function Names({
  testId,
  label,
  ids,
  kind,
  name,
  onSelect,
}: Pick<WhatBreaksViewProps, "name" | "onSelect"> & {
  testId: string;
  label: string;
  ids: readonly string[];
  kind: OutageKind;
}) {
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
          onClick={() => onSelect(id, kind)}
        >
          <bdi>{name(id, kind)}</bdi>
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
  const locale = useLocale();
  const runs = outageRunsOf(editor);
  const view = useSyncExternalStore(runs.subscribe, runs.get);
  const stale = useSyncExternalStore(runs.subscribe, runs.shownStale);
  const focus = useSyncExternalStore(runs.subscribe, runs.focus);
  const asked = useSyncExternalStore(checksPanel.subscribe, checksPanel.asked);
  // Names, order and the traffic to pick from: read again when the card gets a new `state` (the diagram changed, and
  // again once it has been checked), not while someone types.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const diagram = useMemo(() => editor.getDiagram(), [editor, state]);
  const rank = useMemo(() => readingRank(diagram), [diagram]);
  const name = useMemo(() => outageNames(diagram), [diagram]);
  const stopHelp = useRef<(() => boolean) | null>(null);
  const within = useMemo(() => outageBoundary(diagram, (id) => editor.summary?.cardOf(id)), [diagram, editor]);
  useEffect(() => {
    // It may have changed while the card was closed.
    runs.lookNow(editor.getDiagram);
    sweepRef.current = {
      stop: () => !!stopHelp.current?.() || runs.stop(),
      changed: () => runs.changed(editor.getDiagram),
    };
    return () => {
      sweepRef.current = null;
      runs.stopLooking();
      // Closing the card, or leaving editing, stops it: nothing plays where nobody can see it or stop it.
      runs.stop();
    };
  }, [runs, editor, sweepRef]);
  const run = (only?: OutageTarget) => {
    // The diagram as it is at this moment: an edit since the last check counts.
    const now = editor.getDiagram();
    runs.start(now, runs.traffic(now, sendsTraffic(now)), only);
  };
  // Asked for in a menu or Ctrl+K, which opened the card. What is known already only has to be shown.
  useEffect(() => {
    if (!asked) return;
    checksPanel.ask(null);
    const only = asked === "all" ? undefined : asked;
    if (!only && view.status === "running" && !view.only) return;
    const now = editor.getDiagram();
    const known =
      view.status === "done" && !runs.isStale(now) && runs.traffic(now, sendsTraffic(now)) === runs.usedTraffic();
    if (known && only && view.outcomes.some((o) => targetKey(targetOf(o)) === targetKey(only)))
      runs.focusOn({ kind: only.kind, open: only.id, onCanvas: true });
    else if (only || !known || view.early) run(only);
    else if (view.nothing) runs.focusOn({ kind: "component" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once each time it's asked
  }, [asked]);
  const marks = useMemo(() => {
    if (view.status !== "done" || stale) return null;
    const { kind, open, worst } = shownOf(view, focus, rank);
    return {
      kind,
      open,
      marks: worst.map((o, i) => ({
        id: o.node,
        number: i + 1,
        share: o.missing === null ? "" : outageShareShort(o),
        level: outageLevel(shownShare(o)),
      })),
      pick: (id: string) => runs.focusOn({ kind, open: id, onCanvas: true }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the shares are in the page's language
  }, [view, stale, focus, rank, runs, locale]);
  useEffect(() => {
    showOutageMarks(marks);
    return () => showOutageMarks(null);
  }, [marks]);
  const simulations = diagram.simulations ?? [];
  const silent = view.status === "none" && view.why === "traffic";
  const offers = useMemo(() => (silent ? trafficOffers(diagram) : []), [silent, diagram]);
  return (
    <WhatBreaksView
      view={view}
      stale={stale}
      simulations={simulations}
      traffic={runs.traffic(diagram, sendsTraffic(diagram))}
      used={runs.usedTraffic()}
      name={name}
      within={within}
      rank={rank}
      offers={offers}
      onSend={(offer) => {
        const source = sendTraffic(editor, offer);
        if (!source) return false;
        reveal([source]);
        // What was asked for, now that there is traffic to lose.
        run();
        return true;
      }}
      onTraffic={(id) => runs.pick(id)}
      focus={focus}
      onFocus={runs.focusOn}
      onRun={() => run()}
      onStop={() => runs.stop()}
      onSelect={(id, kind) => reveal([kind === "boundary" ? GROUP_PREFIX + id : id])}
      onPlay={(o) => {
        const now = editor.getDiagram();
        if (view.status !== "done" || runs.isStale(now)) return runs.lookNow(() => now);
        const { id, kind } = targetOf(o);
        const words = { name: name(id, kind), seconds: OUTAGE_MS / 1000 };
        const sim = outageSimulation(view.plan, o, {
          // Saved from Live, it must not replace one saved before.
          id: uniqueSimId(
            `outage-${id}`,
            (now.simulations ?? []).map((s) => s.id),
          ),
          title: kind === "connection" ? t("whatBreaks.simulationCut", words) : t("whatBreaks.simulation", words),
        });
        if (!paletteHost.runSimulation(sim.id, undefined, sim)) notify(t("whatBreaks.playUnavailable"));
      }}
      sheet={(outcome) => {
        const { id, kind } = targetOf(outcome);
        return (
          <DrillSheet
            {...{ outcome, stale }}
            within={within(id, kind)}
            traffic={runs.usedTraffic()}
            current={() => {
              const now = editor.getDiagram();
              if (!runs.isStale(now)) return now;
              runs.lookNow(() => now);
            }}
          />
        );
      }}
      help={(outcome) => (
        <WhatHelps
          {...{ editor, outcome, stale }}
          traffic={runs.usedTraffic()}
          isStale={() => runs.isStale(editor.getDiagram())}
          stopRef={stopHelp}
        />
      )}
    />
  );
}
