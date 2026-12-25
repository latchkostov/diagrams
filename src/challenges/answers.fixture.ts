import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { newPlanningProps } from "../model/planning";
import { stencilRole } from "../stencils/roles";
import { message, request } from "./catalog/parts";
import type { ChallengeId } from "./types";

// The book of answers, for tests only (never imported by the app): fixes that are right must pass, and wrong ones must
// fail for the reason given (./challenges.heavy.test.ts plays them all). Every edit is one a person can make in the
// editor. A new challenge brings its own pages: at least five of each, with every wrong fix people try in good faith.

type Props = Record<string, unknown>;
/** Changes a copy of the starting diagram. */
export type Answer = (d: Editing) => void;
export interface Editing {
  diagram: DiagramFile;
  set(node: string, props: Props): void;
  call(edge: string, caller: Props): void;
  add(node: Partial<DiagramNode> & Pick<DiagramNode, "id" | "stencil">, ...edges: DiagramEdge[]): void;
  cut(edge: string): void;
  /** Removes parts, with their connections. */
  remove(...nodes: string[]): void;
  /** Sends a message instead of asking. */
  tell(edge: string): void;
}

export function answered(start: DiagramFile, answer: Answer): DiagramFile {
  const diagram = structuredClone(start);
  const edge = (id: string) => diagram.edges.find((e) => e.id === id)!;
  answer({
    diagram,
    set: (id, props) => {
      const node = diagram.nodes.find((n) => n.id === id)!;
      node.props = { ...node.props, ...props };
    },
    call: (id, caller) => {
      const e = edge(id);
      e.props = { ...e.props, caller: { ...(e.props?.caller as Props), ...caller } };
    },
    add: (node, ...edges) => {
      // Another of a part that's there is a copy of it (Ctrl+D); anything else comes from the stencils.
      const facts =
        start.nodes.find((n) => n.stencil === node.stencil)?.props ??
        newPlanningProps(stencilRole(node.stencil), start.planning, node.stencil);
      diagram.nodes.push({ label: node.id, x: 0, y: 400, ...node, props: { ...facts, ...node.props } });
      diagram.edges.push(...edges);
    },
    cut: (id) => {
      diagram.edges = diagram.edges.filter((e) => e.id !== id);
    },
    remove: (...ids) => {
      diagram.nodes = diagram.nodes.filter((n) => !ids.includes(n.id));
      diagram.edges = diagram.edges.filter((e) => !ids.includes(e.from) && !ids.includes(e.to));
    },
    tell: (id) => void (edge(id).kind = "async"),
  });
  return diagram;
}

/** A queue in the middle of a connection. */
const queueBetween =
  (from: string, to: string, stencil = "generic.queue", props?: Props): Answer =>
  ({ add, cut }) => {
    cut(`${from}-${to}`);
    add({ id: "waiting", stencil, props }, message(from, "waiting"), message("waiting", to));
  };
/** Another part to ask in the middle of a connection, whose settings go on both halves, as Insert node has it. */
const askThrough =
  (from: string, to: string, stencil: string, props?: Props): Answer =>
  ({ add, cut, diagram }) => {
    const { props: line } = diagram.edges.find((e) => e.id === `${from}-${to}`)!;
    cut(`${from}-${to}`);
    add({ id: "between", stencil, props }, request(from, "between", line), request("between", to, line));
  };
/** A part that hands each message to one or all of several others on the way to `to`. */
const fanOut =
  (from: string, to: string, way: string, ways: number, hub?: string): Answer =>
  ({ add, cut }) => {
    cut(`${from}-${to}`);
    if (hub) add({ id: "hub", stencil: hub }, message(from, "hub"));
    for (let i = 0; i < ways; i++)
      add({ id: `way-${i}`, stencil: way }, message(hub ? "hub" : from, `way-${i}`), message(`way-${i}`, to));
  };
const all =
  (...answers: Answer[]): Answer =>
  (d) =>
    answers.forEach((answer) => answer(d));
const set =
  (node: string, props: Props): Answer =>
  (d) =>
    d.set(node, props);
const call =
  (edge: string, caller: Props): Answer =>
  (d) =>
    d.call(edge, caller);
const cached = (policy: Props) => ({ cache: { rules: [], default: { ttlMs: 20_000, keys: 1, ...policy } } });
const cachePolicy = (policy: Props) => set("cache", cached(policy));

const recommended = {
  maxAttempts: 3,
  backoffMs: 100,
  strategy: "exponential",
  maxBackoffMs: 2_000,
  jitter: 1,
  budget: { percent: 20 },
  retryOn: ["throttled", "transient", "timeout"],
};
const quick = { maxAttempts: 3, backoffMs: 0, strategy: "fixed", retryOn: ["throttled", "transient", "timeout"] };
/** Orders in place of the queue the challenge starts with. */
const ordersIn =
  (stencil: string, props?: Props): Answer =>
  (d) => {
    d.remove("orders");
    d.add({ id: "line", stencil, props }, message("shop", "line"), message("line", "packers", { group: "packers" }));
  };
/** The same for the scooters' log. */
const positionsIn =
  (stencil: string, props?: Props): Answer =>
  (d) => {
    d.remove("positions");
    d.add(
      { id: "line", stencil, props },
      message("scooters", "line"),
      message("line", "trackers", { group: "trackers" }),
    );
  };
/** More parts that do the same work, fed by the same line. */
const team =
  (from: string, to: string, stencil: string, replicas: number, id = "team", line?: Props): Answer =>
  ({ add }) =>
    add({ id, stencil, props: { replicas } }, message(from, id, line), message(id, to));
