import { useMemo, useState, useSyncExternalStore } from "react";
import { Dropdown, type DropdownOption } from "../../components/Dropdown";
import { effectiveCallerPolicy } from "../../editor/callerPolicy";
import { endpointChoicePatch, type EndpointChoice } from "../../editor/endpointChoice";
import type { EditorApi } from "../../editor/types";
import { t } from "../../i18n";
import { planningHost } from "../../live/planningHost";
import type { DiagramFile } from "../../model/types";
import { useInteraction } from "../interaction/useInteraction";
import { Field } from "./fields";

const PAGE = 50;
const noSubscribe = () => () => {};

export function EndpointField({
  choice,
  editor,
  readDiagram,
}: {
  choice: EndpointChoice;
  editor: EditorApi;
  readDiagram?: () => DiagramFile;
}) {
  const interaction = useInteraction();
  const { endpoints, endpointId, stale, edgeId } = choice;
  const live = useSyncExternalStore(planningHost.subscribe, planningHost.get, planningHost.get);
  // Subscribe to draft changes, never to animation frames.
  useSyncExternalStore(live?.controller.subscribe ?? noSubscribe, () => live?.controller.getState().simulation);
  const disabled = !!live && !effectiveCallerPolicy(editor, edgeId, live, readDiagram?.())?.editable;
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const query = filter.trim().toLowerCase();
  const matches = useMemo(
    () =>
      endpoints.flatMap(({ label, id }, index) =>
        !query || label.toLowerCase().includes(query) || id.toLowerCase().includes(query) ? [index] : [],
      ),
    [endpoints, query],
  );
  const start = Math.min(page, Math.max(0, Math.ceil(matches.length / PAGE) - 1)) * PAGE;
  const selected = endpoints.findIndex((e) => e.id === endpointId);
  const value = stale ? "missing" : selected < 0 ? "whole" : String(selected);
  const items: DropdownOption[] = [{ value: "whole", label: t("admission.wholeNode") }];
  if (stale)
    items.push({ value: "missing", label: t("admission.missingEndpoint", { id: endpointId! }), disabled: true });
  for (const index of matches.slice(start, start + PAGE)) {
    const endpoint = endpoints[index];
    items.push({ value: String(index), identity: endpoint.id, label: endpoint.label });
  }
  function choose(key: string) {
    if (key === "missing") return;
    const id = key === "whole" ? undefined : endpoints[Number(key)]?.id;
    if (key !== "whole" && id === undefined) return;
    const current = editor.getDiagram();
    const active = planningHost.get();
    if (active && !effectiveCallerPolicy(editor, edgeId, active, current)?.editable) return;
    const patch = endpointChoicePatch(current, choice, id);
    if (patch) {
      // Clearing the last missing choice removes this field and its menu trigger.
      if (!endpoints.length) {
        const relation = document.querySelector<HTMLElement>('[data-testid="inspector-field-relation"]');
        if (relation) interaction?.dispatch({ type: "inspector.control", target: relation });
      }
      editor.setEdgeProps(edgeId, patch);
    }
    setFilter("");
    setPage(0);
  }
  const label = t("admission.targetEndpoint");
  return (
    <Field label={label} group>
      {endpoints.length > 12 && (
        <>
          <input
            type="search"
            className="insp-input"
            value={filter}
            disabled={disabled}
            aria-label={t("admission.searchEndpoints")}
            placeholder={t("admission.searchEndpoints")}
            data-testid="inspector-endpoint-search"
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(0);
            }}
          />
          <small className="insp-note" role="status" data-testid="inspector-endpoint-results">
            {matches.length
              ? t("admission.endpointRange", {
                  first: start + 1,
                  last: Math.min(start + PAGE, matches.length),
                  count: matches.length,
                })
              : t("menu.noMatches")}
          </small>
          {matches.length > PAGE && (
            <div className="insp-row2">
              <button
                type="button"
                className="insp-link"
                data-testid="inspector-endpoint-previous"
                disabled={disabled}
                aria-disabled={!start}
                onClick={() => {
                  if (start) setPage(start / PAGE - 1);
                }}
              >
                {t("admission.previousEndpoints")}
              </button>
              <button
                type="button"
                className="insp-link"
                data-testid="inspector-endpoint-next"
                disabled={disabled}
                aria-disabled={start + PAGE >= matches.length}
                onClick={() => {
                  if (start + PAGE < matches.length) setPage(start / PAGE + 1);
                }}
              >
                {t("admission.nextEndpoints")}
              </button>
            </div>
          )}
        </>
      )}
      <Dropdown
        value={value}
        placeholder={endpoints[selected]?.label}
        items={items}
        onChange={choose}
        disabled={disabled}
        aria-label={label}
        testId="inspector-field-endpoint"
        name="endpointId"
      />
      {disabled && <small className="insp-note">{t("admission.endpointLocked")}</small>}
    </Field>
  );
}
