import type { DiagramFile } from "../model/types";

/** Compare targeting the API as a whole with two operations on the same path. */
export function endpointFixture(): DiagramFile {
  return {
    format: "diagrams/v2",
    planning: { revision: "p3" },
    title: "Choose a target endpoint",
    nodes: [
      { id: "client", stencil: "client.browser", label: "Client", x: 0, y: 60, props: { ratePerSec: 8 } },
      {
        id: "catalog",
        stencil: "generic.external-api",
        label: "Catalog",
        x: 360,
        y: 60,
        props: {
          jitter: 0,
          latencyMs: 100,
          failureRate: 0,
          endpoints: [
            { id: "read", method: "GET", path: "/items", behaviour: { latencyMs: 10 } },
            { id: "write", method: "POST", path: "/items", behaviour: { maxInFlight: 0 } },
          ],
        },
      },
    ],
    edges: [{ id: "lookup", from: "client", to: "catalog", label: "Request", kind: "sync", props: { travelMs: 0 } }],
  };
}
