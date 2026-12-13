import { useEffect, useState } from "react";
import { remainingRules } from "./remainingRules";
import type { EditorApi } from "../editor/types";
import { t, useLocale } from "../i18n";
import { Dialog } from "../interop/ui/Dialog";
import type { RouteTable } from "../model/requestRouting";
import "./openApiDialog.css";
import { openApiWorkerFor } from "./openApiReader";
import { OPEN_API_LIMITS } from "./openApiLimits";
import type { OpenApiOperation, OpenApiPreview, OpenApiIssue } from "./openApiOperations";
import type { ReadOperations } from "./openApiWorker";

export function OpenApiDialog({
  editor,
  table,
  edges,
  onClose,
  onApply,
}: {
  editor: EditorApi;
  table: RouteTable;
  edges: { id: string; label: string }[];
  onClose: () => void;
  onApply: (operations: OpenApiOperation[], target: string) => boolean;
}) {
  useLocale();
  const [version] = useState(() => editor.getDocumentVersion());
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<OpenApiPreview>();
  const [target, setTarget] = useState("");
  const [chosen, choose] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState(false);
  const [invalidated, setInvalidated] = useState(false);
  const [declined, setDeclined] = useState(false);
  const stale = invalidated || version !== editor.getDocumentVersion();
  const [remaining] = useState(() => remainingRules(editor.getDiagram(), table));
  const [existing] = useState(() => table.rules.map((rule) => rule.match));
  useEffect(() => {
    if (!file || stale || !remaining) return;
    let worker: Worker | undefined;
    let active = true;
    const timeout = window.setTimeout(fail, 15000);
    function fail() {
      window.clearTimeout(timeout);
      if (active) setError(true);
      worker?.terminate();
    }
    try {
      worker = openApiWorkerFor(file.name);
      worker.onmessage = ({ data }: MessageEvent<OpenApiPreview>) => {
        window.clearTimeout(timeout);
        if (active) setPreview(data);
        worker?.terminate();
      };
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.postMessage({ file, existing } satisfies ReadOperations);
    } catch {
      fail();
    }
    return () => {
      window.clearTimeout(timeout);
      active = false;
      worker?.terminate();
    };
  }, [file, existing, stale, remaining]);
  const selected = preview?.operations.filter((op) => chosen.has(op.key)) ?? [];
  const canApply =
    !error && !stale && selected.length > 0 && selected.length <= remaining && edges.some((e) => e.id === target);
  return (
    <Dialog
      title={t("planning.openApiTitle")}
      subtitle={t("planning.openApiHint")}
      onClose={onClose}
      testId="routes-import-dialog"
      footer={
        <>
          <button className="btn" type="button" data-testid="routes-import-cancel" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            className="btn btn-primary"
            type="button"
            data-testid="routes-import-apply"
            disabled={!canApply}
            onClick={() => {
              if (version !== editor.getDocumentVersion()) setInvalidated(true);
              else if (canApply) {
                if (onApply(selected, target)) onClose();
                else setDeclined(true);
              }
            }}
          >
            {t("planning.openApiApply", { count: selected.length })}
          </button>
        </>
      }
    >
      <div className="routes-import">
        <label className="routes-import-field">
          {t("planning.openApiFile")}
          <input
            data-testid="routes-import-file"
            type="file"
            disabled={stale || !remaining}
            accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml,application/x-yaml"
            onClick={(ev) => {
              ev.currentTarget.value = "";
            }}
            onChange={(ev) => {
              const source = ev.currentTarget.files?.[0];
              if (!source) return;

              choose(new Set());
              setTarget("");
              setPreview(undefined);
              setError(false);
              setDeclined(false);
              if (source.size > OPEN_API_LIMITS.bytes) {
                setFile(undefined);
                setPreview({ operations: [], issues: [{ code: "tooLarge" }] });
              } else setFile(source);
            }}
          />
        </label>
        <div role="status" data-testid="routes-import-status">
          {stale
            ? t("planning.openApiStale")
            : !remaining
              ? t("planning.openApiDiagramFull")
              : declined
                ? t("planning.openApiDeclined")
                : error
                  ? t("planning.openApiError")
                  : file && !preview
                    ? t("planning.openApiReading")
                    : preview?.operations.length
                      ? t("planning.openApiCounts", { count: selected.length, available: remaining })
                      : null}
        </div>
        {preview && !error && !stale && (
          <>
            {preview.issues.length > 0 && (
              <ul role="alert" className="route-warning" data-testid="routes-import-issues">
                {preview.issues.slice(0, 5).map((issue, i) => (
                  <li key={i}>
                    {message(issue.code)}{" "}
                    <bdi>
                      {issue.method} {issue.path}
                    </bdi>
                  </li>
                ))}
                {preview.issues.length > 5 && (
                  <li>{t("planning.openApiMore", { count: preview.issues.length - 5 })}</li>
                )}
              </ul>
            )}
            {preview.operations.length > 0 ? (
              <>
                <label className="routes-import-field">
                  {t("planning.openApiTarget")}
                  <select
                    data-testid="routes-import-target"
                    value={target}
                    onChange={(e) => setTarget(e.currentTarget.value)}
                  >
                    <option value="" disabled>
                      {t("planning.openApiChoose")}
                    </option>
                    {edges.map((edge) => (
                      <option key={edge.id} value={edge.id}>
                        {edge.label}
                      </option>
                    ))}
                  </select>
                </label>
                <p>{t("planning.openApiOrder")}</p>
                {preview.operations.length > 1 && (
                  <div>
                    <button
                      type="button"
                      className="link-btn"
                      data-testid="routes-import-select"
                      onClick={() => {
                        choose(
                          chosen.size ? new Set() : new Set(preview.operations.slice(0, remaining).map((op) => op.key)),
                        );
                      }}
                    >
                      {chosen.size
                        ? t("planning.openApiClear")
                        : preview.operations.length > remaining
                          ? t("planning.openApiFirst", { count: remaining })
                          : t("planning.openApiAll")}
                    </button>
                  </div>
                )}
                <fieldset className="routes-import-list">
                  <legend>{t("planning.openApiOperations")}</legend>
                  {preview.operations.map((op, i) => (
                    <label key={op.key}>
                      <input
                        type="checkbox"
                        data-testid={`routes-import-operation-${i}`}
                        checked={chosen.has(op.key)}
                        disabled={!chosen.has(op.key) && chosen.size >= remaining}
                        onChange={() =>
                          choose((prev) => {
                            const next = new Set(prev);
                            if (next.has(op.key)) next.delete(op.key);
                            else next.add(op.key);
                            return next;
                          })
                        }
                      />
                      <bdi dir="ltr">
                        {op.method} {op.path}
                      </bdi>{" "}
                      {op.operationId && <bdi>{op.operationId}</bdi>}
                      {op.shadowedBy !== undefined && (
                        <span className="route-warning">
                          {t("planning.openApiShadow", { rule: op.shadowedBy + 1 })}
                        </span>
                      )}
                    </label>
                  ))}
                </fieldset>
              </>
            ) : (
              !preview.issues.length && <p>{t("planning.openApiNone")}</p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

function message(code: OpenApiIssue["code"]) {
  switch (code) {
    case "read":
      return t("planning.openApiError");
    case "tooLarge":
      return t("planning.openApiLarge");
    case "yamlBudget":
      return t("planning.openApiYamlBudget");
    case "yaml":
      return t("planning.openApiYaml");
    case "json":
      return t("planning.openApiJson");
    case "version":
      return t("planning.openApiVersion");
    case "paths":
      return t("planning.openApiPaths");
    case "entries":
      return t("planning.openApiEntries");
    case "limit":
      return t("planning.openApiLimit");
    case "ref":
      return t("planning.openApiRef");
    case "path":
      return t("planning.openApiPath");
    case "method":
      return t("planning.openApiMethod");
    case "operation":
      return t("planning.openApiOperation");
    case "duplicate":
      return t("planning.openApiDuplicate");
  }
}
