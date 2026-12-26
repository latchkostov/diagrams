import { MonthlyUseLab } from "./MonthlyUseLab";
import { MONTHLY_USE_STATES } from "./monthlyUseStates";
import { SummaryLab } from "./SummaryLab";
import { endpointFixture } from "./endpointFixture";
import { cachingPractice, coldCachePractice } from "./cachingPractice";
import { keyboardSelectionFixture, keyboardBoundaryFarFixture } from "./keyboardSelectionFixture";
import { backlogScalingPractice, breakerPractice, deadLetterPractice } from "./waitingPractice";
import { resourcePractice, experimentPractice, experimentDefinition } from "./simulationPractice";
import { addressPractice, policyPractice, checksPractice } from "./buildingBlockSeeds";
import { workTogether } from "../tutorials/catalog/workTogether";
import { reviewAgentChanges } from "../tutorials/catalog/reviewAgentChanges";
import { workbenchTour } from "../tutorials/catalog/workbenchTour";
import { libraryReuse } from "../tutorials/catalog/libraryReuse";
import {
  frameRoutingFixture,
  frameDependencyFixture,
  frameCrowdedFixture,
  frameFanFixture,
  framePackedFanFixture,
  frameCaptionGridFixture,
} from "./frameRoutingFixture";
import { WorkbenchTabsLab, WorkbenchChartLab, WorkbenchTagsLab, WorkbenchScrimLab } from "./WorkbenchLab";
import handShapedLines from "../../tests/parity/corpus/hand-shaped-lines.diagram.json";
import inlineRateLimit from "../examples/inline-rate-limit.json";
import recommendations from "../examples/recommendations-feature-store.json";
import { waitingFixture } from "./waitingFixture";
import { cacheFixture } from "./cacheFixture";
import { deliveryPolicyFixture, logReadersFixture, queueToManagedFixture } from "./deliveryPolicyFixture";
import { cacheAsideFixture } from "./cacheAsideFixture";
import { staleCalloutFixture, purgeEditorFixture } from "./cachePurgeFixture";
import stampede from "../examples/cache-stampede.json";
import { lazySurfacesFixture } from "./lazySurfacesFixture";
import { inspectorLayoutFixture } from "./inspectorLayoutFixture";
import { messageTypesFixture } from "./messageTypesFixture";
import { MessageReadersLab } from "./MessageReadersLab";
import { resilienceFixture, breakerFixture, sheddingFixture, healthFixture } from "./resilienceFixture";
import { cameraRegionsFixture } from "./cameraRegionsFixture";
import { annotationShapesFixture } from "./annotationShapesFixture";
import slowPayment from "../examples/slow-payment-provider.json";
import { faultDrillFixture } from "./faultDrillFixture";
import { DrillReportLab } from "./DrillReportLab";
import { DeployLab } from "./DeployLab";
import { PatternsLab } from "./PatternsLab";
import { ReportLab } from "./ReportLab";
import { LoadTestLab } from "./LoadTestLab";
import { WhatBreaksLab } from "./WhatBreaksLab";
import { ChallengeLab } from "./ChallengeLab";
import { TrafficChartLab } from "./TrafficChartLab";
import { LatencyBudgetLab } from "./LatencyBudgetLab";
import { StencilEducationLab } from "./StencilEducationLab";
import { kedaFixture } from "./kedaFixture";
import { ImportRetryLab } from "./ImportRetryLab";
import { LiveKeyboardLab } from "./LiveKeyboardLab";
import { CallPillUpdatesLab } from "./CallPillUpdatesLab";
import { SlowTraceLocaleLab } from "./SlowTraceLocaleLab";
import { measuredHierarchyFixture, mixedBoundaryDragFixture, nestedBoundariesFixture } from "./nestedBoundariesFixture";
import { captionContrastFixture } from "./captionContrastFixture";
import { GalleryCatalogLab } from "./GalleryCatalogLab";
import { autoscalingFixture } from "./autoscalingFixture";
import {
  sampleTrafficFixture,
  routingFixture,
  routingOverlapFixture,
  routingSummaryFixture,
  sheetRoutingFixture,
} from "./routingFixture";
import { CompareLab } from "./CompareLab";
import { TracesUpdateLab } from "./TracesUpdateLab";
import { ColourPickerLab } from "./ColourPickerLab";
import { ToastInteractionLab } from "./ToastInteractionLab";
import { commentsFixture } from "./commentsFixture";
import { customColoursFixture } from "./customColoursFixture";
import { planningP3Fixture, planningP3BulkFixture } from "./planningP3Fixture";
import { planningP2Fixture } from "./planningP2Fixture";
import { OnDeviceEvalsLab } from "./OnDeviceEvalsLab";
import { relationshipFixture } from "./relationshipFixture";
import { planningFixture } from "./planningFixture";
import { t } from "../i18n";
import { safeStorage } from "../lib/storage";
import { ON_DEVICE } from "../lib/deployment";
import { layersFixture, headerOverflowFixture } from "./layersFixture";
import { simReviewFixture, simReviewTrafficFixture } from "./simReviewFixture";
import { exportFixture } from "./exportFixture";
import { textFieldsFixture } from "./textFieldsFixture";
import { typingFixture } from "./typingFixture";
import { InspectorFocusLab } from "./InspectorFocusLab";
import { TroubleCallout } from "../live/TroubleCallout";
import "../styles/capacity.css";
import { FilePrompts } from "./FilePrompts";
import { CollabLab, CollabEditorLab } from "./CollabLab";
// The Lab's preset registry. Every entry renders the *current* components with fixed data, so
// opening ?view=lab&preset=<id> is a quick visual check of whatever you're working on.
//
// Add a preset: push an object onto `presets` (see types.ts). Controls become inputs in the right
// panel and URL params automatically (`?view=lab&preset=my-id&count=12`).

import { DIAGRAM_FORMAT, type DiagramFile } from "../model/types";
import { examples } from "../examples";
import { withExampleDetails } from "../examples/details";
import { labMetadata } from "../examples/labMetadata";
import { exampleDiagram } from "./exampleDiagram";
import { stencils } from "../stencils/registry";
import { CATEGORY_ORDER, categoryLabel } from "../lib/categories";
import { nodeVariants, type NodeVariantId } from "../harness/nodeVariants";
import { LOOK_NAMES } from "./look";
import {
  backEdgeDiagram,
  cycleDiagram,
  edgeKindsDiagram,
  edgeRelationsDiagram,
  edgeSidesDiagram,
  fanEdgesDiagram,
  fanOutDiagram,
  groupsDiagram,
  oddNodesDiagram,
  stressDiagram,
} from "./generators";
import { scenarioDefs } from "./scenarios";
import { AllStencils, NodeMatrix, NodePlayground } from "./NodeShowcase";
import { NODE_STATES } from "./nodeStates";
import type { ControlDef, Preset } from "./types";
import { LiveLabStage } from "../live/LiveLabStage";
import { FallbackLab } from "./FallbackLab";
import { FALLBACK_MOMENTS } from "./fallbackFixture";
import { badgeStatesDiagram, noteStatesDiagram, particleStressDiagram, type NoteState } from "../live/labDiagrams";
import { OverlapAudit } from "./OverlapAudit";
import {
  importedAsyncApi,
  importedCompose,
  importedKubernetes,
  importedTerraform,
  importedTerraformAzure,
  importedTraces,
} from "./importFixtures";
import { annotationCourseDiagram, obstacleCourseDiagram } from "./routingDiagrams";
import { TraceCardInteraction, TraceCardStates, TraceSequencePreview, type TraceFlow } from "../live/TraceLab";

const variantOptions = Object.keys(nodeVariants).map((value) => ({ value, label: LOOK_NAMES[value] }));
const variantsOf = (v: unknown): NodeVariantId[] =>
  v === "all" ? (Object.keys(nodeVariants) as NodeVariantId[]) : [v as NodeVariantId];

const STENCIL_SETS: Record<string, { label: string; ids: string[] }> = {
  mixed: {
    label: "Mixed",
    ids: ["kafka.topic", "azure.service-bus.queue", "service.dotnet", "postgres", "aws.api-gateway", "client.browser"],
  },
  messaging: {
    label: "Messaging",
    ids: ["kafka.topic", "azure.service-bus.topic", "azure.event-hubs", "aws.sqs", "rabbitmq.exchange", "nats.subject"],
  },
  wordmarks: {
    label: "Wide icons",
    ids: ["splunk", "service.go", "snowflake", "databricks", "elasticsearch", "datadog"],
  },
  compute: {
    label: "Compute",
    ids: ["azure.functions", "aws.lambda", "k8s.deployment", "service.java", "service.python", "docker.container"],
  },
};

