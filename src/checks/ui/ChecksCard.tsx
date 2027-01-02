import "../../styles/checks.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Icon } from "../../components/Icon";
import { RULES } from "../run";
import type { CheckResult, Finding } from "../types";
import { turnOn, unignore } from "./actions";
import { FindingRow, type RowHost, type RowState } from "./FindingRow";
import { SimulationsBar, type SimulationsHost } from "./SimulationsBar";
import { WhatBreaks, type SweepSlot } from "./WhatBreaks";
import { presentFinding, presentRule } from "../presentation";
import { inChallenge } from "../../challenges/route";
import { requestPractise } from "../../challenges/practice/request";
import { t, useLocale } from "../../i18n";
import { useFallbackOnUnmount, useSurvivingCheckFocus } from "./survivingFocus";
import { filteredFindings, findingOrder, selectedFinding } from "../../canvas/checks/findingOrder";
import type { Inside } from "../../canvas/summary/inside";
import type { DiagramFile } from "../../model/types";
import { awaitRequestChecks, REQUEST_RULES } from "../../lib/requestCheckCache";
import { findingOrder as orderFindings } from "../run";
import { readingRank } from "../readingRank";

// The Checks card (docs/research/architecture-checks.md, "Where it shows"): opened on demand, under the
// diagram card. Warnings first, then suggestions; each row selects what it involves, and its button is the
// fix. The foot brings back what was ignored or turned off. Lazy: the canvas loads it when it first opens.

export interface ChecksCardProps extends RowHost {
  /** Null while the first check is running. */
  result: CheckResult | null;
  state: RowState;
  /** Where focus goes back to when the card closes (what opened it), else the canvas. */
  returnFocus(): void;
  /** Distance from the canvas's top: just under the diagram card. */
  top: number;
  placement?: "dock" | "floating";
  onClose(): void;
  /** The lazy card is in the DOM, ready for an overlay-aware fit. */
  onMount?(): void;
  /** Run simulations: absent where it doesn't apply. */
  simulations?: Omit<SimulationsHost, "name" | "reveal">;
  /** Where What breaks first puts itself while it shows: `simulations.stop` stops it too, and edits reach it. */
  sweepRef?: SweepSlot;
  selection?: {
    finding: string | null;
    element: string | null;
    /** The filter is a collapsed boundary, or a line for several connections. */
    inside?: Inside;
    select(id: string): void;
    filter(id: string | null): void;
  };
}

const ruleName = (id: string) => {
  const rule = RULES.find((r) => r.id === id);
  return rule ? presentRule(rule).name : id;
};

/**
 * Arrow keys move between rows' heads; Home and End go to the first and last. Only from a head: in the Ignore
 * reason box, Home and End move the caret, and the row's buttons keep their keys.
 */
function onListKeys(e: KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  if (!(e.target instanceof HTMLElement) || !e.target.hasAttribute("data-check-head")) return;
  const heads = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-check-head]")];
  if (!heads.length) return;
  const at = heads.indexOf(document.activeElement as HTMLElement);
  const next =
    e.key === "Home"
      ? 0
      : e.key === "End"
        ? heads.length - 1
        : Math.max(0, Math.min(heads.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)));
  e.preventDefault();
  heads[next].focus();
}

/**
 * The card's tallest: down to just above the canvas controls in the bottom-left corner (and so clear of the
 * hints and toasts along the bottom too), however tall the pane is.
 */
