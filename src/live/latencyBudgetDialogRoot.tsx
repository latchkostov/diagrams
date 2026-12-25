import { createRoot, type Root } from "react-dom/client";
import { LatencyBudgetDialog, type BudgetEditor, type BudgetTarget } from "./LatencyBudgetDialog";
import { planningHost } from "./planningHost";

// The dialog mounts on a root of its own (../editor/simulationEdits.ts loads it), so neither the canvas nor Live carries it.

let root: Root | null = null;

export function showLatencyBudget(editor: BudgetEditor, target: BudgetTarget): void {
  if (root) return;
  const host = document.createElement("div");
  document.body.append(host);
  const mine = createRoot(host);
  root = mine;
  const close = () =>
    queueMicrotask(() => {
      mine.unmount();
      host.remove();
      if (root === mine) root = null;
    });
  mine.render(<LatencyBudgetDialog editor={editor} target={target} live={planningHost.get()} onClose={close} />);
}