// ---------- nodes ----------

const nodePresets: Preset[] = [
  {
    kind: "render",
    id: "nodes-states",
    title: "Node states",
    group: "Nodes",
    description:
      "Every node variant × a few stencils × states: selected, long label, no sublabel, unknown stencil, missing icon.",
    controls: [
      {
        type: "select",
        key: "variant",
        label: "Variant",
        default: "all",
        options: [{ value: "all", label: "All variants" }, ...variantOptions],
      },
      {
        type: "select",
        key: "set",
        label: "Stencils",
        default: "mixed",
        options: Object.entries(STENCIL_SETS).map(([value, s]) => ({ value, label: s.label })),
      },
    ],
    render: (v) => (
      <NodeMatrix variants={variantsOf(v.variant)} stencilIds={STENCIL_SETS[String(v.set)].ids} states={NODE_STATES} />
    ),
  },
  {
    kind: "render",
    id: "nodes-all-stencils",
    title: "All stencils",
    group: "Nodes",
    description: "The whole catalog in one node variant.",
    controls: [
      { type: "select", key: "variant", label: "Variant", default: "card", options: variantOptions },
      {
        type: "select",
        key: "category",
        label: "Category",
        default: "all",
        options: [
          { value: "all", label: "All categories" },
          ...CATEGORY_ORDER.map((c) => ({ value: c, label: categoryLabel[c] })),
        ],
      },
      { type: "text", key: "q", label: "Filter", default: "", placeholder: "id, label or vendor" },
    ],
    render: (v) => (
      <AllStencils variant={v.variant as NodeVariantId} category={String(v.category)} query={String(v.q)} />
    ),
  },
  {
    kind: "render",
    id: "nodes-playground",
    title: "Node playground",
    group: "Nodes",
    description: "One node, any stencil and text.",
    controls: [
      {
        type: "select",
        key: "variant",
        label: "Variant",
        default: "all",
        options: [{ value: "all", label: "All variants" }, ...variantOptions],
      },
      {
        type: "select",
        key: "stencil",
        label: "Stencil",
        default: "kafka.topic",
        options: stencils.map((s) => ({ value: s.id, label: `${s.label} (${s.id})` })),
      },
      { type: "text", key: "label", label: "Label", default: "orders" },
      { type: "text", key: "sublabel", label: "Subtitle", default: "orders.created.v1" },
      { type: "boolean", key: "selected", label: "Selected", default: false },
    ],
    render: (v) => (
      <NodePlayground
        variant={v.variant as NodeVariantId | "all"}
        stencil={String(v.stencil)}
        label={String(v.label)}
        sublabel={String(v.sublabel)}
        selected={!!v.selected}
      />
    ),
  },
  {
    kind: "diagram",
    id: "nodes-on-canvas",
    title: "Odd nodes on canvas",
    group: "Nodes",
    description: "Unknown stencil, overflowing labels and empty text inside the real canvas node wrapper.",
    diagram: () => oddNodesDiagram(),
  },
];

// ---------- edges ----------

const edgePresets: Preset[] = [
  {
    kind: "diagram",
    id: "hand-shaped-lines",
    title: "Hand-shaped lines",
    group: "Edges",
    description:
      "Saved bends, fixed dots, a jog and an outlying detour. Route > Reset route returns a line to automatic.",
    diagram: () => structuredClone(handShapedLines) as DiagramFile,
  },
  {
    kind: "diagram",
    id: "edges-kinds",
    title: "Edge kinds",
    group: "Edges",
    description: "async, sync, labelled, long label, two-way.",
    diagram: () => edgeKindsDiagram(),
  },
  {
    kind: "diagram",
    id: "edges-relations",
    title: "Relationships",
    group: "Edges",
    description:
      "Message and request flows, then the six dependencies: dotted, glyph and tint. Hover the config edge for its settings.",
    diagram: () => edgeRelationsDiagram(),
  },
  {
    kind: "diagram",
    id: "edges-back",
    title: "Back-edges and loops",
    group: "Edges",
    description: "Edges running against the flow, above / below, and a self-loop.",
    controls: [{ type: "boolean", key: "selfloop", label: "Self-loop", default: true }],
    diagram: (v) => backEdgeDiagram(!!v.selfloop),
  },
  {
    kind: "diagram",
    id: "edges-sides",
    title: "All side combinations",
    group: "Edges",
    description: "sourceSide × targetSide: 16 pinned pairs.",
    controls: [{ type: "number", key: "spacing", label: "Spacing", default: 1, min: 0.6, max: 2, step: 0.1 }],
    diagram: (v) => edgeSidesDiagram(Number(v.spacing)),
  },
  {
    kind: "diagram",
    id: "edges-fan",
    title: "Fan in / fan out",
    group: "Edges",
    description: "Many edges meeting at one node.",
    controls: [{ type: "number", key: "count", label: "Edges each way", default: 5, min: 1, max: 30 }],
    diagram: (v) => fanEdgesDiagram(Number(v.count)),
  },
];

// ---------- diagrams ----------

// Local-only examples never appear in Lab previews or UI copy.
const localOnly = new Set(examples.filter((e) => e.localOnly).map((e) => e.slug));

const stressControls = (nodes: number): ControlDef[] => [
  { type: "number", key: "nodes", label: "Nodes", default: nodes, min: 1, max: 1000, step: 10 },
  { type: "number", key: "seed", label: "Seed", default: 1, min: 1, max: 9999 },
  { type: "number", key: "density", label: "Cross-links", default: 0.25, min: 0, max: 1, step: 0.05 },
  { type: "boolean", key: "groups", label: "Group columns", default: false },
  {
    type: "select",
    key: "direction",
    label: "Direction",
    default: "LR",
    options: [
      { value: "LR", label: "Left → right" },
      { value: "TB", label: "Top → bottom" },
    ],
  },
];

const stress = (nodes: number): Preset => ({
  kind: "diagram",
  id: `stress-${nodes}`,
  title: `Stress: ${nodes} nodes`,
  group: "Diagrams",
  description: "Procedural layered pipeline. Change Nodes to try any size.",
  controls: stressControls(nodes),
  diagram: (v) =>
    stressDiagram({
      nodes: Number(v.nodes),
      seed: Number(v.seed),
      density: Number(v.density),
      groups: !!v.groups,
      direction: v.direction === "TB" ? "TB" : "LR",
    }),
});

