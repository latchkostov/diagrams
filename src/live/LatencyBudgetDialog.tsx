import { useId, useState, type FormEvent } from "react";
import type { EditorApi } from "../editor/types";
import { t, useLocale } from "../i18n";
import { formatNumber } from "../i18n/number";
import { Dialog } from "../interop/ui/Dialog";
import { notify } from "../interop/ui/toast";
import type { DiagramFile, Simulation } from "../model/types";
import { isolate } from "./bidi";
import type { LiveUi } from "./context";
import { findBudget, ownTraffic, suggestBudget, withBudget, type BudgetField } from "./latencyBudgets";
import { uniqueSimId } from "./simIds";
import "./latencyBudgetDialog.css";

export interface BudgetTarget {
  nodeId?: string;
  /** The connection the person started from: its budget is measured where it leads. */
  edgeId?: string;
}

/** The document. While Live runs, its own Save writes to it. */
export type BudgetEditor = Pick<EditorApi, "getDiagram"> & Partial<Pick<EditorApi, "updateMeta">>;

const NEW = "\0new";
let saves = 0;
const nameOf = (d: DiagramFile, id: string) => isolate(d.nodes.find((n) => n.id === id)?.label || id);

/** "p95 must stay under … ms", for one component and one saved simulation. */
export function LatencyBudgetDialog({
  target,
  editor,
  live,
  onClose,
}: {
  target: BudgetTarget;
  editor: BudgetEditor;
  live: LiveUi | null;
  onClose: () => void;
}) {
  useLocale();
  const id = useId();
  const [node] = useState(
    () => target.nodeId ?? editor.getDiagram().edges.find((e) => e.id === target.edgeId)?.to ?? "",
  );
  // What's there as it opens: the run goes on behind it, and the numbers shouldn't.
  const [{ diagram, own, measured, playing, unsaved, ...opened }] = useState(() => {
    const diagram = editor.getDiagram();
    const state = live?.controller.getState();
    const chosen = state?.simulation;
    const saved = diagram.simulations ?? [];
    // One that is being written isn't in the document yet: its budget saves it.
    const sims = chosen && !saved.some((s) => s.id === chosen.id) ? [...saved, chosen] : saved;
    // The number the budget will be held to, which for a service that waits is the time until it answers.
    const at = (field: BudgetField) => live?.controller.measure({ node, field }) ?? 0;
    return {
      diagram,
      sims,
      own: ownTraffic(diagram, t("latencyBudget.simulation"), chosen ? undefined : state?.inputs),
      measured: { p50: at("p50"), p95: at("p95") },
      playing: live ? (chosen?.id ?? NEW) : undefined,
      unsaved: sims === saved ? undefined : chosen!.id,
    };
  });
  const [sims, setSims] = useState(opened.sims);
  /** The chosen simulation's title, when someone deleted it before this was saved. */
  const [gone, setGone] = useState<string>();
  const [field, setField] = useState<BudgetField>("p95");
  const [chosen, setChosen] = useState(playing ?? sims[0]?.id ?? NEW);
  const sim: Simulation | undefined = chosen === NEW ? own : sims.find((s) => s.id === chosen);
  const existing = findBudget(sim, node, field);
  // A number typed by hand stays through a change of percentile or simulation; a suggested one follows it.
  const [typed, setTyped] = useState<string>();
  const suggested = existing?.value ?? suggestBudget(measured[field]);
  const text = typed ?? (suggested === undefined ? "" : String(suggested));
  const value = Number(text);
  const valid = text.trim() !== "" && Number.isFinite(value) && value >= 1;
  const name = nameOf(diagram, node);

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || !sim) return;
    const label = t("latencyBudget.label", {
      node: diagram.nodes.find((n) => n.id === node)?.label || node,
      metric: field,
    });
    const add = (s: Simulation) => withBudget(s, node, field, value, label);
    // The document may have changed since (a collaborator, the running session): the budget goes into what's there.
    const list = editor.getDiagram().simulations ?? [];
    const ids = list.map((s) => s.id);
    if (chosen !== NEW && chosen !== unsaved && !ids.includes(chosen)) {
      // Someone deleted it, which this must not undo. The one still being written is nobody else's to delete.
      const left = [...list, ...opened.sims.filter((s) => s.id === unsaved && !ids.includes(s.id))];
      setSims(left);
      setChosen(left[0]?.id ?? NEW);
      setGone(sim.title);
      return;
    }
    const next = add(
      chosen === NEW ? { ...sim, id: uniqueSimId(sim.id, ids) } : (list.find((s) => s.id === chosen) ?? sim),
    );
    if (live?.saveSimulation) {
      if (live.saveSimulation(next) === false) return;
      live.editPanelCopy?.(next.id, add);
    } else {
      editor.updateMeta?.(
        {
          simulations: ids.includes(next.id) ? list.map((s) => (s.id === next.id ? next : s)) : [...list, next],
        },
        // Each save is an Undo step of its own, however quickly one follows another.
        { merge: `latency-budget:${++saves}` },
      );
      notify(t("latencyBudget.saved", { name: isolate(next.title) }), { kind: "success" });
    }
    onClose();
  };

  const ms = (n: number) => isolate(formatNumber(n, { maximumFractionDigits: 0 }));
  const hint = existing
    ? t("latencyBudget.exists", { label: isolate(existing.label) })
    : measured[field] > 0
      ? t("latencyBudget.measured", { metric: field, ms: ms(measured[field]) })
      : t("latencyBudget.unmeasured");
  return (
    <Dialog
      title={t("latencyBudget.title", { node: name })}
      subtitle={target.edgeId && t("latencyBudget.connection", { node: name })}
      onClose={onClose}
      testId="latency-budget"
      width={440}
      footer={
        <>
          <span className="ix-grow" />
          <button type="button" className="btn" onClick={onClose} data-testid="latency-budget-cancel">
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            form={id}
            className="btn btn-primary"
            disabled={!valid || !sim}
            data-testid="latency-budget-save"
          >
            {t("latencyBudget.save")}
          </button>
        </>
      }
    >
      <form id={id} className="latency-budget-form" onSubmit={save} noValidate>
        <label>
          <span>{t("latencyBudget.percentile")}</span>
          <select
            className="ix-input"
            value={field}
            onChange={(e) => setField(e.target.value as BudgetField)}
            data-testid="latency-budget-field"
          >
            <option value="p95">{t("latencyBudget.p95")}</option>
            <option value="p50">{t("latencyBudget.p50")}</option>
          </select>
        </label>
        <label>
          <span>{t("latencyBudget.limit")}</span>
          <input
            className="ix-input"
            type="number"
            inputMode="decimal"
            min={1}
            step="any"
            value={text}
            onChange={(e) => setTyped(e.target.value)}
            aria-describedby={`${id}-hint`}
            data-autofocus=""
            data-testid="latency-budget-value"
          />
        </label>
        <p id={`${id}-hint`} role="status" data-testid="latency-budget-hint">
          {hint}
        </p>
        {gone !== undefined && (
          <p role="alert" data-testid="latency-budget-gone">
            {t("latencyBudget.gone", { name: isolate(gone) })}
          </p>
        )}
        {sims.length > 0 && (
          <label>
            <span>{t("latencyBudget.checkedIn")}</span>
            <select
              className="ix-input"
              value={chosen}
              onChange={(e) => {
                setChosen(e.target.value);
                setGone(undefined);
              }}
              data-testid="latency-budget-simulation"
            >
              {sims.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
              {(own || chosen === NEW) && <option value={NEW}>{t("latencyBudget.newSimulation")}</option>}
            </select>
          </label>
        )}
        {chosen === NEW && (
          <p data-testid="latency-budget-new">{own ? t("latencyBudget.makesOne") : t("latencyBudget.noTraffic")}</p>
        )}
      </form>
    </Dialog>
  );
}
