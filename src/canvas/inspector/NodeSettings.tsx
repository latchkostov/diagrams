import { costRule } from "../../cost/rules";
import { useMemo, useState, useSyncExternalStore } from "react";
import { revisionAtLeast } from "../../model/revisions";
import { hasKeys } from "../../model/brokers";
import { takesQueryLimit } from "../../sim/defaults";
import { offersIdempotent } from "../../planning/idempotent";
import { managedKind } from "../../model/admissionPresets";
import { defineLazySurface } from "../../lib/lazySurface";
import { routingIntent } from "../../editor/routingIntent";
import { t, useLocale } from "../../i18n";
import { routeTableCapable, trafficMixCapable } from "../../model/requestRouting";
import { NodePlanning, RouteTableFields, TrafficMixFields } from "../../planning/lazy";
import { deviceSpec } from "../../stencils/netDevices";
import { getStencil } from "../../stencils/registry";
import type { InspectorProps } from "./types";
import { Section } from "./fields";
import { Disclosure } from "./Disclosure";
import { PropsEditor } from "./lazyPropsEditor";
import { LazyStencilAbout } from "../../components/lazyStencilAbout";
import { hasStencilEducation } from "../../stencils/educationIds";
import { customCount } from "./propertyValues";
import { ADC_KEYS, DEVICE_KEYS, SIM_KEYS } from "./simKeys";
import { loadNodeSimulation } from "./simulationLoaders";
import { CacheFields } from "./lazyCacheFields";
import { cacheCapable } from "../../model/caching";
import type { CacheTable } from "../../model/caching";
import type { RouteTable } from "../../model/requestRouting";

const EMPTY_PROPS: Record<string, unknown> = {};
const NodeSimulation = defineLazySurface({
  id: "inspector.simulation",
  load: loadNodeSimulation,
  placeholder: {
    render: (_props, status) => (
      <div role="status" data-testid="inspector.simulation-loading" aria-busy={!status.failed}>
        {status.failed ? t("fileDialog.loadFailed") : t("common.loading")}
      </div>
    ),
  },
  focus: {},
  export: "skip",
  retryToast: true,
});

