import { revisionAtLeast } from "../model/revisions";
import { useLayoutEffect, useRef, useState } from "react";
import type { EditorApi } from "../editor/types";
import {
  upgradePlanning,
  upgradeAutoscaling,
  upgradeWaits,
  upgradeResilience,
  upgradeCaching,
  upgradeDelivery,
  deliveryUpgradeBrokers,
  refusedUpgradeNodes,
  type DeliverySummary,
  cacheUpgradeNodes,
  resilienceUpgradeCalls,
  legacyExport,
  LEGACY_LOSSES,
} from "./migration";
import { analyzePlanningCapacity } from "../sim/capacityPlanning";
import { explanationSimulation } from "./explanation";
import { withPrivacyField } from "../lib/diagramIO";
import { downloadText } from "../interop/files";
import { t, useLocale } from "../i18n";
import { formatList, formatRate } from "../i18n/format";
import { formatNumber } from "../i18n/number";
import type { DiagramFile } from "../model/types";
import { ReadoutDisclosure } from "../live/ReadoutDisclosure";
import { notify } from "../interop/ui/toast";
import { isolate } from "../live/bidi";

/** The export lists what an older file can't do in plain English, among the names of the fields that go. */
function lossWords(loss: string): string {
  if (loss === LEGACY_LOSSES.waits) return t("planning.lostWaits");
  if (loss === LEGACY_LOSSES.resilience) return t("planning.lostResilience");
  if (loss === LEGACY_LOSSES.delivery) return t("planning.lostDelivery");
  return loss;
}

