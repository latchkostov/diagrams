import { Fragment, useEffect, useState } from "react";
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
import { notify } from "../interop/ui/toast";
import { MAX_ENDPOINTS } from "../model/admissionSchema";
import { appendOpenApiEndpoints, endpointImportTarget } from "./openApiEndpoints";

import { routingIntent } from "../editor/routingIntent";
import { sampleTraffic, trafficSource, withSampleTraffic, type TrafficSample } from "./openApiTraffic";

type ImportProps = { editor: EditorApi; onClose: () => void } & (
  | { sourceId: string }
  | { endpointNodeId: string }
  | {
      table: RouteTable;
      edges: { id: string; label: string }[];
      onApply: (operations: OpenApiOperation[], target: string) => boolean;
    }
);

export function OpenApiDialog(props: ImportProps) {
  const { editor, onClose } = props;
  const sampling = "sourceId" in props;
  const rules = "table" in props;
  const [samples, setSamples] = useState<ReadonlyMap<string, TrafficSample>>(() => new Map());
  const endpoints = "endpointNodeId" in props;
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
  const [{ remaining, existing, blocked, source }] = useState(() => {
    const diagram = editor.getDiagram();
    if (sampling) {
      const source = trafficSource(diagram, props.sourceId);
      return { source, remaining: source?.remaining ?? 0, blocked: !source, existing: [] };
    }
    if (rules)
      return {
        source: undefined,
        remaining: remainingRules(diagram, props.table),
        existing: props.table.rules.map((rule) => rule.match),
        blocked: false,
      };
    const current = endpointImportTarget(diagram, props.endpointNodeId);
    return {
      source: undefined,
      remaining: current ? MAX_ENDPOINTS - current.length : 0,
      existing: (current ?? []).map(({ method, path }) => ({
        methods: [method],
        path: { kind: "exact" as const, value: path },
      })),
      blocked: !current,
    };
  });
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
  const traffic = source && selected.length ? sampleTraffic(source, selected, samples) : undefined;
  const shares = source?.mix?.mode === "shares";
  function changeSample(key: string, patch: TrafficSample) {
    setDeclined(false);
    setSamples((prev) => new Map(prev).set(key, { ...prev.get(key), ...patch }));
  }
  const canApply =
    !error &&
    !stale &&
    selected.length > 0 &&
    selected.length <= remaining &&
    (!rules || props.edges.some((e) => e.id === target)) &&
    (!sampling || (!!traffic && !("error" in traffic)));

  function statusMessage() {
    if (stale) return t("planning.openApiStale");
    if (sampling && (declined || blocked)) return t("planning.sampleTrafficDeclined");
    if (sampling && !remaining) return t("planning.sampleTrafficFull");
    if (blocked) return t("planning.endpointImportBlocked");
    if (!remaining) return endpoints ? t("planning.endpointImportFull") : t("planning.openApiDiagramFull");
    if (declined) return endpoints ? t("planning.endpointImportDeclined") : t("planning.openApiDeclined");
    if (error) return t("planning.openApiError");
    if (file && !preview) return t("planning.openApiReading");
    if (!preview?.operations.length) return null;
    if (sampling) {
      if (!traffic) return t("planning.sampleTrafficChoose", { count: remaining });
      if ("error" in traffic) {
        const operation = traffic.operation ? traffic.operation.method + " " + traffic.operation.path : "";
        switch (traffic.error) {
          case "path":
            return t("planning.sampleTrafficBadPath", { operation });
          case "amount":
            return t("planning.sampleTrafficAmount", { operation });
          case "duplicate":
            return t("planning.sampleTrafficDuplicate", { operation });
          case "ambiguous":
            return t("planning.sampleTrafficAmbiguous", { operation });
          case "routes":
            return t("planning.sampleTrafficRouteLimit");
          case "rates":
            return t("planning.sampleTrafficRateLimit");
          case "shares":
            return t("planning.sampleTrafficShareLimit");
          case "room":
            return t("planning.sampleTrafficFull");
        }
      }
      const count = traffic.rows.length - traffic.created;
      return shares
        ? t("planning.sampleTrafficShareSummary", { count, share: 100 - traffic.sum })
        : t("planning.sampleTrafficRateSummary", { count, rate: traffic.sum });
    }
    const counts = { count: selected.length, available: remaining };
    return endpoints ? t("planning.endpointImportCounts", counts) : t("planning.openApiCounts", counts);
  }

  function apply() {
    if (version !== editor.getDocumentVersion()) return setInvalidated(true);
    if (!canApply) return;
    if (sampling) {
      const change = withSampleTraffic(editor.getDiagram(), props.sourceId, selected, samples);
      if (!change) return setDeclined(true);
      const selection = editor.getSelection();
      try {
        editor.applyDiagram(change.next);
      } catch {
        return setDeclined(true);
      }
      // The first mix moves from Simulation to its own section. Restore the
      // selection and focus the first imported amount after that remount.
      routingIntent.set(props.sourceId, { focusRow: change.focusRow });
      editor.select(selection);
      notify(t("planning.sampleTrafficSuccess", { count: selected.length }));
    } else if (endpoints) {
      const next = appendOpenApiEndpoints(editor.getDiagram(), props.endpointNodeId, selected);
      if (!next) return setDeclined(true);
      editor.setNodeProps(props.endpointNodeId, { endpoints: next });
      if (version === editor.getDocumentVersion()) return setDeclined(true);
      notify(t("planning.endpointImportSuccess", { count: selected.length }));
    } else if (!props.onApply(selected, target)) return setDeclined(true);
    onClose();
  }
  return (
    <Dialog
      title={
        sampling
          ? t("planning.sampleTrafficTitle")
          : endpoints
            ? t("planning.endpointImportTitle")
            : t("planning.openApiTitle")
      }
      subtitle={
        sampling
          ? t("planning.sampleTrafficHint")
          : endpoints
            ? t("planning.endpointImportHint")
            : t("planning.openApiHint")
      }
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
            onClick={apply}
          >
            {sampling
              ? t("planning.sampleTrafficApply", { count: selected.length })
              : endpoints
                ? t("planning.endpointImportApply", { count: selected.length })
                : t("planning.openApiApply", { count: selected.length })}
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
              setSamples(new Map());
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
          {statusMessage()}
        </div>
        {preview && !error && !stale && (
          <>
            {preview.issues.length > 0 && (
              <ul role="alert" className="route-warning" data-testid="routes-import-issues">
                {preview.issues.slice(0, 5).map((issue, i) => (
                  <li key={i}>
                    {sampling && issue.code === "duplicate"
                      ? t("planning.sampleTrafficRepeated")
                      : endpoints && issue.code === "duplicate"
                        ? t("planning.endpointImportDuplicate")
                        : message(issue.code)}{" "}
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
                {sampling && (
                  <p>
                    {shares
                      ? t("planning.sampleTrafficShares")
                      : source?.mix
                        ? t("planning.sampleTrafficRates")
                        : t("planning.sampleTrafficFirst")}
                  </p>
                )}
                {rules && (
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
                        {props.edges.map((edge) => (
                          <option key={edge.id} value={edge.id}>
                            {edge.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p>{t("planning.openApiOrder")}</p>
                  </>
                )}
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
                    <Fragment key={op.key}>
                      <label>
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
                        {rules && op.shadowedBy !== undefined && (
                          <span className="route-warning">
                            {t("planning.openApiShadow", { rule: op.shadowedBy + 1 })}
                          </span>
                        )}
                      </label>
                      {sampling && chosen.has(op.key) && (
                        <div className="routes-sample">
                          {op.match.path?.kind === "template" && (
                            <label>
                              {t("planning.sampleTrafficPath")}
                              <input
                                type="text"
                                dir="ltr"
                                className="insp-input"
                                data-testid={`mix-sample-path-${i}`}
                                aria-label={t("planning.sampleTrafficPathFor", {
                                  operation: op.method + " " + op.path,
                                })}
                                maxLength={200}
                                value={samples.get(op.key)?.path ?? op.path}
                                onChange={(e) => changeSample(op.key, { path: e.currentTarget.value })}
                              />
                            </label>
                          )}
                          <label>
                            {shares ? t("planning.sampleTrafficPercent") : t("planning.sampleTrafficRate")}
                            <input
                              type="number"
                              step="any"
                              min="0"
                              className="insp-input"
                              data-testid={`mix-sample-amount-${i}`}
                              aria-label={
                                shares
                                  ? t("routing.shareOf", { route: op.method + " " + op.path })
                                  : t("routing.rateOf", { route: op.method + " " + op.path })
                              }
                              value={samples.get(op.key)?.amount ?? ""}
                              onChange={(e) => changeSample(op.key, { amount: e.currentTarget.value })}
                            />
                          </label>
                        </div>
                      )}
                    </Fragment>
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
