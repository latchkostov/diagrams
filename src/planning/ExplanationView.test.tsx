import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { ExplanationView } from "./ExplanationView";
import { explainNode } from "./explanation";

/** An API that takes 8 calls a second, sent 20 by a queue or by its callers. */
const design = (queue: boolean): DiagramFile => ({
  format: "diagrams/v2",
  title: "Partner",
  planning: { revision: "p4-w3" },
  nodes: [
    { id: "app", stencil: "client.browser", label: "App", x: 0, y: 0, props: { ratePerSec: 20 } },
    { id: "q", stencil: "aws.sqs", label: "Queue", x: 200, y: 0 },
    {
      id: "api",
      stencil: "generic.external-api",
      label: "Partner",
      x: 400,
      y: 0,
      props: { latencyMs: 250, api: { maxInFlight: 2 } },
    },
  ],
  edges: queue
    ? [
        { id: "app-q", from: "app", to: "q" },
        { id: "q-api", from: "q", to: "api" },
      ]
    : [{ id: "app-api", from: "app", to: "api", kind: "sync" }],
});

it("what waits for an API is told to raise its limit; what's refused, to call it less", () => {
  const advice = (queue: boolean) => {
    const html = renderToStaticMarkup(
      <ExplanationView explanation={explainNode(design(queue), "api")!} name="Partner" />,
    );
    return /data-testid="planning-recommendation">([^<]*)/.exec(html)?.[1];
  };
  expect(advice(true)).toBe("Increase allocation");
  expect(advice(false)).toBe("Reduce calls");
});
