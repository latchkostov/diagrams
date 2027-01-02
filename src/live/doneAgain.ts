import { t } from "../i18n";
import type { NodeSimState } from "../sim/types";
import { formatCount } from "./format";

/** Under a component that did work again, or skipped it. Empty when there was none, or when nobody can tell. */
export function doneAgain({ repeated, skipped }: Pick<NodeSimState, "repeated" | "skipped">): string {
  return [
    repeated && t("hover.repeatedNow", { shown: formatCount(repeated) }),
    skipped && t("hover.skippedNow", { count: Math.round(skipped), shown: formatCount(skipped) }),
  ]
    .filter(Boolean)
    .join(" · ");
}
