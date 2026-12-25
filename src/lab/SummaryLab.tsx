import { Suspense } from "react";
import { getLoadedExample, loadExample } from "../examples";
import { lazyComponent } from "../lib/lazyLoad";
import type { DiagramFile } from "../model/types";
import { withCollapsed } from "../model/collapsed";

const CanvasView = lazyComponent(() => import("../canvas/CanvasView").then((m) => m.CanvasView));
const EXAMPLE = "aws-serverless-orders";
const Orders = lazyComponent(async () => {
  await loadExample(EXAMPLE);
  return function Orders({ collapsed }: { collapsed: string[] }) {
    return <Stage diagram={withCollapsed(getLoadedExample(EXAMPLE)!, new Set(collapsed))} />;
  };
});

/** What a card has to cope with: long and missing names, every kind of tone, one component and many. */
const NAMES: DiagramFile = {
  format: "diagrams/v1",
  title: "Cards",
  groups: [
    ["long", "Reconciliation, reporting and month-end settlement exports", "aws"],
    ["word", "Zahlungsabwicklungsschnittstelle", "k8s"],
    ["short", "Core", "azure"],
    ["blank", "", "neutral"],
    ["rtl", "معالجة المدفوعات", "gcp"],
    ["custom", "Custom colour", "#c026d3"],
  ].map(([id, label, tone], i) => ({
    id,
    label,
    tone,
    collapsed: true as const,
    x: (i % 3) * 700,
    y: Math.floor(i / 3) * 400,
    width: 600,
    height: 300,
  })),
  nodes: ["long", "word", "short", "blank", "rtl", "custom"].flatMap((group, i) =>
    Array.from({ length: i + 1 }, (_, n) => ({
      id: `${group}-${n}`,
      stencil: ["service.node", "postgres", "kafka.topic", "redis.cache", "aws.sqs", "service.go"][n],
      label: `Part ${n + 1}`,
      group,
      x: (i % 3) * 700 + 40 + (n % 2) * 260,
      y: Math.floor(i / 3) * 400 + 60 + Math.floor(n / 2) * 78,
    })),
  ),
  edges: [
    { id: "a", from: "long-0", to: "word-0", label: "Settled" },
    { id: "b", from: "long-0", to: "word-1", label: "Refunded" },
    { id: "c", from: "word-1", to: "short-0", label: "One of its own" },
    { id: "d", from: "rtl-0", to: "custom-0", relation: "depends" },
    { id: "e", from: "custom-3", to: "rtl-1", relation: "depends" },
  ],
};

function Stage({ diagram }: { diagram: DiagramFile }) {
  return <CanvasView slug="lab-summary" initial={diagram} readOnly presenting={false} onExitPresent={() => {}} />;
}

const PARTS = ["ordering", "reconciliation", "fulfilment", "updates", "archive"];
const STATES: Record<string, string[]> = { open: [], one: ["fulfilment"], all: PARTS, frame: ["aws"] };

/** Boundaries collapsed to cards, on the canvas itself (src/canvas/summary). */
export function SummaryLab({ state }: { state: string }) {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", minHeight: 520 }} data-testid="lab-summary">
      <Suspense fallback={null}>
        {state === "names" ? <Stage diagram={NAMES} /> : <Orders key={state} collapsed={STATES[state] ?? PARTS} />}
      </Suspense>
    </div>
  );
}
