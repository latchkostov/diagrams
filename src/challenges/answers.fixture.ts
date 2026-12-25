import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { newPlanningProps } from "../model/planning";
import { stencilRole } from "../stencils/roles";
import { message, request } from "./catalog/parts";
import type { ChallengeId } from "./types";

// Known answers, for tests only (never imported by the app): `solutions` must pass and `wrong` must fail, each for the
// reason given. Every edit is one a person can make in the editor.

type Props = Record<string, unknown>;
/** Changes a copy of the starting diagram. */
export type Answer = (d: Editing) => void;
export interface Editing {
  diagram: DiagramFile;
  set(node: string, props: Props): void;
  call(edge: string, caller: Props): void;
  add(node: Partial<DiagramNode> & Pick<DiagramNode, "id" | "stencil">, ...edges: DiagramEdge[]): void;
  cut(edge: string): void;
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
  });
  return diagram;
}

/** A queue in the middle of a connection. */
const queueBetween =
  (from: string, to: string, stencil = "generic.queue"): Answer =>
  ({ add, cut }) => {
    cut(`${from}-${to}`);
    add({ id: "waiting", stencil }, message(from, "waiting"), message("waiting", to));
  };
const cachePolicy =
  (policy: Props): Answer =>
  ({ set }) =>
    set("cache", { cache: { rules: [], default: { ttlMs: 20_000, keys: 1, ...policy } } });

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

interface Known {
  solutions: Record<string, Answer>;
  /** What each fails on: a goal, or a rule. */
  wrong: Record<string, { answer: Answer; fails: readonly string[] }>;
}

