import { t } from "../i18n";
import { withCatalogs } from "../i18n/surfaces";
import { notify } from "../interop/ui/toast";
import type { BudgetEditor, BudgetTarget } from "./LatencyBudgetDialog";

/** Opens "p95 must stay under … ms" for a component, or for the one a connection leads to. */
export const openLatencyBudget = (editor: BudgetEditor, target: BudgetTarget) =>
  withCatalogs(["simulation"], import("./latencyBudgetDialogRoot")).then(
    (m) => m.showLatencyBudget(editor, target),
    () => notify(t("ai.loadFailed")),
  );