const diagramPresets: Preset[] = [
  ...[workbenchTour, libraryReuse, workTogether, reviewAgentChanges].map((lesson): Preset => ({
    kind: "diagram",
    id: `tutorial-${lesson.id}-practice`,
    get title() {
      return lesson.title();
    },
    group: "Diagrams",
    get description() {
      return lesson.summary();
    },
    diagram: () => {
      if (typeof lesson.start !== "function") throw new Error("Expected local practice");
      return lesson.start();
    },
  })),
  ...[
    addressPractice,
    policyPractice,
    checksPractice,
    resourcePractice,
    experimentPractice,
    backlogScalingPractice,
    breakerPractice,
    deadLetterPractice,
    () => cachingPractice(),
    coldCachePractice,
  ].map((diagram, index): Preset => ({
    kind: "diagram",
    id: [
      "tutorial-address-practice",
      "tutorial-policy-practice",
      "tutorial-checks-practice",
      "tutorial-resource-practice",
      "tutorial-experiment-practice",
      "tutorial-backlog-scaling-practice",
      "tutorial-breaker-practice",
      "tutorial-dead-letter-practice",
      "tutorial-caching-practice",
      "tutorial-cold-cache-practice",
    ][index],
    title: diagram().title,
    group: "Diagrams",
    description: diagram().title,
    diagram,
  })),
  {
    kind: "render",
    id: "message-readers",
    title: "Message readers: two canvases",
    group: "Diagrams",
    description: "Independent carried-type readers with overlapping edge IDs.",
    render: () => <MessageReadersLab />,
  },
  {
    kind: "render",
    id: "live-message-types",
    title: "Live: message types",
    group: "Simulation",
    description: "The same carried-type reader in the live Lab host.",
    render: () => <LiveLabStage diagram={messageTypesFixture()} initial={{ traffic: false }} />,
  },
  {
    kind: "diagram",
    id: "message-types",
    title: "Message types",
    group: "Diagrams",
    description: "A typed callback loop and the filter that stops it.",
    diagram: messageTypesFixture,
  },
  {
    kind: "diagram",
    id: "request-deadlines",
    title: "Request deadlines",
    group: "Diagrams",
    description: "Slow payments, bounded thread holds and late replies.",
    diagram: () => structuredClone(slowPayment) as DiagramFile,
  },
  {
    kind: "diagram",
    id: "requests-wait",
    title: "Requests that wait",
    group: "Diagrams",
    description: "Blocking caller slots and logical reply timing.",
    diagram: () => waitingFixture(),
  },
  {
    kind: "diagram",
    id: "cache-core",
    title: "Read-through cache",
    group: "Diagrams",
    description: "TTL hits, origin fetches and warm playback.",
    diagram: cacheFixture,
  },
  {
    kind: "diagram",
    id: "delivery-policy",
    title: "Failed deliveries by broker",
    group: "Diagrams",
    description:
      "One failing worker behind a generic queue, Service Bus, SQS and Kafka: dropped, dead-lettered, redelivered, skipped.",
    diagram: deliveryPolicyFixture,
  },
  {
    kind: "diagram",
    id: "queue-to-managed",
    title: "Queues in front of functions and APIs",
    group: "Diagrams",
    description:
      "SQS and Kafka keep what a function has no free call for; RabbitMQ gets back what a rate limit refuses.",
    diagram: queueToManagedFixture,
  },
  {
    kind: "diagram",
    id: "log-readers",
    title: "How Lambda and Azure Functions read logs",
    group: "Diagrams",
    description: "A record that always fails holds up its Kinesis shard under Lambda; Azure Functions skips it.",
    diagram: logReadersFixture,
  },
  {
    kind: "diagram",
    id: "cache-aside",
    title: "Look up, then fetch",
    group: "Diagrams",
    description: "Only cache misses call the database; successful replies fill the cache.",
    diagram: cacheAsideFixture,
  },
  {
    kind: "diagram",
    id: "cache-chip",
    title: "Cache hit chip",
    group: "Diagrams",
    description: "A warm edge answers requests and shows its hit ratio in Live.",
    diagram: cacheFixture,
  },
  {
    kind: "diagram",
    id: "cache-hover",
    title: "Cache hover details",
    group: "Diagrams",
    description: "Cache hits, misses and their measured latency on the same read-through path.",
    diagram: cacheFixture,
  },
  {
    kind: "diagram",
    id: "cache-stampede",
    title: "Cache stampede",
    group: "Diagrams",
    description: "TTL herds and the same-seed one-fetch comparison.",
    diagram: () => structuredClone(stampede) as DiagramFile,
  },
  {
    kind: "diagram",
    id: "cache-stale-callout",
    title: "Stale-serving fix",
    group: "Diagrams",
    description: "A slow origin where sharing one fetch still leaves shoppers waiting.",
    diagram: () => staleCalloutFixture(),
  },
  {
    kind: "diagram",
    id: "cache-purge-editor",
    title: "Purge scope",
    group: "Diagrams",
    description: "Simulation-only cache rules and unrestricted rule IDs.",
    diagram: purgeEditorFixture,
  },
  {
    kind: "diagram",
    id: "inspector-layout",
    title: "Inspector layout",
    group: "Diagrams",
    description: "Field rhythm, short-field pairs and collapsed summaries in an invented system.",
    diagram: inspectorLayoutFixture,
  },
  ...withExampleDetails(examples.filter((e) => !localOnly.has(e.slug))).map((e): Preset => ({
    kind: "diagram",
    id: `example-${e.slug}`,
    title: e.title,
    group: "Diagrams",
    description: e.description,
    exampleSlug: e.slug,
    diagram: () => exampleDiagram(e.slug),
  })),
  stress(10),
  stress(50),
  stress(150),
  {
    kind: "diagram",
    id: "fan-out-deep",
    title: "Deep fan-out",
    group: "Diagrams",
    description: "A topic tree: every level fans out to N consumers, each publishing to its own topic.",
    controls: [
      { type: "number", key: "depth", label: "Depth", default: 3, min: 1, max: 6 },
      { type: "number", key: "breadth", label: "Breadth", default: 3, min: 1, max: 8 },
    ],
    diagram: (v) => fanOutDiagram(Number(v.depth), Number(v.breadth)),
  },
  {
    kind: "diagram",
    id: "cycle",
    title: "Cycle",
    group: "Diagrams",
    description: "A ring of services and topics; the last edge loops back.",
    controls: [{ type: "number", key: "size", label: "Nodes", default: 8, min: 2, max: 40 }],
    diagram: (v) => cycleDiagram(Number(v.size)),
  },
  {
    kind: "diagram",
    id: "compare-runs",
    title: "Compare completed runs",
    group: "Diagrams",
    description:
      "Open in editor, then use Checks → Run simulations → Compare runs to see jobs completed and p95 latency at the worker.",
    diagram: () => {
      const run = experimentDefinition();
      return {
        ...experimentPractice(),
        title: "Compare completed runs",
        simulations: [
          { ...run, title: "Normal processing" },
          {
            ...run,
            id: "recovery",
            title: "Slow worker",
            setup: { props: { worker: { latencyMs: 800, concurrency: 1 } } },
          },
        ],
      };
    },
  },
  {
    kind: "diagram",
    id: "target-endpoint",
    title: "Choose a target endpoint",
    group: "Diagrams",
    description:
      "Open in editor. Target POST /items on Request. Every call is rejected. Select Catalog → Simulation → Edit endpoints and raise concurrent calls on POST /items from 0 to 2. Replay in Live.",
    diagram: endpointFixture,
  },
  {
    kind: "diagram",
    id: "simulation-expectations",
    title: "Simulation expectations",
    group: "Diagrams",
    description: "Open in editor, then choose Run simulations in Checks to compare three runs.",
    diagram: () => {
      const run = experimentDefinition(false, true);
      return {
        ...experimentPractice(),
        title: "Simulation expectations",
        simulations: [
          run,
          {
            ...run,
            id: "strict",
            title: "Higher target",
            expectations: [{ ...run.expectations![0], label: "Process 20 jobs", value: 20 }],
          },
          { ...run, id: "long", title: "Long run", durationMs: 61_000 },
        ],
      };
    },
  },
  {
    kind: "diagram",
    id: "keyboard-selection",
    title: "Keyboard selection",
    group: "Diagrams",
    description: "Select a subset, transfer it into a boundary, and undo the complete move.",
    diagram: () => structuredClone(keyboardSelectionFixture),
  },
  {
    kind: "diagram",
    id: "keyboard-boundary-far",
    title: "Far boundary transfer",
    group: "Diagrams",
    description: "Transfer a mixed selection at 100% and keep the focused node visible.",
    diagram: () => structuredClone(keyboardBoundaryFarFixture),
  },
  {
    kind: "diagram",
    id: "nested-boundaries",
    title: "Nested boundaries",
    group: "Diagrams",
    description: "A child-first hierarchy with a node and note: move or wrap the selection, then follow it with Tab.",
    diagram: () => structuredClone(nestedBoundariesFixture),
  },
  {
    kind: "diagram",
    id: "mixed-boundary-drop",
    title: "Mixed boundary drop",
    group: "Diagrams",
    description: "Drag Sibling and Child out of Parent together, then undo their complete drop.",
    diagram: () => structuredClone(mixedBoundaryDragFixture),
  },
  {
    kind: "diagram",
    id: "caption-contrast",
    title: "Caption contrast",
    group: "Diagrams",
    description: "Custom caption ink over separate boundary and zone fills.",
    diagram: () => structuredClone(captionContrastFixture),
  },
  {
    kind: "diagram",
    id: "measured-hierarchy",
    title: "Measured hierarchy",
    group: "Diagrams",
    description: "Auto-layout refits three empty boundary levels around measured cards, a note and a zone.",
    diagram: () => structuredClone(measuredHierarchyFixture),
  },
  {
    kind: "diagram",
    id: "group-tones",
    title: "Group tones",
    group: "Diagrams",
    description: "Every boundary tone with cross-boundary edges.",
    diagram: () => groupsDiagram(),
  },
  {
    kind: "diagram",
    id: "empty",
    title: "Empty diagram",
    group: "Diagrams",
    description: "No nodes, no edges.",
    diagram: (): DiagramFile => ({ format: DIAGRAM_FORMAT, title: "Empty", nodes: [], edges: [] }),
  },
  ...(["orders", "connections", "no-reader", "outage", "many-groups", "analysis-limit"] as const).map(
    (kind): Preset => ({
      kind: "diagram",
      id: `planning-${kind}`,
      get title() {
        return kind === "orders"
          ? t("planning.labOrders")
          : kind === "connections"
            ? t("planning.labConnections")
            : kind === "analysis-limit"
              ? t("planning.labAnalysisLimit")
              : kind === "many-groups"
                ? t("planning.labManyGroups")
                : kind === "outage"
                  ? t("planning.labOutage")
                  : t("planning.labNoReader");
      },
      group: "Diagrams",
      diagram: () => planningFixture(kind),
    }),
  ),
];

