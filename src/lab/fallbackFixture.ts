import type { DiagramFile } from "../model/types";
import type { EdgeSimProps } from "../sim/types";

type Caller = NonNullable<EdgeSimProps["caller"]>;

/** A page that can live without its reviews: a visitor waits for the page, and the page waits for the reviews. */
export function fallbackFixture(caller: Caller = {}): DiagramFile {
  return {
    format: "diagrams/v2",
    title: "Answer from a fallback",
    planning: { revision: "p3-w3" },
    nodes: [
      { id: "source", stencil: "client.browser", label: "Visitors", x: 0, y: 100, props: { ratePerSec: 100 } },
      {
        id: "page",
        stencil: "generic.service",
        label: "Product page",
        x: 300,
        y: 100,
        props: { concurrency: 100, latencyMs: 10, jitter: 0 },
      },
      {
        id: "reviews",
        stencil: "generic.service",
        label: "Reviews",
        x: 600,
        y: 180,
        props: { concurrency: 100, latencyMs: 30, jitter: 0 },
      },
    ],
    edges: [
      { id: "visit", from: "source", to: "page", kind: "sync", props: { travelMs: 10 } },
      {
        id: "call",
        from: "page",
        to: "reviews",
        kind: "sync",
        props: { travelMs: 10, caller: { fallback: {}, ...caller } },
      },
    ],
  };
}

/** The same page in a run whose reviews go down for a while, for the inspector's overrides and the pill's states. */
export function fallbackDrillFixture(): DiagramFile {
  const d = fallbackFixture({ deadlineMs: 200, breaker: { minimumCalls: 50, windowMs: 1000, openMs: 2000 } });
  d.simulations = [
    {
      id: "outage",
      title: "Reviews go down",
      durationMs: 12000,
      traffic: [{ id: "visits", node: "source", shape: { kind: "constant", ratePerSec: 100, durationMs: 12000 } }],
      timeline: [
        {
          atMs: 2000,
          action: { do: "fault", drill: "dependency-outage", fault: { kind: "node", node: "reviews", down: true } },
        },
        { atMs: 6000, action: { do: "fault", fault: { kind: "node", node: "reviews", down: false } } },
      ],
    },
  ];
  return d;
}

/** Where each state of the call pill can be seen in the fixture's run, in ms. */
export const FALLBACK_MOMENTS = { before: 1500, answering: 2300, open: 3500, after: 9000 } as const;
