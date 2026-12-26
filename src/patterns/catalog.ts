import { PLANNING_REVISIONS } from "../model/revisions";
import { autoscaledWorkers } from "./autoscaled";
import type { DiagramEdge, DiagramFile, PlanningModel } from "../model/types";

/**
 * Patterns: small, working pieces of architecture to add to a diagram (docs/research/patterns.md). Data only: their
 * titles and words are in ./metadata.ts and ./words.ts, and src/patterns/patterns.play.test.ts plays each one and
 * measures its point.
 *
 * Every pattern brings a made-up caller (`starter`), so that it runs by itself, and most bring a made-up destination
 * (`ender`). Joined to a component of yours they make room for it: a selected component takes the starter's place, and
 * a connection A → B gives A the starter's place and B the ender's. What's between them is the pattern itself.
 *
 * Some patterns are something a component of yours does itself: it keeps a cache, stops calling what is down, writes to
 * an outbox. Those have a `host`, and yours takes that part, so no second one is drawn (./join.ts).
 */
export type PatternId = keyof typeof PATTERNS;

export interface PatternPart {
  stencil: string;
  /** Goes into the person's diagram, so it's never translated, like every name the app writes into a file. */
  label: string;
  sublabel?: string;
  /** Column along the flow and row across it. */
  at: readonly [column: number, row: number];
  props?: Record<string, unknown>;
}
export type PatternLink = Pick<DiagramEdge, "kind" | "label" | "props"> & { from: string; to: string };

export interface PatternShape {
  parts: Record<string, PatternPart>;
  links: Record<string, PatternLink>;
  /** The oldest planning model that plays it as promised (played at both ends in patterns.play.test.ts). */
  since: PlanningModel["revision"];
  starter: string;
  ender?: string;
  host?: PatternHost;
}
export interface PatternHost {
  /** The part that is your own component. */
  part: string;
  /** What only helps the pattern stand by itself. */
  without?: string[];
  /** On a connection of the host's: the parts its other end may be, the first that fits, each with what goes then. */
  ends: Record<string, string[]>;
  /** The connection that carries what the host tells the other end, for a share of it. */
  share?: string;
}

/** Column and row spacing in the flow's direction and across it, for a left-to-right and a top-to-bottom diagram. */
const SPACING = { LR: { along: 340, across: 140 }, TB: { along: 180, across: 280 } } as const;
export const spot = ([column, row]: PatternPart["at"], direction: "LR" | "TB" = "LR") => {
  const { along, across } = SPACING[direction];
  return direction === "TB" ? { x: row * across, y: column * along } : { x: column * along, y: row * across };
};

const steady = { jitter: 0 };
/** A queue that hands a message out again, a second later, until its consumer manages: nothing is given up. */
const patient = { deadLetter: "redrive", redeliveryMs: 1000 };