export function PlanningUpgrade({
  editor,
  planning,
  initialPreview = false,
  takePreviewFocus,
}: {
  editor: EditorApi;
  planning?: DiagramFile["planning"];
  initialPreview?: boolean;
  takePreviewFocus?: () => boolean;
}) {
  useLocale();
  const previewButton = useRef<HTMLButtonElement>(null);
  const modelSummary = useRef<HTMLParagraphElement>(null);
  const focusSummary = useRef(false);
  const [preview, setPreview] = useState<"a1" | "waits" | "retries" | "cache" | "delivery" | "legacy" | null>(
    initialPreview ? "a1" : null,
  );
  const upgradeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (initialPreview && (takePreviewFocus?.() ?? true)) upgradeButton.current?.focus();
  }, [initialPreview, takePreviewFocus]);
  useLayoutEffect(() => {
    if (focusSummary.current) {
      modelSummary.current?.focus();
      focusSummary.current = false;
    }
  });
  const resilience = preview === "retries";
  const caching = preview === "cache";
  const a1 = preview === "a1";
  const waits = preview === "waits";
  const d = preview ? editor.getDiagram() : undefined;
  const retryCalls = d && resilience ? resilienceUpgradeCalls(d) : [];
  const next =
    d && caching
      ? upgradeCaching(d)
      : d && resilience
        ? upgradeResilience(d)
        : d && waits
          ? upgradeWaits(d)
          : d && a1
            ? upgradeAutoscaling(d)
            : d && !revisionAtLeast(d.planning?.revision, "p3")
              ? upgradePlanning(d)
              : undefined;
  const before = d && next ? analyzePlanningCapacity(d, explanationSimulation(d)) : undefined;
  const after = next ? analyzePlanningCapacity(next, explanationSimulation(next)) : undefined;
  const legacy = preview === "legacy" && d?.planning ? legacyExport(d) : undefined;
  const cacheNodes = d && caching ? cacheUpgradeNodes(d) : [];
  const cacheIds = new Set(cacheNodes.map((row) => row.nodeId));
  const nodesById = new Map(d?.nodes.map((n) => [n.id, n]));
  const origins = d
    ? formatList([
        ...new Set(
          d.edges
            .filter((e) => e.kind === "sync" && (!e.relation || e.relation === "flow") && cacheIds.has(e.from))
            .map((e) => isolate(nodesById.get(e.to)?.label ?? e.to)),
        ),
      ])
    : "";
  const deliveryRows = d && preview === "delivery" ? deliveryUpgradeBrokers(d) : [];
  const refusedRows = d && preview === "delivery" ? refusedUpgradeNodes(d) : [];
  const deliveryPolicyText = (s: DeliverySummary) =>
    s.deadLetter === "redrive" && !Number.isFinite(s.deliveries)
      ? t("planning.deliveryRedriveUnlimited")
      : s.deadLetter === "built-in"
        ? t("planning.deliveryBuiltIn", { count: s.deliveries })
        : s.deadLetter === "skip" && !Number.isFinite(s.deliveries)
          ? t("planning.deliveryRereads")
          : s.deadLetter === "skip"
            ? t("planning.deliverySkip", { count: s.deliveries })
            : t("planning.deliveryRoute", { count: s.deliveries });
  const deliveryText = (s: DeliverySummary) =>
    s.redeliveryMs
      ? t("planning.deliveryWithDelay", {
          policy: deliveryPolicyText(s),
          seconds: formatNumber(s.redeliveryMs / 1000),
        })
      : deliveryPolicyText(s);
  const deliveryContent = preview === "delivery" && (
    <div data-testid="delivery-upgrade-content">
      {(deliveryRows.length > 0 || !refusedRows.length) && <p>{t("planning.deliveryUpgradeHint")}</p>}
      {deliveryRows.length || refusedRows.length ? (
        <ul data-testid="delivery-upgrade-brokers">
          {deliveryRows.map((row) => (
            <li key={row.nodeId}>
              {t("planning.deliveryUpgradeBroker", {
                name: isolate(row.node),
                before: deliveryText(row.before),
                after: deliveryText(row.after),
              })}
            </li>
          ))}
          {refusedRows.map((n) => (
            <li key={`refused:${n.id}`} data-testid={`delivery-upgrade-refused-${n.id}`}>
              {t("planning.deliveryUpgradeRefused", { name: isolate(n.label) })}
            </li>
          ))}
        </ul>
      ) : (
        <p data-testid="delivery-upgrade-none">{t("planning.deliveryUpgradeNone")}</p>
      )}
      <button
        className="btn btn-primary"
        data-testid="delivery-upgrade"
        onClick={() => {
          editor.applyDiagram(upgradeDelivery(editor.getDiagram()));
          setPreview(null);
          focusSummary.current = true;
          notify(t("planning.deliveryEnabled"), {
            action: {
              label: t("routing.undo"),
              undoes: true,
              testId: "delivery-upgrade-undo",
              run: () => editor.undo(),
            },
          });
        }}
      >
        {t("planning.deliveryEnable")}
      </button>
    </div>
  );
  const capacity = (value: number) => (Number.isFinite(value) ? formatRate(value) : t("admission.unknownShort"));
  const upgradeContent = d && next && before && after && (
    <div data-testid="planning-upgrade-preview">
      <p>
        {caching
          ? t("cache.upgradeHint", {
              nodes:
                formatList(
                  cacheNodes.map((row) =>
                    row.simulation
                      ? t("cache.upgradeSimulation", { node: isolate(row.node), simulation: isolate(row.simulation) })
                      : isolate(row.node),
                  ),
                ) || t("cache.none"),
              origins: origins || t("cache.origin"),
            })
          : resilience
            ? t("resilience.upgradeHint")
            : waits
              ? t("threads.upgradeHint")
              : a1
                ? t("autoscaling.upgradeHint")
                : t("admission.model")}
      </p>
      {resilience && (
        <>
          <ul data-testid="retry-upgrade-calls">
            {retryCalls.map((call, index) => (
              <li key={index}>
                {call.simulation
                  ? t("resilience.upgradeSimulationCall", { ...call, simulation: call.simulation })
                  : t("resilience.upgradeCall", call)}
              </li>
            ))}
          </ul>
          {!retryCalls.length && <p>{t("resilience.upgradeNone")}</p>}
          <p>{t("resilience.upgradeOther")}</p>
          <button
            className="btn"
            data-testid="retry-upgrade-keep-off"
            onClick={() => {
              editor.applyDiagram(upgradeResilience(editor.getDiagram(), true));
              setPreview(null);
              previewButton.current?.focus();
            }}
          >
            {t("resilience.keepOff")}
          </button>
        </>
      )}
      <ul data-testid="planning-capacity-changes">
        {(waits ? d.nodes.filter((n) => after.nodes[n.id].waits) : d.nodes)
          .filter(
            (n) =>
              !caching ||
              (Number.isFinite(before.nodes[n.id].capacity) &&
                Number.isFinite(after.nodes[n.id].capacity) &&
                before.nodes[n.id].capacity !== after.nodes[n.id].capacity),
          )
          .map((n) => (
            <li key={n.id}>
              {t("planning.upgradeNode", {
                name: n.label,
                before: capacity(before.nodes[n.id].capacity),
                after: capacity(after.nodes[n.id].capacity),
              })}
            </li>
          ))}
      </ul>
      {caching && (
        <ReadoutDisclosure title={t("cache.technicalDetails")} testId="cache-upgrade-details">
          <p>{t("cache.capacityDetails")}</p>
          <ul>
            {d.nodes.map((n) => (
              <li key={n.id}>
                {t("planning.upgradeNode", {
                  name: isolate(n.label),
                  before: capacity(before.nodes[n.id].capacity),
                  after: capacity(after.nodes[n.id].capacity),
                })}
              </li>
            ))}
          </ul>
        </ReadoutDisclosure>
      )}
      <button
        className="btn btn-primary"
        data-testid="planning-upgrade"
        onClick={() => {
          editor.applyDiagram(
            caching
              ? upgradeCaching(editor.getDiagram())
              : resilience
                ? upgradeResilience(editor.getDiagram())
                : waits
                  ? upgradeWaits(editor.getDiagram())
                  : a1
                    ? upgradeAutoscaling(editor.getDiagram())
                    : upgradePlanning(editor.getDiagram()),
          );
          setPreview(null);
          if (caching) {
            focusSummary.current = true;
            notify(t("cache.enabled"), {
              action: {
                label: t("routing.undo"),
                undoes: true,
                testId: "cache-upgrade-undo",
                run: () => editor.undo(),
              },
            });
          } else previewButton.current?.focus();
        }}
      >
        {caching ? t("cache.enable") : t("planning.upgrade")}
      </button>
    </div>
  );
  return (
    <section className="insp-section" data-testid="planning-model">
      <h3 className="insp-section-title">{t("planning.model")}</h3>
      <p className="insp-note" ref={modelSummary} tabIndex={-1} data-testid="planning-model-summary">
        {revisionAtLeast(planning?.revision, "p4")
          ? t("broker.deliveryModel")
          : planning?.revision === "p3-w3"
            ? t("cache.model")
            : planning?.revision === "p3-w2"
              ? t("resilience.model")
              : planning?.revision === "p3-w1"
                ? t("threads.model")
                : planning?.revision === "p3-a1"
                  ? t("autoscaling.model")
                  : planning?.revision === "p3"
                    ? t("admission.model")
                    : planning?.revision === "p2"
                      ? t("broker.current")
                      : planning
                        ? t("planning.current")
                        : t("planning.legacy")}
      </p>
      {revisionAtLeast(planning?.revision, "p3-w3") && !revisionAtLeast(planning?.revision, "p4-w4") && (
        <>
          <button
            className="link-btn"
            data-testid="delivery-upgrade-preview"
            aria-expanded={preview === "delivery"}
            onClick={() => setPreview(preview === "delivery" ? null : "delivery")}
          >
            {t("planning.deliveryUpgrade")}
          </button>
          {deliveryContent}
        </>
      )}
      {revisionAtLeast(planning?.revision, "p3-w2") && !revisionAtLeast(planning?.revision, "p3-w3") && (
        <>
          <button
            className="link-btn"
            data-testid="cache-upgrade-preview"
            aria-expanded={caching}
            onClick={() => setPreview(caching ? null : "cache")}
          >
            {t("cache.upgrade")}
          </button>
          {caching && upgradeContent}
        </>
      )}
      {!revisionAtLeast(planning?.revision, "p3-w1") && (
        <button
          className="link-btn"
          data-testid="waits-upgrade-preview"
          aria-expanded={waits}
          aria-controls="planning-waits-content"
          onClick={() => setPreview(waits ? null : "waits")}
        >
          {t("threads.upgrade")}
        </button>
      )}
      <div id="planning-waits-content" hidden={!waits}>
        {waits && upgradeContent}
      </div>
      {!revisionAtLeast(planning?.revision, "p3-w2") && (
        <>
          <button
            className="link-btn"
            data-testid="retry-upgrade-preview"
            aria-expanded={resilience}
            onClick={() => setPreview(resilience ? null : "retries")}
          >
            {t("resilience.upgrade")}
          </button>
          {resilience && upgradeContent}
        </>
      )}
      {!revisionAtLeast(planning?.revision, "p3-a1") && (
        <button
          className="link-btn"
          data-testid="autoscaling-upgrade-preview"
          ref={upgradeButton}
          aria-expanded={a1}
          aria-controls="planning-a1-content"
          onClick={() => {
            setPreview(preview === "a1" ? null : "a1");
          }}
        >
          {t("autoscaling.upgrade")}
        </button>
      )}
      <button
        className="link-btn"
        data-testid="planning-preview"
        ref={previewButton}
        onClick={() => {
          setPreview(preview === "legacy" ? null : "legacy");
        }}
        aria-expanded={preview === "legacy"}
        aria-controls="planning-legacy-content"
      >
        {revisionAtLeast(planning?.revision, "p3") ? t("planning.legacyPreview") : t("planning.preview")}
      </button>
      <div id="planning-a1-content" hidden={!a1}>
        {a1 && upgradeContent}
      </div>
      <div id="planning-legacy-content" hidden={preview !== "legacy"}>
        {preview === "legacy" && upgradeContent}
        {legacy && (
          <div data-testid="planning-legacy-preview">
            {revisionAtLeast(d?.planning?.revision, "p4") && (
              <p data-testid="planning-legacy-delivery-loss">{t("planning.deliveryExportLoss")}</p>
            )}
            {revisionAtLeast(d?.planning?.revision, "p3-w3") && (
              <p data-testid="planning-legacy-cache-loss">{t("cache.exportLoss")}</p>
            )}
            {revisionAtLeast(d?.planning?.revision, "p3-w3") && <p>{t("cache.originalUnchanged")}</p>}
            {revisionAtLeast(d?.planning?.revision, "p3-w2") && (
              <p data-testid="planning-legacy-resilience-loss">{t("resilience.exportLoss")}</p>
            )}
            {revisionAtLeast(d?.planning?.revision, "p3-w1") && (
              <p data-testid="planning-legacy-waits-loss">{t("threads.exportLoss")}</p>
            )}
            {d?.planning?.revision === "p3" && <p>{t("broker.exportLoss")}</p>}
            <ReadoutDisclosure title={t("cache.technicalDetails")} testId="planning-legacy-details">
              <p>{t("planning.losses", { fields: formatList(legacy.losses.map(lossWords)) })}</p>
            </ReadoutDisclosure>
            <button
              className={next ? "btn" : "btn btn-primary"}
              data-testid="planning-legacy-download"
              onClick={() =>
                downloadText(
                  JSON.stringify(
                    legacyExport(withPrivacyField(editor.getDiagram(), editor.isPrivate?.() ?? false)).diagram,
                    null,
                    2,
                  ),
                  "legacy.diagram.json",
                  "application/json",
                )
              }
            >
              {t("planning.downloadLegacy")}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