// ---------- simulation ----------

const simControls: ControlDef[] = [
  {
    type: "select",
    key: "speed",
    label: "Sim speed",
    default: "1",
    options: ["0.25", "0.5", "1", "2", "4", "8"].map((s) => ({ value: s, label: `${s}×` })),
  },
  { type: "number", key: "seed", label: "Seed", default: 7, min: 1, max: 99999 },
  { type: "boolean", key: "autoplay", label: "Autoplay", default: true },
];

const simPresets: Preset[] = scenarioDefs.map((s): Preset => ({
  kind: "scenario",
  id: s.id,
  title: s.title,
  group: "Simulation",
  description: s.description,
  controls: [...(s.controls ?? []), ...simControls],
  diagram: s.diagram,
  scenario: s.scenario,
}));

// ---------- playground ----------

export const CUSTOM_PRESET_ID = "custom-json";
export const CUSTOM_STORAGE_KEY = "diagrams.lab.custom.v1";

export function readCustomDiagram(): DiagramFile | null {
  try {
    const raw = safeStorage.getItem(CUSTOM_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as DiagramFile) : null;
  } catch {
    return null;
  }
}

const playgroundPresets: Preset[] = [
  // Not in a copy deployed without the on-device model (src/lib/deployment.ts): it would run the model.
  ...(ON_DEVICE
    ? ([
        {
          kind: "render",
          id: "ondevice-evals",
          title: "On-device model: evals",
          group: "Playground",
          description:
            "Runs the eval cases through Chrome's built-in model with the AI panel's prompt and schema. Needs the model; never in CI.",
          render: () => <OnDeviceEvalsLab />,
        },
      ] satisfies Preset[])
    : []),
  {
    kind: "render",
    id: "collab-c0",
    title: "Collaboration C0: three clients",
    group: "Playground",
    description:
      "Three end-to-end encrypted sessions in this tab over an in-memory network (nothing leaves the page), and the public-matchmaking spike, which connects only on request.",
    render: () => <CollabLab />,
  },
  {
    kind: "render",
    id: "drill-report",
    title: "Drill report",
    group: "Simulation",
    description: "The run-end drill report: a restored outage, a slow dependency and one never restored.",
    render: () => <DrillReportLab />,
  },
  {
    kind: "render",
    id: "deployment",
    title: "Deployment",
    group: "Simulation",
    description: "A new version on a card, in every phase, and what the drill report says about three deployments.",
    render: () => <DeployLab />,
  },
  {
    kind: "render",
    id: "patterns",
    title: "Patterns",
    group: "Playground",
    description: "Every pattern as the stencil drawer lists it: its preview, what it's for, what it costs.",
    render: () => <PatternsLab />,
  },
  {
    kind: "render",
    id: "what-breaks-first",
    title: "What breaks first",
    group: "Simulation",
    description:
      "The Checks card's outage ranking: running, complete, stopped early, out of date, nothing breaks and no traffic. For the real thing, open the Outbox and saga checkout example, then Checks → What breaks first?",
    render: () => <WhatBreaksLab />,
  },
  {
    kind: "render",
    id: "challenge",
    title: "Challenge panel",
    group: "Playground",
    description: "A challenge before, during and after a test, with a shortcut, a locked change and a solution.",
    render: () => <ChallengeLab />,
  },
  {
    kind: "render",
    id: "traffic-csv",
    title: "Traffic from a CSV file",
    group: "Simulation",
    description:
      "A shop's day from a made-up export and the stages it becomes: four, thirty, and its busiest ten minutes. For the real thing, drop a CSV on a source.",
    render: () => <TrafficChartLab />,
  },
  {
    kind: "render",
    id: "latency-budget",
    title: "Latency budgets",
    group: "Simulation",
    description: "Run-end p50 and p95 budgets with hop attribution: over budget first, capped at two rows.",
    render: () => <LatencyBudgetLab />,
  },
  {
    kind: "diagram",
    id: "fault-drills",
    get title() {
      return t("examples.faultDrills");
    },
    group: "Playground",
    diagram: () => faultDrillFixture(),
  },
  {
    kind: "diagram",
    id: "autoscaling-a1",
    get title() {
      return t("autoscaling.lesson");
    },
    group: "Playground",
    diagram: () => autoscalingFixture(),
  },
  {
    kind: "diagram",
    id: "autoscaling-a2",
    get title() {
      return t("autoscaling.kedaPreset", { broker: "Kafka" });
    },
    group: "Playground",
    diagram: () => kedaFixture(),
  },
  {
    kind: "diagram",
    id: "openapi-traffic",
    title: "Sample traffic from OpenAPI",
    group: "Playground",
    description:
      "Open in editor and select Mobile app. In Simulation, use Sample traffic from OpenAPI. Send POST /orders and GET /search/{sku} through the existing gateway.",
    diagram: sampleTrafficFixture,
  },
  {
    kind: "diagram",
    id: "openapi-gateway",
    title: "Import gateway rules",
    group: "Playground",
    description:
      "Open in editor and select Gateway. Use Import OpenAPI to send POST /orders to Orders. The app already sends this traffic.",
    diagram: () => ({ ...routingFixture({ table: { rules: [] } }), title: "Import gateway rules" }),
  },
  {
    kind: "diagram",
    id: "routing-r1",
    title: "Request routing: mix, table and 404",
    group: "Playground",
    diagram: () => routingFixture(),
  },
  {
    kind: "diagram",
    id: "routing-r1-overlap",
    title: "Request routing: order, filters and a down canary",
    group: "Playground",
    diagram: () => routingOverlapFixture(),
  },
  {
    kind: "diagram",
    id: "inspector-resize",
    get title() {
      return t("inspector.resizePreview");
    },
    group: "Playground",
    diagram: () => sheetRoutingFixture(),
  },
  {
    kind: "diagram",
    id: "routing-summary-limit",
    title: "Route summaries at the rule limit",
    group: "Playground",
    diagram: () => routingSummaryFixture(),
  },
  {
    kind: "diagram",
    id: "relationship-regressions",
    title: "Relationship regressions",
    group: "Playground",
    diagram: () => relationshipFixture,
  },
  {
    kind: "diagram",
    id: "custom-colours",
    title: "Custom colours",
    group: "Playground",
    diagram: () => customColoursFixture,
  },
  {
    kind: "render",
    id: "colour-picker",
    title: "Colour picker mutations",
    group: "Playground",
    render: () => <ColourPickerLab />,
  },
  {
    kind: "render",
    id: "toast-interaction",
    title: "Toast interaction",
    group: "Playground",
    render: () => <ToastInteractionLab />,
  },
  {
    kind: "diagram",
    id: "text-fields",
    title: "Text selection and naming",
    group: "Playground",
    diagram: () => textFieldsFixture,
  },
  {
    kind: "render",
    id: "inspector-focus",
    title: "Inspector focus before selection",
    group: "Playground",
    render: () => <InspectorFocusLab />,
  },
  {
    kind: "diagram",
    id: "typing",
    title: "Typing and card growth",
    group: "Playground",
    diagram: () => typingFixture,
  },
  {
    kind: "diagram",
    id: "inline-rate-limit",
    title: "Inline rate-limit Inspector",
    group: "Playground",
    diagram: () => inlineRateLimit as DiagramFile,
  },
  {
    kind: "render",
    id: "trouble-callout-counts",
    title: "Live callout changing counts",
    group: "Playground",
    controls: [{ key: "count", label: "Waiting messages", type: "text", default: "111" }],
    render: (v) => (
      <TroubleCallout
        floating
        trouble={{
          key: "down:payments",
          kind: "down",
          node: "payments",
          headline: "Payments service is down",
          announce: "Payments service is down",
          detail: `Messages wait in orders until it's back (${String(v.count)} so far).`,
          action: { kind: "revive", node: "payments" },
        }}
        onAction={() => {}}
        onDismiss={() => {}}
      />
    ),
  },
  {
    kind: "diagram",
    id: "export-contract",
    title: "Complete export contract",
    group: "Playground",
    diagram: () => exportFixture,
  },
  {
    kind: "diagram",
    id: "sim-review-losses",
    title: "Simulation review: delivery losses",
    group: "Diagrams",
    description: "A failing consumer exhausts deliveries; the live callout adds a dead-letter queue.",
    diagram: () => simReviewFixture(),
  },
  {
    kind: "diagram",
    id: "sim-review-diagnostics",
    title: "Simulation review: loss diagnostics",
    group: "Diagrams",
    description: "An incompatible dead-letter filter loses deliveries; Show events remains available in slow motion.",
    diagram: () => simReviewFixture(true),
  },
  {
    kind: "diagram",
    id: "sim-review-traffic-budget",
    title: "Simulation review: continuous source budget",
    group: "Diagrams",
    description:
      "The file accepts ten million messages per second; its explicit one-message-per-dot scale cannot enable continuous traffic.",
    diagram: () => simReviewTrafficFixture(),
  },

  {
    kind: "diagram",
    id: "overlapping-layers",
    title: "Overlapping layers",
    group: "Diagrams",
    description: "A note over a node for inspecting Send to back, undo and reload.",
    diagram: () => layersFixture,
  },
  {
    kind: "diagram",
    id: "header-overflow",
    title: "Long export header",
    group: "Diagrams",
    description: "A one-node diagram with unbroken title and description text.",
    diagram: () => headerOverflowFixture,
  },
  {
    kind: "diagram",
    id: CUSTOM_PRESET_ID,
    title: "Pasted JSON",
    group: "Playground",
    description: "Whatever you last loaded with Load JSON (kept in this browser).",
    diagram: () =>
      readCustomDiagram() ?? {
        format: DIAGRAM_FORMAT,
        title: "Nothing loaded yet",
        description: "Paste a diagrams/v1 file into Load JSON on the right.",
        nodes: [],
        edges: [],
      },
  },
];

