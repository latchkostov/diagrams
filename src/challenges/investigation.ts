import type { DiagramFile } from "../model/types";
import { judgeAnswer, suspectName, type Finding } from "./incident";
import type { Trail } from "./progress";
import type { Incident, Trouble } from "./types";

// One go at an incident: what you look at, what you say, and what that leads to. The panel (./OnCallPanel.tsx) draws it.

export interface InvestigationState extends Trail {
  /** What you're looking at now: it's what an answer is about, too. */
  looking?: string;
  trouble?: Trouble;
  /** What the last answer led to; `name` is what it was about. */
  finding?: Finding & { name: string };
  /** An answer without one of its two halves. */
  missing?: "place" | "trouble";
}

/** The fault may be seen: it was found, or asked for. */
export const isOpen = ({ finding, shown }: InvestigationState): boolean => !!shown || !!finding?.found;

export function createInvestigation(
  incident: Incident,
  diagram: DiagramFile,
  {
    trail,
    save,
    onFound,
  }: {
    /** Where you left it. */
    trail?: Trail;
    save(trail: Trail | null): void;
    onFound(): void;
  },
) {
  const exists = (id: string) => suspectName(diagram, id) !== undefined;
  const judge = (answer: NonNullable<Trail["answer"]>) => ({
    ...judgeAnswer(incident, diagram, answer),
    name: suspectName(diagram, answer.at)!,
  });
  const begin = (kept?: Trail): InvestigationState => {
    const answer = kept?.answer && exists(kept.answer.at) ? kept.answer : undefined;
    return {
      opened: [...new Set(kept?.opened.filter(exists))],
      hints: Math.min(kept?.hints ?? 0, incident.hints.length),
      ...(kept?.shown && { shown: true }),
      ...(answer && { answer, looking: answer.at, trouble: answer.trouble, finding: judge(answer) }),
      ...(kept?.shown && { looking: incident.cause.at }),
    };
  };
  let state = begin(trail);
  const listeners = new Set<() => void>();
  const set = (patch: Partial<InvestigationState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };
  const keep = (patch: Partial<InvestigationState>) => {
    set(patch);
    const { opened, hints, answer, shown } = state;
    const begun = opened.length || hints || answer || shown;
    save(begun ? { opened, hints, ...(answer && { answer }), ...(shown && { shown }) } : null);
  };
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    look(id: string) {
      if (!exists(id) || id === state.looking) return;
      const patch = { looking: id, missing: undefined };
      // Once it's over there's nothing left to count.
      if (isOpen(state) || state.opened.includes(id)) set(patch);
      else keep({ ...patch, opened: [...state.opened, id] });
    },
    say: (trouble: Trouble) => set({ trouble, missing: undefined }),
    answer() {
      const { looking, trouble } = state;
      if (!looking || !trouble) return set({ missing: looking ? "trouble" : "place" });
      const answer = { at: looking, trouble };
      const finding = judge(answer);
      keep({ answer, finding, missing: undefined });
      if (finding.found) onFound();
    },
    /** One more, and after the last one what happened. */
    hint() {
      if (state.hints < incident.hints.length) keep({ hints: state.hints + 1 });
      else keep({ shown: true, looking: incident.cause.at, missing: undefined });
    },
    /** What it returns brings back exactly where you were: nothing of what you did since stays. */
    startOver(): () => void {
      const before = state;
      const replace = (by: InvestigationState) => {
        state = by;
        keep({});
      };
      replace(begin());
      return () => replace(before);
    },
  };
}
export type Investigation = ReturnType<typeof createInvestigation>;
