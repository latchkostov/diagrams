import type { SimSnapshot } from "../../sim/types";
import { t } from "../../i18n";
import type { currentHealth } from "../../live/healthWindow";
import { GROUP_PREFIX, isDiagramNode, isGroupNode, type FlowNode } from "../types";
import { around, owners } from "./members";
import type { Summary } from "./project";

// What's going wrong inside each card while Live runs. Read from the published run (real units) at Live's own pace,
// about eight times a second. The counts are Live's rolling ten seconds, the ones its badges and tiles use, so a card
// never says something the open boundary wouldn't.

/** Worst first. The first three are red, as on the zoomed-out tiles. */
const STATES = ["down", "losing", "failing", "behind", "refusing", "paused", "recovering"] as const;
type State = (typeof STATES)[number];
const RED = 3;
/** How far back Live's counts look, in the run's time. */
const WINDOW = 10_000;
/** How long something that was down keeps "recovering": until its losses are out of those counts, at any speed. */
const RECOVERY = WINDOW + 2_000;
/** How long any other state stays after it was last seen, so words on a card don't flicker. */
const HOLD = 2_000;
/** Failed or refused attempts say something from here on. Below it, retries are doing their job. */
const SHARE = 0.1;

export interface CardTrouble {
  bad: boolean;
  /** The worst, in words. */
  text: string;
  /** How many more there are. */
  more: number;
  /** All of them, a line each. */
  all: string;
  /** Nothing but numbers, as the zoomed-out boundaries say it: "2 failing · 1 stressed". */
  tally: string;
  /** The worst is the card itself: its boundary was taken down. */
  itself: boolean;
}

const say: Record<State, (name: string) => string> = {
  down: (name) => t("trouble.down", { name }),
  losing: (name) => t("trouble.lossAnnounce", { name }),
  failing: (name) => t("canvas.troubleFailing", { name }),
  behind: (name) => t("trouble.lagAnnounce", { name }),
  refusing: (name) => t("canvas.troubleRefusing", { name }),
  paused: (name) => t("canvas.troublePaused", { name }),
  recovering: (name) => t("canvas.troubleRecovering", { name }),
};

/** The components in each card, in the document's order, with the boundaries around each (innermost first). */
export function insides(nodes: readonly FlowNode[], { cardOf }: Pick<Summary, "cardOf">) {
  const owner = owners(nodes);
  return {
    parts: nodes.filter(isDiagramNode).flatMap((n) => {
      const card = cardOf.get(n.id);
      return card === undefined ? [] : [{ id: n.id, card, name: n.data.label || n.id, around: around(n.id, owner) }];
    }),
    names: new Map(
      nodes.filter(isGroupNode).map((n) => [n.data.groupId, n.data.label || t("chrome.untitledBoundary")]),
    ),
    /** Is this boundary inside that card (not the card itself, nor around it)? */
    within: (group: string, card: string) => group !== card && cardOf.get(GROUP_PREFIX + group) === card,
  };
}

export class TroubleInside {
  /** When each was last down, and the boundary that took it down, if one did. */
  #down = new Map<string, { at: number; by?: string }>();
  #held = new Map<string, { state: State; at: number }>();
  #time = 0;
  #run: unknown;

  /** `run` changes when the clock jumps or the run starts over: what was seen before says nothing about it. */
  read(
    snapshot: Pick<SimSnapshot, "time" | "nodes" | "faults">,
    { parts, names, within }: ReturnType<typeof insides>,
    health: typeof currentHealth,
    run?: unknown,
  ): Map<string, CardTrouble> {
    const { time } = snapshot;
    if (run !== this.#run || time < this.#time) {
      this.#down.clear();
      this.#held.clear();
    }
    this.#run = run;
    this.#time = time;
    const faults = new Set(snapshot.faults?.flatMap((f) => (f.kind === "boundary" && f.down ? [f.boundary] : [])));
    /** Card → what's wrong in it → its state. A boundary that was taken down stands for everything in it. */
    const found = new Map<string, Map<string, { state: State; name: string }>>();
    for (const { id, card, name, around } of parts) {
      const n = snapshot.nodes[id];
      if (!n) continue;
      const state = this.#settle(
        id,
        this.#state(id, n, health, time, around.filter((g) => faults.has(g)).at(-1)),
        time,
      );
      if (!state) continue;
      const by = state === "down" || state === "recovering" ? this.#down.get(id)?.by : undefined;
      const inner = by !== undefined && within(by, card);
      const key = by === undefined ? id : GROUP_PREFIX + (inner ? by : card);
      let list = found.get(card);
      if (!list) found.set(card, (list = new Map()));
      const known = list.get(key);
      if (!known || STATES.indexOf(state) < STATES.indexOf(known.state))
        list.set(key, { state, name: by === undefined ? name : (names.get(inner ? by : card) ?? name) });
    }
    return new Map(
      [...found].map(([card, list]) => {
        // Equally bad ones stay in the diagram's order, so the words change only when something does.
        const sorted = [...list.values()].sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state));
        const lines = sorted.map(({ state, name }) => say[state](name));
        const failing = sorted.filter(({ state }) => STATES.indexOf(state) < RED).length;
        const stressed = sorted.length - failing;
        return [
          card,
          {
            bad: failing > 0,
            text: lines[0],
            more: lines.length - 1,
            all: lines.join("\n"),
            tally: !stressed
              ? t("live.zoneFailing", { failing })
              : !failing
                ? t("live.zoneStressed", { stressed })
                : t("live.zoneTrouble", { failing, stressed }),
            itself: list.get(GROUP_PREFIX + card) === sorted[0],
          },
        ];
      }),
    );
  }

  #state(
    id: string,
    n: SimSnapshot["nodes"][string],
    health: typeof currentHealth,
    time: number,
    by: string | undefined,
  ): State | undefined {
    if (n.status === "down") {
      this.#down.set(id, { at: time, by });
      return "down";
    }
    if (n.status === "paused") return "paused";
    // The counts still hold what the outage did; after that, whatever is still wrong speaks for itself.
    const was = this.#down.get(id);
    if (was && time - was.at < RECOVERY) return "recovering";
    const recent = health(n);
    const done = (n.throughput * Math.min(time, WINDOW)) / 1000;
    const often = (count: number) => count > 0 && count >= SHARE * (count + done);
    if (recent.dropped > 0) return "losing";
    if (often(recent.failed)) return "failing";
    // A topic nobody reads keeps its messages: that's not falling behind.
    if (recent.growing && (!n.noConsumer || n.role === "queue")) return "behind";
    if (often(recent.rejected)) return "refusing";
    return undefined;
  }

  /** Worse shows at once. Better waits, unless someone paused, restored or took something down. */
  #settle(id: string, state: State | undefined, time: number): State | undefined {
    const held = this.#held.get(id);
    const rank = (s?: State) => (s ? STATES.indexOf(s) : STATES.length);
    if (held && held.state !== "down" && held.state !== "paused" && rank(state) > rank(held.state))
      if (time - held.at < HOLD) return held.state;
    if (state) this.#held.set(id, { state, at: time });
    else this.#held.delete(id);
    return state;
  }
}