export const PATTERNS = {
  "load-levelling": {
    since: "p3-w1",
    starter: "shoppers",
    ender: "provider",
    parts: {
      shoppers: { stencil: "client.browser", label: "Shoppers", at: [0, 0], props: { ratePerSec: 6 } },
      orders: { stencil: "generic.queue", label: "Orders to send", at: [1, 0], props: patient },
      sender: {
        stencil: "generic.service",
        label: "Sender",
        at: [2, 0],
        props: { concurrency: 2, latencyMs: 50, ...steady },
      },
      provider: {
        stencil: "generic.external-api",
        label: "Slow provider",
        at: [3, 0],
        props: { api: { latencyMs: 200, maxInFlight: 2 } },
      },
    },
    links: {
      place: { from: "shoppers", to: "orders", kind: "async" },
      take: { from: "orders", to: "sender", kind: "async" },
      send: { from: "sender", to: "provider", kind: "sync", props: { caller: { wait: "blocking", deadlineMs: 2000 } } },
    },
  },
  "dead-letter-queue": {
    since: "p3-w1",
    starter: "shop",
    ender: "mail",
    parts: {
      shop: { stencil: "client.browser", label: "Shop", at: [0, 0], props: { ratePerSec: 4 } },
      queue: {
        stencil: "generic.queue",
        label: "Emails to send",
        at: [1, 0],
        props: { maxDeliveryCount: 3, redeliveryMs: 1000 },
      },
      worker: {
        stencil: "generic.service",
        label: "Email worker",
        at: [2, 0],
        props: { concurrency: 4, latencyMs: 50, ...steady },
      },
      mail: { stencil: "generic.external-api", label: "Mail provider", at: [3, 0], props: { api: { latencyMs: 100 } } },
      failed: { stencil: "generic.queue", label: "Failed emails", sublabel: "dead letters", at: [2, 1] },
      replay: {
        stencil: "generic.service",
        label: "Replay",
        sublabel: "one every 2 s",
        at: [1, 1],
        props: { concurrency: 1, latencyMs: 2000, ...steady },
      },
    },
    links: {
      ask: { from: "shop", to: "queue", kind: "async" },
      take: { from: "queue", to: "worker", kind: "async" },
      send: { from: "worker", to: "mail", kind: "sync", props: { caller: { wait: "blocking", deadlineMs: 1000 } } },
      "give-up": { from: "queue", to: "failed", kind: "async", label: "After 3 tries", props: { dlq: true } },
      look: { from: "failed", to: "replay", kind: "async" },
      back: { from: "replay", to: "queue", kind: "async", label: "Try again" },
    },
  },
  outbox: {
    since: "p4",
    starter: "shoppers",
    ender: "billing",
    // To its database, to the topic it tells things, or to whoever has to hear of it.
    host: { part: "orders", ends: { database: [], events: ["billing"], billing: [] }, share: "row" },
    parts: {
      shoppers: { stencil: "client.browser", label: "Shoppers", at: [0, 0], props: { ratePerSec: 5 } },
      orders: {
        stencil: "generic.service",
        label: "Orders",
        at: [1, 0],
        props: { concurrency: 8, latencyMs: 50, ...steady },
      },
      database: {
        stencil: "generic.database",
        label: "Orders database",
        sublabel: "order and event, saved together",
        at: [2, 0],
        props: { latencyMs: 10 },
      },
      outbox: {
        stencil: "generic.queue",
        label: "Outbox",
        sublabel: "a table in the same database",
        at: [3, 0],
        props: patient,
      },
      relay: {
        stencil: "generic.service",
        label: "Relay",
        at: [3, 1],
        props: { concurrency: 4, latencyMs: 20, ...steady },
      },
      events: { stencil: "generic.topic", label: "Order events", at: [4, 1] },
      billing: {
        stencil: "generic.service",
        label: "Billing",
        at: [5, 1],
        props: { concurrency: 4, latencyMs: 100, ...steady },
      },
    },
    links: {
      order: { from: "shoppers", to: "orders", kind: "sync" },
      save: { from: "orders", to: "database", kind: "sync", props: { caller: { wait: "blocking" } } },
      row: { from: "database", to: "outbox", kind: "async" },
      read: { from: "outbox", to: "relay", kind: "async" },
      publish: {
        from: "relay",
        to: "events",
        kind: "sync",
        label: "Until it's accepted",
        props: { caller: { wait: "blocking", deadlineMs: 2000 } },
      },
      hear: { from: "events", to: "billing", kind: "async", props: { group: "billing" } },
    },
  },
  "publish-subscribe": {
    since: "p1",
    starter: "shop",
    ender: "billing",
    parts: {
      shop: { stencil: "client.browser", label: "Shop", at: [0, 0.5], props: { ratePerSec: 5 } },
      events: { stencil: "generic.topic", label: "Order events", at: [1, 0.5] },
      "billing-queue": { stencil: "generic.queue", label: "For Billing", at: [2, 0], props: patient },
      billing: {
        stencil: "generic.service",
        label: "Billing",
        at: [3, 0],
        props: { concurrency: 4, latencyMs: 100, ...steady },
      },
      "email-queue": { stencil: "generic.queue", label: "For Emails", at: [2, 1], props: patient },
      email: {
        stencil: "generic.service",
        label: "Emails",
        at: [3, 1],
        props: { concurrency: 4, latencyMs: 100, ...steady },
      },
    },
    links: {
      publish: { from: "shop", to: "events", kind: "async" },
      "copy-billing": { from: "events", to: "billing-queue", kind: "async", props: { group: "billing" } },
      "copy-email": { from: "events", to: "email-queue", kind: "async", props: { group: "emails" } },
      "read-billing": { from: "billing-queue", to: "billing", kind: "async" },
      "read-email": { from: "email-queue", to: "email", kind: "async" },
    },
  },
  saga: {
    since: "p1",
    starter: "shoppers",
    ender: "shipping",
    parts: {
      shoppers: { stencil: "client.browser", label: "Shoppers", at: [0, 0], props: { ratePerSec: 4 } },
      payments: {
        stencil: "generic.service",
        label: "Payments",
        sublabel: "step 1: take the money",
        at: [1, 0],
        props: { concurrency: 8, latencyMs: 100, ...steady },
      },
      paid: { stencil: "generic.queue", label: "Paid orders", at: [2, 0], props: { maxDeliveryCount: 1 } },
      stock: {
        stencil: "generic.service",
        label: "Stock",
        sublabel: "step 2: 1 in 5 is sold out",
        at: [3, 0],
        props: { concurrency: 4, latencyMs: 100, failureRate: 0.2, ...steady },
      },
      shipping: {
        stencil: "generic.service",
        label: "Shipping",
        at: [4, 0],
        props: { concurrency: 4, latencyMs: 100, ...steady },
      },
      "sold-out": { stencil: "generic.queue", label: "Orders to undo", at: [3, 1] },
      refunds: {
        stencil: "generic.service",
        label: "Refunds",
        sublabel: "undo step 1",
        at: [4, 1],
        props: { concurrency: 4, latencyMs: 100, ...steady },
      },
    },
    links: {
      buy: { from: "shoppers", to: "payments", kind: "sync" },
      paid: { from: "payments", to: "paid", kind: "async" },
      reserve: { from: "paid", to: "stock", kind: "async" },
      ship: { from: "stock", to: "shipping", kind: "async" },
      undo: { from: "paid", to: "sold-out", kind: "async", label: "No stock", props: { dlq: true } },
      refund: { from: "sold-out", to: "refunds", kind: "async" },
    },
  },
  "cache-aside": {
    since: "p3-w3",
    starter: "readers",
    ender: "database",
    host: { part: "catalog", ends: { database: [] } },
    parts: {
      readers: { stencil: "client.browser", label: "Readers", at: [0, 0.5], props: { ratePerSec: 100 } },
      catalog: {
        stencil: "generic.service",
        label: "Catalog",
        at: [1, 0.5],
        props: { concurrency: 50, latencyMs: 10, ...steady },
      },
      cache: {
        stencil: "generic.cache",
        label: "Cache",
        at: [2, 0],
        props: {
          latencyMs: 2,
          ...steady,
          cache: { rules: [], default: { ttlMs: 30_000, keys: 200, popularity: "typical", coalesce: true } },
        },
      },
      database: {
        stencil: "generic.database",
        label: "Product database",
        at: [2, 1],
        props: { latencyMs: 100, ...steady },
      },
    },
    links: {
      ask: { from: "readers", to: "catalog", kind: "sync" },
      "look-up": {
        from: "catalog",
        to: "cache",
        kind: "sync",
        label: "First",
        props: { caller: { wait: "blocking", deadlineMs: 500 } },
      },
      fetch: {
        from: "catalog",
        to: "database",
        kind: "sync",
        label: "Only if it isn't there",
        props: { caller: { wait: "blocking", deadlineMs: 2000, onMiss: "look-up" } },
      },
    },
  },
  "circuit-breaker": {
    since: "p3-w2",
    starter: "visitors",
    ender: "reviews",
    host: { part: "page", without: ["products"], ends: { reviews: [] } },
    parts: {
      visitors: { stencil: "client.browser", label: "Visitors", at: [0, 0.5], props: { ratePerSec: 30 } },
      page: {
        stencil: "generic.service",
        label: "Product page",
        at: [1, 0.5],
        props: { concurrency: 40, latencyMs: 20, ...steady },
      },
      products: {
        stencil: "generic.database",
        label: "Products",
        sublabel: "every page needs it",
        at: [2, 0],
        props: { latencyMs: 10, ...steady },
      },
      reviews: {
        stencil: "generic.service",
        label: "Reviews",
        sublabel: "a page can do without",
        at: [2, 1],
        props: { concurrency: 40, latencyMs: 100, ...steady },
      },
    },
    links: {
      view: { from: "visitors", to: "page", kind: "sync" },
      read: { from: "page", to: "products", kind: "sync", props: { caller: { wait: "blocking", deadlineMs: 500 } } },
      reviews: {
        from: "page",
        to: "reviews",
        kind: "sync",
        label: "Or a page without reviews",
        props: {
          caller: {
            wait: "blocking",
            deadlineMs: 500,
            breaker: { failurePercent: 50, windowMs: 5000, minimumCalls: 10, openMs: 5000 },
            fallback: { latencyMs: 5 },
          },
        },
      },
    },
  },
  "rate-limiter": {
    since: "p3-w1",
    starter: "partners",
    ender: "api",
    parts: {
      partners: { stencil: "client.browser", label: "Partners", at: [0, 0], props: { ratePerSec: 15 } },
      limiter: {
        stencil: "generic.rate-limiter",
        label: "Rate limiter",
        sublabel: "20 a second",
        at: [1, 0],
        props: {
          latencyMs: 1,
          ...steady,
          api: {
            quotas: [
              { id: "limit", unit: "requests", amount: 20, windowMs: 1000, algorithm: "token-bucket", burst: 20 },
            ],
          },
        },
      },
      api: {
        stencil: "generic.service",
        label: "Slow API",
        sublabel: "can do 25 a second",
        at: [2, 0],
        props: { concurrency: 5, latencyMs: 200, ...steady },
      },
    },
    links: {
      call: { from: "partners", to: "limiter", kind: "sync" },
      pass: { from: "limiter", to: "api", kind: "sync", props: { caller: { deadlineMs: 5000 } } },
    },
  },
  "autoscaled-workers": {
    since: "p3-w1",
    starter: "uploads",
    ender: "thumbnails",
    parts: {
      uploads: { stencil: "client.browser", label: "Uploads", at: [0, 0], props: { ratePerSec: 5 } },
      queue: { stencil: "generic.queue", label: "Photos to resize", at: [1, 0], props: patient },
      workers: {
        stencil: "generic.service",
        label: "Resize workers",
        sublabel: "1 to 8 copies",
        at: [2, 0],
        props: autoscaledWorkers(),
      },
      thumbnails: { stencil: "generic.file", label: "Thumbnails", at: [3, 0], props: { latencyMs: 10 } },
    },
    links: {
      upload: { from: "uploads", to: "queue", kind: "async" },
      take: { from: "queue", to: "workers", kind: "async" },
      save: {
        from: "workers",
        to: "thumbnails",
        kind: "sync",
        props: { caller: { wait: "blocking", deadlineMs: 2000 } },
      },
    },
  },
  cqrs: {
    since: "p3-w1",
    starter: "shoppers",
    host: { part: "orders", ends: { database: [] } },
    parts: {
      shoppers: { stencil: "client.browser", label: "Shoppers", at: [0, 0], props: { ratePerSec: 5 } },
      orders: {
        stencil: "generic.service",
        label: "Orders",
        sublabel: "writes",
        at: [1, 0],
        props: { concurrency: 8, latencyMs: 50, ...steady },
      },
      database: { stencil: "generic.database", label: "Orders database", at: [2, 0], props: { latencyMs: 20 } },
      changes: { stencil: "generic.topic", label: "Order changes", at: [3, 0] },
      projection: {
        stencil: "generic.projection",
        label: "History builder",
        at: [3, 1],
        props: { concurrency: 4, latencyMs: 50, ...steady },
      },
      view: {
        stencil: "generic.database",
        label: "History view",
        sublabel: "one row per customer",
        at: [2, 1],
        props: { latencyMs: 5 },
      },
      history: {
        stencil: "generic.service",
        label: "Order history",
        sublabel: "reads",
        at: [1, 1],
        props: { concurrency: 20, latencyMs: 10, ...steady },
      },
      customers: { stencil: "client.browser", label: "Customers", at: [0, 1], props: { ratePerSec: 50 } },
    },
    links: {
      order: { from: "shoppers", to: "orders", kind: "sync" },
      save: { from: "orders", to: "database", kind: "sync", props: { caller: { wait: "blocking", deadlineMs: 1000 } } },
      change: { from: "database", to: "changes", kind: "async" },
      build: { from: "changes", to: "projection", kind: "async", props: { group: "history" } },
      write: {
        from: "projection",
        to: "view",
        kind: "sync",
        props: { caller: { wait: "blocking", deadlineMs: 1000 } },
      },
      look: { from: "customers", to: "history", kind: "sync" },
      read: { from: "history", to: "view", kind: "sync", props: { caller: { wait: "blocking", deadlineMs: 1000 } } },
    },
  },
  strangler: {
    since: "p3-a1",
    starter: "users",
    ender: "old",
    parts: {
      users: { stencil: "client.browser", label: "Users", at: [0, 0.5], props: { ratePerSec: 20 } },
      front: {
        stencil: "generic.adc",
        label: "Front door",
        sublabel: "10% to the new one",
        at: [1, 0.5],
        props: {
          latencyMs: 5,
          routeTable: {
            rules: [],
            default: {
              targets: [
                { edgeId: "stay", weight: 90 },
                { edgeId: "move", weight: 10 },
              ],
            },
          },
        },
      },
      old: {
        stencil: "generic.service",
        label: "Old system",
        at: [2, 0],
        props: { concurrency: 20, latencyMs: 200, ...steady },
      },
      new: {
        stencil: "generic.service",
        label: "New service",
        at: [2, 1],
        props: { concurrency: 10, latencyMs: 50, ...steady },
      },
    },
    links: {
      enter: { from: "users", to: "front", kind: "sync" },
      stay: { from: "front", to: "old", kind: "sync", props: { caller: { deadlineMs: 2000 } } },
      move: { from: "front", to: "new", kind: "sync", props: { caller: { deadlineMs: 2000 } } },
    },
  },
  failover: {
    since: "p1",
    starter: "users",
    ender: "database",
    parts: {
      users: { stencil: "client.browser", label: "Users", at: [0, 0.5], props: { ratePerSec: 20 } },
      balancer: {
        stencil: "generic.adc",
        label: "Load balancer",
        sublabel: "asks who is well",
        at: [1, 0.5],
        props: { latencyMs: 5, healthChecks: true },
      },
      first: {
        stencil: "generic.service",
        label: "Server A",
        at: [2, 0],
        props: { concurrency: 10, latencyMs: 50, ...steady },
      },
      second: {
        stencil: "generic.service",
        label: "Server B",
        at: [2, 1],
        props: { concurrency: 10, latencyMs: 50, ...steady },
      },
      database: { stencil: "generic.database", label: "Database", at: [3, 0.5], props: { latencyMs: 10 } },
    },
    links: {
      ask: { from: "users", to: "balancer", kind: "sync" },
      "to-first": { from: "balancer", to: "first", kind: "sync", props: { caller: { deadlineMs: 2000 } } },
      "to-second": { from: "balancer", to: "second", kind: "sync", props: { caller: { deadlineMs: 2000 } } },
      "first-reads": {
        from: "first",
        to: "database",
        kind: "sync",
        props: { caller: { wait: "blocking", deadlineMs: 1000 } },
      },
      "second-reads": {
        from: "second",
        to: "database",
        kind: "sync",
        props: { caller: { wait: "blocking", deadlineMs: 1000 } },
      },
    },
  },
} satisfies Record<string, PatternShape>;

/** A pattern as a diagram of its own: the previews, the tests and the agents' list are made from it. */
export function patternDiagram(id: PatternId, direction: "LR" | "TB" = "LR"): DiagramFile {
  const { parts, links } = PATTERNS[id] as PatternShape;
  return {
    format: "diagrams/v2",
    planning: { revision: PLANNING_REVISIONS.at(-1)!, requestRoutes: [] },
    title: id,
    direction,
    nodes: Object.entries(parts).map(([part, { at, ...rest }]) => ({
      id: part,
      ...structuredClone(rest),
      ...spot(at, direction),
    })),
    edges: Object.entries(links).map(([link, rest]) => ({ id: link, ...structuredClone(rest) })),
  };
}
