import { SimErrors } from "./validationContext";
import { editableProperties } from "./editableProperties";
import { ValidationInput, ValidationSelect } from "./validationFields";
import { useInteraction } from "../canvas/interaction";
import { DRILL_PRESETS, type DrillPreset } from "../model/faults";
import { faultTimelineProblem } from "../model/faultRuntime";
import { simulationProblem } from "../interop/native";
import { FaultStep } from "./FaultStep";
import {
  defaultFault,
  drillName,
  drillSteps,
  drillTargets,
  faultDiagram as configuredFaultDiagram,
  faultStepCaches,
  type PurgeConfiguration,
} from "./faults";
import { msg, t as translate, useLocale } from "../i18n";
import { tRich } from "../i18n/rich";
import { formatNumber } from "../i18n/number";
import { flowEdges } from "../model/relations";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { useStoreApi } from "@xyflow/react";
import type {
  DiagramFile,
  Expectation,
  MetricField,
  Simulation,
  TimelineAction,
  TimelineStep,
  TrafficProfile,
  TrafficShape,
} from "../model/types";
import type { LiveState } from "./controller";
import { useLive } from "./context";
import { blankSimulation, defaultShape, knownMessageTypes } from "./simDrafts";
import { suggestedMessageType, uniqueSimId } from "./storm";
import { simulationWarnings, simulationFieldErrors, type SimWarning } from "./validate";
import { Sparkline } from "./TrafficSparkline";
import { LiveIcon } from "./icons";
import { TrafficDialog } from "../traffic/lazyTrafficDialog";
import { formatSeconds } from "./format";
import { usePanelEscape } from "./usePanelEscape";
import type { ElementHandle } from "../canvas/interaction/types";

interface Props {
  opener?: ElementHandle | null;
  /** Simulation to open for editing; null shows the list. */
  initial: Simulation | null;
  state: LiveState;
  onClose: () => void;
  onRun: (sim: Simulation) => void;
  onSave: (sim: Simulation) => void;
  onDelete: (id: string) => void;
  /** A simulation from the list was opened for editing (the live bar then shows it, not free play). */
  onOpen?: (sim: Simulation) => void;
  /** Retain the working copy when the inspector temporarily takes this panel's place. */
  onDraftChange?: (sim: Simulation | null) => void;
  /**
   * The working copy's own edit command, for a change made outside the panel to the run it shows (a tutorial's
   * repair): `edit` gets the copy with the learner's pending edits and returns it changed. Run and Save are unchanged.
   */
  onEditCommand?: (command: ((id: string, edit: (sim: Simulation) => Simulation) => void) | null) => void;
}

type PickFor = "traffic" | "focus" | "step";
type Picker = { target: PickFor; apply: (nodeId: string) => void } | null;

const SHAPES: { kind: TrafficShape["kind"]; label: () => string }[] = [
  { kind: "burst", label: msg("simPanel.burst") },
  { kind: "constant", label: msg("simPanel.constant") },
  { kind: "ramp", label: msg("simPanel.ramp") },
  { kind: "spike", label: msg("simPanel.spike") },
];
const ACTIONS: { value: Exclude<TimelineAction["do"], "fault">; label: () => string }[] = [
  { value: "note", label: msg("fault.note") },
  { value: "status", label: msg("simPanel.setStatus") },
  { value: "props", label: msg("simPanel.changeProp") },
  { value: "inject", label: msg("simPanel.inject") },
  { value: "trace", label: msg("simPanel.trace") },
];
const FIELDS: { value: MetricField; label: () => string }[] = [
  { value: "hitRatio", label: msg("cache.hitMetric") },
  { value: "originOffload", label: msg("cache.offloadMetric") },
  { value: "originFetches", label: msg("cache.fetchMetric") },
  { value: "itemFetches", label: msg("cache.itemMetric") },
  { value: "p95", label: msg("cache.p95Metric") },
  { value: "p50", label: msg("latency.p50Metric") },
  { value: "processed", label: msg("simPanel.processed") },
  { value: "backlog", label: msg("simPanel.backlog") },
  { value: "lag", label: msg("simPanel.lag") },
  { value: "inFlight", label: msg("simPanel.inFlight") },
  { value: "failed", label: msg("simPanel.failed") },
  { value: "retried", label: msg("resilience.retriedMetric") },
  { value: "amplification", label: msg("resilience.amplificationMetric") },
  { value: "goodput", label: msg("resilience.goodputMetric") },
  { value: "degraded", label: msg("fallback.metric") },
  { value: "shortCircuited", label: msg("resilienceChecks.shortCircuitedMetric") },
  { value: "shed", label: msg("resilienceChecks.shedMetric") },
  { value: "timedOut", label: msg("threads.timedOutMetric") },
  { value: "deadLettered", label: msg("simPanel.deadLettered") },
  { value: "threadsBusy", label: msg("threads.busyMetric") },
  { value: "threadsWaiting", label: msg("threads.waitingMetric") },
  { value: "dropped", label: msg("simPanel.dropped") },
  { value: "blocked", label: msg("simPanel.blocked") },
  { value: "rejected", label: msg("admission.rejectedMetric") },
  { value: "throughput", label: msg("simPanel.throughput") },
];
const OPS: Expectation["op"][] = ["==", ">=", ">", "<=", "<"];
const WHENS: { value: NonNullable<Expectation["when"]>; label: () => string }[] = [
  { value: "end", label: msg("simPanel.atEnd") },
  { value: "always", label: msg("simPanel.always") },
  { value: "eventually", label: msg("simPanel.eventually") },
  { value: "at", label: msg("simPanel.atTime") },
];

const sec = (ms: number | undefined) => Math.round(((ms ?? 0) / 1000) * 100) / 100;
const ms = (s: number) => Math.max(0, Math.round((Number.isFinite(s) ? s : 0) * 1000));
const num = (v: string) => (v.trim() === "" ? 0 : Number(v));

/**
 * Right-side drawer to create and edit the diagram's saved simulations. Edits a working copy;
 * Save writes it through the editor (one undo step) and Run plays it immediately, saved or not.
 */
