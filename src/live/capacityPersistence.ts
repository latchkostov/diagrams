import { LIMITS, simulationProblem, validateDiagram } from "../interop/native";
import type { DiagramFile } from "../model/types";
import { t } from "../i18n/core";

/** Why `diagram`, as ./inputEdits.ts would save it, can't be saved. */
export function capacitySaveError(diagram: DiagramFile): string | null {
  const cannot = (problem: string) =>
    `${t("capacityView.cannotSave", { problem })} ${t("capacityView.saveLimits", { rate: LIMITS.maxRatePerSec, dots: LIMITS.maxTrafficVolume })}`;
  // Native loading can gently discard invalid simulations; saving must treat that as a failure.
  for (const sim of diagram.simulations ?? []) {
    const problem = simulationProblem(sim);
    if (problem) return cannot(`${problem}.`);
  }
  const validated = validateDiagram(diagram);
  if (!validated.ok) return cannot(validated.error);
  if (JSON.stringify(diagram).length > LIMITS.maxTextChars) return t("capacityView.saveSize");
  return null;
}
