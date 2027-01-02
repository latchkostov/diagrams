import type { Trouble } from "../types";
import { causeOf } from "./run";
import type { Offer } from "./offer";

// One practice: what is looked at, and the one answer. Nothing of it is stored.

export interface PracticeState {
  looking?: string;
  trouble?: Trouble;
  missing?: "place" | "trouble";
  /** It's over: found, the right place with something else wrong there, another place, or only asked for. */
  end?: "found" | "place" | "wrong" | "shown";
}

export function createPractice({ fault }: Offer) {
  const cause = causeOf(fault);
  let state: PracticeState = {};
  const listeners = new Set<() => void>();
  const set = (patch: Partial<PracticeState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    look: (id: string) => set({ looking: id, missing: undefined }),
    say: (trouble: Trouble) => set({ trouble, missing: undefined }),
    answer() {
      const { looking, trouble, end } = state;
      if (end) return;
      if (!looking || !trouble) return set({ missing: looking ? "trouble" : "place" });
      set({ end: looking !== cause.at ? "wrong" : trouble === cause.trouble ? "found" : "place" });
    },
    show: () => set({ end: "shown" }),
  };
}
export type Practice = ReturnType<typeof createPractice>;

/** Another one at random: not the last one, and none twice before all were there. */
export function pickOffer(offers: readonly Offer[], had: readonly Offer[], random = Math.random): Offer {
  const fresh = offers.filter((o) => !had.includes(o));
  const from = fresh.length ? fresh : offers.filter((o) => o !== had.at(-1) || offers.length === 1);
  return from[Math.floor(random() * from.length)];
}