/** A copy of a part that gets asked instead of it, which stays where it was. */
const askACopy =
  (from: string, part: string, stencil: string, to?: string, props?: Props): Answer =>
  ({ add, cut, diagram }) => {
    const { props: line } = diagram.edges.find((e) => e.id === `${from}-${part}`)!;
    cut(`${from}-${part}`);
    add({ id: "copy", stencil, props }, request(from, "copy", line), ...(to ? [message("copy", to)] : []));
  };
/** A gateway that shares the requests out over the part and copies of it. */
const balanced =
  (from: string, part: string, stencil: string, copies: number, to?: string): Answer =>
  ({ add, cut, diagram }) => {
    const { props: line } = diagram.edges.find((e) => e.id === `${from}-${part}`)!;
    cut(`${from}-${part}`);
    add({ id: "gateway", stencil: "nginx" }, request(from, "gateway", line), request("gateway", part));
    for (let i = 0; i < copies; i++)
      add(
        { id: `copy-${i}`, stencil, props: { replicas: 1 } },
        request("gateway", `copy-${i}`),
        ...(to ? [request(`copy-${i}`, to)] : []),
      );
  };
/** A gateway that asks the part only some of the time: the rest goes to something that answers at once. */
const decoys =
  (from: string, to: string, stencil: string, onward?: typeof request): Answer =>
  ({ add, cut, diagram }) => {
    const { props: line } = diagram.edges.find((e) => e.id === `${from}-${to}`)!;
    cut(`${from}-${to}`);
    add({ id: "gateway", stencil: "nginx" }, request(from, "gateway", line), request("gateway", to));
    for (let i = 0; i < 3; i++)
      add(
        { id: `decoy-${i}`, stencil },
        request("gateway", `decoy-${i}`),
        ...(onward ? [onward(`decoy-${i}`, to)] : []),
      );
  };
/** A dead-letter route instead of a call: nobody sends anything along it. */
const deadLetter =
  (id: string): Answer =>
  ({ diagram }) => {
    const e = diagram.edges.find((x) => x.id === id)!;
    e.props = { ...e.props, dlq: true };
  };
/** Someone asks a copy of a part, which only leaves a note for the next one. The part itself is asked by nobody. */
const aNote =
  (from: string, part: string, stencil: string, to: string, asks?: string): Answer =>
  ({ add, cut }) => {
    cut(`${from}-${part}`);
    add({ id: "copy", stencil }, request(from, "copy"), ...(asks ? [request("copy", asks)] : []));
    add({ id: "note", stencil: "generic.queue" }, message("copy", "note"), message("note", to));
  };
/** Checkout puts the order away, and what happens to it from there sends the mail. */
const outbox =
  (stencil: string): Answer =>
  ({ add, cut }) => {
    cut("checkout-mail");
    add({ id: "waiting", stencil }, message("orders", "waiting"), message("waiting", "mail"));
  };
/** A worker between a queue and the mail service, which it asks. */
const worker =
  (props: Props): Answer =>
  ({ add, cut }) => {
    cut("checkout-mail");
    add({ id: "waiting", stencil: "generic.queue", props }, message("checkout", "waiting"));
    add({ id: "sender", stencil: "generic.service" }, message("waiting", "sender"), request("sender", "mail"));
  };

/** A service in the middle of a connection that also waits for itself, so nobody there ever gets an answer. */
const waitsForItself = (from: string, to: string): Answer =>
  all(askThrough(from, to, "service.go"), ({ diagram }) => void diagram.edges.push(request("between", "between")));
/** The same, but every request still gets through: it's the answer nobody gets, from a second service that is stuck. */
const neverAnswers =
  (from: string, to: string): Answer =>
  ({ add, cut }) => {
    cut(`${from}-${to}`);
    const free = { caller: { wait: "non-blocking" } };
    add({ id: "between", stencil: "service.go" }, request(from, "between"), request("between", to, free));
    add({ id: "stuck", stencil: "service.go" }, request("between", "stuck", free), request("stuck", "stuck"));
  };
/** Asks only when another part's cache misses, which has nothing to do with this one (a file or an edit can say so). */
const onAnothersMiss =
  (edge: string): Answer =>
  ({ add, call }) => {
    add({ id: "other", stencil: "service.go" });
    add({ id: "lookup", stencil: "redis.cache", props: cached({}) }, request("other", "lookup"));
    call(edge, { onMiss: "other-lookup" });
  };

interface Known {
  solutions: Record<string, Answer>;
  /** What each fails on: goals, or the rule it breaks. */
  wrong: Record<string, { answer: Answer; fails: readonly string[] }>;
}

