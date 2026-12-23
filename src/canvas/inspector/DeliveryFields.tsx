import {
  LESSON_DELIVERY,
  deadLetterModes,
  runsDeadLetterMode,
  type DeadLetterMode,
  vendorDelivery,
} from "../../model/deliveryPolicy";
import type { PlanningModel, SimRole } from "../../model/types";
import { t } from "../../i18n";
import { Field } from "./fields";
import { SimInput } from "./SimulationFields";

const modeLabel = (mode: DeadLetterMode) =>
  ({
    route: t("inspector.deadLetterRoute"),
    "built-in": t("inspector.deadLetterBuiltIn"),
    redrive: t("inspector.deadLetterRedrive"),
    skip: t("inspector.deadLetterSkip"),
  })[mode];

/**
 * P4: a broker's failure policy, from its vendor's defaults (model/deliveryPolicy). Only for p4 documents; an
 * empty choice keeps the vendor's default, so a file never pins it unless the author picks one.
 */
export function DeliveryFields({
  stencil,
  simRole,
  planning,
  props,
  set,
}: {
  stencil: string;
  simRole: SimRole;
  planning: PlanningModel | undefined;
  props: Record<string, unknown>;
  set: (patch: Record<string, unknown>, mergeKey?: string) => void;
}) {
  const policy = vendorDelivery(stencil, simRole, planning)?.policy ?? LESSON_DELIVERY;
  const modes = deadLetterModes(planning);
  const authored = runsDeadLetterMode(props.deadLetter, planning) ? props.deadLetter : "";
  return (
    <>
      <Field
        label={t("inspector.afterLastDelivery")}
        hint={t("inspector.afterLastDeliveryHint")}
        testId="inspector-unit-deadLetter"
      >
        <select
          className="insp-input"
          name="deadLetter"
          data-testid="inspector-field-deadLetter"
          value={authored}
          onChange={(e) => set({ deadLetter: e.target.value || undefined })}
        >
          <option value="">{t("inspector.vendorDefault", { mode: modeLabel(policy.deadLetter) })}</option>
          {modes.map((mode) => (
            <option key={mode} value={mode}>
              {modeLabel(mode)}
            </option>
          ))}
        </select>
      </Field>
      <SimInput
        name="redeliveryMs"
        field={{
          label: t("inspector.redelivery"),
          unit: "ms",
          kind: "number",
          min: 0,
          max: 600_000,
          step: 100,
          placeholder: String(policy.redeliveryMs),
          hint: t("inspector.redeliveryHint"),
        }}
        value={props.redeliveryMs}
        onChange={(v) => set({ redeliveryMs: v }, "redeliveryMs")}
      />
    </>
  );
}