export function NodeSettings({
  nodeId,
  stencilId,
  nodeProps,
  editor,
  revision,
  counts,
  readDiagram,
  meta,
  focus,
  namingActive,
  liveMode = false,
}: Pick<InspectorProps, "editor" | "revision" | "counts" | "readDiagram" | "meta" | "focus"> & {
  nodeId: string;
  stencilId: string;
  nodeProps: Record<string, unknown> | undefined;
  namingActive: boolean;
  liveMode?: boolean;
}) {
  useLocale();
  const stencil = getStencil(stencilId);
  const role = stencil.simRole;
  const props = nodeProps ?? EMPTY_PROPS;
  const [routingPinned, setRoutingPinned] = useState(false);
  const device = role === "gateway" ? deviceSpec(stencilId) : undefined;
  // What Custom properties leaves out: only the settings a control here shows.
  const settings = !device ? SIM_KEYS : device.kind === "adc" ? ADC_KEYS : DEVICE_KEYS;
  // Monthly use has the controls for what a component costs to run, where it counts that kind.
  const billed = !!costRule(stencilId);
  const keyed = hasKeys(stencilId, meta.planning);
  const limited = takesQueryLimit(stencilId, meta.planning);
  const diagram = readDiagram?.() ?? editor.getDiagram();
  const shown = diagram.nodes.find((n) => n.id === nodeId);
  const once = !!shown && offersIdempotent(diagram, shown);
  const baseHidden = useMemo(
    () =>
      billed || keyed || limited || once
        ? new Set([
            ...settings,
            ...(billed ? ["costInputs"] : []),
            ...(keyed ? ["hotKeyShare"] : []),
            ...(limited ? ["querySlots"] : []),
            ...(once ? ["idempotent"] : []),
          ])
        : settings,
    [billed, keyed, limited, once, settings],
  );
  const hidden = useMemo(
    () =>
      role === "processor" &&
      revisionAtLeast(meta.planning?.revision, "p3-w2") &&
      !managedKind(stencilId) &&
      props.api === undefined &&
      props.endpoints === undefined
        ? new Set([...baseHidden, "queue"])
        : cacheCapable(stencilId, role) && props.cache !== undefined
          ? new Set([...baseHidden, "cache"])
          : baseHidden,
    [role, meta.planning, props, stencilId, baseHidden],
  );
  // Request routing: a router's table and a source's mix get their own section once added (simple by default:
  // until then only an Add button inside Simulation).
  const router = routeTableCapable(stencilId, role);
  const mixer = trafficMixCapable(role);
  // Each routing request (right-click, or the first route chosen into a mix) remounts the fields onto it.
  const intentSerial = useSyncExternalStore(routingIntent.subscribe, () => routingIntent.serial(nodeId));
  const routing = useMemo(
    () =>
      router ? (
        <RouteTableFields key={intentSerial} editor={editor} nodeId={nodeId} props={props} planning={meta.planning} />
      ) : mixer ? (
        <TrafficMixFields
          liveMode={liveMode}
          key={intentSerial}
          editor={editor}
          nodeId={nodeId}
          props={props}
          planning={meta.planning}
        />
      ) : null,
    [liveMode, router, mixer, intentSerial, editor, nodeId, props, meta.planning],
  );
  // A right-click "Add …" opens the section on its own; it stays there while this node is selected, so an
  // unfinished form never moves (and loses its fields) once the form has consumed the intent.
  const intended = (router || mixer) && routingIntent.peek(nodeId) !== undefined;
  if (intended && !routingPinned) setRoutingPinned(true);
  const routed =
    (router && props.routeTable !== undefined) ||
    (mixer && props.trafficMix !== undefined) ||
    intended ||
    ((router || mixer) && routingPinned);

  // These sections already pause their analyses while text is being edited. The editor's
  // stable reader keeps bindings and validation on the current graph without a new closure per key.
  const planningRevision = revision;
  const planningRead = readDiagram;
  const cacheConfigured = props.cache !== undefined && cacheCapable(stencilId, role);
  const planning = useMemo(
    () => (
      <NodePlanning
        configuredOnly={liveMode}
        cacheConfigured={cacheConfigured}
        id={nodeId}
        editor={editor}
        revision={planningRevision}
        readDiagram={planningRead}
        paused={namingActive}
        counts={counts}
      />
    ),
    [nodeId, editor, planningRevision, planningRead, namingActive, counts, liveMode, cacheConfigured],
  );
  const simulation = useMemo(
    () => (
      <NodeSimulation
        liveMode={liveMode}
        paused={namingActive}
        reveal={focus?.name === "autoscaling-target" ? focus.seq : undefined}
        nodeId={nodeId}
        stencil={stencilId}
        editor={editor}
        meta={meta}
        readDiagram={planningRead}
        props={props}
        routed={routed}
        routing={routing}
        router={router}
        mixer={mixer}
      />
    ),
    [
      liveMode,
      namingActive,
      focus,
      nodeId,
      stencilId,
      editor,
      meta,
      planningRead,
      props,
      routed,
      routing,
      router,
      mixer,
    ],
  );

  const customPropertiesTitle = t("inspector.customProperties");
  const customProperties = useMemo(
    () => (
      <Disclosure id="node-properties" title={customPropertiesTitle} count={customCount(props, hidden)}>
        <PropsEditor
          props={props}
          hidden={hidden}
          onSet={(patch) => editor.setNodeProps(nodeId, patch)}
          onSetMerged={(patch, key) =>
            editor.setNodeProps(nodeId, patch, { merge: `inspector:node:${nodeId}:prop:${key}` })
          }
        />
      </Disclosure>
    ),
    [props, hidden, editor, nodeId, customPropertiesTitle],
  );

  const aboutTitle = t("inspector.about");
  const aboutSection = useMemo(
    () =>
      hasStencilEducation(stencilId) ? (
        <Disclosure id="node-about" title={aboutTitle}>
          <LazyStencilAbout stencilId={stencilId} testIdPrefix="inspector" />
        </Disclosure>
      ) : null,
    [stencilId, aboutTitle],
  );

  return (
    <>
      {routed && router && (
        <Disclosure
          id="node-routes"
          title={t("routing.tableHeading")}
          summary={t("planning.routeCount", { count: (props.routeTable as RouteTable | undefined)?.rules.length ?? 0 })}
          reveal={intended ? intentSerial : undefined}
        >
          <div data-testid="inspector-routing">{routing}</div>
        </Disclosure>
      )}
      {routed && mixer && (
        <Section title={t("routing.mixHeading")}>
          <div data-testid="inspector-routing">{routing}</div>
        </Section>
      )}

      {props.cache !== undefined && cacheCapable(stencilId, role) && (
        <Disclosure
          id="node-cache"
          title={t("cache.rules")}
          summary={t("cache.ruleCount", { count: (props.cache as CacheTable).rules.length })}
          reveal={focus?.name === "cache-add-rule" ? focus.seq : undefined}
        >
          <CacheFields
            editor={editor}
            nodeId={nodeId}
            props={props}
            counts={counts}
            readDiagram={readDiagram}
            planning={meta.planning}
            simulations={meta.simulations}
            initiallyOpen={focus?.name === "cache-add-rule"}
          />
        </Disclosure>
      )}
      {planning}
      {simulation}

      {customProperties}
      {aboutSection}
    </>
  );
}