function useMaxHeight(card: RefObject<HTMLElement | null>, top: number): number | undefined {
  const [max, setMax] = useState<number>();
  useLayoutEffect(() => {
    const el = card.current;
    const pane = el?.parentElement;
    if (!el || !pane) return;
    const measure = () => {
      const controls = pane.querySelector<HTMLElement>(".react-flow__controls");
      const bottom = controls
        ? controls.getBoundingClientRect().top - pane.getBoundingClientRect().top
        : pane.clientHeight - 84;
      setMax(Math.max(160, Math.round(bottom - top - 12)));
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(pane);
    return () => ro.disconnect();
  }, [card, top]);
  return max;
}

/** Rows drawn per group before "Show more": a diagram with hundreds of findings stays light to draw. */
const PAGE = 40;

export function ChecksCard(p: ChecksCardProps) {
  useLocale();
  const onMount = useRef(p.onMount);
  useEffect(() => onMount.current?.(), []);
  const [foot, setFoot] = useState<"ignored" | "off" | "about" | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [picked, setPicked] = useState<string | null>(null);
  const self = useRef<HTMLElement>(null);
  // A fix can remove several rows at once: focus goes on to a surviving row once the new rows exist.
  useSurvivingCheckFocus((el) => (self.current?.contains(el) ? self.current : null));
  const maxHeight = useMaxHeight(self, p.top);
  // Closing with focus inside the card (Esc, ✕, a fix that ended it) hands focus back, never to the page.
  const returnFocus = useRef(p.returnFocus);
  useEffect(() => {
    returnFocus.current = p.returnFocus;
  });
  useEffect(() => {
    const el = self.current;
    return () => {
      const at = document.activeElement;
      if (!at || at === document.body || el?.contains(at))
        requestAnimationFrame(() => {
          const active = document.activeElement;
          if (!active || active === document.body || el?.contains(active)) returnFocus.current();
        });
    };
  }, []);
  const r = p.result;
  const ordered = findingOrder(r?.findings ?? []);
  const numbers = new Map(ordered.map((f, index) => [f.id, index + 1]));
  const filter = p.selection?.element ?? null;
  const inside = p.selection?.inside;
  const selected = selectedFinding(ordered, p.selection?.finding ?? picked, filter, inside)?.id;
  const filtered = filteredFindings(ordered, filter, inside);
  // The reasons for what's ignored, read once when that list is open.
  const reasons = new Map(
    foot === "ignored"
      ? (p.editor.getDiagram().checks?.ignore ?? []).map((i) => [`${i.rule}:${i.target}`, i.reason])
      : [],
  );
  const sims = p.simulations && <SimulationsBar host={{ ...p.simulations, name: p.state.name, reveal: p.reveal }} />;
  const warnings = filtered.filter((f) => f.severity === "warning");
  const suggestions = filtered.filter((f) => f.severity === "suggestion");
  const group = (title: string, list: Finding[], id: string) =>
    list.length > 0 && (
      <div className="checks-group">
        <div role="list" aria-label={title} data-testid={`checks-group-${id}`}>
          {list.slice(0, shown).map((f) => (
            <FindingRow
              key={f.id}
              finding={f}
              host={p}
              state={p.state}
              number={numbers.get(f.id)}
              expanded={f.id === selected}
              onSelect={() => (p.selection ? p.selection.select(f.id) : setPicked(f.id))}
            />
          ))}
        </div>
        {list.length > shown && (
          <button
            type="button"
            className="link-btn checks-more"
            data-testid={`checks-more-${id}`}
            onClick={() => setShown(shown + PAGE)}
          >
            {t("checksCard.showMore", { count: Math.min(PAGE, list.length - shown), total: list.length - shown })}
          </button>
        )}
      </div>
    );
  return (
    // Esc closes the card from anywhere inside it (one level, per the Esc rule).
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <section
      className={p.placement === "dock" ? "checks-card is-docked" : "checks-card"}
      data-testid="checks-card"
      data-check-scope
      data-check-fallback-scope={p.placement === "dock" || undefined}
      tabIndex={p.placement === "dock" ? -1 : undefined}
      data-canvas-overlay={p.placement !== "dock" || undefined}
      aria-label={t("rail.checks")}
      ref={self}
      style={
        p.placement === "dock"
          ? undefined
          : { top: p.top, ["--checks-top" as string]: `${p.top}px`, ...(maxHeight ? { maxHeight } : {}) }
      }
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.stopPropagation();
        // One level at a time: what's playing stops first, then the card closes.
        if (!p.simulations?.stop()) p.onClose();
      }}
    >
      {p.placement !== "dock" && (
        <header className="checks-head">
          <h2>
            <Icon name="checklist" size={14} /> {t("rail.checks")}
          </h2>
          <button
            type="button"
            className="icon-btn icon-btn-quiet"
            aria-label={t("checksCard.close")}
            title={t("gallery.closeEsc")}
            data-testid="checks-close"
            data-check-fallback
            onClick={p.onClose}
          >
            <Icon name="close" size={14} />
          </button>
        </header>
      )}
      {!r ? (
        <p className="checks-note" data-testid="checks-running">
          {t("checksCard.checking")}
        </p>
      ) : r.findings.length || r.omitted?.length || r.notChecked?.retryStorm || r.notChecked?.cache ? (
        // Findings too many to list are counted here: a bounded result never reads as all clear.
        <p className="checks-note" data-testid="checks-summary">
          {[
            warnings.length ? t("checksCard.warningCount", { count: warnings.length }) : "",
            suggestions.length ? t("checksCard.suggestionCount", { count: suggestions.length }) : "",
            r.omitted?.length ? t("checksCard.notListed", { count: r.omitted.reduce((n, o) => n + o.count, 0) }) : "",
            r.notChecked?.retryStorm ? t("resilienceChecks.notChecked", { count: r.notChecked.retryStorm }) : "",
            r.notChecked?.cache ? t("cacheChecks.notChecked", { count: r.notChecked.cache }) : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : (
        <p className="checks-note checks-empty" data-testid="checks-empty">
          <Icon name="check" size={14} />{" "}
          {r.ran.length ? t("checksCard.clean", { count: r.ran.length }) : t("checksCard.empty")}
        </p>
      )}
      {/* One place in the tree, findings or none: a run that adds the first finding keeps focus on its link. */}
      {r && sims}
      {r && p.sweepRef && r.ran.length > 0 && (
        <WhatBreaks editor={p.editor} state={p.state} reveal={p.reveal} sweepRef={p.sweepRef} />
      )}
      {r && p.sweepRef && r.ran.length > 0 && !inChallenge() && (
        <div className="checks-sims">
          <div className="checks-sims-row">
            <button
              type="button"
              className="link-btn checks-sims-action"
              data-testid="checks-practise"
              onClick={requestPractise}
            >
              {t("menu.practise")}
            </button>
          </div>
        </div>
      )}
      {filter && (
        <div className="checks-filter" data-testid="checks-filter">
          <strong>{inside?.name ?? p.state.name(filter) ?? filter}</strong>
          <button
            type="button"
            className="link-btn"
            data-testid="checks-clear-filter"
            onClick={() => p.selection?.filter(null)}
          >
            {t("gallery.clearFilters")}
          </button>
        </div>
      )}
      {r && r.findings.length > 0 && (
        // Arrow keys between the rows' heads (each row's head is a button).
        // eslint-disable-next-line jsx-a11y/no-static-element-interactions
        <div className="checks-list" onKeyDown={onListKeys}>
          {group(t("checksCard.warnings"), warnings, "warnings")}
          {group(t("checksCard.suggestions"), suggestions, "suggestions")}
        </div>
      )}
      {r && (
        <footer className="checks-foot">
          {r.ignored.length > 0 && (
            <button
              type="button"
              className="link-btn"
              aria-expanded={foot === "ignored"}
              data-testid="checks-ignored-toggle"
              onClick={() => setFoot(foot === "ignored" ? null : "ignored")}
            >
              {t("checksCard.ignoredCount", { count: r.ignored.length })}
            </button>
          )}
          {r.off.length > 0 && (
            <button
              type="button"
              className="link-btn"
              aria-expanded={foot === "off"}
              data-testid="checks-off-toggle"
              onClick={() => setFoot(foot === "off" ? null : "off")}
            >
              {t("checksCard.offCount", { count: r.off.length })}
            </button>
          )}
          <button
            type="button"
            className="link-btn is-quiet"
            aria-expanded={foot === "about"}
            data-testid="checks-about-toggle"
            onClick={() => setFoot(foot === "about" ? null : "about")}
          >
            {t("checksCard.aboutChecks")}
          </button>
        </footer>
      )}
      {r && foot === "ignored" && (
        <ul className="checks-aside" data-testid="checks-ignored">
          {r.ignored.map((f) => {
            const reason = reasons.get(`${f.rule}:${f.target}`);
            return (
              <li key={f.id}>
                <span>
                  {presentFinding(f).title}
                  {reason && <em> {t("findings.quoted", { name: reason })}</em>}
                </span>
                <button
                  type="button"
                  className="link-btn"
                  data-testid={`check-unignore-${f.id}`}
                  onClick={() => unignore(p.editor, f.rule, f.target)}
                >
                  {t("checksCard.showAgain")}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {r && foot === "off" && (
        <ul className="checks-aside" data-testid="checks-off">
          {r.off.map((id) => (
            <li key={id}>
              <span>{ruleName(id)}</span>
              <button
                type="button"
                className="link-btn"
                data-testid={`check-turn-on-${id}`}
                onClick={() => turnOn(p.editor, id, ruleName(id))}
              >
                {t("checksCard.turnOn")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {foot === "about" && (
        <ul className="checks-aside is-about" data-testid="checks-about">
          {RULES.map(presentRule).map((rule) => (
            <li key={rule.id}>
              <span>
                <strong>{rule.name}.</strong> {rule.about}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The selection's findings at the top of the inspector, with their fixes. */
/** Targeted analysis stays in the downloaded Checks UI, outside the canvas's first view. */
export function TargetFindings({
  target,
  findings: listed,
  host,
  state,
}: {
  target: { id: string; diagram?: DiagramFile; result: CheckResult | null };
  findings: Finding[];
  host: RowHost & { open(): void };
  state: RowState;
}) {
  useLocale();
  const { id, diagram, result } = target;
  const [scoped, setScoped] = useState<{
    id: string;
    diagram: typeof diagram;
    findings?: Finding[];
    failed?: boolean;
  }>();
  const [attempt, retry] = useState(0);
  const [expanded, setExpanded] = useState<{ id: string; count: number }>({ id: "", count: 3 });
  const self = useRef<HTMLDivElement>(null);
  const focusNew = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusNew.current === null) return;
    self.current?.querySelectorAll<HTMLElement>("[data-check-head]")[focusNew.current]?.focus();
    focusNew.current = null;
  });
  const incomplete = !!result?.omitted?.some((entry) => REQUEST_RULES.some((rule) => rule === entry.rule));
  useEffect(() => {
    if (!diagram || !incomplete || state.stale) return;
    const controller = new AbortController();
    void awaitRequestChecks(diagram, { target: id, signal: controller.signal })
      .then((findings) => {
        if (!controller.signal.aborted) setScoped({ id, diagram, findings });
      })
      .catch(() => {
        if (!controller.signal.aborted) setScoped({ id, diagram, failed: true });
      });
    return () => controller.abort();
  }, [diagram, id, incomplete, state.stale, attempt]);
  const current = scoped?.id === id && scoped.diagram === diagram ? scoped : undefined;
  const additional =
    current?.findings?.filter(
      (f) =>
        !f.omitted &&
        !f.unchecked &&
        f.elements.includes(id) &&
        result?.ran.includes(f.rule) &&
        !diagram?.checks?.ignore?.some((entry) => entry.rule === f.rule && entry.target === f.target),
    ) ?? [];
  const findings = [...new Map([...listed, ...additional].map((f) => [f.id, f])).values()];
  const hasAdditional = additional.length > 0;
  const rank = useMemo(() => (diagram && hasAdditional ? readingRank(diagram) : undefined), [diagram, hasAdditional]);
  if (rank) findings.sort(orderFindings(rank));
  const partial = current?.findings?.some((f) => result?.ran.includes(f.rule) && (f.omitted || f.unchecked));
  const count = expanded.id === id ? expanded.count : 3;
  return (
    <div ref={self} className="insp-target-findings" data-testid="inspector-target-checks">
      {incomplete && !current?.findings && (
        <p className="insp-note" data-testid="inspector-target-checks-status">
          {current?.failed ? t("fileDialog.loadFailed") : t("common.loading")}
          {current?.failed && (
            <button
              type="button"
              className="link-btn"
              data-testid="inspector-target-checks-retry"
              onClick={() => retry((n) => n + 1)}
            >
              {t("common.retry")}
            </button>
          )}
        </p>
      )}
      {partial && (
        <p className="insp-note" data-testid="inspector-target-checks-incomplete">
          {t("workspaceChecks.targetIncomplete")}
        </p>
      )}
      {(findings.length > 0 || partial) && (
        <InspectorFindings findings={findings.slice(0, count)} host={host} state={state} />
      )}
      {findings.length > count && (
        <button
          type="button"
          className="link-btn"
          data-testid="inspector-target-checks-more"
          onClick={() => {
            focusNew.current = count;
            setExpanded({ id, count: count + 3 });
          }}
        >
          {t("planning.more")}
        </button>
      )}
    </div>
  );
}

export function InspectorFindings({
  findings,
  host,
  state,
}: {
  findings: Finding[];
  host: RowHost & { open(): void };
  state: RowState;
}) {
  useLocale();
  const self = useRef<HTMLDivElement>(null);
  // A new result can remove the focused finding and the one focus moved on to: focus goes to a survivor, or, when
  // the whole group goes, to the inspector's body (which stays), never the page.
  useSurvivingCheckFocus((el) =>
    self.current?.contains(el) ? self.current.closest<HTMLElement>("[data-check-fallback-scope]") : null,
  );
  useFallbackOnUnmount(self);
  return (
    <div ref={self} className="insp-findings" data-check-scope>
      <div
        className="insp-findings-list"
        role="list"
        aria-label={t("rail.checks")}
        data-testid="inspector-findings"
        data-stale={state.stale}
      >
        {findings.map((f) => (
          <FindingRow key={f.id} finding={f} host={host} state={state} compact testPrefix="inspector-check" />
        ))}
      </div>
      <button type="button" className="link-btn" data-testid="inspector-open-checks" onClick={host.open}>
        {t("checksCard.all")}
      </button>
    </div>
  );
}
