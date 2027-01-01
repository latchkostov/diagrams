import type { DiagramFile } from "../model/types";
import { createEngine } from "../sim/engine";
import type { EdgeSimProps, NodeSimProps } from "../sim/types";

export type Props = Partial<NodeSimProps>;
export interface Reader {
  id?: string;
  stencil?: string;
  props?: Props;
  edge?: Partial<EdgeSimProps> & { kind?: string };
}
/** A source, a topic, and its readers, all in one group. */
export function world(
  topic: Props,
  readers: Reader[],
  rate = 100,
  { stencil = "kafka.topic", revision = "p4-w4" } = {},
) {
  return {
    format: "diagrams/v2",
    title: "Hot",
    planning: { revision },
    nodes: [
      { id: "source", stencil: "client.browser", label: "Shops", x: 0, y: 0, props: { ratePerSec: rate } },
      { id: "topic", stencil, label: "Orders", x: 0, y: 0, props: topic },
      ...readers.map(({ id = "reader", stencil = "service.dotnet", props }) => ({
        id,
        stencil,
        label: id,
        x: 0,
        y: 0,
        props: { jitter: 0, failureRate: 0, ...props },
      })),
    ],
    edges: [
      { id: "in", from: "source", to: "topic" },
      ...readers.map(({ id = "reader", edge }) => ({
        id: `to-${id}`,
        from: "topic",
        to: id,
        props: { group: "g", ...edge },
      })),
    ],
  } as unknown as DiagramFile;
}
export function start(d: DiagramFile, scale = 1, seed = 1) {
  const engine = createEngine({ seed, maxParticles: 0 });
  engine.load(d);
  engine.setScale(scale);
  engine.setTraffic(true);
  return engine;
}
export function run(engine: ReturnType<typeof start>, ms: number) {
  for (let at = 0; at < ms; at += 50) engine.step(50);
  return engine.snapshot();
}
/** Messages that wait in the topic after `seconds`. */
export const lag = (d: DiagramFile, seconds: number, scale = 1) => {
  const snapshot = run(start(d, scale), seconds * 1000);
  return snapshot.nodes.topic.backlog * scale;
};