export const answers: Record<ChallengeId, Known> = {
  "after-the-sale": {
    solutions: {
      "three more packers": ({ set }) => set("packers", { replicas: 5 }),
      "all the instances": ({ set }) => set("packers", { replicas: 6 }),
      "a second team of packers": ({ set, add }) => {
        set("packers", { replicas: 3 });
        add(
          { id: "night-shift", stencil: "generic.batch-job", props: { replicas: 3 } },
          message("orders", "night-shift"),
          message("night-shift", "shipped"),
        );
      },
    },
    wrong: {
      nothing: { answer: () => {}, fails: ["packed"] },
      "a bigger shop": { answer: ({ set }) => set("shop", { replicas: 5 }), fails: ["packed"] },
      "one more packer": { answer: ({ set }) => set("packers", { replicas: 3 }), fails: ["packed"] },
      "two more packers": { answer: ({ set }) => set("packers", { replicas: 4 }), fails: ["packed"] },
      "a second queue": { answer: queueBetween("orders", "packers"), fails: ["packed"] },
      "twenty packers": { answer: ({ set }) => set("packers", { replicas: 20 }), fails: ["replicas"] },
      "past the packers": {
        answer: ({ add }) =>
          add({ id: "x", stencil: "generic.service" }, message("orders", "x"), message("x", "shipped")),
        fails: ["around"],
      },
      "no packers": { answer: ({ diagram }) => void diagram.nodes.splice(3, 1), fails: ["missing"] },
    },
  },
  "mail-is-down": {
    solutions: {
      "a queue": queueBetween("checkout", "mail"),
      "a topic": queueBetween("checkout", "mail", "generic.topic"),
      "a log": queueBetween("checkout", "mail", "kafka.topic"),
      "Amazon SQS": queueBetween("checkout", "mail", "aws.sqs"),
      RabbitMQ: queueBetween("checkout", "mail", "rabbitmq.queue"),
    },
    wrong: {
      nothing: { answer: () => {}, fails: ["checkout", "mail"] },
      "three mail services": { answer: ({ set }) => set("mail", { replicas: 3 }), fails: ["checkout", "mail"] },
      "quick retries": { answer: ({ call }) => call("checkout-mail", { retry: quick }), fails: ["checkout", "mail"] },
      "careful retries": {
        answer: ({ call }) => call("checkout-mail", { retry: recommended }),
        fails: ["checkout", "mail"],
      },
      "a fallback": { answer: ({ call }) => call("checkout-mail", { fallback: {} }), fails: ["mail"] },
      "a message without a queue": {
        answer: ({ diagram }) => void (diagram.edges.find((e) => e.id === "checkout-mail")!.kind = "async"),
        fails: ["mail"],
      },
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
      "five partitions, five trackers": ({ set }) => {
        set("positions", { partitions: 5 });
        set("trackers", { replicas: 5 });
      },
      "room to grow": ({ set }) => {
        set("positions", { partitions: 12 });
        set("trackers", { replicas: 6 });
      },
      "a queue instead of the log": ({ diagram, set, add }) => {
        diagram.nodes = diagram.nodes.filter((n) => n.id !== "positions");
        diagram.edges = diagram.edges.filter((e) => e.id === "trackers-map");
        set("trackers", { replicas: 6 });
        add({ id: "queue", stencil: "generic.queue" }, message("scooters", "queue"), message("queue", "trackers"));
      },
      "a queue behind the log": (d) => {
        queueBetween("positions", "trackers")(d);
        d.set("trackers", { replicas: 6 });
      },
    },
    wrong: {
      nothing: { answer: () => {}, fails: ["fresh", "all"] },
      "more trackers": { answer: ({ set }) => set("trackers", { replicas: 6 }), fails: ["fresh", "all"] },
      "more partitions": { answer: ({ set }) => set("positions", { partitions: 12 }), fails: ["fresh", "all"] },
      "one more of each": {
        answer: ({ set }) => {
          set("positions", { partitions: 4 });
          set("trackers", { replicas: 4 });
        },
        fails: ["fresh", "all"],
      },
      "a second team in the same group": {
        answer: ({ add }) =>
          add(
            { id: "more", stencil: "generic.service", props: { replicas: 3 } },
            message("positions", "more", { group: "trackers" }),
            message("more", "map"),
          ),
        fails: ["fresh", "all"],
      },
      "a second team that does everything again": {
        answer: ({ add }) =>
          add(
            { id: "more", stencil: "generic.service", props: { replicas: 3 } },
            message("positions", "more", { group: "more" }),
            message("more", "map"),
          ),
        fails: ["fresh"],
      },
      "twenty of each": {
        answer: ({ set }) => {
          set("positions", { partitions: 20 });
          set("trackers", { replicas: 20 });
        },
        fails: ["replicas"],
      },
    },
  },
  "one-slow-service": {
    solutions: {
      "a timeout and a fallback": ({ call }) => call("page-reviews", { deadlineMs: 500, fallback: {} }),
      "a longer timeout and a fallback": ({ call }) => call("page-reviews", { deadlineMs: 800, fallback: {} }),
      "with a breaker": ({ call }) => call("page-reviews", { deadlineMs: 500, breaker: {}, fallback: {} }),
      "without holding a thread": ({ call }) =>
        call("page-reviews", { wait: "non-blocking", deadlineMs: 500, fallback: {} }),
      "a cache that serves old reviews": ({ add, cut }) => {
        cut("page-reviews");
        add(
          {
            id: "review-cache",
            stencil: "generic.cdn",
            props: { cache: { rules: [], default: { ttlMs: 3_000, keys: 1, staleWhileRevalidateMs: 60_000 } } },
          },
          request("page", "review-cache"),
          request("review-cache", "reviews"),
        );
      },
    },
    wrong: {
      nothing: { answer: () => {}, fails: ["fast"] },
      "four page servers": { answer: ({ set }) => set("page", { replicas: 4 }), fails: ["fast"] },
      "more reviews servers": { answer: ({ set }) => set("reviews", { replicas: 4 }), fails: ["fast"] },
      "a fallback alone": { answer: ({ call }) => call("page-reviews", { fallback: {} }), fails: ["fast"] },
      "a timeout alone": { answer: ({ call }) => call("page-reviews", { deadlineMs: 500 }), fails: ["pages"] },
      "a timeout and retries": {
        answer: ({ call }) => call("page-reviews", { deadlineMs: 500, retry: quick }),
        fails: ["pages", "fast"],
      },
      "a breaker alone": { answer: ({ call }) => call("page-reviews", { breaker: {} }), fails: ["fast"] },
      "a timeout that's too short": {
        answer: ({ call }) => call("page-reviews", { deadlineMs: 100, fallback: {} }),
        fails: ["reviews"],
      },
      "a timeout that's too long": {
        answer: ({ call }) => call("page-reviews", { deadlineMs: 1_500, fallback: {} }),
        fails: ["fast"],
      },
      "a page without reviews": { answer: ({ cut }) => cut("page-reviews"), fails: ["unasked"] },
      "reviews nobody waits for": {
        answer: ({ diagram }) => void (diagram.edges.find((e) => e.id === "page-reviews")!.kind = "async"),
        fails: ["unasked"],
      },
    },
  },
  "everyone-asks-again": {
    solutions: {
      "one request for everyone": cachePolicy({ coalesce: true }),
      "the old page while a new one is fetched": cachePolicy({ staleWhileRevalidateMs: 30_000 }),
      both: cachePolicy({ coalesce: true, staleWhileRevalidateMs: 30_000 }),
      "a second cache that asks once": ({ add, cut }) => {
        cut("cache-api");
        add(
          {
            id: "shield",
            stencil: "generic.cdn",
            props: { cache: { rules: [], default: { ttlMs: 20_000, keys: 1, coalesce: true } } },
          },
          request("cache", "shield"),
          request("shield", "api"),
        );
      },
    },
    wrong: {
      nothing: { answer: () => {}, fails: ["queue"] },
      "a longer lifetime": { answer: cachePolicy({ ttlMs: 3_600_000 }), fails: ["queue"] },
      "a shorter lifetime": { answer: cachePolicy({ ttlMs: 2_000 }), fails: ["queue"] },
      "four API servers": { answer: ({ set }) => set("api", { replicas: 4 }), fails: ["queue"] },
      "twenty API servers": { answer: ({ set }) => set("api", { replicas: 20 }), fails: ["replicas"] },
      "a short queue": { answer: ({ set }) => set("api", { queue: { limit: 5 } }), fails: ["answered"] },
      "a short queue and a fallback": {
        answer: ({ set, call }) => {
          set("api", { queue: { limit: 5 } });
          call("cache-api", { fallback: {} });
        },
        fails: ["answered"],
      },
      "no cache": {
        answer: ({ diagram }) => {
          diagram.nodes = diagram.nodes.filter((n) => n.id !== "cache");
          diagram.edges = [request("readers", "api"), ...diagram.edges.filter((e) => e.id === "api-articles")];
        },
        fails: ["missing"],
      },
    },
  },
  "outage-that-stays": {
    solutions: {
      "retry with care": ({ call }) => call("checkout-payments", { retry: recommended }),
      "a circuit breaker": ({ call }) => call("checkout-payments", { breaker: {} }),
      "no retries": ({ call }) => call("checkout-payments", { retry: undefined }),
      "a short queue": ({ set }) => set("payments", { queue: { limit: 20 } }),
      "a queue that forgets": ({ set }) => set("payments", { queue: { maxWaitMs: 200 } }),
      "pay later": queueBetween("checkout", "payments"),
    },
    wrong: {
      nothing: { answer: () => {}, fails: ["back"] },
      "two more payment servers": { answer: ({ set }) => set("payments", { replicas: 6 }), fails: ["back"] },
      "five attempts": {
        answer: ({ call }) => call("checkout-payments", { retry: { ...quick, maxAttempts: 5 } }),
        fails: ["back"],
      },
      "wait a second between attempts": {
        answer: ({ call }) => call("checkout-payments", { retry: { ...quick, backoffMs: 1_000 } }),
        fails: ["back", "fast"],
      },
      "twelve payment servers": { answer: ({ set }) => set("payments", { replicas: 12 }), fails: ["replicas"] },
      "no timeout": { answer: ({ call }) => call("checkout-payments", { deadlineMs: null }), fails: ["fast"] },
      "a fallback": { answer: ({ call }) => call("checkout-payments", { fallback: {} }), fails: ["back", "paid"] },
      "free orders": {
        answer: ({ call }) => call("checkout-payments", { fallback: {}, breaker: {} }),
        fails: ["paid"],
      },
      "no payments": { answer: ({ cut }) => cut("checkout-payments"), fails: ["unreached"] },
    },
  },
};
