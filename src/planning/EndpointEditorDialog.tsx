import { useMemo, useState, useRef } from "react";
import type { EditorApi } from "../editor/types";
import { t, useLocale } from "../i18n";
import { Dialog } from "../interop/ui/Dialog";
import { MAX_ENDPOINTS } from "../model/admissionSchema";
import { HTTP_METHODS } from "../model/requestRouting";
import { endpointImportTarget } from "./openApiEndpoints";
import {
  canEditRate,
  endpointDraft,
  endpointProblem,
  referenceCount,
  removeEndpoint,
  saveEndpoint,
  type EndpointDraft,
} from "./endpointSettings";
import "./openApiDialog.css";
import "./endpointEditor.css";

function problemMessage(problem: ReturnType<typeof endpointProblem>) {
  switch (problem) {
    case "path":
      return t("planning.endpointPathProblem");
    case "duplicate":
      return t("planning.endpointDuplicate");
    case "full":
      return t("planning.endpointImportFull");
    case "latency":
      return t("planning.endpointLatencyProblem");
    case "concurrency":
      return t("planning.endpointConcurrencyProblem");
    case "errors":
      return t("planning.endpointErrorsProblem");
    case "rate":
      return t("planning.endpointRateProblem");
  }
}

export function EndpointEditorDialog({
  editor,
  nodeId,
  onClose,
}: {
  editor: EditorApi;
  nodeId: string;
  onClose: () => void;
}) {
  useLocale();
  const [{ version, diagram, endpoints, stencil }] = useState(() => {
    const diagram = editor.getDiagram();
    return {
      version: editor.getDocumentVersion(),
      diagram,
      endpoints: endpointImportTarget(diagram, nodeId),
      stencil: diagram.nodes.find((n) => n.id === nodeId)?.stencil ?? "",
    };
  });
  const [index, setIndex] = useState(endpoints?.length ? 0 : -1);
  const current = endpoints?.[index];
  const [draft, setDraft] = useState(() => endpointDraft(current));
  const [confirm, setConfirm] = useState(false);
  const [failed, setFailed] = useState(false);
  const dirty = JSON.stringify(endpointDraft(current)) !== JSON.stringify(draft);
  const selector = useRef<HTMLSelectElement>(null);
  const uses = useMemo(() => (current ? referenceCount(diagram, nodeId, current.id) : 0), [diagram, nodeId, current]);
  const options = useMemo(
    () =>
      endpoints?.map((e, i) => (
        <option key={e.id} value={i}>
          {e.method} {e.path} · {JSON.stringify(e.id)}
        </option>
      )),
    [endpoints],
  );
  const rateEditable = canEditRate(stencil, current);
  const stale = editor.getDocumentVersion() !== version;
  const problem = endpoints && endpointProblem(endpoints, current, draft);
  function commit(remove: boolean) {
    if (editor.getDocumentVersion() !== version) return setFailed(true);
    const diagram = editor.getDiagram();
    const next =
      remove && current
        ? removeEndpoint(diagram, nodeId, current.id)
        : saveEndpoint(diagram, nodeId, current?.id, draft);
    if (!next) return setFailed(true);
    editor.setNodeProps(nodeId, { endpoints: next });
    if (editor.getDocumentVersion() === version) return setFailed(true);
    onClose();
  }
  function update(patch: Partial<EndpointDraft>) {
    setDraft({ ...draft, ...patch });
    setConfirm(false);
    setFailed(false);
  }
  const fields = [
    ["latency", t("admission.latency")],
    ["concurrency", t("admission.concurrency")],
    ["errors", t("admission.errors")],
    ["rate", t("admission.rate")],
  ] as const;
  return (
    <Dialog
      testId="endpoint-editor"
      title={t("planning.endpointEdit")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" data-testid="endpoint-cancel" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-testid="endpoint-save"
            disabled={!endpoints || !dirty || !!problem || stale}
            onClick={() => commit(false)}
          >
            {t("planning.endpointSave")}
          </button>
        </>
      }
    >
      <div className="routes-import">
        {!endpoints ? (
          <p role="alert">{t("planning.endpointBlocked")}</p>
        ) : (
          <>
            <label className="routes-import-field">
              {t("planning.endpointChoose")}
              <select
                ref={selector}
                data-testid="endpoint-select"
                value={index}
                disabled={dirty}
                onChange={(ev) => {
                  const i = Number(ev.currentTarget.value);
                  setIndex(i);
                  update(endpointDraft(endpoints[i]));
                }}
              >
                {options}
                {endpoints.length < MAX_ENDPOINTS && <option value={-1}>{t("planning.endpointNew")}</option>}
              </select>
            </label>
            {dirty && (
              <button
                type="button"
                className="link-btn"
                data-testid="endpoint-reset"
                onClick={() => {
                  update(endpointDraft(current));
                  requestAnimationFrame(() => selector.current?.focus());
                }}
              >
                {t("planning.endpointReset")}
              </button>
            )}
            {uses > 0 && <p data-testid="endpoint-uses">{t("planning.endpointUses", { count: uses })}</p>}
            <div className="endpoint-editor-address">
              <label className="routes-import-field">
                {t("routing.method")}
                <select
                  data-testid="endpoint-method"
                  value={draft.method}
                  onChange={(ev) => update({ method: ev.currentTarget.value as EndpointDraft["method"] })}
                >
                  {HTTP_METHODS.map((method) => (
                    <option key={method}>{method}</option>
                  ))}
                </select>
              </label>
              <label className="routes-import-field">
                {t("routing.path")}
                <input
                  className="insp-input"
                  data-testid="endpoint-path"
                  value={draft.path}
                  maxLength={2000}
                  dir="ltr"
                  aria-invalid={dirty && (problem === "path" || problem === "duplicate")}
                  onChange={(ev) => update({ path: ev.currentTarget.value })}
                />
              </label>
            </div>
            <div className="endpoint-editor-limits">
              {fields.map(([name, label]) => (
                <label key={name} className="routes-import-field">
                  {label}
                  <input
                    className="insp-input"
                    data-testid={"endpoint-" + name}
                    inputMode="decimal"
                    disabled={name === "rate" && !rateEditable}
                    value={draft[name]}
                    aria-invalid={problem === name}
                    onChange={(ev) => update({ [name]: ev.currentTarget.value })}
                  />
                </label>
              ))}
            </div>
            <p>{t("planning.endpointHint")}</p>
            {!rateEditable && <p>{t("planning.endpointRateLocked")}</p>}
            <div role="status" data-testid="endpoint-status">
              {stale
                ? t("planning.endpointStale")
                : failed
                  ? t("planning.endpointDeclined")
                  : dirty
                    ? problemMessage(problem)
                    : null}
            </div>
            {current && (
              <button
                type="button"
                className="btn"
                data-testid="endpoint-remove"
                disabled={!!uses || dirty || stale}
                onClick={() => (confirm ? commit(true) : setConfirm(true))}
              >
                {confirm ? t("planning.endpointConfirm") : t("planning.endpointRemove")}
              </button>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
