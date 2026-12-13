import { useInteraction } from "../interaction/useInteraction";
import { t } from "../../i18n";
import { SIM_LIMITS } from "../../model/simLimits";
import { DEFAULT_TRAVEL_MS } from "../../sim/topology";
import type { DiagramFlowEdge } from "../types";
import { sideLabel } from "./sideLabel";
import { Field, SideSelect } from "./fields";
import { Disclosure } from "./Disclosure";
import { SimInput } from "./SimulationFields";
import type { InspectorProps } from "./types";
import { PropsEditor } from "./lazyPropsEditor";
import { EDGE_KEYS, RULE_KEYS } from "./simKeys";

type EdgeAdvancedProps = Pick<InspectorProps, "editor"> & {
  edge: DiagramFlowEdge;
  data: NonNullable<DiagramFlowEdge["data"]>;
  props: Record<string, unknown>;
  flow: boolean;
  rule: boolean;
  hasEndpoint: boolean;
  merge: (field: string) => { merge: string };
};

export function EdgeAdvanced({ edge, editor, data, props, flow, rule, hasEndpoint, merge }: EdgeAdvancedProps) {
  const interaction = useInteraction();
  return (
    <Disclosure
      id="edge-advanced"
      title={t("resilience.appearanceRouting")}
      summary={
        flow
          ? t("workspaceInspector.advancedSummary", {
              from: sideLabel(data.sourceSide),
              to: sideLabel(data.targetSide),
              duration:
                typeof props.travelMs === "number"
                  ? props.travelMs
                  : DEFAULT_TRAVEL_MS[data.kind === "sync" ? "sync" : "async"],
            })
          : t("workspaceInspector.sidesSummary", { from: sideLabel(data.sourceSide), to: sideLabel(data.targetSide) })
      }
    >
      <div className="insp-row2">
        <Field label={t("inspector.fromSide")}>
          <SideSelect
            testId="inspector-field-sourceSide"
            value={data.sourceSide}
            onChange={(v) => editor.updateEdge(edge.id, { sourceSide: v })}
          />
        </Field>
        <Field label={t("inspector.toSide")}>
          <SideSelect
            testId="inspector-field-targetSide"
            value={data.targetSide}
            onChange={(v) => editor.updateEdge(edge.id, { targetSide: v })}
          />
        </Field>
      </div>
      <Field group label={t("menu.route")}>
        <span data-testid="inspector-route-state">
          {data.waypoints?.length ? t("route.bends", { count: data.waypoints.length }) : t("route.automatic")}
        </span>
        {!!data.waypoints?.length && (
          <button
            type="button"
            className="insp-link"
            aria-label={t("route.reset")}
            data-testid="inspector-route-reset"
            onClick={(event) => {
              if (document.activeElement === event.currentTarget) {
                const target = event.currentTarget
                  .closest("section")
                  ?.querySelector<HTMLElement>('[data-testid="inspector-section-edge-advanced"]');
                if (target) interaction?.dispatch({ type: "notice.closed", status: target });
              }
              editor.updateEdge(edge.id, { waypoints: undefined });
            }}
          >
            {t("route.resetButton")}
          </button>
        )}
      </Field>
      {flow && (
        <>
          <SimInput
            name="travelMs"
            field={{
              label: t("inspector.travelTime"),
              unit: "ms",
              kind: "number",
              min: 0,
              max: SIM_LIMITS.timeMs,
              step: 50,
              placeholder: String(DEFAULT_TRAVEL_MS[data.kind === "sync" ? "sync" : "async"]),
              hint: t("inspector.timeAMessageSpendsOnThisEdgeAt1x"),
            }}
            value={props.travelMs}
            onChange={(v) => editor.setEdgeProps(edge.id, { travelMs: v }, merge("travelMs"))}
          />
        </>
      )}
      <span className="insp-label">{t("inspector.customProperties")}</span>
      <PropsEditor
        props={props}
        hidden={rule ? RULE_KEYS : EDGE_KEYS}
        managedKey={hasEndpoint ? "endpointId" : undefined}
        onSet={(patch) => editor.setEdgeProps(edge.id, patch)}
        onSetMerged={(patch, key) => editor.setEdgeProps(edge.id, patch, merge(`prop:${key}`))}
      />
    </Disclosure>
  );
}
