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
/** The run at `seconds`: what each queue has waiting, set aside and lost, and what its worker packed and failed. */
function at(id: string, seconds: number) {
  controller?.dispose();
  controller = new LiveController(diagram);
  controller.selectSimulation(diagram.simulations!.find((s) => s.id === id)!);
  controller.seek(seconds * 1000);
  const { nodes } = controller.getState().snapshot;
  return Object.fromEntries(
    QUEUES.map((q) => {
      const { backlog, redelivering = 0, deadLettered, dropped } = nodes[q];
      const { processed, failed } = nodes[`${q}-worker`];
      return [q, { backlog, waits: redelivering, aside: deadLettered, lost: dropped, packed: processed, failed }];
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
    for (const q of QUEUES)
      expect(end[q]).toMatchObject({ backlog: 0, waits: 0, aside: 0, lost: 0, packed: end.sqs.packed });
  });
});

type Run = ReturnType<typeof at>;
const archive = () => controller!.getState().snapshot.nodes.archive.status;
/** What each note says has happened by then, by simulation and second. `null`: it only says what happens now or next. */
const HAPPENED: Record<string, Record<string, ((run: Run) => void) | null>> = {
  "never-works": {
    1: null,
    // "tries each bad one ten times on the spot": it is at it.
    5.5: null,
    // "SQS holds the failed orders back": they failed once, and are back.
    12: ({ sqs }) => expect(sqs).toMatchObject({ waits: 3, failed: 3 }),
    // "Service Bus gave up after ten tries. It keeps the three orders."
    18.5: ({ bus }) => expect(bus).toMatchObject({ aside: 3, failed: 30, waits: 0 }),
    // "RabbitMQ and Kafka gave up too, but keep nothing aside."
    25.5: ({ rabbit, kafka }) => {
      for (const queue of [rabbit, kafka]) expect(queue).toMatchObject({ lost: 3, aside: 0 });
    },
    34.5: ({ sqs }) => expect(sqs.waits).toBe(0),
    // "the same three orders have kept its worker busy all along"
    39.5: ({ pubsub }) => {
      expect(pubsub).toMatchObject({ lost: 0, aside: 0 });
      expect(pubsub.failed).toBeGreaterThan(100);
    },
  },
  "short-outage": {
    1: null,
    9: () => expect(archive()).toBe("down"),
    // "The archive is back."
    20: () => expect(archive()).toBe("up"),
    // "Service Bus set four good orders aside, and Kafka's worker skipped them."
    27: ({ bus, kafka }) => expect([bus.aside, kafka.lost]).toEqual([4, 4]),
    // "SQS waited, tried again after 30 seconds, and packed all four": as many as the queues that never lost one.
    37.5: ({ sqs, rabbit }) => expect(sqs).toMatchObject({ waits: 0, failed: 4, packed: rabbit.packed }),
  },
  "with-a-pause": {
    1: null,
    // "The failed orders wait in their queues."
    9: ({ bus, rabbit, pubsub }) => {
      for (const queue of [bus, rabbit, pubsub]) expect(queue.waits).toBe(4);
    },
    14: ({ kafka }) => expect(kafka.backlog).toBeGreaterThan(20),
    24: () => expect(archive()).toBe("up"),
    36.5: null,
  },
};
describe("a note never runs ahead of what it tells", () => {
  it.each(diagram.simulations!.map((s) => [s.id, s] as const))("%s", (id, simulation) => {
    const notes = simulation.timeline!.filter((s) => s.action.do === "note").map((s) => s.atMs / 1000);
    expect(notes.sort((a, b) => a - b)).toEqual(
      Object.keys(HAPPENED[id])
        .map(Number)
        .sort((a, b) => a - b),
    );
    for (const second of notes) HAPPENED[id][second]?.(at(id, second));
  });
});
