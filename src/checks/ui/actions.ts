import { applyOps } from "../../ai/ops";
import type { EditorApi } from "../../editor/types";
import type { CheckIgnore, DiagramChecks } from "../../model/types";
import { notify } from "../../interop/ui/toast";
import { recheckRules, runChecks } from "../run";
import { awaitRequestChecks, requestChecksNeeded } from "../../lib/requestCheckCache";
import { simulationContent } from "../../sim/simulationContent";
import type { CheckRuleId, Finding } from "../types";
import { presentFinding } from "../presentation";
import { t } from "../../i18n/core";

// What a person does with a finding, each one undo step: apply its fix (the same ops agents send through
// edit_diagram, applied by the ops core), ignore it here (with an optional reason) or turn its check off for
// this diagram, and bring either back. Ignores and turned-off checks live in the file (`checks`).

let seq = 0;

/**
 * Applies a finding's fix as one undo step, with a toast that says what changed and offers Undo. The finding is
 * checked again first, on the diagram as it is now (its rule only): a finding that no longer holds isn't fixed
 * (a second click adds no second queue), and the fix applied is the one worked out now (a capacity fix sizes from
 * today's replicas, not the ones the cached check saw). `option` picks one of the fix's other options by its label.
 */
export async function applyFix(editor: EditorApi, finding: Finding, option?: string): Promise<boolean> {
  if (!finding.fix?.ops) return false;
  let current = editor.getDiagram();
  // Its rule, and the rules it defers to: the finding is worked out as the card's full check worked it out.
  const rules = recheckRules(finding.rule);
  let requests: Finding[] | undefined;
  if (requestChecksNeeded(current, rules)) {
    const content = simulationContent(current);
    try {
      // Capacity chooses among the whole diagram's bottlenecks after deferring to diagnosed callers.
      requests = await awaitRequestChecks(current, finding.rule === "capacity" ? {} : { target: finding.target });
    } catch (error) {
      if (error instanceof Error) console.warn("The fix couldn't be checked again:", error);
      notify(error instanceof Error ? t("checksCard.fixNotApplied") : t("checksCard.fixOvertaken"), { kind: "error" });
      return false;
    }
    current = editor.getDiagram();
    if (simulationContent(current) !== content) return false;
  }
  const fresh = runChecks(current, { rules, requests, fixTarget: finding.id }).findings.find(
    (f) => f.id === finding.id,
  );
  // One of the fix's other options, by its words (the same option worked out now).
  const optionIndex =
    option === undefined
      ? -1
      : (() => {
          const raw = fresh?.fix?.options?.findIndex((o) => o.label === option) ?? -1;
          return raw >= 0
            ? raw
            : (presentFinding(fresh ?? finding).fix?.options?.findIndex((o) => o.label === option) ?? -1);
        })();
  const chosen =
    option === undefined
      ? undefined
      : (fresh?.fix?.options?.find((o) => o.label === option) ?? fresh?.fix?.options?.[optionIndex]);
  const ops = option === undefined ? fresh?.fix?.ops : chosen?.ops;
  if (!ops) {
    notify(t("checksCard.nothingToFix"), { kind: "info" });
    return false;
  }
  const result = applyOps(current, ops);
  if (!result.ok) {
    const error = result.errors[0]?.error;
    if (error) console.warn("The fix couldn't be applied:", error);
    notify(error ? t("checksCard.fixNotApplied") : t("checksCard.fixOvertaken"), { kind: "error" });
    return false;
  }
  const diff = editor.applyDiagram(result.diagram, { merge: `check:fix:${++seq}` });
  if (!diff.hasChanges) return false;
  if (
    chosen?.requestLabel?.kind === "scale" ||
    (option === undefined &&
      (fresh?.scalingPlan?.kind === "busyThreads" || fresh?.fix?.planLabel?.kind === "busyThreads"))
  ) {
    editor.select({ nodeIds: [finding.target] });
    editor.openInspector("autoscaling-target");
  }
  const added = diff.added.nodes.map((id) => result.diagram.nodes.find((n) => n.id === id)?.label).filter(Boolean);
  const displayed = fresh && presentFinding(fresh);
  const label = displayed?.fix?.options?.[optionIndex]?.label ?? displayed?.fix?.label ?? "";
  // The names in the file's order, joined as they always were.
  const text = added.length ? t("checksCard.added", { names: added.join(", ") }) : t("waitChecks.done", { fix: label });
  notify(text, {
    kind: "success",
    action: {
      label: t("shortcuts.undo"),
      run: () => editor.undo(),
      testId: "check-fix-undo",
      undoes: true,
    },
  });
  return true;
}

const checksOf = (editor: EditorApi): DiagramChecks => editor.getDiagram().checks ?? {};

function save(editor: EditorApi, next: DiagramChecks, text: string) {
  const checks: DiagramChecks = {
    ...(next.off?.length ? { off: next.off } : {}),
    ...(next.ignore?.length ? { ignore: next.ignore } : {}),
  };
  // Each its own undo step: a tag of its own flushes whatever edit was pending before it.
  editor.updateMeta({ checks: checks.off || checks.ignore ? checks : undefined }, { merge: `check:settings:${++seq}` });
  notify(text, {
    action: { label: t("shortcuts.undo"), run: () => editor.undo(), testId: "check-settings-undo", undoes: true },
  });
}

export function ignoreFinding(editor: EditorApi, finding: Finding, reason: string) {
  if (finding.scope === "diagram" || !finding.target) {
    notify(t("checksCard.wholeDiagram"), { kind: "info" });
    return false;
  }
  const c = checksOf(editor);
  const entry: CheckIgnore = {
    rule: finding.rule,
    target: finding.target,
    ...(reason.trim() ? { reason: reason.trim().slice(0, 200) } : {}),
  };
  const ignore = [...(c.ignore ?? []).filter((i) => !(i.rule === entry.rule && i.target === entry.target)), entry];
  save(editor, { ...c, ignore }, t("checksCard.ignored"));
  return true;
}

export function unignore(editor: EditorApi, rule: string, target: string) {
  const c = checksOf(editor);
  save(
    editor,
    { ...c, ignore: (c.ignore ?? []).filter((i) => !(i.rule === rule && i.target === target)) },
    t("checksCard.shownAgain"),
  );
}

export function turnOff(editor: EditorApi, rule: CheckRuleId, name: string) {
  const c = checksOf(editor);
  save(editor, { ...c, off: [...new Set([...(c.off ?? []), rule])] }, t("checksCard.isOff", { name }));
}

export function turnOn(editor: EditorApi, rule: string, name: string) {
  const c = checksOf(editor);
  save(editor, { ...c, off: (c.off ?? []).filter((r) => r !== rule) }, t("checksCard.isOn", { name }));
}
