// The way a pasted reply (the AI panel's Advanced flow) lands on the diagram, like an agent's change: one
// applyDiagram under a tag of its own (so the thread can tell when Undo would reverse exactly this
// turn), the toast with Undo and the highlight, and the turn's record for the conversation.

import type { EditorApi } from "../../editor/types";
import { withoutComments } from "../../model/comments";
import type { TurnPlan } from "./apply";
import { changedOnScreen, showAsked } from "../collapsed";
import { showApplied } from "./feedback";
import { turnId, type ThreadTurn } from "./thread";
import { currentObservationSource } from "../../palette/observationSource";
import { changedBy } from "../../versions/recorder";

export type TurnRecord = Omit<ThreadTurn, "id" | "at">;

export function commitPlan(
  editor: EditorApi,
  plan: Extract<TurnPlan, { ok: true }>,
  record: Pick<ThreadTurn, "request" | "engine"> & Partial<Pick<ThreadTurn, "reply" | "scope">>,
): TurnRecord {
  const historyKey = `ai:${turnId()}`;
  const before = editor.getDiagram();
  const diff = editor.applyDiagram(plan.next, { merge: historyKey });
  changedBy("ai", currentObservationSource()?.documentId, before, editor.getDiagram());
  // Boundaries only collapsed or expanded: no step to undo.
  const undo = !plan.collapsed || diff.hasChanges;
  showAsked(editor, plan.collapsed);
  const changed = changedOnScreen(plan.changed, plan.collapsed);
  showApplied(plan.summary, changed, editor, { undo, turnUndo: undo, reveal: true });
  return {
    kind: "change",
    ...record,
    summary: plan.summary,
    changed,
    ...(plan.choices.length ? { choices: plan.choices } : {}),
    ...(plan.warnings.length ? { warnings: plan.warnings } : {}),
    after: withoutComments(editor.getDiagram()),
    before: withoutComments(before),
    ...(undo ? { historyKey } : {}),
  };
}