export function SimPanel({
  initial,
  state,
  onClose,
  onRun,
  onSave,
  onDelete,
  onOpen,
  onDraftChange,
  onEditCommand,
  opener,
}: Props) {
  const locale = useLocale();
  const ui = useLive();
  const interaction = useInteraction();
  const diagram = ui.diagram();
  const [sim, setSim] = useState<Simulation | null>(() => (initial ? structuredClone(initial) : null));
  const stepCaches = useMemo(
    () => (sim ? faultStepCaches(diagram, sim) : new Map<number, PurgeConfiguration>()),
    [diagram, sim],
  );
  const faultDiagram = sim ? configuredFaultDiagram(diagram, sim) : diagram;
  useLayoutEffect(() => onDraftChange?.(sim), [sim, onDraftChange]);
  useLayoutEffect(() => {
    if (!onEditCommand) return;
    onEditCommand((id, edit) => setSim((s) => (s?.id === id ? edit(s) : s)));
    return () => onEditCommand(null);
  }, [onEditCommand]);
  const [picker, setPicker] = useState<Picker>(null);
  /** The traffic entry whose stages come from a CSV file, while that dialog is open. */
  const [csv, setCsv] = useState<number | null>(null);
  const timelineRef = useRef<HTMLDetailsElement>(null);
  const saved = sim ? ui.simulations.find((s) => s.id === sim.id) : undefined;
  const dirty = !!sim && (!saved || JSON.stringify(saved) !== JSON.stringify(sim));
  // `locale`: these say their problems in the language on screen.
  /* eslint-disable react-hooks/exhaustive-deps */
  const warnings = useMemo(() => (sim ? simulationWarnings(sim, diagram) : []), [sim, diagram, locale]);
  const fieldErrors = useMemo(() => (sim ? simulationFieldErrors(sim, diagram) : []), [sim, diagram, locale]);
  const invalid = useMemo(
    () => (sim ? (fieldErrors[0]?.text ?? simulationProblem(sim) ?? faultTimelineProblem(diagram, sim)) : undefined),
    [sim, diagram, fieldErrors],
  );
  /* eslint-enable react-hooks/exhaustive-deps */
  const types = useMemo(() => knownMessageTypes(diagram), [diagram]);
  const invalidFields = useMemo(() => new Set(fieldErrors.map((error) => error.field)), [fieldErrors]);

  usePickNode(picker, () => setPicker(null));
  // Esc cancels a node pick first, then closes the panel.
  usePanelEscape(
    onClose,
    () => {
      if (!picker) return false;
      setPicker(null);
      return true;
    },
    opener,
  );
  useLayoutEffect(() => {
    interaction?.dispatch({ type: "panel.field", panel: "sim-panel", field: "sim-panel-heading" });
  }, [interaction]);

  const edit = (fn: (draft: Simulation) => void) =>
    setSim((s) => {
      if (!s) return s;
      const next = structuredClone(s);
      fn(next);
      return next;
    });

  const running = state.simulation?.id === sim?.id;

  return (
    <SimErrors value={invalidFields}>
      <aside className="lv-panel" data-testid="sim-panel" data-editor-overlay aria-label={translate("simPanel.title")}>
        <header className="lv-panel-head">
          {sim ? (
            <button
              className="lv-btn"
              onClick={() => setSim(null)}
              title={translate("simPanel.all")}
              aria-label={translate("simPanel.all")}
              data-testid="sim-panel-back"
            >
              <LiveIcon name="chevron" size={13} className="lv-rot90" />
            </button>
          ) : (
            <LiveIcon name="storm" size={16} />
          )}
          <strong tabIndex={-1} data-testid="sim-panel-heading">
            {sim ? (saved ? translate("simPanel.edit") : translate("simPanel.new")) : translate("simPanel.title")}
          </strong>
          {dirty && (
            <span className="lv-dirty" data-testid="sim-panel-dirty">
              {translate("simPanel.unsaved")}
            </span>
          )}
          <button
            className="lv-btn lv-panel-close"
            onClick={onClose}
            aria-label={translate("common.close")}
            data-testid="sim-panel-close"
          >
            <LiveIcon name="close" size={13} />
          </button>
        </header>

        {picker && (
          <div className="lv-picking" data-testid="sim-panel-picking">
            <LiveIcon name="target" size={14} />{" "}
            {tRich("simPanel.picking", { target: picker.target, b: (chunks) => <b>{chunks}</b> })}
            <button className="link-btn" onClick={() => setPicker(null)}>
              {translate("common.cancel")}
            </button>
          </div>
        )}

        {!sim ? (
          <SimList
            onEdit={(s) => {
              setSim(structuredClone(s));
              onOpen?.(s);
            }}
            onNew={() => setSim(blankSimulation(diagram))}
            onRun={onRun}
            running={state.simulation?.id ?? null}
          />
        ) : (
          <div className="lv-panel-body">
            <ValidationInput
              className="lv-title-input"
              value={sim.title}
              placeholder={translate("simPanel.name")}
              aria-label={translate("inspector.title")}
              onChange={(e) => edit((d) => void (d.title = e.target.value))}
              data-testid="sim-panel-title"
              name="sim-title"
            />

            <Section
              title={translate("simPanel.traffic")}
              count={sim.traffic.length}
              warn={warnings.some((w) => w.where.startsWith("traffic"))}
            >
              {sim.traffic.map((p, i) => (
                <TrafficCard
                  key={i}
                  index={i}
                  profile={p}
                  diagram={diagram}
                  types={types}
                  warnings={warnings.filter((w) => w.where === `traffic:${p.id}`)}
                  onChange={(next) => edit((d) => void (d.traffic[i] = next))}
                  onRemove={() => edit((d) => void d.traffic.splice(i, 1))}
                  onPick={(apply) => setPicker({ target: "traffic", apply })}
                  onCsv={() => setCsv(i)}
                />
              ))}
              <button
                className="lv-add"
                onClick={() =>
                  edit((d) => {
                    const node = diagram.nodes[0]?.id ?? "";
                    d.traffic.push({
                      id: uniqueSimId(
                        "traffic",
                        d.traffic.map((t) => t.id),
                      ),
                      node,
                      messageType: node ? suggestedMessageType(diagram, node) : undefined,
                      shape: defaultShape("burst"),
                    });
                  })
                }
                data-testid="sim-panel-add-traffic"
              >
                <LiveIcon name="plus" size={13} /> {translate("simPanel.addTraffic")}
              </button>
            </Section>

            <Disclosure
              id="timeline"
              ref={timelineRef}
              title={translate("simPanel.timeline")}
              hint={translate("simPanel.timelineHint")}
              count={sim.timeline?.length ?? 0}
              warn={
                warnings.some((w) => w.where.startsWith("timeline")) ||
                fieldErrors.some((error) => error.field.startsWith("sim-panel-step-"))
              }
            >
              {(sim.timeline ?? []).map((step, i) => (
                <StepRow
                  key={i}
                  index={i}
                  step={step}
                  diagram={diagram}
                  purge={stepCaches.get(i)}
                  types={types}
                  warnings={warnings.filter((w) => w.where === `timeline:${i}`)}
                  onChange={(next) => edit((d) => void (d.timeline![i] = next))}
                  onRemove={() => edit((d) => void d.timeline!.splice(i, 1))}
                  onPick={(target, apply) => setPicker({ target, apply })}
                />
              ))}
              <ValidationSelect
                className="lv-add"
                value=""
                aria-label={translate("fault.addStep")}
                onChange={(event) => {
                  const preset = event.target.value;
                  if (!preset) return;
                  if (preset !== "note" && !drillTargets(preset as DrillPreset, faultDiagram).length) return;
                  edit((d) => {
                    const last = d.timeline?.at(-1)?.atMs ?? -2000;
                    const action: TimelineAction = { do: "note", text: "", focus: [] };
                    (d.timeline ??= []).push(
                      ...(preset === "note"
                        ? [{ atMs: last + 2000, action }]
                        : drillSteps(preset as DrillPreset, faultDiagram, last + 2000)),
                    );
                  });
                }}
                data-testid="sim-panel-add-step"
              >
                <option value="">{translate("fault.addStep")}</option>
                <option value="note">{translate("fault.note")}</option>
                <optgroup label={translate("fault.presets")}>
                  {DRILL_PRESETS.map((preset) => (
                    <option
                      key={preset}
                      value={preset}
                      disabled={!drillTargets(preset, faultDiagram).length}
                      data-testid={`sim-panel-preset-${preset}`}
                    >
                      {drillTargets(preset, faultDiagram).length
                        ? drillName(preset)
                        : translate("fault.unavailablePreset", {
                            name: drillName(preset),
                            reason:
                              preset === "zone-outage"
                                ? translate("fault.needsBoundary")
                                : preset === "region-connectivity"
                                  ? translate("fault.needsLink")
                                  : preset === "cold-cache"
                                    ? translate("cache.needsRules")
                                    : preset === "dependency-outage"
                                      ? translate("fault.needsDependency")
                                      : preset === "deployment"
                                        ? translate("fault.needsDeployable")
                                        : translate("fault.needsNode"),
                          })}
                    </option>
                  ))}
                </optgroup>
              </ValidationSelect>
            </Disclosure>

            <Disclosure
              id="expectations"
              title={translate("simPanel.expectations")}
              hint={translate("simPanel.expectationsHint")}
              count={sim.expectations?.length ?? 0}
              warn={warnings.some((w) => w.where.startsWith("expectation"))}
            >
              {(sim.expectations ?? []).map((e, i) => (
                <ExpectationRow
                  key={i}
                  index={i}
                  exp={e}
                  diagram={diagram}
                  live={
                    state.simulation?.id === sim.id ? state.run?.expectations.find((x) => x.id === e.id) : undefined
                  }
                  warnings={warnings.filter((w) => w.where === `expectation:${e.id}`)}
                  onChange={(next) => edit((d) => void (d.expectations![i] = next))}
                  onRemove={() => edit((d) => void d.expectations!.splice(i, 1))}
                />
              ))}
              <button
                className="lv-add"
                onClick={() =>
                  edit((d) => {
                    const list = (d.expectations ??= []);
                    const sink = lastNode(diagram);
                    list.push({
                      id: uniqueSimId(
                        "check",
                        list.map((x) => x.id),
                      ),
                      // eslint-disable-next-line local/no-literal-ui-text -- an expectation's label, saved in the diagram
                      label: "Everything arrives",
                      metric: sink ? { node: sink, field: "processed" } : { system: "inSystem" },
                      op: sink ? ">=" : "==",
                      value: sink ? 1 : 0,
                      when: "end",
                    });
                  })
                }
                data-testid="sim-panel-add-expectation"
              >
                <LiveIcon name="plus" size={13} /> {translate("simPanel.addExpectation")}
              </button>
            </Disclosure>

            <Disclosure id="details" title={translate("hover.details")} hint={translate("simPanel.detailsHint")}>
              <Field label={translate("inspector.description")}>
                <textarea
                  value={sim.description ?? ""}
                  rows={2}
                  placeholder={translate("simPanel.descriptionHint")}
                  onChange={(e) => edit((d) => void (d.description = e.target.value || undefined))}
                  data-testid="sim-panel-description"
                  name="sim-description"
                />
              </Field>
              <div className="lv-row2">
                <Field label={translate("simPanel.seed")}>
                  <ValidationInput
                    type="number"
                    value={sim.seed ?? ""}
                    onChange={(e) =>
                      edit((d) => void (d.seed = e.target.value === "" ? undefined : Math.floor(num(e.target.value))))
                    }
                    data-testid="sim-panel-seed"
                    name="sim-seed"
                  />
                </Field>
                <Field label={translate("simPanel.stopAfter")} hint={translate("simPanel.stopAfterHint")}>
                  <ValidationInput
                    type="number"
                    min={0}
                    step={1}
                    value={sim.durationMs === undefined ? "" : sec(sim.durationMs)}
                    onChange={(e) =>
                      edit((d) => void (d.durationMs = e.target.value === "" ? undefined : ms(num(e.target.value))))
                    }
                    data-testid="sim-panel-duration"
                    name="sim-duration"
                  />
                </Field>
              </div>
              {!saved && (
                <Field label={translate("simPanel.id")}>
                  <ValidationInput
                    className="mono"
                    value={sim.id}
                    onChange={(e) =>
                      edit((d) => void (d.id = e.target.value.replace(/[^a-z0-9-]/gi, "-").toLowerCase()))
                    }
                    data-testid="sim-panel-id"
                    name="sim-id"
                  />
                </Field>
              )}
            </Disclosure>

            <div
              className={invalid ? "lv-warnings" : undefined}
              id="sim-panel-invalid"
              role="status"
              aria-live="polite"
              aria-atomic="true"
              data-testid="sim-panel-invalid"
            >
              {fieldErrors.length
                ? fieldErrors.map((error) =>
                    error.field.endsWith("-fault-rule") ? (
                      <p key={error.field}>
                        <button
                          className="link-btn"
                          data-testid={`${error.field}-repair`}
                          onClick={() => {
                            const timeline = timelineRef.current;
                            if (!timeline) return;
                            timeline.open = true;
                            interaction?.dispatch({ type: "panel.field", panel: "sim-panel", field: error.field });
                          }}
                        >
                          {error.text}
                        </button>
                      </p>
                    ) : (
                      <p key={error.field} id={`${error.field}-error`}>
                        {error.text}
                      </p>
                    ),
                  )
                : invalid}
            </div>
            {warnings.length > 0 && (
              <ul className="lv-warnings" data-testid="sim-panel-warnings">
                {warnings.map((w, i) => (
                  <li key={i}>
                    <LiveIcon name="warn" size={13} /> {w.text}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {sim && (
          <footer className="lv-panel-foot">
            {saved && (
              <button
                className="btn lv-danger"
                onClick={() => {
                  onDelete(sim.id);
                  setSim(null);
                }}
                data-testid="sim-panel-delete"
                title={translate("simPanel.delete")}
              >
                <LiveIcon name="trash" size={13} />
              </button>
            )}
            <span className="lv-grow" />
            <button
              className="btn"
              onClick={() => onRun(sim)}
              disabled={!!invalid}
              aria-describedby={invalid ? "sim-panel-invalid" : undefined}
              data-testid="sim-panel-run"
              title={running ? translate("simPanel.restart") : translate("simPanel.play")}
            >
              <LiveIcon name="play" size={11} /> {running ? translate("simPanel.runAgain") : translate("simPanel.run")}
            </button>
            <button
              className="btn btn-primary"
              onClick={() => onSave(sim)}
              disabled={!dirty || !sim.title.trim() || !sim.id || !!invalid}
              aria-describedby={invalid ? "sim-panel-invalid" : undefined}
              data-testid="sim-panel-save"
            >
              <LiveIcon name="save" size={13} /> {translate("file.save")}
            </button>
          </footer>
        )}
        {csv !== null && sim?.traffic[csv] && (
          <TrafficDialog
            target={{ simulation: sim, index: csv, diagram, onUse: setSim }}
            onClose={() => setCsv(null)}
          />
        )}
      </aside>
    </SimErrors>
  );
}

function lastNode(d: DiagramFile): string | undefined {
  const edges = flowEdges(d.edges);
  const from = new Set(edges.map((e) => e.from));
  return d.nodes.find((n) => !from.has(n.id) && edges.some((e) => e.to === n.id))?.id ?? d.nodes.at(-1)?.id;
}

/** While a picker is active, the next click on a diagram node chooses it (instead of selecting it). */
function usePickNode(picker: Picker, done: () => void) {
  const store = useStoreApi();
  const ref = useRef({ picker, done });
  useLayoutEffect(() => {
    ref.current = { picker, done };
  });
  useEffect(() => {
    const root = store.getState().domNode;
    if (!picker || !root) return;
    root.dataset.livePicking = "1";
    const onClick = (e: MouseEvent) => {
      const el =
        e.target instanceof Element ? e.target.closest<HTMLElement>(".react-flow__node-diagram[data-id]") : null;
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      ref.current.picker?.apply(el.dataset.id!);
      ref.current.done();
    };
    root.addEventListener("click", onClick, true);
    return () => {
      delete root.dataset.livePicking;
      root.removeEventListener("click", onClick, true);
    };
  }, [picker, store]);
}

function SimList({
  onEdit,
  onNew,
  onRun,
  running,
}: {
  onEdit: (s: Simulation) => void;
  onNew: () => void;
  onRun: (s: Simulation) => void;
  running: string | null;
}) {
  const ui = useLive();
  const list = [...ui.simulations];
  if (ui.draft && !list.some((s) => s.id === ui.draft!.id)) list.push(ui.draft);
  return (
    <div className="lv-panel-body" data-testid="sim-panel-list">
      {list.length === 0 && <p className="lv-empty">{tRich("simPanel.empty", { b: (chunks) => <b>{chunks}</b> })}</p>}
      {list.map((s) => (
        <div
          key={s.id}
          className={`lv-sim-item${running === s.id ? " is-running" : ""}`}
          data-testid={`sim-panel-item-${s.id}`}
        >
          <button className="lv-sim-main" onClick={() => onEdit(s)} data-testid={`sim-panel-edit-${s.id}`}>
            <strong>
              {s.title}
              {ui.draft?.id === s.id && <span className="lv-dirty">{translate("simPanel.unsaved")}</span>}
            </strong>
            {s.description && <span>{s.description}</span>}
            <small className="mono">
              {[
                translate("simPanel.trafficCount", { count: s.traffic.length }),
                translate("simPanel.stepCount", { count: s.timeline?.length ?? 0 }),
                translate("simPanel.checkCount", { count: s.expectations?.length ?? 0 }),
              ].join(" · ")}
            </small>
          </button>
          <button
            className="lv-btn"
            onClick={() => onRun(s)}
            title={translate("simPanel.run")}
            aria-label={translate("simPanel.runName", { name: s.title })}
            data-testid={`sim-panel-run-${s.id}`}
          >
            <LiveIcon name="play" size={12} />
          </button>
        </div>
      ))}
      <button className="lv-add" onClick={onNew} data-testid="sim-panel-new">
        <LiveIcon name="plus" size={13} /> {translate("simPanel.new")}
      </button>
    </div>
  );
}

function Section({
  title,
  count,
  warn,
  children,
}: {
  title: string;
  count?: number;
  warn?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="lv-section">
      <h4>
        {title}
        {count !== undefined && <span>{count}</span>}
        {warn && <LiveIcon name="warn" size={12} className="lv-warn-icon" />}
      </h4>
      {children}
    </section>
  );
}

/** A collapsible group, closed by default: the common path never needs it. */
function Disclosure({
  id,
  ref,
  title,
  hint,
  count,
  warn,
  children,
}: {
  id: string;
  ref?: Ref<HTMLDetailsElement>;
  title: string;
  hint?: string;
  count?: number;
  warn?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      ref={ref}
      className="lv-disclosure"
      data-testid={`sim-panel-section-${id}`}
      data-warning={warn || undefined}
    >
      <summary data-testid={`sim-panel-section-${id}-toggle`}>
        <LiveIcon name="chevron" size={12} className="lv-disclosure-chevron" />
        <span className="lv-disclosure-title">{title}</span>
        {count !== undefined && count > 0 && <span className="lv-disclosure-count">{count}</span>}
        {warn && <LiveIcon name="warn" size={12} className="lv-warn-icon" />}
        {hint && <small>{hint}</small>}
      </summary>
      <div className="lv-disclosure-body">{children}</div>
    </details>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="lv-field">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      {children}
    </label>
  );
}

function NodeSelect({
  value,
  diagram,
  onChange,
  onPick,
  testId,
  allowEmpty,
  label,
}: {
  value: string;
  diagram: DiagramFile;
  onChange: (id: string) => void;
  onPick?: () => void;
  testId: string;
  allowEmpty?: boolean;
  label?: string;
}) {
  const missing = !!value && !diagram.nodes.some((n) => n.id === value);
  return (
    <div className="lv-node-select">
      <ValidationSelect
        value={value}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
        data-testid={testId}
        name={testId}
        className={missing ? "is-missing" : undefined}
      >
        {(allowEmpty || !value) && <option value="">{translate("simPanel.chooseNode")}</option>}
        {missing && <option value={value}>{translate("simPanel.missing", { name: value })}</option>}
        {diagram.nodes.map((n) => (
          <option key={n.id} value={n.id}>
            {n.label || n.id}
          </option>
        ))}
      </ValidationSelect>
      {onPick && (
        <button
          type="button"
          className="lv-btn"
          onClick={onPick}
          title={translate("simPanel.pick")}
          aria-label={translate("simPanel.pick")}
          data-testid={`${testId}-pick`}
        >
          <LiveIcon name="target" size={13} />
        </button>
      )}
    </div>
  );
}

function Warnings({ list }: { list: SimWarning[] }) {
  if (!list.length) return null;
  return (
    <div className="lv-inline-warn">
      {list.map((w, i) => (
        <span key={i}>
          <LiveIcon name="warn" size={12} /> {w.text}
        </span>
      ))}
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  testId,
  step = 1,
  min = 0,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  testId: string;
  step?: number;
  min?: number;
}) {
  return (
    <Field label={label}>
      <ValidationInput
        type="number"
        value={value}
        step={step}
        min={min}
        onChange={(e) => onChange(num(e.target.value))}
        data-testid={testId}
        name={testId}
      />
    </Field>
  );
}

interface TrafficCardProps {
  index: number;
  profile: TrafficProfile;
  diagram: DiagramFile;
  types: string[];
  warnings: SimWarning[];
  onChange: (p: TrafficProfile) => void;
  onRemove: () => void;
  onPick: (apply: (id: string) => void) => void;
  onCsv: () => void;
}

function TrafficCard({
  index,
  profile: p,
  diagram,
  types,
  warnings,
  onChange,
  onRemove,
  onPick,
  onCsv,
}: TrafficCardProps) {
  const t = `sim-panel-traffic-${index}`;
  const set = (patch: Partial<TrafficProfile>) => onChange({ ...p, ...patch });
  const shape = (patch: Partial<TrafficShape>) => onChange({ ...p, shape: { ...p.shape, ...patch } as TrafficShape });
  const s = p.shape;
  return (
    <div className="lv-card" data-testid={t}>
      <div className="lv-card-head">
        <ValidationInput
          className="lv-card-title"
          value={p.label ?? ""}
          placeholder={translate("simPanel.trafficNumber", { number: index + 1 })}
          onChange={(e) => set({ label: e.target.value || undefined })}
          data-testid={`${t}-label`}
          name={`${t}-label`}
        />
        <button
          className="lv-btn"
          onClick={onRemove}
          aria-label={translate("simPanel.removeTraffic")}
          data-testid={`${t}-remove`}
        >
          <LiveIcon name="trash" size={13} />
        </button>
      </div>
      <div className="lv-row2">
        <Field label={translate("simPanel.startsAt")}>
          <NodeSelect
            value={p.node}
            diagram={diagram}
            testId={`${t}-node`}
            onChange={(node) => set({ node })}
            onPick={() => onPick((node) => set({ node }))}
          />
        </Field>
        <Field label={translate("inspector.messageType")}>
          <ValidationInput
            list={`${t}-types`}
            className="mono"
            value={p.messageType ?? ""}
            placeholder={translate("inspector.default")}
            onChange={(e) => set({ messageType: e.target.value || undefined })}
            data-testid={`${t}-type`}
            name={`${t}-type`}
          />
          <datalist id={`${t}-types`}>
            {types.map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
        </Field>
      </div>
      {s.kind === "burst" ? (
        <div className="lv-row2">
          <NumberField
            label={translate("messageTypes.messages")}
            value={s.count}
            min={1}
            onChange={(v) => shape({ count: Math.floor(v) })}
            testId={`${t}-count`}
          />
          <NumberField
            label={translate("simPanel.over")}
            step={0.5}
            value={sec(s.spreadMs)}
            onChange={(v) => shape({ spreadMs: ms(v) })}
            testId={`${t}-spread`}
          />
        </div>
      ) : (
        <p className="lv-summary" data-testid={`${t}-summary`}>
          {shapeSummary(s)}
        </p>
      )}
      <details className="lv-advanced" open={s.kind !== "burst" || undefined} data-testid={`${t}-advanced`}>
        <summary data-testid={`${t}-advanced-toggle`}>
          <LiveIcon name="chevron" size={11} className="lv-disclosure-chevron" />
          {translate("simPanel.shapeTiming")}
        </summary>
        <div className="lv-seg" role="radiogroup" aria-label={translate("simPanel.trafficShape")}>
          {/* In pairs: long words go two by two, never three and one. */}
          {[SHAPES.slice(0, 2), SHAPES.slice(2)].map((pair) => (
            <div key={pair[0].kind} role="presentation">
              {pair.map((k) => (
                <button
                  key={k.kind}
                  role="radio"
                  aria-checked={s.kind === k.kind}
                  className={s.kind === k.kind ? "is-on" : undefined}
                  onClick={() => s.kind !== k.kind && set({ shape: defaultShape(k.kind, s) })}
                  data-testid={`${t}-kind-${k.kind}`}
                >
                  {k.label()}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="lv-shape">
          {s.kind === "burst" && (
            <>
              <NumberField
                label={translate("simPanel.at")}
                step={0.5}
                value={sec(s.atMs)}
                onChange={(v) => shape({ atMs: ms(v) })}
                testId={`${t}-at`}
              />
            </>
          )}
          {s.kind === "constant" && (
            <>
              <NumberField
                label={translate("simPanel.rate")}
                value={s.ratePerSec}
                onChange={(v) => shape({ ratePerSec: v })}
                testId={`${t}-rate`}
              />
              <NumberField
                label={translate("simPanel.from")}
                step={0.5}
                value={sec(s.fromMs)}
                onChange={(v) => shape({ fromMs: ms(v) })}
                testId={`${t}-from`}
              />
              <NumberField
                label={translate("simPanel.for")}
                step={0.5}
                value={sec(s.durationMs)}
                onChange={(v) => shape({ durationMs: ms(v) })}
                testId={`${t}-duration`}
              />
            </>
          )}
          {s.kind === "spike" && (
            <>
              <NumberField
                label={translate("simPanel.base")}
                value={s.baseRate}
                onChange={(v) => shape({ baseRate: v })}
                testId={`${t}-base`}
              />
              <NumberField
                label={translate("simPanel.peak")}
                value={s.peakRate}
                onChange={(v) => shape({ peakRate: v })}
                testId={`${t}-peak`}
              />
              <NumberField
                label={translate("simPanel.peakAt")}
                step={0.5}
                value={sec(s.atMs)}
                onChange={(v) => shape({ atMs: ms(v) })}
                testId={`${t}-at`}
              />
              <NumberField
                label={translate("simPanel.peakFor")}
                step={0.5}
                value={sec(s.peakMs)}
                onChange={(v) => shape({ peakMs: ms(v) })}
                testId={`${t}-peak-for`}
              />
              <NumberField
                label={translate("simPanel.total")}
                step={0.5}
                value={sec(s.durationMs)}
                onChange={(v) => shape({ durationMs: ms(v) })}
                testId={`${t}-duration`}
              />
            </>
          )}
          {s.kind === "ramp" && (
            <>
              <NumberField
                label={translate("simPanel.startRate")}
                value={s.startRate ?? 0}
                onChange={(v) => shape({ startRate: v })}
                testId={`${t}-start-rate`}
              />
              <NumberField
                label={translate("simPanel.from")}
                step={0.5}
                value={sec(s.fromMs)}
                onChange={(v) => shape({ fromMs: ms(v) })}
                testId={`${t}-from`}
              />
              <div className="lv-stages">
                {s.stages.map((st, i) => (
                  <div className="lv-stage" key={i}>
                    <span className="mono">{i + 1}</span>
                    {tRich("simPanel.stage", {
                      time: () => (
                        <ValidationInput
                          type="number"
                          value={sec(st.durationMs)}
                          step={0.5}
                          min={0}
                          aria-label={translate("simPanel.stageSeconds")}
                          onChange={(e) =>
                            shape({
                              stages: s.stages.map((x, j) =>
                                j === i ? { ...x, durationMs: ms(num(e.target.value)) } : x,
                              ),
                            })
                          }
                          data-testid={`${t}-stage-${i}-duration`}
                          name={`${t}-stage-${i}-duration`}
                        />
                      ),
                      rate: () => (
                        <ValidationInput
                          type="number"
                          value={st.targetRate}
                          min={0}
                          aria-label={translate("simPanel.stageRate")}
                          onChange={(e) =>
                            shape({
                              stages: s.stages.map((x, j) => (j === i ? { ...x, targetRate: num(e.target.value) } : x)),
                            })
                          }
                          data-testid={`${t}-stage-${i}-rate`}
                          name={`${t}-stage-${i}-rate`}
                        />
                      ),
                      unit: (chunks) => <small>{chunks}</small>,
                    })}
                    <button
                      className="lv-btn"
                      onClick={() => shape({ stages: s.stages.filter((_, j) => j !== i) })}
                      aria-label={translate("simPanel.removeStage")}
                      disabled={s.stages.length < 2}
                    >
                      <LiveIcon name="close" size={11} />
                    </button>
                  </div>
                ))}
                <button
                  className="link-btn"
                  onClick={() =>
                    shape({
                      stages: [...s.stages, { durationMs: 2000, targetRate: s.stages.at(-1)?.targetRate ?? 10 }],
                    })
                  }
                  data-testid={`${t}-add-stage`}
                >
                  {translate("simPanel.addStage")}
                </button>
              </div>
            </>
          )}
        </div>
        <Sparkline shape={s} testId={`${t}-sparkline`} />
        <button className="link-btn" onClick={onCsv} data-testid={`${t}-csv`}>
          {translate("simPanel.fromCsv")}
        </button>
      </details>
      <Warnings list={warnings} />
    </div>
  );
}

const perSecond = (rate: number) => translate("cache.perSecond", { rate });

/** One line describing a non-burst shape, e.g. "20/s for 5 s from 0 s". */
function shapeSummary(s: TrafficShape): string {
  switch (s.kind) {
    case "burst":
      return translate("simPanel.burstSummary", { count: s.count, time: formatSeconds(s.spreadMs ?? 0) });
    case "constant":
      return translate("simPanel.constantSummary", {
        rate: perSecond(s.ratePerSec),
        time: formatSeconds(s.durationMs),
        start: formatSeconds(s.fromMs ?? 0),
      });
    case "ramp":
      return translate("simPanel.rampSummary", {
        rate: perSecond(s.startRate ?? 0),
        rates: s.stages.map((x) => perSecond(x.targetRate)).join(" → "),
      });
    case "spike":
      return translate("simPanel.spikeSummary", {
        rate: perSecond(s.baseRate),
        peak: perSecond(s.peakRate),
        time: formatSeconds(s.atMs),
      });
  }
}

interface StepRowProps {
  index: number;
  step: TimelineStep;
  diagram: DiagramFile;
  purge?: PurgeConfiguration;
  types: string[];
  warnings: SimWarning[];
  onChange: (s: TimelineStep) => void;
  onRemove: () => void;
  onPick: (target: PickFor, apply: (id: string) => void) => void;
}

function StepRow({ index, step, diagram, purge, types, warnings, onChange, onRemove, onPick }: StepRowProps) {
  const t = `sim-panel-step-${index}`;
  const a = step.action;
  const setAction = (action: TimelineAction) => onChange({ ...step, action });
  const switchTo = (kind: TimelineAction["do"]) => {
    const node = "node" in a ? a.node : ((a.do === "note" ? a.focus?.[0] : undefined) ?? diagram.nodes[0]?.id ?? "");
    if (kind === "fault") setAction({ do: "fault", fault: defaultFault("boundary", diagram) });
    if (kind === "note") setAction({ do: "note", text: "", focus: node ? [node] : [] });
    if (kind === "status") setAction({ do: "status", node, status: "down" });
    if (kind === "props") setAction({ do: "props", node, props: { latencyMs: 1000 } });
    if (kind === "inject")
      setAction({ do: "inject", node, count: 10, messageType: suggestedMessageType(diagram, node) });
    if (kind === "trace") setAction({ do: "trace", node });
  };
  const labels = new Map(diagram.nodes.map((n) => [n.id, n.label || n.id]));
  const propKey = a.do === "props" ? (Object.keys(a.props)[0] ?? "latencyMs") : "latencyMs";

  return (
    <div className={`lv-card lv-step is-${a.do}`} data-testid={t}>
      <div className="lv-step-head">
        <ValidationInput
          type="number"
          className="lv-step-time"
          step={0.5}
          min={0}
          value={sec(step.atMs)}
          onChange={(e) => onChange({ ...step, atMs: ms(num(e.target.value)) })}
          aria-label={translate("simPanel.time")}
          data-testid={`${t}-time`}
          name={`${t}-time`}
        />
        <small>{translate("simPanel.seconds")}</small>
        <ValidationSelect
          value={a.do}
          aria-label={translate("simPanel.action")}
          onChange={(e) => switchTo(e.target.value as TimelineAction["do"])}
          data-testid={`${t}-action`}
          name={`${t}-action`}
        >
          <option value="fault">{translate("fault.action")}</option>
          {ACTIONS.map((x) => (
            <option key={x.value} value={x.value}>
              {x.label()}
            </option>
          ))}
        </ValidationSelect>
        <span className="lv-grow" />
        <button
          className="lv-btn"
          onClick={onRemove}
          aria-label={translate("simPanel.removeStep")}
          data-testid={`${t}-remove`}
        >
          <LiveIcon name="trash" size={13} />
        </button>
      </div>
      {a.do === "fault" ? (
        <>
          {a.drill && <small>{translate("fault.preset", { name: drillName(a.drill) })}</small>}
          <FaultStep
            fault={a.fault}
            diagram={diagram}
            purge={purge}
            testId={t}
            onChange={(fault) =>
              setAction({ do: "fault", fault, ...(fault.kind === a.fault.kind && a.drill ? { drill: a.drill } : {}) })
            }
          />
        </>
      ) : a.do === "note" ? (
        <>
          <textarea
            rows={2}
            value={a.text}
            placeholder={translate("simPanel.noteHint")}
            onChange={(e) => setAction({ ...a, text: e.target.value })}
            data-testid={`${t}-text`}
            name={`${t}-text`}
          />
          <div className="lv-focus">
            {(a.focus ?? []).map((id) => (
              <span key={id} className={`lv-focus-chip${labels.has(id) ? "" : " is-missing"}`}>
                {labels.get(id) ?? translate("simPanel.missing", { name: id })}
                <button
                  onClick={() => setAction({ ...a, focus: (a.focus ?? []).filter((x) => x !== id) })}
                  aria-label={translate("inspector.removeProperty", { name: id })}
                >
                  <LiveIcon name="close" size={10} />
                </button>
              </span>
            ))}
            <ValidationSelect
              value=""
              onChange={(e) =>
                e.target.value && setAction({ ...a, focus: [...new Set([...(a.focus ?? []), e.target.value])] })
              }
              data-testid={`${t}-focus`}
              name={`${t}-focus`}
              aria-label={translate("simPanel.addFocusNode")}
            >
              <option value="">{translate("simPanel.addFocus")}</option>
              {diagram.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label || n.id}
                </option>
              ))}
            </ValidationSelect>
            <button
              className="lv-btn"
              onClick={() =>
                onPick("focus", (id) => setAction({ ...a, focus: [...new Set([...(a.focus ?? []), id])] }))
              }
              aria-label={translate("simPanel.pickFocus")}
              title={translate("simPanel.pick")}
            >
              <LiveIcon name="target" size={13} />
            </button>
          </div>
          <label className="lv-check">
            <input
              type="checkbox"
              checked={!!a.pause}
              onChange={(e) => setAction({ ...a, pause: e.target.checked || undefined })}
              data-testid={`${t}-pause`}
              name={`${t}-pause`}
            />
            <span>{translate("simPanel.pause")}</span>
          </label>
        </>
      ) : (
        <div className="lv-step-body">
          <NodeSelect
            value={a.node}
            label={translate("simPanel.targetNode")}
            diagram={diagram}
            testId={`${t}-node`}
            onChange={(node) => setAction({ ...a, node })}
            onPick={() => onPick("step", (node) => setAction({ ...a, node }))}
          />
          {a.do === "status" && (
            <ValidationSelect
              value={a.status}
              aria-label={translate("simPanel.status")}
              onChange={(e) => setAction({ ...a, status: e.target.value as "up" | "paused" | "down" })}
              data-testid={`${t}-status`}
              name={`${t}-status`}
            >
              <option value="down">{translate("simPanel.down")}</option>
              <option value="paused">{translate("simPanel.paused")}</option>
              <option value="up">{translate("simPanel.up")}</option>
            </ValidationSelect>
          )}
          {a.do === "props" && (
            <div className="lv-inline">
              <ValidationSelect
                value={propKey}
                aria-label={translate("simPanel.property")}
                onChange={(e) => {
                  const v = a.props[propKey];
                  const rest = Object.fromEntries(Object.entries(a.props).filter(([key]) => key !== propKey));
                  setAction({ ...a, props: { [e.target.value]: v, ...rest } });
                }}
                data-testid={`${t}-prop`}
                name={`${t}-prop`}
              >
                {editableProperties.map(({ key }) => (
                  <option key={key} value={key}>
                    {translate("simPanel.propertyName", { key })}
                  </option>
                ))}
              </ValidationSelect>
              <ValidationInput
                type="number"
                step="any"
                value={Number(a.props[propKey] ?? 0)}
                onChange={(e) => setAction({ ...a, props: { ...a.props, [propKey]: num(e.target.value) } })}
                data-testid={`${t}-value`}
                name={`${t}-value`}
                aria-label={translate("simPanel.value")}
              />
            </div>
          )}
          {a.do === "inject" && (
            <div className="lv-inline">
              <ValidationInput
                type="number"
                min={1}
                value={a.count}
                onChange={(e) => setAction({ ...a, count: Math.max(1, Math.floor(num(e.target.value))) })}
                aria-label={translate("messageTypes.messages")}
                data-testid={`${t}-count`}
                name={`${t}-count`}
              />
              <ValidationInput
                list={`${t}-types`}
                className="mono"
                value={a.messageType ?? ""}
                placeholder={translate("simPanel.type")}
                onChange={(e) => setAction({ ...a, messageType: e.target.value || undefined })}
                aria-label={translate("inspector.messageType")}
                data-testid={`${t}-type`}
                name={`${t}-type`}
              />
              <datalist id={`${t}-types`}>
                {types.map((x) => (
                  <option key={x} value={x} />
                ))}
              </datalist>
            </div>
          )}
        </div>
      )}
      <Warnings list={warnings} />
    </div>
  );
}

interface ExpectationRowProps {
  index: number;
  exp: Expectation;
  diagram: DiagramFile;
  live?: { status: string; value: number };
  warnings: SimWarning[];
  onChange: (e: Expectation) => void;
  onRemove: () => void;
}

function ExpectationRow({ index, exp, diagram, live, warnings, onChange, onRemove }: ExpectationRowProps) {
  const t = `sim-panel-expectation-${index}`;
  const m = exp.metric;
  const isSystem = "system" in m;
  const groups = !isSystem && m.field === "lag" ? groupsOf(diagram, m.node) : [];
  return (
    <div className="lv-card lv-exp-row" data-testid={t}>
      <div className="lv-card-head">
        <ValidationInput
          className="lv-card-title"
          value={exp.label}
          placeholder={translate("simPanel.expectationHint")}
          onChange={(e) => onChange({ ...exp, label: e.target.value })}
          data-testid={`${t}-label`}
          name={`${t}-label`}
        />
        {live && (
          <span className={`lv-exp is-${live.status} is-small`} title={translate("simPanel.liveValue")}>
            {Number.isInteger(live.value)
              ? live.value
              : formatNumber(live.value, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                  useGrouping: false,
                })}
          </span>
        )}
        <button
          className="lv-btn"
          onClick={onRemove}
          aria-label={translate("simPanel.removeExpectation")}
          data-testid={`${t}-remove`}
        >
          <LiveIcon name="trash" size={13} />
        </button>
      </div>
      <div className="lv-inline">
        <ValidationSelect
          value={isSystem ? "__system" : m.node}
          onChange={(e) =>
            onChange({
              ...exp,
              metric:
                e.target.value === "__system"
                  ? { system: "inSystem" }
                  : { node: e.target.value, field: isSystem ? "processed" : m.field },
            })
          }
          data-testid={`${t}-node`}
          name={`${t}-node`}
          aria-label={translate("simPanel.metricNode")}
        >
          <option value="__system">{translate("simPanel.wholeSystem")}</option>
          {!isSystem && !diagram.nodes.some((n) => n.id === m.node) && (
            <option value={m.node}>{translate("simPanel.missing", { name: m.node })}</option>
          )}
          {diagram.nodes.map((n) => (
            <option key={n.id} value={n.id}>
              {n.label || n.id}
            </option>
          ))}
        </ValidationSelect>
        {isSystem ? (
          <span className="lv-muted">{translate("simPanel.inSystem")}</span>
        ) : (
          <ValidationSelect
            value={m.field}
            onChange={(e) => {
              const field = e.target.value as MetricField;
              onChange({
                ...exp,
                metric: { node: m.node, field },
                ...(field === "p50" || field === "p95" ? { op: "<=" } : {}),
              });
            }}
            data-testid={`${t}-field`}
            name={`${t}-field`}
            aria-label={translate("autoscaling.metric")}
          >
            {FIELDS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label()}
              </option>
            ))}
          </ValidationSelect>
        )}
        {groups.length > 1 && !isSystem && (
          <ValidationSelect
            value={m.group ?? ""}
            onChange={(e) => onChange({ ...exp, metric: { ...m, group: e.target.value || undefined } })}
            data-testid={`${t}-group`}
            name={`${t}-group`}
            aria-label={translate("broker.group")}
          >
            <option value="">{translate("simPanel.maxOfGroups")}</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </ValidationSelect>
        )}
      </div>
      <div className="lv-inline">
        <ValidationSelect
          value={exp.op}
          onChange={(e) => onChange({ ...exp, op: e.target.value as Expectation["op"] })}
          data-testid={`${t}-op`}
          name={`${t}-op`}
          aria-label={translate("simPanel.comparison")}
        >
          {OPS.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </ValidationSelect>
        <ValidationInput
          type="number"
          step="any"
          value={exp.value}
          onChange={(e) => onChange({ ...exp, value: num(e.target.value) })}
          data-testid={`${t}-value`}
          name={`${t}-value`}
          aria-label={translate("simPanel.value")}
        />
        <ValidationSelect
          value={exp.when ?? "end"}
          onChange={(e) =>
            onChange({
              ...exp,
              when: e.target.value as Expectation["when"],
              atMs: e.target.value === "at" ? (exp.atMs ?? 5000) : undefined,
            })
          }
          data-testid={`${t}-when`}
          name={`${t}-when`}
          aria-label={translate("simPanel.when")}
        >
          {WHENS.map((w) => (
            <option key={w.value} value={w.value}>
              {w.label()}
            </option>
          ))}
        </ValidationSelect>
        {exp.when === "at" && (
          <>
            <ValidationInput
              type="number"
              step={0.5}
              min={0}
              value={sec(exp.atMs)}
              onChange={(e) => onChange({ ...exp, atMs: ms(num(e.target.value)) })}
              aria-label={translate("simPanel.at")}
              data-testid={`${t}-at`}
              name={`${t}-at`}
            />
            <small>{formatSeconds(exp.atMs ?? 0)}</small>
          </>
        )}
      </div>
      <Warnings list={warnings} />
    </div>
  );
}

/** Consumer-group names on a node's outgoing edges (edge id when no group is set). */
function groupsOf(d: DiagramFile, nodeId: string): string[] {
  return [
    ...new Set(
      flowEdges(d.edges)
        .filter((e) => e.from === nodeId)
        .map((e) => (typeof e.props?.group === "string" ? e.props.group : e.id)),
    ),
  ];
}