export const answers: Record<ChallengeId, Known> = {
  "after-the-sale": {
    solutions: {
      "three more packers": set("packers", { replicas: 5 }),
      "all the instances": set("packers", { replicas: 6 }),
      "a second team of packers": all(
        set("packers", { replicas: 3 }),
        team("orders", "shipped", "generic.batch-job", 3),
      ),
      "Amazon SQS instead of the queue": all(ordersIn("aws.sqs"), set("packers", { replicas: 5 })),
      "a log with a partition for each packer": all(
        ordersIn("kafka.topic", { partitions: 6 }),
        set("packers", { replicas: 6 }),
      ),
      "three teams of two": all(
        team("orders", "shipped", "generic.batch-job", 2, "evening"),
        team("orders", "shipped", "generic.batch-job", 2, "night"),
      ),
      "a second queue and enough packers": all(
        queueBetween("orders", "packers", "rabbitmq.queue"),
        set("packers", { replicas: 6 }),
      ),
      "a second shop and five packers": all(set("shop", { replicas: 2 }), set("packers", { replicas: 5 })),
      "no queue, and packers who let the orders wait": all(
        ({ remove, add }) => {
          remove("orders");
          add({ id: "list", stencil: "generic.database" }, message("shop", "list"), message("list", "packers"));
        },
        set("packers", { replicas: 6 }),
      ),
    },
    wrong: {
      "three lines from the queue to the packers": {
        answer: all(set("packers", { replicas: 3 }), ({ diagram }) => {
          for (const n of [2, 3]) diagram.edges.push({ ...message("orders", "packers"), id: `line-${n}` });
        }),
        fails: ["packed"],
      },
      "orders that fail once count as shipped": {
        answer: all(set("orders", { maxDeliveryCount: 1 }), ({ diagram }) => {
          diagram.edges.push(message("orders", "shipped", { dlq: true }));
        }),
        fails: ["around"],
      },
      nothing: { answer: () => {}, fails: ["packed"] },
      "a bigger shop": { answer: set("shop", { replicas: 5 }), fails: ["packed"] },
      "one more packer": { answer: set("packers", { replicas: 3 }), fails: ["packed"] },
      "two more packers": { answer: set("packers", { replicas: 4 }), fails: ["packed"] },
      "a second queue": { answer: queueBetween("orders", "packers"), fails: ["packed"] },
      "twenty packers": { answer: set("packers", { replicas: 20 }), fails: ["replicas"] },
      "past the packers": { answer: team("orders", "shipped", "generic.service", 1), fails: ["around"] },
      "a second team of another kind": {
        answer: all(set("packers", { replicas: 3 }), team("orders", "shipped", "service.node", 3)),
        fails: ["around"],
      },
      "no packers": { answer: ({ remove }) => remove("packers"), fails: ["missing"] },
      "three gateways that each pass the order on": {
        answer: fanOut("packers", "shipped", "nginx", 3),
        fails: ["packed"],
      },
      "a topic and three queues after the packers": {
        answer: fanOut("packers", "shipped", "generic.queue", 3, "generic.topic"),
        fails: ["packed"],
      },
      "shipping what's shipped again": {
        answer: ({ diagram }) => void diagram.edges.push(message("shipped", "shipped")),
        fails: ["packed"],
      },
      "a shop of no replicas": {
        answer: all(set("shop", { replicas: 0 }), set("packers", { replicas: 7 })),
        fails: ["replicas"],
      },
      "a queue for each team": {
        // Every order goes to both queues, so both teams pack all of them.
        answer: all(set("packers", { replicas: 3 }), ({ add }) => {
          add({ id: "second", stencil: "generic.queue" }, message("shop", "second"));
          add(
            { id: "team", stencil: "generic.batch-job", props: { replicas: 3 } },
            message("second", "team"),
            message("team", "shipped"),
          );
        }),
        fails: ["packed"],
      },
      "a log with three partitions": {
        answer: all(ordersIn("kafka.topic", { partitions: 3 }), set("packers", { replicas: 6 })),
        fails: ["packed"],
      },
      "five packers who refuse what doesn't fit": {
        answer: all(
          ({ remove, diagram }) => {
            remove("orders");
            diagram.edges.push(message("shop", "packers"));
          },
          set("packers", { replicas: 5, queue: { limit: 20 } }),
        ),
        fails: ["packed"],
      },
      "a queue that works on fewer orders at a time": {
        answer: all(queueBetween("orders", "packers", "aws.sqs"), set("packers", { replicas: 3 })),
        fails: ["packed"],
      },
      "a gateway in front of two copies of the packers": {
        answer: ({ add, cut }) => {
          cut("orders-packers");
          add({ id: "gateway", stencil: "nginx" }, message("orders", "gateway"), message("gateway", "packers"));
          add(
            { id: "copy", stencil: "generic.batch-job", props: { replicas: 2 } },
            message("gateway", "copy"),
            message("copy", "shipped"),
          );
        },
        fails: ["packed"],
      },
    },
  },
  "mail-is-down": {
    solutions: {
      "a queue": queueBetween("checkout", "mail"),
      "a topic": queueBetween("checkout", "mail", "generic.topic"),
      "a log": queueBetween("checkout", "mail", "kafka.topic"),
      "Amazon SQS": queueBetween("checkout", "mail", "aws.sqs"),
      RabbitMQ: queueBetween("checkout", "mail", "rabbitmq.queue"),
      "Azure Service Bus": queueBetween("checkout", "mail", "azure.service-bus.queue"),
      "mail sent from the saved orders": outbox("generic.queue"),
      "mail sent from the saved orders, through a log": outbox("kafka.topic"),
      "a queue and three mail services": all(queueBetween("checkout", "mail"), set("mail", { replicas: 3 })),
      "a queue and a second mail service": all(queueBetween("checkout", "mail"), ({ add }) =>
        add({ id: "second", stencil: "service.node" }, message("waiting", "second"), message("second", "inbox")),
      ),
      "a worker that tries again after ten seconds": worker({ redeliveryMs: 10_000, maxDeliveryCount: 10 }),
    },
    wrong: {
      "a queue in front of the checkout, and patience": {
        answer: queueBetween("shoppers", "checkout", "generic.queue", { redeliveryMs: 5_000, maxDeliveryCount: 5 }),
        fails: ["unasked"],
      },
      "a front that never answers": {
        answer: all(queueBetween("checkout", "mail"), neverAnswers("shoppers", "checkout")),
        fails: ["checkout", "quick"],
      },
      "a checkout nobody waits for": {
        answer: all(
          ({ tell }) => tell("shoppers-checkout"),
          call("checkout-mail", { wait: "non-blocking", retry: { ...quick, maxAttempts: 5, backoffMs: 3_000 } }),
        ),
        fails: ["unasked"],
      },
      "a copy of the orders that nobody waits for long": {
        answer: all(
          askACopy("checkout", "orders", "generic.database"),
          queueBetween("checkout", "mail"),
          ({ diagram }) => {
            diagram.edges.find((e) => e.to === "copy")!.props = { caller: { deadlineMs: 1, fallback: {} } };
          },
        ),
        fails: ["checkout"],
      },
      "a fresh Redis in front of the mail service": {
        answer: askThrough("checkout", "mail", "redis.cache"),
        fails: ["unreached"],
      },
      "a database that answers the shoppers": {
        answer: askThrough("shoppers", "checkout", "generic.database"),
        fails: ["unasked"],
      },
      nothing: { answer: () => {}, fails: ["checkout", "mail"] },
      "three mail services": { answer: set("mail", { replicas: 3 }), fails: ["checkout", "mail"] },
      "a second mail service, asked instead": {
        answer: askACopy("checkout", "mail", "service.node", "inbox"),
        fails: ["checkout", "mail"],
      },
      "a gateway in front of two mail services": {
        answer: all(
          balanced("checkout", "mail", "service.node", 1),
          ({ diagram }) => void diagram.edges.push(message("copy-0", "inbox")),
        ),
        fails: ["checkout", "mail"],
      },
      "quick retries": { answer: call("checkout-mail", { retry: quick }), fails: ["checkout", "mail"] },
      "careful retries": { answer: call("checkout-mail", { retry: recommended }), fails: ["checkout", "mail"] },
      "holding the checkout open until the mail is back": {
        answer: call("checkout-mail", {
          wait: "non-blocking",
          retry: { ...quick, maxAttempts: 5, backoffMs: 3_000 },
        }),
        fails: ["quick"],
      },
      "a fallback": { answer: call("checkout-mail", { fallback: {} }), fails: ["mail"] },
      "a breaker and a fallback": { answer: call("checkout-mail", { breaker: {}, fallback: {} }), fails: ["mail"] },
      "a fallback at the front": {
        answer: call("shoppers-checkout", { fallback: {} }),
        fails: ["checkout", "mail"],
      },
      "a message without a queue": { answer: ({ tell }) => tell("checkout-mail"), fails: ["mail"] },
      "a message, and two gateways that each pass the mail on": {
        answer: all(({ tell }) => tell("checkout-mail"), fanOut("mail", "inbox", "nginx", 2)),
        fails: ["mail"],
      },
      "a message, and two queues after the mail service": {
        answer: all(({ tell }) => tell("checkout-mail"), fanOut("mail", "inbox", "generic.queue", 2, "generic.topic")),
        fails: ["mail"],
      },
      "a cache in front of the mail service": {
        answer: askThrough("checkout", "mail", "generic.cdn", cached({ ttlMs: 60_000 })),
        fails: ["checkout", "mail"],
      },
      "a queue in front of the orders": {
        answer: queueBetween("checkout", "orders"),
        fails: ["unasked"],
      },
      "a queue in front of the checkout": {
        answer: queueBetween("shoppers", "checkout"),
        fails: ["unasked"],
      },
      "a worker that tries three times at once": { answer: worker({}), fails: ["mail"] },
      "no mail": { answer: ({ cut }) => cut("checkout-mail"), fails: ["unreached"] },
      "straight to the inbox": {
        answer: ({ add }) =>
          add({ id: "x", stencil: "generic.queue" }, message("checkout", "x"), message("x", "inbox")),
        fails: ["around"],
      },
    },
  },
  "idle-trackers": {
    solutions: {
      "five partitions, five trackers": all(set("positions", { partitions: 5 }), set("trackers", { replicas: 5 })),
      "room to grow": all(set("positions", { partitions: 12 }), set("trackers", { replicas: 6 })),
      "a queue instead of the log": all(positionsIn("generic.queue"), set("trackers", { replicas: 6 })),
      "a queue behind the log": all(queueBetween("positions", "trackers"), set("trackers", { replicas: 6 })),
      "six partitions and a second service in the same group": all(
        set("positions", { partitions: 6 }),
        team("positions", "map", "generic.service", 2, "team", { group: "trackers" }),
      ),
      "Azure Event Hubs": all(positionsIn("azure.event-hubs", { partitions: 6 }), set("trackers", { replicas: 6 })),
      RabbitMQ: all(positionsIn("rabbitmq.queue"), set("trackers", { replicas: 6 })),
      "Amazon Kinesis with six shards": all(
        positionsIn("aws.kinesis", { partitions: 6 }),
        set("trackers", { replicas: 6 }),
      ),
      "Amazon SQS and five trackers": all(positionsIn("aws.sqs"), set("trackers", { replicas: 5 })),
      "two teams of three": all(
        set("positions", { partitions: 6 }),
        set("trackers", { replicas: 3 }),
        team("positions", "map", "generic.service", 3, "team", { group: "trackers" }),
      ),
      "no log at all, and enough trackers": ({ remove, diagram, set }) => {
        remove("positions");
        diagram.edges.push(message("scooters", "trackers"));
        set("trackers", { replicas: 6 });
      },
    },
    wrong: {
      "the same trackers in two groups": {
        answer: all(set("trackers", { replicas: 5 }), ({ diagram }) => {
          diagram.edges.push({ ...message("positions", "trackers", { group: "more" }), id: "again" });
        }),
        fails: ["fresh", "all"],
      },
      "a database next to the trackers": {
        answer: ({ add }) =>
          add({ id: "copy", stencil: "generic.database" }, message("positions", "copy"), message("copy", "map")),
        fails: ["around"],
      },
      nothing: { answer: () => {}, fails: ["fresh", "all"] },
      "more trackers": { answer: set("trackers", { replicas: 6 }), fails: ["fresh", "all"] },
      "more partitions": { answer: set("positions", { partitions: 12 }), fails: ["fresh", "all"] },
      "one more partition": { answer: set("positions", { partitions: 4 }), fails: ["fresh", "all"] },
      "a second team in the same group": {
        answer: team("positions", "map", "generic.service", 2, "team", { group: "trackers" }),
        fails: ["fresh", "all"],
      },
      "a second team that does everything again": {
        answer: team("positions", "map", "generic.service", 2, "team", { group: "more" }),
        fails: ["fresh", "all"],
      },
      "twenty of each": {
        answer: all(set("positions", { partitions: 20 }), set("trackers", { replicas: 20 })),
        fails: ["replicas"],
      },
      "throwing away what doesn't fit": {
        answer: all(
          ({ remove, diagram }) => {
            remove("positions");
            diagram.edges.push(message("scooters", "trackers"));
          },
          set("trackers", { queue: { limit: 1 } }),
        ),
        fails: ["all"],
      },
      "throwing away what doesn't fit, and passing the rest on twice": {
        answer: all(
          ({ remove, diagram }) => {
            remove("positions");
            diagram.edges.push(message("scooters", "trackers"));
          },
          set("trackers", { queue: { limit: 1 } }),
          fanOut("trackers", "map", "nginx", 2),
        ),
        fails: ["all"],
      },
      "a second log": {
        answer: all(queueBetween("positions", "trackers", "kafka.topic"), set("trackers", { replicas: 6 })),
        fails: ["fresh", "all"],
      },
      "six trackers and four partitions": {
        answer: all(set("positions", { partitions: 4 }), set("trackers", { replicas: 6 })),
        fails: ["fresh", "all"],
      },
      "a queue and no more trackers": { answer: positionsIn("generic.queue"), fails: ["fresh", "all"] },
      "a gateway that shares out the positions": {
        answer: ({ cut, add }) => {
          cut("positions-trackers");
          add({ id: "gateway", stencil: "nginx" }, message("positions", "gateway"), message("gateway", "trackers"));
        },
        fails: ["fresh", "all"],
      },
      "a second tracking service of another kind": {
        answer: all(
          set("positions", { partitions: 6 }),
          team("positions", "map", "service.node", 2, "team", { group: "trackers" }),
        ),
        fails: ["around"],
      },
    },
  },
  "one-slow-service": {
    solutions: {
      "a timeout and a fallback": call("page-reviews", { deadlineMs: 500, fallback: {} }),
      "a longer timeout and a fallback": call("page-reviews", { deadlineMs: 800, fallback: {} }),
      "with a breaker": call("page-reviews", { deadlineMs: 500, breaker: {}, fallback: {} }),
      "without holding a thread": call("page-reviews", { wait: "non-blocking", deadlineMs: 500, fallback: {} }),
      "a cache that serves old reviews": askThrough(
        "page",
        "reviews",
        "generic.cdn",
        cached({ ttlMs: 3_000, staleWhileRevalidateMs: 60_000 }),
      ),
      "a patient timeout and a breaker": call("page-reviews", {
        wait: "non-blocking",
        deadlineMs: 800,
        breaker: {},
        fallback: {},
      }),
      "a short timeout and two page servers": all(
        set("page", { replicas: 2 }),
        call("page-reviews", { deadlineMs: 600, fallback: {} }),
      ),
      "a gateway that gives up": ({ add, cut }) => {
        cut("page-reviews");
        add(
          { id: "gateway", stencil: "nginx" },
          request("page", "gateway", { caller: { deadlineMs: 500, fallback: {} } }),
          request("gateway", "reviews"),
        );
      },
      "a timeout, and a cache behind it": all(
        call("page-reviews", { deadlineMs: 500, fallback: {} }),
        askThrough("page", "reviews", "redis.cache", cached({ ttlMs: 5_000, coalesce: true })),
      ),
      // It outlasts the slow spell, so nobody notices it. That's luck in part: a shorter life, or many different reviews,
      // and one may happen to expire just then, as below. The app's own seeds decide.
      "a cache that keeps reviews for an hour": askThrough(
        "page",
        "reviews",
        "redis.cache",
        cached({ ttlMs: 3_600_000 }),
      ),
      "a cache for the products too": all(
        askThrough("page", "products", "redis.cache", cached({ ttlMs: 5_000 })),
        call("page-reviews", { deadlineMs: 500, fallback: {} }),
      ),
    },
    wrong: {
      "a fresh Redis in front of the reviews": {
        answer: askThrough("page", "reviews", "redis.cache"),
        fails: ["unasked"],
      },
      "a database in front of the reviews": {
        answer: askThrough("page", "reviews", "generic.database"),
        fails: ["unasked"],
      },
      "reviews that ask the page back": {
        answer: ({ diagram }) => void diagram.edges.push(request("reviews", "page")),
        fails: ["pages", "fast"],
      },
      "a page that asks itself": {
        answer: ({ diagram }) => void diagram.edges.push(request("page", "page")),
        fails: ["pages", "fast"],
      },
      "a service that waits for itself": { answer: waitsForItself("visitors", "page"), fails: ["pages", "fast"] },
      "three visitors at a time": { answer: call("visitors-page", { poolConnections: 3 }), fails: ["pages", "fast"] },
      "reviews asked on another part's miss": { answer: onAnothersMiss("page-reviews"), fails: ["fast"] },
      "a page asked on another part's miss": { answer: onAnothersMiss("visitors-page"), fails: ["fast"] },
      "no connections to the reviews": { answer: call("page-reviews", { poolConnections: 0 }), fails: ["fast"] },
      "half a connection to the page": { answer: call("visitors-page", { poolConnections: 0.5 }), fails: ["fast"] },
      "a dashboard in front of the reviews": { answer: askThrough("page", "reviews", "grafana"), fails: ["unasked"] },
      "a fresh Redis in front of the page": {
        answer: askThrough("visitors", "page", "redis.cache"),
        fails: ["unasked"],
      },
      "reviews on the dead-letter route": { answer: deadLetter("page-reviews"), fails: ["unasked"] },
      "a copy of the products, and an empty page": {
        answer: all(
          askACopy("page", "products", "generic.database"),
          call("visitors-page", { deadlineMs: 500, fallback: {} }),
        ),
        fails: ["pages"],
      },
      "a gateway that mostly asks a fresh Redis": {
        answer: decoys("page", "reviews", "redis.cache", request),
        fails: ["unasked"],
      },
      "a gateway that mostly asks a queue": {
        answer: decoys("page", "reviews", "generic.queue", message),
        fails: ["unasked"],
      },
      "a copy of the page that leaves Reviews a note": {
        answer: aNote("visitors", "page", "generic.service", "reviews", "products"),
        fails: ["unasked"],
      },
      nothing: { answer: () => {}, fails: ["fast"] },
      "four page servers": { answer: set("page", { replicas: 4 }), fails: ["fast"] },
      "more reviews servers": { answer: set("reviews", { replicas: 4 }), fails: ["fast"] },
      "a second reviews service": {
        answer: askACopy("page", "reviews", "service.node"),
        fails: ["fast"],
      },
      "a gateway in front of three reviews services": {
        answer: balanced("page", "reviews", "service.node", 2),
        fails: ["fast"],
      },
      "a fallback alone": { answer: call("page-reviews", { fallback: {} }), fails: ["fast"] },
      "a timeout alone": { answer: call("page-reviews", { deadlineMs: 500 }), fails: ["pages"] },
      "a timeout and retries": {
        answer: call("page-reviews", { deadlineMs: 500, retry: quick }),
        fails: ["pages", "fast"],
      },
      "a breaker alone": { answer: call("page-reviews", { breaker: {} }), fails: ["fast"] },
      "a timeout that's too short": {
        answer: call("page-reviews", { deadlineMs: 100, fallback: {} }),
        fails: ["reviews"],
      },
      "a timeout that's too long": {
        answer: call("page-reviews", { deadlineMs: 1_500, fallback: {} }),
        fails: ["fast"],
      },
      "a page without reviews": { answer: ({ cut }) => cut("page-reviews"), fails: ["unasked"] },
      "reviews nobody waits for": { answer: ({ tell }) => tell("page-reviews"), fails: ["unasked"] },
      "an empty page after a tenth of a second": {
        answer: call("visitors-page", { deadlineMs: 100, fallback: {} }),
        fails: ["pages", "reviews"],
      },
      "an empty page when it takes too long": {
        answer: call("visitors-page", { deadlineMs: 500, fallback: {} }),
        fails: ["pages"],
      },
      "visitors who give up": { answer: call("visitors-page", { deadlineMs: 900 }), fails: ["pages"] },
      "a page that turns visitors away": {
        answer: set("page", { queue: { limit: 5 } }),
        fails: ["pages", "fast"],
      },
      "a queue in front of the reviews": { answer: queueBetween("page", "reviews"), fails: ["unasked"] },
      "a cache that expires while Reviews is slow": {
        // Only because it expires during the slow spell, whatever the seed: one that outlasts it is a fair answer.
        answer: askThrough("page", "reviews", "generic.cdn", cached({ ttlMs: 3_000 })),
        fails: ["fast"],
      },
    },
  },
  "everyone-asks-again": {
    solutions: {
      "one request for everyone": cachePolicy({ coalesce: true }),
      "the old page while a new one is fetched": cachePolicy({ staleWhileRevalidateMs: 30_000 }),
      both: cachePolicy({ coalesce: true, staleWhileRevalidateMs: 30_000 }),
      "a second cache that asks once": askThrough("cache", "api", "generic.cdn", cached({ coalesce: true })),
      "one request, and pages that live longer": cachePolicy({ coalesce: true, ttlMs: 600_000 }),
      "one request, and pages that live shorter": cachePolicy({ coalesce: true, ttlMs: 5_000 }),
      "one request and a second server": all(cachePolicy({ coalesce: true }), set("api", { replicas: 2 })),
      "one request, and one more try if it fails": all(
        cachePolicy({ coalesce: true }),
        call("cache-api", { deadlineMs: 1_000, retry: recommended }),
      ),
      "a Redis in front that asks once": askThrough("readers", "cache", "redis.cache", cached({ coalesce: true })),
      "one request, and pages that live a second": cachePolicy({ coalesce: true, ttlMs: 1_000 }),
      "eight readers at a time": call("readers-cache", { poolConnections: 8 }),
      "a service between, and one request": all(
        cachePolicy({ coalesce: true }),
        askThrough("cache", "api", "generic.service"),
      ),
    },
    wrong: {
      "a service in front of the cache": {
        answer: askThrough("readers", "cache", "service.node"),
        fails: ["answered"],
      },
      "three replicas of a service in front of the cache": {
        answer: askThrough("readers", "cache", "service.go", { replicas: 3 }),
        fails: ["answered"],
      },
      "a firewall in front of the cache": { answer: askThrough("readers", "cache", "firewall"), fails: ["answered"] },
      "one reader at a time": { answer: call("readers-cache", { poolConnections: 1 }), fails: ["answered"] },
      "four readers at a time": { answer: call("readers-cache", { poolConnections: 4 }), fails: ["answered"] },
      "six readers at a time": { answer: call("readers-cache", { poolConnections: 6 }), fails: ["answered"] },
      "a service that waits for itself in front of the cache": {
        answer: waitsForItself("readers", "cache"),
        fails: ["answered"],
      },
      "a service that waits for itself behind the cache": {
        answer: waitsForItself("cache", "api"),
        fails: ["answered"],
      },
      "a crowd that sees something else too": {
        // Nearly everyone waits for the page, and everyone gets the other answer at once.
        answer: all(call("readers-cache", { poolConnections: 1 }), ({ add }) =>
          add({ id: "other", stencil: "generic.database" }, request("readers", "other")),
        ),
        fails: ["answered"],
      },
      "an API asked on another part's miss": { answer: onAnothersMiss("cache-api"), fails: ["queue", "asked"] },
      "a cache asked on another part's miss": { answer: onAnothersMiss("readers-cache"), fails: ["queue", "asked"] },
      "no connections to the API": { answer: call("cache-api", { poolConnections: 0 }), fails: ["queue", "asked"] },
      "less than no connections to the cache": {
        answer: call("readers-cache", { poolConnections: -1 }),
        fails: ["queue", "asked"],
      },
      "four connections to the API": { answer: call("cache-api", { poolConnections: 4 }), fails: ["asked"] },
      "one connection to the API": { answer: call("cache-api", { poolConnections: 1 }), fails: ["asked"] },
      "one connection, and pages that live longer": {
        answer: all(cachePolicy({ ttlMs: 3_600_000 }), call("cache-api", { poolConnections: 1 })),
        fails: ["asked"],
      },
      "a service that takes the crowd": { answer: askThrough("cache", "api", "service.node"), fails: ["asked"] },
      "a short queue and patient readers": {
        answer: all(
          set("api", { queue: { limit: 5 } }),
          call("readers-cache", { retry: { ...quick, maxAttempts: 5, backoffMs: 1_000 } }),
        ),
        fails: ["asked"],
      },
      "a fresh Redis in front of the API": { answer: askThrough("cache", "api", "redis.cache"), fails: ["unasked"] },
      "a database in front of the cache": {
        answer: askThrough("readers", "cache", "generic.database"),
        fails: ["unasked"],
      },
      nothing: { answer: () => {}, fails: ["queue", "asked"] },
      "a longer lifetime": { answer: cachePolicy({ ttlMs: 3_600_000 }), fails: ["queue", "asked"] },
      "a shorter lifetime": { answer: cachePolicy({ ttlMs: 2_000 }), fails: ["queue", "asked", "answered"] },
      "four API servers": { answer: set("api", { replicas: 4 }), fails: ["queue", "asked"] },
      "twenty API servers": { answer: set("api", { replicas: 20 }), fails: ["asked", "replicas"] },
      "a short queue": { answer: set("api", { queue: { limit: 5 } }), fails: ["asked", "answered"] },
      "a short queue and a fallback": {
        answer: all(set("api", { queue: { limit: 5 } }), call("cache-api", { fallback: {} })),
        fails: ["asked", "answered"],
      },
      "a short queue and a fallback at the front": {
        answer: all(set("api", { queue: { limit: 5 } }), call("readers-cache", { fallback: {} })),
        fails: ["asked", "answered"],
      },
      "a gateway in front of four API services": {
        answer: balanced("cache", "api", "generic.service", 3, "articles"),
        fails: ["queue", "asked"],
      },
      "gateways that hide the copies": {
        answer: ({ add, cut }) => {
          cut("cache-api");
          add({ id: "gw1", stencil: "nginx" }, request("cache", "gw1"));
          add({ id: "gw2", stencil: "nginx" }, request("gw1", "gw2"), request("gw2", "api"));
          for (const [id, from] of [
            ["a2", "gw1"],
            ["a3", "gw1"],
            ["a4", "gw2"],
          ])
            add({ id, stencil: "generic.service" }, request(from, id), request(id, "articles"));
        },
        fails: ["queue", "asked"],
      },
      "no cache": {
        answer: ({ remove, diagram }) => {
          remove("cache");
          diagram.edges.push(request("readers", "api"));
        },
        fails: ["missing"],
      },
      "a cache in front of the articles": {
        answer: askThrough("api", "articles", "redis.cache", cached({ coalesce: true })),
        fails: ["queue", "asked"],
      },
      "a second cache like the first": {
        answer: askThrough("cache", "api", "generic.cdn", cached({})),
        fails: ["queue", "asked"],
      },
      "a Redis that doesn't ask once either": {
        answer: askThrough("cache", "api", "redis.cache", cached({})),
        fails: ["queue", "asked"],
      },
      "giving up and showing something else": {
        answer: call("cache-api", { deadlineMs: 200, fallback: {} }),
        fails: ["queue", "asked", "answered"],
      },
      "a queue that forgets": {
        answer: set("api", { queue: { maxWaitMs: 100 } }),
        fails: ["queue", "asked", "answered"],
      },
    },
  },
  "outage-that-stays": {
    solutions: {
      "retry with care": call("checkout-payments", { retry: recommended }),
      "a circuit breaker": call("checkout-payments", { breaker: {} }),
      "no retries": call("checkout-payments", { retry: undefined }),
      "a short queue": set("payments", { queue: { limit: 20 } }),
      "a queue that forgets": set("payments", { queue: { maxWaitMs: 200 } }),
      "sixteen connections": call("checkout-payments", { poolConnections: 16 }),
      "care, a breaker and a limit": all(
        call("checkout-payments", { retry: recommended, breaker: {} }),
        set("payments", { queue: { limit: 50 } }),
      ),
      "a budget for the same quick retries": call("checkout-payments", {
        retry: { ...quick, budget: { percent: 10 } },
      }),
      "newest first, in a short queue": set("payments", {
        queue: { limit: 30, whenFull: "drop-oldest", order: "lifo" },
      }),
      "a longer timeout and no retries": call("checkout-payments", { deadlineMs: 1_000, retry: undefined }),
      "a breaker and two more servers": all(
        call("checkout-payments", { breaker: {} }),
        set("payments", { replicas: 6 }),
      ),
    },
    wrong: {
      "a fresh Redis in front of the payments": {
        answer: askThrough("checkout", "payments", "redis.cache"),
        fails: ["unasked"],
      },
      "a front that never answers": {
        answer: all(call("checkout-payments", { retry: recommended }), neverAnswers("shoppers", "checkout")),
        fails: ["back", "fast"],
      },
      "a gateway that mostly asks a database": {
        answer: decoys("checkout", "payments", "generic.database", request),
        fails: ["unasked"],
      },
      "a copy of the checkout that leaves Payments a note": {
        answer: aNote("shoppers", "checkout", "generic.service", "payments"),
        fails: ["unasked"],
      },
      nothing: { answer: () => {}, fails: ["back"] },
      "two more payment servers": { answer: set("payments", { replicas: 6 }), fails: ["back"] },
      "five attempts": {
        answer: call("checkout-payments", { retry: { ...quick, maxAttempts: 5 } }),
        fails: ["back"],
      },
      "wait a second between attempts": {
        answer: call("checkout-payments", { retry: { ...quick, backoffMs: 1_000 } }),
        fails: ["back", "fast"],
      },
      "twelve payment servers": { answer: set("payments", { replicas: 12 }), fails: ["replicas"] },
      "no timeout": { answer: call("checkout-payments", { deadlineMs: null }), fails: ["fast"] },
      "a fallback": { answer: call("checkout-payments", { fallback: {} }), fails: ["back", "paid"] },
      "free orders": { answer: call("checkout-payments", { fallback: {}, breaker: {} }), fails: ["paid"] },
      "no payments": { answer: ({ cut }) => cut("checkout-payments"), fails: ["unasked"] },
      "a fallback at the front and hardly any patience": {
        answer: all(
          call("shoppers-checkout", { fallback: {} }),
          call("checkout-payments", { deadlineMs: 50, retry: undefined }),
        ),
        fails: ["paid"],
      },
      "a fallback at the front and a breaker": {
        answer: all(call("shoppers-checkout", { fallback: {} }), call("checkout-payments", { breaker: {} })),
        fails: ["paid"],
      },
      "a fallback at the front and a queue of one": {
        answer: all(call("shoppers-checkout", { fallback: {} }), set("payments", { queue: { limit: 1 } })),
        fails: ["paid"],
      },
      "a second payment service": {
        answer: all(
          set("payments", { replicas: 1 }),
          askACopy("checkout", "payments", "service.java", undefined, { replicas: 4 }),
        ),
        fails: ["back"],
      },
      "a cache in front of the payments": {
        answer: askThrough("checkout", "payments", "generic.cdn", cached({ ttlMs: 60_000 })),
        fails: ["paid"],
      },
      "payments nobody waits for": { answer: ({ tell }) => tell("checkout-payments"), fails: ["unasked"] },
      "payments nobody waits for, and a queue of one": {
        answer: all(({ tell }) => tell("checkout-payments"), set("payments", { queue: { limit: 1 } })),
        fails: ["unasked"],
      },
      "pay later": { answer: queueBetween("checkout", "payments"), fails: ["unasked"] },
      "a longer timeout": { answer: call("checkout-payments", { deadlineMs: 600 }), fails: ["back"] },
      "a timeout of a second": { answer: call("checkout-payments", { deadlineMs: 1_000 }), fails: ["back", "fast"] },
      "two attempts": {
        answer: call("checkout-payments", { retry: { ...quick, maxAttempts: 2 } }),
        fails: ["back"],
      },
      "waiting longer each time, without a budget": {
        answer: call("checkout-payments", { retry: { ...recommended, budget: undefined } }),
        fails: ["back"],
      },
      "a queue that forgets too late": {
        answer: set("payments", { queue: { maxWaitMs: 300 } }),
        fails: ["back"],
      },
      "a bigger checkout": { answer: set("checkout", { replicas: 4 }), fails: ["back"] },
      "a very long queue": { answer: set("payments", { queue: { limit: 500 } }), fails: ["back"] },
      "a gateway in front of two payment services": {
        answer: balanced("checkout", "payments", "service.java", 2),
        fails: ["back"],
      },
      "a shorter timeout": { answer: call("checkout-payments", { deadlineMs: 150 }), fails: ["back"] },
    },
  },
};
