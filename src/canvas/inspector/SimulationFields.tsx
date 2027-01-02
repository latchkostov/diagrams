import { deliveryPolicyEnabled, rereads, vendorDelivery } from "../../model/deliveryPolicy";
import { brokerRole, isDlqEdge } from "../../model/brokerRoutes";
import { flowEdges } from "../../model/relations";
import { stencilRole } from "../../stencils/roles";
import { NodeQueueFields } from "./QueueFields";
import { DeliveryFields } from "./DeliveryFields";
import { HotKeyField } from "./HotKeyField";
import { QueryLimitField } from "./QueryLimitField";
import { IdempotentField } from "./IdempotentField";
import "../../styles/inspector-layout.css";
import { resolveProps } from "../../sim/defaults";
import { admissionFieldBindings, admissionFieldLabel } from "../../planning/admissionFieldBindings";
import { endpointTargetRole } from "../../model/endpointTargets";
import { ADMISSION_PRESETS, managedKind } from "../../model/admissionPresets";
import { revisionAtLeast } from "../../model/revisions";
import { type ReactNode, type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { t, useLocale } from "../../i18n";
import { galleryRoleMeta as simRoleMeta } from "../../i18n/galleryRoles";
import { brokerSpec, hasKeys, isClusterWrapper } from "../../model/brokers";
import { AdmissionFields, AutoscalingFields } from "../../planning/lazy";
import { type NodeSimProps } from "../../sim/types";
import { assignmentLabel } from "../../stencils/brokerVocabulary";
import {
  deviceSpec,
  DEFAULT_FAILOVER_MS,
  DEFAULT_MESSAGE_KB,
  HA_LABEL,
  isDeviceHa,
  messagesPerSec,
  presetOf,
  sizeOf,
  sizesOf,
  type DeviceHa,
  type DeviceSize,
  type DeviceSpec,
} from "../../stencils/netDevices";
import { getStencil } from "../../stencils/registry";
import { nodeSimFields } from "../simFieldRules";
import { InertNote, Field } from "./fields";
import { Disclosure } from "./Disclosure";
import { formatInert, inertNodeProps } from "./inertValues";
import { SIM_FIELDS, showSim, type SimField } from "./simFields";
import { type InspectorProps } from "./types";
import { formatCount } from "../../live/format";
import { formatNumber } from "../../i18n/number";
import { type DiagramFile } from "../../model/types";
import { MessageFields } from "./lazyMessageFields";
import { PairedFields } from "./Layout";
import { RateLimitFields } from "./RateLimitFields";
import { cacheCapable } from "../../model/caching";
import { withCacheRules } from "../../model/cacheEdits";

type NodeSimulationProps = Pick<InspectorProps, "editor" | "meta" | "readDiagram"> & {
  liveMode?: boolean;
  nodeId: string;
  stencil: string;
  props: Record<string, unknown>;
  routed: boolean;
  routing: ReactNode;
  reveal?: number;
  router: boolean;
  mixer: boolean;
  paused?: boolean;
};

export function NodeSimulation({
  liveMode,
  nodeId,
  stencil,
  editor,
  meta,
  readDiagram,
  props,
  routed,
  routing,
  router,
  mixer,
  reveal,
  paused,
}: NodeSimulationProps) {
  useLocale();
  const role = getStencil(stencil).simRole;
  const broker = brokerSpec(stencil, role, meta.planning);
  const assignment = assignmentLabel(broker);
  const simFields = nodeSimFields(role, stencil, meta.planning, props);
  const managed = revisionAtLeast(meta.planning?.revision, "p3") && !!managedKind(stencil);
  const inlineLimiter = revisionAtLeast(meta.planning?.revision, "p3") && stencil === "generic.rate-limiter";
  const device = role === "gateway" ? deviceSpec(stencil) : undefined;
  const merge = (field: string) => ({ merge: `inspector:node:${nodeId}:${field}` });
  const firstField = simFields.find((key) => SIM_FIELDS[key]);
  // P4 vendor brokers start from their own delivery limit (Service Bus 10, SQS 5), not the lesson's 3.
  const vendorLimit = vendorDelivery(stencil, role, meta.planning)?.policy.maxDeliveryCount;
  /** How many deliveries a file that sets none gets, where that depends on what is connected. */
  const unsetDeliveries = (() => {
    if (!deliveryPolicyEnabled(meta.planning) || !brokerRole(role)) return undefined;
    const { deadLetter, lambdaDeliveries } = resolveProps(role, "", props, stencil, meta.planning);
    if (deadLetter !== "redrive" && !lambdaDeliveries) return undefined;
    const diagram = readDiagram?.() ?? editor.getDiagram();
    const nodes = new Map(diagram.nodes.map((n) => [n.id, n]));
    const routes = flowEdges(diagram.edges).filter((edge) => edge.from === nodeId && nodes.has(edge.to));
    const routed = routes.some((edge) => {
      const target = nodes.get(edge.to)!;
      return isDlqEdge(edge, role, target, stencilRole(target.stencil));
    });
    // A Lambda function reads a failed record again until it expires (p4-w4).
    if (lambdaDeliveries)
      return !routes.some((edge) => rereads(nodes.get(edge.to)!.stencil))
        ? undefined
        : routed && Number.isFinite(lambdaDeliveries)
          ? String(lambdaDeliveries)
          : t("inspector.deliveriesUntilExpiry");
    // A redrive broker (SQS) without a dead-letter route redelivers without limit, whatever its count says.
    return routed ? undefined : t("inspector.unlimitedDeliveries");
  })();
  const placeholderOf = (key: keyof typeof SIM_FIELDS) =>
    key === "maxDeliveryCount" && vendorLimit !== undefined ? String(vendorLimit) : SIM_FIELDS[key]!.placeholder;
  const autoscaling = props.autoscaling as NodeSimProps["autoscaling"];
  const admission = managed || inlineLimiter ? resolveProps(role, "", props, stencil, { revision: "p3" }) : undefined;
  const admissionField = admission
    ? admissionFieldBindings(
        stencil,
        { ...props, scaling: props.scaling ?? ADMISSION_PRESETS[admission.profile.preset ?? ""]?.scaling ?? "fixed" },
        admission,
      )[0]
    : undefined;
  return (
    <Disclosure
      id="node-simulation"
      reveal={reveal}
      title={t("inspector.simulation")}
      summary={
        admissionField
          ? t("workspaceInspector.valueSummary", {
              label: inlineLimiter ? t("inspector.rateLimit") : admissionFieldLabel(admissionField.name),
              value:
                admissionField.value === undefined ? t("admission.unknownShort") : formatNumber(admissionField.value),
            })
          : autoscaling?.mode === "on"
            ? t("workspaceInspector.rangeSummary", {
                min: autoscaling.controller.minReplicas,
                max: autoscaling.controller.maxReplicas,
              })
            : role === "source"
              ? t("workspaceInspector.rateSummary", {
                  rate: formatNumber(resolveProps(role, "", props, stencil, meta.planning).ratePerSec),
                })
              : simFields.includes("replicas") && simFields.includes("concurrency")
                ? t("workspaceInspector.replicaSummary", {
                    replicas: Number(props.replicas ?? SIM_FIELDS.replicas!.placeholder),
                    slots: String(props.concurrency ?? SIM_FIELDS.concurrency!.placeholder),
                  })
                : device
                  ? t("workspaceInspector.valueSummary", {
                      label: t("inspector.size"),
                      value: {
                        branch: t("inspector.branch"),
                        campus: t("inspector.campus"),
                        datacentre: t("inspector.dataCentre"),
                      }[sizeOf(device, props.size)],
                    })
                  : firstField
                    ? t("workspaceInspector.valueSummary", {
                        label:
                          firstField === "partitions"
                            ? (assignment ?? assignmentLabel(broker))
                            : SIM_FIELDS[firstField]!.label,
                        value:
                          firstField === "maxDeliveryCount" && unsetDeliveries
                            ? unsetDeliveries
                            : String(props[firstField] ?? placeholderOf(firstField)),
                      })
                    : simRoleMeta[role].hint
      }

      aside={
        <span
          className="insp-role"
          style={{ "--role": simRoleMeta[role].hue } as CSSProperties}
          title={simRoleMeta[role].hint}
        >
          {simRoleMeta[role].label}
        </span>
      }
    >
      {props.cache === undefined &&
        cacheCapable(stencil, role) &&
        revisionAtLeast(meta.planning?.revision, "p3-w2") && (
          <button
            type="button"
            className="btn"
            data-testid="cache-add"
            onClick={() => {
              const selection = editor.getSelection();
              editor.applyDiagram(withCacheRules(editor.getDiagram(), nodeId));
              editor.select(selection);
              editor.openInspector("cache-add-rule");
            }}
          >
            {t("cache.addRules")}
          </button>
        )}
      {(role === "source" || role === "processor") && (
        <MessageFields
          readDiagram={readDiagram}
          nodeId={nodeId}
          editor={editor}
          source={role === "source"}
          paused={paused}
        />
      )}
      {broker?.partitioned === false && (
        <p className="insp-note" data-testid="broker-fanout">
          {assignmentLabel(broker)} · {t("broker.fanout")}
        </p>
      )}
      {inlineLimiter && (
        <RateLimitFields
          props={props}
          set={(patch, key) => editor.setNodeProps(nodeId, patch, key ? merge(key) : undefined)}
        />
      )}
      {managed ? (
        <AdmissionFields
          endpointTarget={
            !liveMode && managedKind(stencil) === "api" && endpointTargetRole(role) ? { editor, nodeId } : undefined
          }
          stencil={stencil}
          planning={meta.planning}
          props={props}
          set={(patch, key) => editor.setNodeProps(nodeId, patch, key ? merge(key) : undefined)}
        />
      ) : device ? (
        <DeviceFields
          spec={device}
          props={props}
          set={(patch, key) => editor.setNodeProps(nodeId, patch, key ? merge(key) : undefined)}
        />
      ) : simFields.length ? (
        <AutoscalingWorkload
          readDiagram={readDiagram}
          nodeId={nodeId}
          stencil={stencil}
          enabled={revisionAtLeast(meta.planning?.revision, "p3-a1") && role === "processor"}
          supportsBusyThreads={revisionAtLeast(meta.planning?.revision, "p3-w1")}
          props={props}
          set={(patch, key) => editor.setNodeProps(nodeId, patch, key ? merge(key) : undefined)}
        >
          <PairedFields testId="inspector-simulation-pairs">
            {simFields
              .filter((key) => key !== "emits" && key !== "messageType")
              .map((k) => (
                <SimInput
                  key={k}
                  name={k}
                  field={
                    k === "partitions"
                      ? {
                          ...SIM_FIELDS[k]!,
                          label: assignment ?? assignmentLabel(broker),
                          hint: t("broker.assignmentHint"),
                          note: revisionAtLeast(meta.planning?.revision, "p2") ? undefined : SIM_FIELDS[k]!.note,
                        }
                      : k === "replicas"
                        ? { ...SIM_FIELDS[k]!, hint: t("broker.replicaHint") }
                        : { ...SIM_FIELDS[k]!, placeholder: placeholderOf(k) }
                  }
                  value={props[k]}
                  onChange={(v) => editor.setNodeProps(nodeId, { [k]: v }, merge(k))}
                />
              ))}
          </PairedFields>
          {deliveryPolicyEnabled(meta.planning) && brokerRole(role) && (
            <PairedFields testId="inspector-delivery-pairs">
              <DeliveryFields
                stencil={stencil}
                simRole={role}
                planning={meta.planning}
                props={props}
                set={(patch, key) => editor.setNodeProps(nodeId, patch, key ? merge(key) : undefined)}
              />
            </PairedFields>
          )}
          {hasKeys(stencil, meta.planning) && (
            <HotKeyField
              share={props.hotKeyShare}
              partitions={resolveProps(role, "", props, stencil, meta.planning).partitions}
              assignment={broker?.assignment}
              set={(hotKeyShare) => editor.setNodeProps(nodeId, { hotKeyShare }, merge("hotKeyShare"))}
            />
          )}
          {role === "store" && (
            <QueryLimitField
              editor={editor}
              diagram={readDiagram?.() ?? editor.getDiagram()}
              nodeId={nodeId}
              stencil={stencil}
              props={props}
            />
          )}
        </AutoscalingWorkload>
      ) : isClusterWrapper(stencil) ? (
        <p className="insp-note" data-testid="broker-wrapper">
          {t("broker.wrapper")}
        </p>
      ) : role === "sink" ? (
        <p className="insp-note" data-testid="inspector-sink-note">
          {t("inspector.messagesEndHereAsTheyArriveNothingHereChanges")}
        </p>
      ) : (
        <p className="insp-note">{t("inspector.thisStencilIsDecorativeAndDoesnTTakePart")}</p>
      )}
      {(role === "processor" || role === "store") && (
        <IdempotentField editor={editor} diagram={readDiagram?.() ?? editor.getDiagram()} nodeId={nodeId} />
      )}
      {role === "processor" &&
        !resolveProps(role, "", props, stencil, meta.planning).admission &&
        revisionAtLeast(meta.planning?.revision, "p3-w2") && <NodeQueueFields editor={editor} nodeId={nodeId} />}
      {!routed && routing}
      {props.cache !== undefined &&
        (!revisionAtLeast(meta.planning?.revision, "p3-w3") ||
          !(readDiagram?.() ?? editor.getDiagram()).edges.some(
            (e) => e.from === nodeId && e.kind === "sync" && (!e.relation || e.relation === "flow"),
          )) && (
          <InertNote
            name="cache"
            text={revisionAtLeast(meta.planning?.revision, "p3-w3") ? t("cache.noOrigin") : t("cache.dormant")}
            onRemove={() => editor.setNodeProps(nodeId, { cache: undefined })}
          />
        )}
      {!router && props.routeTable !== undefined && (
        <InertNote
          name="routeTable"
          text={t("routing.dormantTable")}
          onRemove={() => editor.setNodeProps(nodeId, { routeTable: undefined })}
        />
      )}
      {!mixer && props.trafficMix !== undefined && (
        <InertNote
          name="trafficMix"
          text={t("routing.dormantMix")}
          onRemove={() => editor.setNodeProps(nodeId, { trafficMix: undefined })}
        />
      )}
      {(managed ? [] : inertNodeProps(role, props)).map(({ key, words }) => (
        <InertNote
          key={key}
          name={key}
          text={words({
            field: SIM_FIELDS[key]?.label ?? key,
            value: formatInert(props[key], SIM_FIELDS[key]?.unit),
          })}
          onRemove={() => editor.setNodeProps(nodeId, { [key]: undefined })}
        />
      ))}
    </Disclosure>
  );
}

/**
 * A network device's simulation settings: a size preset (its datasheet's throughput and latency), the throughput
 * itself, high availability, and for ADCs health checks. Picking a size clears the throughput and latency typed
 * over the old one, so the new preset shows through.
 */
export function DeviceFields({
  spec,
  props,
  set,
}: {
  spec: DeviceSpec;
  props: Record<string, unknown>;
  set: (patch: Record<string, unknown>, mergeKey?: string) => void;
}) {
  const size: DeviceSize = sizeOf(spec, props.size);
  const preset = presetOf(spec, size);
  const ha: DeviceHa = isDeviceHa(props.ha) ? props.ha : "standalone";
  const num = (key: string, fallback: number) => {
    const v = props[key];
    return typeof v === "number" && Number.isFinite(v) ? v : fallback;
  };
  const gbps = num("gbps", preset.gbps);
  const kb = num("messageKB", DEFAULT_MESSAGE_KB);
  return (
    <>
      <Field label={t("inspector.size")} hint={t("inspector.eachSizeSNumbersComeFromAModelS")}>
        <select
          className="insp-input"
          value={size}
          onChange={(e) => {
            const size = sizeOf(spec, e.target.value);
            const preset = presetOf(spec, size);
            set(
              props.preset === "device-size"
                ? { size, gbps: preset.gbps, latencyMs: preset.latencyMs }
                : { size, gbps: undefined, latencyMs: undefined },
            );
          }}
          name="size"
          data-testid="inspector-field-size"
        >
          {sizesOf(spec).map((s) => (
            <option key={s} value={s}>
              {
                { branch: t("inspector.branch"), campus: t("inspector.campus"), datacentre: t("inspector.dataCentre") }[
                  s
                ]
              }
              : {presetOf(spec, s).model}, {formatGbps(presetOf(spec, s).gbps)}
            </option>
          ))}
        </select>
      </Field>
      <SimInput
        name="gbps"
        field={{
          label: t("inspector.throughput"),
          unit: "Gbps",
          kind: "number",
          min: 0,
          max: 1_000_000,
          step: 0.5,
          placeholder: String(preset.gbps),
          hint: t("inspector.throughputHint", { model: preset.model }),
        }}
        value={props.gbps}
        onChange={(v) => set({ gbps: v }, "gbps")}
      >
        <small className="insp-note" data-testid="inspector-device-rate">
          {t("inspector.deviceRate", { rate: formatCount(messagesPerSec(gbps, kb)), size: kb, model: preset.model })}
        </small>
      </SimInput>
      <Field label={t("inspector.highAvailability")}>
        <select
          className="insp-input"
          value={ha}
          onChange={(e) => {
            const next = e.target.value as DeviceHa;
            set(
              next === "standalone"
                ? { ha: undefined, replicas: undefined, failoverMs: undefined }
                : { ha: next, replicas: Math.max(2, num("replicas", 2)) },
            );
          }}
          name="ha"
          data-testid="inspector-field-ha"
        >
          {(Object.keys(HA_LABEL) as DeviceHa[]).map((h) => (
            <option key={h} value={h}>
              {
                {
                  standalone: t("inspector.standalone"),
                  "active-standby": t("inspector.activeStandby"),
                  "active-active": t("inspector.activeActive"),
                }[h]
              }
            </option>
          ))}
        </select>
      </Field>
      {ha !== "standalone" && (
        <SimInput
          name="replicas"
          field={{
            label: t("inspector.units"),
            kind: "number",
            min: 1,
            max: 10_000,
            step: 1,
            placeholder: "2",
            hint:
              ha === "active-standby"
                ? t("inspector.boxesInThePairOneCarriesTrafficTheOther")
                : t("inspector.boxesSharingTheTrafficTheirThroughputAddsUp"),
          }}
          value={props.replicas}
          onChange={(v) => set({ replicas: v }, "replicas")}
        />
      )}
      <SimInput
        name="latencyMs"
        field={{
          label: t("inspector.latency"),
          unit: "ms",
          kind: "number",
          min: 0,
          max: 600_000,
          step: 0.05,
          placeholder: String(preset.latencyMs),
          hint: t("inspector.timeThroughTheDevicePerMessage"),
        }}
        value={props.latencyMs}
        onChange={(v) => set({ latencyMs: v }, "latencyMs")}
      />
      {spec.kind === "adc" && (
        <label className="insp-check">
          <input
            type="checkbox"
            checked={props.healthChecks !== false}
            onChange={(e) => set({ healthChecks: e.target.checked ? undefined : false })}
            name="healthChecks"
            data-testid="inspector-field-healthChecks"
          />
          <span>
            {t("inspector.healthChecks")}
            <small>{t("inspector.targetsThatAreDownGetNoTraffic")}</small>
          </span>
        </label>
      )}
      <div className="insp-row2">
        <SimInput
          name="messageKB"
          field={{
            label: t("inspector.messageSize"),
            unit: "kB",
            kind: "number",
            min: 0.01,
            max: 1_000_000,
            step: 1,
            placeholder: String(DEFAULT_MESSAGE_KB),
            hint: t("inspector.theAverageMessageTheThroughputIsConvertedWith1"),
          }}
          value={props.messageKB}
          onChange={(v) => set({ messageKB: v }, "messageKB")}
        />
        {ha === "active-standby" && (
          <SimInput
            name="failoverMs"
            field={{
              label: t("inspector.failover"),
              unit: "ms",
              kind: "number",
              min: 0,
              max: 600_000,
              step: 100,
              placeholder: String(DEFAULT_FAILOVER_MS),
              hint: t("inspector.howLongTrafficWaitsWhenTheActiveUnitFails"),
            }}
            value={props.failoverMs}
            onChange={(v) => set({ failoverMs: v }, "failoverMs")}
          />
        )}
      </div>
    </>
  );
}

const formatGbps = (gbps: number) =>
  gbps >= 1000 ? `${Math.round(gbps / 100) / 10} Tbps` : gbps >= 1 ? `${gbps} Gbps` : `${Math.round(gbps * 1000)} Mbps`;

export type SimValue = number | string | string[] | Record<string, string> | undefined;

export function SimInput({
  name,
  field,
  value,
  onChange,
  integer = false,
  visibleHint = false,
  children,
}: {
  name: string;
  field: SimField;
  value: unknown;
  onChange: (v: SimValue) => void;
  integer?: boolean;
  visibleHint?: boolean;
  children?: ReactNode;
}) {
  const external = showSim(field.kind, value);
  const [draft, setDraft] = useState(external);
  // A number past the field's bound is saved at the bound, and says so while it's typed.
  const [over, setOver] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const feedback = useId();
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) {
      setDraft(external);
      setInvalid(false);
    }
  }, [external]);
  return (
    <Field label={field.label} hint={visibleHint ? undefined : field.hint} testId={`inspector-unit-${name}`}>
      <span className="insp-unit-wrap">
        <input
          className={`insp-input${field.kind === "number" ? " mono" : ""}`}
          type={field.kind === "number" ? "number" : "text"}
          inputMode={field.kind === "number" ? "decimal" : undefined}
          min={field.min}
          max={field.max}
          step={field.step}
          value={draft}
          placeholder={field.placeholder}
          aria-label={field.unit ? `${field.label} ${field.unit}` : field.label}
          aria-invalid={invalid || undefined}
          aria-describedby={
            [invalid ? feedback : "", visibleHint && field.hint ? `${feedback}-hint` : ""].filter(Boolean).join(" ") ||
            undefined
          }
          onFocus={() => (focused.current = true)}
          onBlur={(e) => {
            focused.current = false;
            const bad = e.currentTarget.validity.badInput;
            if (!bad) setDraft(external);
            setInvalid(bad);
            setOver(false);
          }}
          onChange={(e) => {
            const raw = e.target.value;
            setDraft(raw);
            const bad = field.kind === "number" && e.currentTarget.validity.badInput;
            const fractional = integer && raw !== "" && !Number.isInteger(Number(raw));
            setInvalid(bad || fractional);
            if (bad || fractional) return;
            setOver(field.kind === "number" && field.max !== undefined && Number(raw) > field.max);
            if (field.kind === "text") return onChange(raw || undefined);
            if (field.kind === "list") {
              const items = raw
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean);
              return onChange(items.length ? items : undefined);
            }
            if (raw.trim() === "") return onChange(undefined);
            const v = Number(raw);
            // Each bound on its own: a value the file format would reject never reaches the diagram.
            if (Number.isFinite(v)) onChange(Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, v)));
          }}
          name={name}
          data-testid={`inspector-field-${name}`}
        />
        {field.unit && <span className="insp-unit">{field.unit}</span>}
      </span>
      {invalid && (
        <small id={feedback} className="insp-note" role="status" data-testid={`inspector-invalid-${name}`}>
          {t("admission.invalidNumber", {
            min: formatNumber(field.min ?? 0),
            max: formatNumber(field.max ?? 600_000),
            step: "",
            value: external || t("admission.unknownShort"),
          })}
        </small>
      )}
      {over && field.max !== undefined && (
        <small className="insp-note" role="status" data-testid={`inspector-limit-${name}`}>
          {t("inspector.limit", {
            limit: formatNumber(field.max),
            unit: field.unit && field.unit !== "0–1" ? ` ${field.unit}` : "",
          })}
        </small>
      )}
      {visibleHint && field.hint && (
        <small id={`${feedback}-hint`} className="insp-note" data-testid={`inspector-hint-${name}`}>
          {field.hint}
        </small>
      )}
      {children}
      {field.note && (
        <p className="insp-note insp-field-note" data-testid={`inspector-note-${name}`}>
          {field.note}
        </p>
      )}
    </Field>
  );
}

export function AutoscalingWorkload({
  enabled,
  props,
  set,
  children,
  stencil,
  readDiagram,
  nodeId,
  supportsBusyThreads,
}: {
  readDiagram?: () => DiagramFile;
  nodeId: string;
  stencil: string;
  enabled: boolean;
  supportsBusyThreads?: boolean;
  props: Record<string, unknown>;
  set: (patch: Partial<NodeSimProps>, key?: string) => void;
  children: ReactNode;
}) {
  return enabled ? (
    <AutoscalingFields
      readDiagram={readDiagram}
      nodeId={nodeId}
      stencil={stencil}
      props={props}
      set={set}
      supportsBusyThreads={supportsBusyThreads}
    >
      {children}
    </AutoscalingFields>
  ) : (
    children
  );
}
