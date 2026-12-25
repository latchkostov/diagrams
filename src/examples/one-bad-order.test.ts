import { afterEach, describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { validateDiagram } from "../interop/native";
import { runChecks } from "../checks/run";
import { LiveController } from "../live/controller";
import data from "./one-bad-order.json";

const diagram = data as DiagramFile;
let controller: LiveController | undefined;
afterEach(() => controller?.dispose());

const QUEUES = ["sqs", "bus", "rabbit", "kafka", "pubsub"] as const;
/** The run at `seconds`: what each queue has waiting, set aside and lost, and what its worker packed. */
function at(id: string, seconds: number) {
  controller?.dispose();
  controller = new LiveController(diagram);
  controller.selectSimulation(diagram.simulations!.find((s) => s.id === id)!);
  controller.seek(seconds * 1000);
  const { nodes } = controller.getState().snapshot;
  return Object.fromEntries(
    QUEUES.map((q) => {
      const { backlog, redelivering = 0, deadLettered, dropped } = nodes[q];
      return [
        q,
        { backlog, waits: redelivering, aside: deadLettered, lost: dropped, packed: nodes[`${q}-worker`].processed },
      ];
    }),
  );
}

describe("one bad order, five queues", () => {
  it("is valid, small, and says one thing in Checks", () => {
    expect(validateDiagram(diagram).ok).toBe(true);
    expect(diagram.nodes.length).toBeLessThanOrEqual(20);
    expect(runChecks(diagram).findings.map((f) => f.id)).toEqual(["dead-letter:rabbit"]);
  });

  it("orders that never work: SQS holds them back, Kafka stops for them, three queues give up", () => {
    const early = at("never-works", 6);
    expect(early.sqs).toMatchObject({ waits: 3, packed: early.pubsub.packed });
    // The others are packed meanwhile, but not Kafka's.
    expect(early.kafka.backlog).toBeGreaterThan(3);
    expect(early.kafka.packed).toBeLessThan(early.sqs.packed - 5);
    const late = at("never-works", 45);
    expect(late.sqs).toMatchObject({ waits: 3, aside: 0, lost: 0 });
    expect(late.bus).toMatchObject({ aside: 3, lost: 0 });
    expect(late.rabbit).toMatchObject({ aside: 0, lost: 3 });
    expect(late.kafka).toMatchObject({ aside: 0, lost: 3 });
    expect(late.pubsub).toMatchObject({ aside: 0, lost: 0 });
    expect(new Set(QUEUES.map((q) => late[q].packed)).size).toBe(1);
  });

  it("a short outage: ten quick tries aren't enough, twenty just are, and SQS comes back later", () => {
    const end = at("short-outage", 50);
    expect([end.bus.aside, end.kafka.lost]).toEqual([4, 4]);
    expect([end.sqs.lost, end.rabbit.lost, end.pubsub.lost]).toEqual([0, 0, 0]);
    expect(end.sqs.packed).toBe(end.bus.packed + 4);
  });

  it("with a pause every order is packed, and only Kafka stands still for it", () => {
    const during = at("with-a-pause", 12);
    for (const q of ["sqs", "bus", "rabbit", "pubsub"]) expect(during[q]).toMatchObject({ waits: 4, backlog: 0 });
    expect(during.kafka.waits).toBe(0);
    expect(during.kafka.backlog).toBeGreaterThan(15);
    const end = at("with-a-pause", 50);
    for (const q of QUEUES) expect(end[q]).toEqual({ backlog: 0, waits: 0, aside: 0, lost: 0, packed: end.sqs.packed });
  });
});