// ---------- live view ----------

const liveSpeed: ControlDef = {
  type: "select",
  key: "livespeed",
  label: "Speed",
  default: "1",
  options: ["0.25", "0.5", "1", "2", "4", "8"].map((s) => ({ value: s, label: `${s}×` })),
};
const livePresent: ControlDef = { type: "boolean", key: "livepresent", label: "Presentation sizing", default: false };

const livePresets: Preset[] = [
  {
    kind: "render",
    id: "current-health",
    get title() {
      return t("health.labTitle");
    },
    group: "Simulation",
    get description() {
      return t("health.labDescription");
    },
    render: () => <LiveLabStage diagram={healthFixture()} initial={{ sim: "health", paused: true }} />,
  },
  {
    kind: "render",
    id: "live-keyboard",
    title: "Live: keyboard lifecycle",
    group: "Simulation",
    description: "A host render during Escape must not replace the live session's keyboard listener.",
    render: () => <LiveKeyboardLab />,
  },
  {
    kind: "render",
    id: "live-particles-stress",
    title: "Live: particles stress",
    group: "Simulation",
    description:
      "Continuous traffic sized to keep ~N particles in flight (the engine draws at most 1,500). Watch the frame rate.",
    controls: [
      {
        type: "select",
        key: "particles",
        label: "Particles",
        default: "1500",
        options: ["250", "500", "1000", "1500", "3000"].map((v) => ({ value: v, label: v })),
      },
      liveSpeed,
      livePresent,
    ],
    render: (v) => (
      <LiveLabStage
        key={`${v.particles}:${v.livespeed}`}
        diagram={particleStressDiagram(Number(v.particles))}
        presenting={!!v.livepresent}
        initial={{ traffic: true, speed: Number(v.livespeed) }}
      />
    ),
  },
  {
    kind: "render",
    id: "live-shedding",
    title: "Live: load shedding",
    group: "Simulation",
    description: "Bounded priority queues, LIFO and 503 refusals with a cumulative shed count.",
    controls: [livePresent],
    render: (v) => (
      <LiveLabStage
        diagram={sheddingFixture()}
        presenting={!!v.livepresent}
        initial={{ traffic: true, seekMs: 2000, paused: true }}
      />
    ),
  },
  {
    kind: "render",
    id: "live-retries",
    title: "Live: retries and budgets",
    group: "Simulation",
    description: "Retry amplification, the Calls hover and per-attempt failures, without a large queue.",
    controls: [livePresent],
    render: (v) => (
      <LiveLabStage
        diagram={resilienceFixture()}
        presenting={!!v.livepresent}
        initial={{ traffic: true, seekMs: 2000, paused: true }}
      />
    ),
  },
  {
    kind: "render",
    id: "call-pill-updates",
    title: "Live: settled call counters",
    group: "Simulation",
    description: "Update failure percentages with unchanged occupancy through the memoized call pill.",
    controls: [],
    render: () => <CallPillUpdatesLab />,
  },
  {
    kind: "render",
    id: "live-breaker",
    title: "Live: circuit breaker",
    group: "Simulation",
    description: "A failing dependency opens its breaker; the existing call pill shows fast failures.",
    controls: [livePresent],
    render: (v) => (
      <LiveLabStage
        diagram={breakerFixture()}
        presenting={!!v.livepresent}
        initial={{ traffic: true, seekMs: 500, paused: true }}
      />
    ),
  },
  {
    kind: "render",
    id: "caller-fallback",
    title: "Live: caller fallback",
    group: "Simulation",
    description: "The Inspector's fallback switch, and the call pill before, during and after an outage.",
    controls: [
      {
        type: "select",
        key: "moment",
        label: "Moment",
        default: "open",
        options: Object.keys(FALLBACK_MOMENTS).map((value) => ({ value, label: value })),
      },
    ],
    render: (v) => <FallbackLab moment={v.moment as keyof typeof FALLBACK_MOMENTS} />,
  },
  {
    kind: "render",
    id: "hover-cards",
    get title() {
      return t("hover.labTitle");
    },
    group: "Simulation",
    get description() {
      return t("hover.labDescription");
    },
    controls: [
      {
        type: "select",
        key: "case",
        get label() {
          return t("hover.details");
        },
        default: "blocking-call",
        options: [
          {
            value: "where-the-time-goes",
            get label() {
              return t("hover.healthy");
            },
          },
          {
            value: "blocking-call",
            get label() {
              return t("hover.threads");
            },
          },
          {
            value: "kafka-order-pipeline",
            get label() {
              return t("hover.groups");
            },
          },
          {
            value: "retry-storm",
            get label() {
              return t("hover.retries");
            },
          },
        ],
      },
      livePresent,
    ],
    render: (v) => {
      const slug = String(v.case);
      const simulation: Record<string, string> = {
        "where-the-time-goes": "billing-spike",
        "blocking-call": "blocking",
        "kafka-order-pipeline": "payments-outage",
        "retry-storm": "three-quick-retries",
      };
      return (
        <LiveLabStage
          key={slug}
          diagram={exampleDiagram(slug)}
          presenting={!!v.livepresent}
          initial={{ sim: simulation[slug], seekMs: slug === "kafka-order-pipeline" ? 6000 : 10000, paused: true }}
        />
      );
    },
  },
  {
    kind: "render",
    id: "live-badge-states",
    title: "Live: badge states",
    group: "Simulation",
    description: "Down, paused, slow, failing (retries and dead letters) and healthy nodes, paused a few seconds in.",
    controls: [
      { type: "number", key: "at", label: "Paused at (s)", default: 5, min: 0, max: 20, step: 0.5 },
      { type: "boolean", key: "play", label: "Keep playing", default: false },
      livePresent,
    ],
    render: (v) => {
      const d = badgeStatesDiagram();
      return (
        <LiveLabStage
          key={`${v.at}:${v.play}`}
          diagram={d}
          presenting={!!v.livepresent}
          initial={{ sim: d.simulations![0].id, seekMs: Number(v.at) * 1000, paused: !v.play }}
        />
      );
    },
  },
  {
    kind: "render",
    id: "live-note-states",
    title: "Live: narration callouts",
    group: "Simulation",
    description: "A note focused on one node, a pausing note, a note spanning the diagram, and a free-floating note.",
    controls: [
      {
        type: "select",
        key: "note",
        label: "Note",
        default: "focus",
        options: [
          { value: "focus", label: "Focused on one node" },
          { value: "pause", label: "Pausing (waits for Continue)" },
          { value: "wide", label: "Focus far apart" },
          { value: "free", label: "No focus" },
        ],
      },
      livePresent,
    ],
    render: (v) => {
      const d = noteStatesDiagram(v.note as NoteState);
      return <LiveLabStage key={String(v.note)} diagram={d} presenting={!!v.livepresent} initial={{ sim: "story" }} />;
    },
  },
  ...examples
    .filter((e) => !localOnly.has(e.slug))
    .flatMap((e) =>
      (labMetadata[e.slug] ?? []).map((s): Preset => ({
        kind: "render",
        id: `live-${e.slug}-${s.id}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-"),
        title: `Live: ${s.title}`,
        group: "Simulation",
        description: `${e.title}. ${s.description ?? ""}`.trim(),
        controls: [liveSpeed, livePresent],
        render: (v) => (
          <LiveLabStage
            key={String(v.livespeed)}
            diagram={exampleDiagram(e.slug)}
            presenting={!!v.livepresent}
            initial={{ sim: s.id, speed: Number(v.livespeed) }}
          />
        ),
      })),
    ),
];

// ---------- inputs & capacity (heat map, bottleneck callout, the panel) ----------

const publicExamples = examples.filter((e) => !localOnly.has(e.slug));
// The capacity preset opens on the Kafka example by name, whatever order the gallery lists examples in.
const capacityExample = publicExamples.find((e) => e.slug === "kafka-order-pipeline") ?? publicExamples[0];
const exampleBySlug = (slug: string) => publicExamples.find((e) => e.slug === slug);

/** Heat map states on real examples: which simulation, what what-if, and a word for each. */
const CAPACITY_STATES: Record<string, { label: string; slug: string; sim: string; traffic?: number }> = {
  healthy: { label: "Healthy (Black Friday at 0.5×)", slug: "kafka-order-pipeline", sim: "black-friday", traffic: 0.5 },
  busy: { label: "Busy (Black Friday as saved)", slug: "kafka-order-pipeline", sim: "black-friday" },
  saturated: { label: "Saturated (Black Friday at 3×)", slug: "kafka-order-pipeline", sim: "black-friday", traffic: 3 },
  idle: { label: "Idle replicas (partition hot spot)", slug: "ev-charging-network", sim: "hot-spot" },
};

const capacityPresets: Preset[] = [
  {
    kind: "render",
    id: "capacity-heat-map",
    title: "Capacity: heat map states",
    group: "Simulation",
    description:
      "The capacity heat map with its bottleneck callout: green below 60%, amber to 90%, red above, pulsing past 100%, and replicas left idle by too few partitions.",
    controls: [
      {
        type: "select",
        key: "state",
        label: "State",
        default: "saturated",
        options: Object.entries(CAPACITY_STATES)
          .filter(([, s]) => exampleBySlug(s.slug))
          .map(([value, s]) => ({ value, label: s.label })),
      },
      { type: "boolean", key: "panel", label: "Inputs panel open", default: false },
      livePresent,
    ],
    render: (v) => {
      const state = CAPACITY_STATES[String(v.state)] ?? CAPACITY_STATES.saturated;
      const example = exampleBySlug(state.slug);
      if (!example) return null;
      return (
        <LiveLabStage
          key={`${String(v.state)}:${String(v.panel)}`}
          diagram={exampleDiagram(example.slug)}
          presenting={!!v.livepresent}
          initial={{
            sim: state.sim,
            paused: true,
            capacity: true,
            panel: v.panel ? "capacity" : undefined,
            inputs: state.traffic === undefined ? undefined : { traffic: state.traffic },
          }}
        />
      );
    },
  },
  {
    kind: "render",
    id: "capacity-panel",
    title: "Inputs & capacity panel",
    group: "Simulation",
    description:
      "Pin the busiest component and compare its estimated utilization as you adjust traffic or capacity. Check traffic limits, then project how many months of growth it takes to reach a higher tested setting.",
    controls: [
      {
        type: "select",
        key: "diagram",
        label: "Example",
        default: capacityExample?.slug ?? "",
        options: publicExamples.map((e) => ({ value: e.slug, label: e.title })),
      },
      {
        type: "select",
        key: "run",
        label: "Run",
        default: "0",
        options: [
          { value: "0", label: "First saved simulation" },
          { value: "1", label: "Second saved simulation" },
          { value: "free", label: "Free play" },
        ],
      },
      livePresent,
    ],
    render: (v) => {
      const example = exampleBySlug(String(v.diagram)) ?? capacityExample;
      if (!example) return null;
      const sim = v.run === "free" ? null : (labMetadata[example.slug]?.[Number(v.run)]?.id ?? null);
      return (
        <LiveLabStage
          key={`${example.slug}:${String(v.run)}`}
          diagram={exampleDiagram(example.slug)}
          presenting={!!v.livepresent}
          initial={{ sim, paused: true, capacity: true, panel: "capacity" }}
        />
      );
    },
  },
  {
    kind: "render",
    id: "monthly-use",
    title: "Monthly use",
    group: "Simulation",
    description:
      "What a diagram would use in a month, and what that costs once prices are typed. Prices can be typed here; nothing is saved.",
    controls: [
      {
        type: "select",
        key: "state",
        label: "State",
        default: "quantities",
        options: Object.entries(MONTHLY_USE_STATES).map(([value, label]) => ({ value, label })),
      },
      { type: "boolean", key: "rtl", label: "Right to left", default: false },
      { type: "boolean", key: "readonly", label: "Read only", default: false },
    ],
    render: (v) => (
      <MonthlyUseLab key={String(v.state)} state={String(v.state)} rtl={!!v.rtl} readOnly={!!v.readonly} />
    ),
  },
  {
    kind: "render",
    id: "review-report",
    title: "Review report",
    group: "Simulation",
    description:
      "File ▸ Export as ▸ Review report over a small shop with awkward names: ready, still working, with pieces that failed, and with nothing to report.",
    controls: [
      {
        type: "select",
        key: "state",
        label: "State",
        default: "ready",
        options: [
          { value: "ready", label: "Ready" },
          { value: "working", label: "Still working" },
          { value: "failed", label: "Pieces that failed" },
          { value: "empty", label: "Empty diagram" },
        ],
      },
    ],
    render: (v) => <ReportLab key={String(v.state)} state={String(v.state)} />,
  },
];

// ---------- layout quality (routing, labels, overlap audit) ----------

const auditSources: Record<string, { label: string; diagram: () => DiagramFile }> = {
  "caption-contrast": { label: "Caption contrast", diagram: () => structuredClone(captionContrastFixture) },
  ...Object.fromEntries(examples.map((e) => [e.slug, { label: e.title, diagram: () => exampleDiagram(e.slug) }])),
  obstacles: { label: "Routing obstacle course", diagram: () => obstacleCourseDiagram() },
  "imported-compose": { label: "Imported: compose", diagram: importedCompose },
  "imported-asyncapi": { label: "Imported: AsyncAPI", diagram: importedAsyncApi },
  "imported-kubernetes": { label: "Imported: Kubernetes", diagram: importedKubernetes },
  "imported-terraform": { label: "Imported: Terraform (AWS plan)", diagram: importedTerraform },
  "imported-terraform-azure": { label: "Imported: Terraform (Azure state)", diagram: importedTerraformAzure },
  "imported-traces": { label: "Imported: traces", diagram: importedTraces },
  annotations: { label: "Annotations among routes", diagram: () => annotationCourseDiagram() },
  "camera-regions": { label: "Region title reservations", diagram: cameraRegionsFixture },
  "annotation-shapes": { label: "Annotation shapes and label contrast", diagram: annotationShapesFixture },
  "stress-150": {
    label: "Stress: 150 nodes",
    diagram: () => stressDiagram({ nodes: 150, seed: 1, density: 0.25, groups: false, direction: "LR" }),
  },
};
const auditDefault = examples.some((e) => e.slug === "kafka-order-pipeline")
  ? "kafka-order-pipeline"
  : Object.keys(auditSources)[0];

const layoutPresets: Preset[] = [
  {
    kind: "diagram",
    id: "review-comments",
    title: "Review comments",
    group: "Diagrams",
    description:
      "Comments on a small online shop: several on one service, on a connection, a boundary and a place, a resolved one, one on a deleted component, and hostile text.",
    diagram: () => commentsFixture(),
  },
  {
    kind: "diagram",
    id: "annotation-resize",
    title: "Annotation resizing",
    group: "Diagrams",
    description: "A rectangular shape using the editor's handles and resize gestures. Hold Shift for a square.",
    diagram: () => ({
      ...annotationShapesFixture(),
      annotations: annotationShapesFixture().annotations?.filter((a) => a.id === "outline-rect"),
    }),
  },
  {
    kind: "diagram",
    id: "imported-compose",
    title: "Imported: compose",
    group: "Diagrams",
    description:
      "tests/fixtures/imports/compose/docker-compose.yml through the import pipeline: stencils, connections from settings, networks as boundaries and the three-step layout.",
    diagram: importedCompose,
  },
  {
    kind: "diagram",
    id: "imported-asyncapi",
    title: "Imported: AsyncAPI",
    group: "Diagrams",
    description:
      "The three AsyncAPI fixtures (tests/fixtures/imports/asyncapi) joined on their channels: apps, Kafka and RabbitMQ boundaries, typed flows and the Imported traffic simulation.",
    diagram: importedAsyncApi,
  },
  {
    kind: "diagram",
    id: "imported-kubernetes",
    title: "Imported: Kubernetes",
    group: "Diagrams",
    description:
      "The five Kubernetes fixtures (tests/fixtures/imports/k8s): namespaces as boundaries, the Ingress entry, ConfigMap, Secrets and workload identity, and the KEDA consumer on a Strimzi topic.",
    diagram: importedKubernetes,
  },
  {
    kind: "diagram",
    id: "imported-terraform",
    title: "Imported: Terraform (AWS plan)",
    group: "Diagrams",
    description:
      "The AWS plan fixture (tests/fixtures/imports/terraform): SNS → SQS → Lambda → DynamoDB flows from subscriptions and event-source mappings, the streaming module as a boundary, and IAM, secret and config relationships.",
    diagram: importedTerraform,
  },
  {
    kind: "diagram",
    id: "imported-terraform-azure",
    title: "Imported: Terraform (Azure state)",
    group: "Diagrams",
    description:
      "The Azure state fixture: resource groups as boundaries, a Service Bus forward, Event Grid into a Function App, and role assignments read as flows and a Key Vault secret relationship.",
    diagram: importedTerraformAzure,
  },
  {
    kind: "diagram",
    id: "imported-traces",
    title: "Imported: traces",
    group: "Diagrams",
    description:
      "A made-up shop's OpenTelemetry traces (src/lab/shopTraces.ts): services, databases, a Kafka topic and Stripe, with measured rates, times and errors. Press Live to play them.",
    diagram: importedTraces,
  },
  {
    kind: "diagram",
    id: "edges-obstacles",
    title: "Routing obstacle course",
    group: "Edges",
    description:
      "Edges that skip columns, fan out from one side, run backwards and come in reverse pairs: routes go around cards, ports spread, parallel runs separate.",
    controls: [
      { type: "number", key: "cols", label: "Columns", default: 4, min: 3, max: 8 },
      { type: "number", key: "rows", label: "Rows", default: 3, min: 1, max: 7 },
      { type: "number", key: "gap", label: "Column pitch", default: 400, min: 300, max: 600, step: 20 },
    ],
    diagram: (v) => obstacleCourseDiagram(Number(v.cols), Number(v.rows), Number(v.gap)),
  },
  {
    kind: "render",
    id: "overlap-audit",
    title: "Overlap audit",
    group: "Diagrams",
    description:
      "A diagram on the real canvas with every overlap outlined: nodes, label pills, routes through cards, shared tracks and group headers. Drag nodes to watch it update.",
    controls: [
      {
        type: "select",
        key: "diagram",
        label: "Diagram",
        default: auditDefault,
        options: Object.entries(auditSources).map(([value, s]) => ({ value, label: s.label })),
      },
    ],
    render: (v) => {
      const src = auditSources[String(v.diagram)] ?? auditSources[auditDefault];
      return <OverlapAudit key={String(v.diagram)} diagram={src.diagram()} />;
    },
  },
];

// ---------- message trace (trace card states, sequence diagrams of each public example) ----------

/** Each public example's first message from its entry point, plus every dead-lettering simulation. */
const traceFlows: Record<string, { label: string; flow: () => TraceFlow }> = Object.fromEntries([
  ...examples
    .filter((e) => !localOnly.has(e.slug))
    .map((e) => [e.slug, { label: e.title, flow: () => ({ diagram: exampleDiagram(e.slug) }) }]),
  ...examples
    .filter((e) => !localOnly.has(e.slug))
    .flatMap((e) =>
      (labMetadata[e.slug] ?? [])
        .filter((s) => s.deadLetter)
        .map((s) => [
          `${e.slug}:${s.id}`,
          {
            label: `${e.title}: ${s.title} (dead letter)`,
            flow: () => ({
              diagram: exampleDiagram(e.slug),
              simulation: exampleDiagram(e.slug).simulations?.find((simulation) => simulation.id === s.id),
              deadLetter: true,
            }),
          },
        ]),
    ),
]);
// Named, not "the first in the gallery": the trace presets (and their e2e checks) need a long fan-out journey and a
// dead-lettered message, whatever order the gallery lists examples in.
const pick = (key: string, fallback: string) => (key in traceFlows ? key : fallback);
const traceDefault = pick("kafka-order-pipeline", Object.keys(traceFlows)[0]);
const deadLetterDefault = pick(
  "aws-serverless-orders:three-pl-outage",
  Object.keys(traceFlows).find((k) => k.includes(":")) ?? traceDefault,
);
const traceFlowControl = (key: string, label: string, value: string): ControlDef => ({
  type: "select",
  key,
  label,
  default: value,
  options: Object.entries(traceFlows).map(([v, f]) => ({ value: v, label: f.label })),
});
const flowOf = (key: unknown, fallback: string) => (traceFlows[String(key)] ?? traceFlows[fallback]).flow();

const tracePresets: Preset[] = [
  {
    kind: "render",
    id: "slow-trace-locale",
    title: "Slow motion: paused language switch",
    group: "Simulation",
    description: "A paused replay keeps the same state while its card's two notes change language.",
    controls: [],
    render: () => <SlowTraceLocaleLab flow={flowOf(traceDefault, traceDefault)} />,
  },
  {
    kind: "render",
    id: "trace-card-interaction",
    title: "Trace: replace and follow",
    group: "Simulation",
    description: "Switch between equal-length journeys and append hops to check scrolling in the trace card.",
    controls: [],
    render: () => <TraceCardInteraction flow={flowOf(traceDefault, traceDefault)} />,
  },
  {
    kind: "render",
    id: "trace-card-states",
    title: "Trace: card states",
    group: "Simulation",
    description:
      "The trace card waiting at a node, in flight, done (with fan-out copies) and retried then dead-lettered.",
    controls: [
      traceFlowControl("flow", "Message", traceDefault),
      traceFlowControl("failing", "Failing", deadLetterDefault),
    ],
    render: (v) => (
      <TraceCardStates
        key={`${v.flow}:${v.failing}`}
        flow={flowOf(v.flow, traceDefault)}
        failing={flowOf(v.failing, deadLetterDefault)}
      />
    ),
  },
  {
    kind: "render",
    id: "trace-sequence",
    title: "Trace: sequence diagram",
    group: "Simulation",
    description:
      "The sequence diagram generated from one traced message (its whole fan-out tree), and its Mermaid text.",
    controls: [traceFlowControl("flow", "Flow", traceDefault)],
    render: (v) => <TraceSequencePreview key={String(v.flow)} flow={flowOf(v.flow, traceDefault)} />,
  },
  {
    kind: "render",
    id: "trace-live",
    title: "Trace: live",
    group: "Simulation",
    description: "A traced message on the live canvas: it glows with a label, the rest dims, its path lights up.",
    controls: [traceFlowControl("flow", "Flow", traceDefault), liveSpeed, livePresent],
    render: (v) => {
      const flow = flowOf(v.flow, traceDefault);
      return (
        <LiveLabStage
          key={`${v.flow}:${v.livespeed}`}
          diagram={flow.diagram}
          presenting={!!v.livepresent}
          initial={{
            sim: flow.simulation?.id ?? null,
            traffic: !flow.simulation,
            speed: Number(v.livespeed),
            trace: flow.deadLetter ? "deadletter" : "next",
          }}
        />
      );
    },
  },
];

export const presets: readonly Preset[] = [
  {
    kind: "diagram",
    id: "lowzoom-chips",
    title: "Low-zoom chips",
    group: "Playground",
    description: "Zoom below 60% for chips, below 30% for tighter names. Replay slow-features to see zone trouble.",
    diagram: () => recommendations as DiagramFile,
  },
  {
    kind: "diagram",
    id: "frame-dependency",
    title: "Dependency label readability",
    group: "Edges",
    description: "An unselected dependency label retains its text floor in Custom view.",
    diagram: frameDependencyFixture,
  },
  {
    kind: "diagram",
    id: "frame-caption-grid",
    title: "Caption grid",
    group: "Edges",
    description: "1,500 services and 750 captioned connections for settled pan, zoom and edit benchmarks.",
    diagram: frameCaptionGridFixture,
  },
  {
    kind: "diagram",
    id: "frame-packed-fan",
    title: "Packed frame lanes",
    group: "Edges",
    description: "Select all, then Zoom to selection to pack a mixed fan into eight-pixel screen lanes.",
    diagram: framePackedFanFixture,
  },
  {
    kind: "diagram",
    id: "frame-fan",
    title: "Frame lanes",
    group: "Edges",
    description:
      "A mixed dependency, Message and Request fan shares its drawn lanes with pointer targets and editing controls.",
    diagram: frameFanFixture,
  },
  {
    kind: "diagram",
    id: "frame-crowded",
    title: "Crowded frame captions",
    group: "Edges",
    description: "A flow caption hides when its readable size has no clear home and returns when room opens.",
    diagram: () => frameCrowdedFixture(),
  },
  {
    kind: "diagram",
    id: "frame-routing",
    title: "Frame routing",
    group: "Edges",
    description: "A complete connection label at fractional zoom, with room for its measured text floor.",
    diagram: frameRoutingFixture,
  },
  {
    kind: "render",
    id: "tutorial-runtime",
    title: "Tutorial runtime",
    group: "Playground",
    description: "Example loading, saved simulation, app chrome, explicit copies and the next tutorial.",
    render: () => (
      <>
        <a className="btn" href="?tutorial=lab-tutorial-runtime" data-testid="lab-tutorial-runtime">
          {t("tutorials.runtime.title")}
        </a>
        <a className="btn" href="?tutorial=lab-tutorial-recovery" data-testid="lab-tutorial-recovery">
          {t("tutorials.boundaries.dragInTitle")}
        </a>
        <a className="btn" href="?tutorial=lab-tutorial-phone-note" data-testid="lab-tutorial-phone-note">
          {t("workbench.readNote")}
        </a>
        <a className="btn" href="?tutorial=lab-tutorial-handoff-settings" data-testid="lab-tutorial-handoff-settings">
          {t("tutorials.ratesAndInputs.title")}
        </a>
      </>
    ),
  },
  {
    kind: "diagram",
    id: "edge-shaping",
    title: "Edge shaping",
    group: "Edges",
    description: "Select a shaped line and drag a segment; line up neighbours to merge bends, or reset its route.",
    diagram: () => structuredClone(handShapedLines) as DiagramFile,
  },
  {
    kind: "render",
    id: "lazy-surfaces",
    title: "Lazy surface recovery",
    group: "Playground",
    description: "The small request system used by the registered surface hold-and-retry contracts.",
    render: () => <LiveLabStage diagram={lazySurfacesFixture()} initial={{ live: true, paused: true }} />,
  },
  {
    kind: "render",
    id: "collab-c1a",
    get title() {
      return t("collab.presetTitle");
    },
    group: "Playground",
    get description() {
      return t("collab.presetDescription");
    },
    controls: [],
    render: () => <CollabEditorLab />,
  },
  {
    kind: "render",
    id: "import-retry",
    title: "Retry a degraded import",
    group: "Playground",
    description: "Recover omitted scaling dependencies from an unchanged boundary selection.",
    controls: [],
    render: () => <ImportRetryLab />,
  },
  {
    kind: "render",
    id: "gallery-local-catalog",
    title: "Gallery local catalog",
    group: "Playground",
    description: "The gallery and keyboard picker with a synthetic local example.",
    controls: [],
    render: () => <GalleryCatalogLab />,
  },
  {
    kind: "render",
    id: "planning-p3-bulk",
    title: "Managed bulk editing",
    group: "Playground",
    description: "Mixed admission values with independent account budgets.",
    render: () => <LiveLabStage diagram={planningP3BulkFixture()} />,
  },
  {
    kind: "render",
    id: "planning-p3",
    title: "Managed admission",
    group: "Playground",
    description: "Account budgets, concurrent calls and unknown evidence.",
    controls: [
      {
        type: "select",
        key: "api",
        label: "API",
        default: "generic.external-api",
        options: ["stripe", "generic.external-api", "aws.lambda", "openai", "paypal", "iterable"].map((value) => ({
          value,
          label: value,
        })),
      },
    ],
    render: (v) => <LiveLabStage key={String(v.api)} diagram={planningP3Fixture(String(v.api))} />,
  },
  {
    kind: "render",
    id: "planning-p2",
    title: "Logs and subscriptions",
    group: "Playground",
    description: "Compare partition or shard assignment with subscription and binding fan-out.",
    controls: [
      {
        type: "select",
        key: "broker",
        label: "Broker",
        default: "aws.sns",
        options: [
          "aws.sns",
          "kafka.topic",
          "aws.kinesis",
          "azure.event-hubs",
          "rabbitmq.exchange",
          "gcp.pubsub",
          "azure.service-bus.topic",
        ].map((value) => ({ value, label: value })),
      },
    ],
    render: (v) => <LiveLabStage key={String(v.broker)} diagram={planningP2Fixture(String(v.broker))} />,
  },
  {
    kind: "render",
    id: "file-prompts",
    title: "File provider prompts",
    group: "Playground",
    description: "Cloud sign-in, permission and file errors, without an account or network.",
    controls: [
      {
        type: "select",
        key: "scenario",
        label: "Reply",
        default: "blocked",
        options: ["blocked", "admin", "denied", "expired", "full"].map((value) => ({ value, label: value })),
      },
    ],
    render: ({ scenario }) => <FilePrompts scenario={String(scenario)} />,
  },
  {
    kind: "render",
    id: "collapsed-boundaries",
    title: "Collapsed boundaries",
    group: "Playground",
    description: "A boundary as one card, its connections rolled up into one line per direction. Expand opens it.",
    controls: [
      {
        type: "select",
        key: "state",
        label: "Collapsed",
        default: "all",
        options: [
          { value: "all", label: "Every part" },
          { value: "one", label: "One part" },
          { value: "frame", label: "The whole cloud" },
          { value: "open", label: "Nothing" },
          { value: "names", label: "Names and colours" },
        ],
      },
    ],
    render: (v) => <SummaryLab state={String(v.state)} />,
  },
  {
    kind: "render",
    id: "workbench-dock",
    get title() {
      return t("workbench.tools");
    },
    group: "Playground",
    render: () => <WorkbenchTabsLab />,
  },
  {
    kind: "render",
    id: "workbench-run-chart",
    get title() {
      return t("workbench.thisRun");
    },
    group: "Simulation",
    render: () => <WorkbenchChartLab />,
  },
  {
    kind: "render",
    id: "workbench-tags",
    get title() {
      return t("workbench.checks");
    },
    group: "Playground",
    render: () => <WorkbenchTagsLab />,
  },
  {
    kind: "render",
    id: "workbench-note-scrim",
    get title() {
      return t("workbench.readNote");
    },
    group: "Playground",
    render: () => <WorkbenchScrimLab />,
  },
  {
    kind: "render",
    id: "compare-versions",
    get title() {
      return t("file.compareTitle");
    },
    group: "Playground",
    render: () => <CompareLab />,
  },
  {
    kind: "render",
    id: "newer-traces",
    get title() {
      return t("file.newerTraces");
    },
    group: "Playground",
    render: () => <TracesUpdateLab />,
  },
  {
    kind: "render",
    id: "stencil-education",
    title: "Stencil education",
    group: "Playground",
    description: "All canonical stencil education entries (what it does, what limits it, how to fix problems).",
    render: () => <StencilEducationLab />,
  },
  ...nodePresets,
  ...edgePresets,
  ...diagramPresets,
  ...simPresets,
  ...livePresets,
  ...tracePresets,
  ...capacityPresets,
  ...playgroundPresets,
  ...layoutPresets,
  {
    kind: "render",
    id: "load-test",
    title: "Load test with k6",
    group: "Simulation",
    description:
      "File ▸ Export as ▸ Load test with k6 over a small shop: the script, results that differ or agree, results of a changed simulation, a k6 summary with totals only, and nothing to export.",
    controls: [
      {
        type: "select",
        key: "state",
        label: "State",
        default: "script",
        options: [
          { value: "script", label: "The script" },
          { value: "results", label: "Results that differ" },
          { value: "same", label: "Results that agree" },
          { value: "changed", label: "The simulation changed since" },
          { value: "totals", label: "Totals of another script" },
          { value: "nothing", label: "Traffic from inside only" },
          { value: "none", label: "No simulations" },
        ],
      },
    ],
    render: (v) => <LoadTestLab key={String(v.state)} state={String(v.state)} />,
  },
];

export const DEFAULT_PRESET_ID = "nodes-states";

export function getPreset(id: string | null | undefined): Preset | undefined {
  return presets.find((p) => p.id === id);
}
