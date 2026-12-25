import { t } from "../i18n";
import { isolate } from "../live/bidi";
import type { DiagramLike } from "./journey";

/** Why a caller answered from its fallback, from the trace step's cause, for brackets: "Reviews: down". */
export function fallbackReason(edge: string | undefined, cause: string | undefined, diagram: DiagramLike): string {
  const to = diagram.edges.find((e) => e.id === edge)?.to;
  return t("fallback.reason", {
    callee: isolate(diagram.nodes.find((n) => n.id === to)?.label || to || ""),
    cause:
      cause === "callee-down"
        ? "down"
        : cause === "deadline" || cause === "upstream-timeout"
          ? "timeout"
          : cause === "quota"
            ? "throttled"
            : cause === "shed"
              ? "shed"
              : cause === "breaker-open"
                ? "breaker"
                : "failed",
  });
}
