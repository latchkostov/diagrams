import type { SimEngine } from "../../sim/types";

// What a run really sends, and when, for Try it in the simulation: taken down as it's handed to the engine, and not worked
// out from the traffic's settings. In dots.

/** The engine's step, simulated ms. */
const STEP_MS = 10;

interface Kind {
  node: string;
  total: number;
  /** By the step it's sent in. */
  steps: number[];
  /** How many of those steps are in `dots`. */
  read: number;
  dots: number;
}
export const kindOf = (node: string, type?: string) => JSON.stringify([node, type]);

/** An engine that does what this one does, and a record of all that is sent with it. */
export function recordSends(engine: SimEngine) {
  const kinds = new Map<string, Kind>();
  const recorded: SimEngine = {
    ...engine,
    inject(node, count, options = {}) {
      const dots = Math.floor(count);
      const key = kindOf(node, options.type);
      const kind = kinds.get(key) ?? { node, total: 0, steps: [], read: 0, dots: 0 };
      kinds.set(key, kind);
      kind.total += dots;
      const now = engine.metrics().time;
      const every = options.spreadMs && dots > 1 ? options.spreadMs / (dots - 1) : 0;
      const add = (at: number, some: number) => {
        const step = Math.ceil(at / STEP_MS - 1e-9);
        kind.steps[step] = (kind.steps[step] ?? 0) + some;
      };
      if (!every) add(now, dots);
      else for (let i = 0; i < dots; i++) add(now + i * every, 1);
      engine.inject(node, count, options);
    },
  };
  return {
    engine: recorded,
    /** By then, for each kind of message each component sends, or is sent from outside. Only ever later. */
    sentBy(at: number) {
      for (const kind of kinds.values())
        for (; kind.read <= at / STEP_MS; kind.read++) kind.dots += kind.steps[kind.read] ?? 0;
      return [...kinds.values()];
    },
    total: (key: string) => kinds.get(key)?.total ?? 0,
    /** The most in any one second. */
    busiest() {
      const all: number[] = [];
      for (const { steps } of kinds.values()) steps.forEach((dots, i) => (all[i] = (all[i] ?? 0) + dots));
      let [most, sum] = [0, 0];
      for (let i = 0; i < all.length; i++) {
        sum += (all[i] ?? 0) - (all[i - 1000 / STEP_MS] ?? 0);
        most = Math.max(most, sum);
      }
      return most;
    },
  };
}
