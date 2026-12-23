import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { EditorApi } from "../../editor/types";
import { NodeSimulation } from "./SimulationFields";

it("summarizes rates-mode source traffic with its effective total instead of the dormant rate", () => {
  const title = "Invented traffic";
  const html = renderToStaticMarkup(
    <NodeSimulation
      nodeId="source"
      stencil="client.user"
      editor={{} as EditorApi}
      meta={{ title, planning: { revision: "p3-a1", requestRoutes: [] } }}
      props={{
        ratePerSec: 999,
        trafficMix: {
          mode: "rates",
          entries: [
            { routeId: "browse", ratePerSec: 12 },
            { routeId: "buy", ratePerSec: 18 },
          ],
        },
      }}
      routed
      router={false}
      mixer
      routing={null}
    />,
  );
  expect(html).toContain('data-testid="inspector-summary-node-simulation"');
  expect(html).toContain("30 msg/s");
  expect(html).not.toContain("999 msg/s");
});

it("summarizes a broker's delivery limit from its vendor policy, and redrive without a dead-letter route as unlimited", () => {
  const [title, queue, parking] = ["Brokers", "orders", "parking"];
  const summary = (stencil: string, revision: "p3-w3" | "p4", dlq = false) => {
    const diagram = {
      format: "diagrams/v2" as const,
      planning: { revision },
      title,
      nodes: [
        { id: "q", stencil, label: queue, x: 0, y: 0 },
        { id: "dlq", stencil: "generic.database", label: parking, x: 0, y: 100 },
      ],
      edges: dlq ? [{ id: "dead", from: "q", to: "dlq", props: { dlq: true } }] : [],
    };
    return renderToStaticMarkup(
      <NodeSimulation
        nodeId="q"
        stencil={stencil}
        editor={{ getDiagram: () => diagram } as unknown as EditorApi}
        meta={{ title, planning: { revision } }}
        props={{}}
        routed={false}
        router={false}
        mixer={false}
        routing={null}
      />,
    );
  };
  expect(summary("aws.sqs", "p4")).toContain("Unlimited until a dead-letter route");
  expect(summary("aws.sqs", "p4", true)).toMatch(/Max deliveries\W+5/);
  expect(summary("azure.service-bus.queue", "p4")).toMatch(/Max deliveries\W+10/);
  expect(summary("azure.service-bus.queue", "p3-w3")).toMatch(/Max deliveries\W+3/);
});
