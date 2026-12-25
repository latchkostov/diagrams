import { ChallengePanel } from "../challenges/ChallengePanel";
import type { Attempt, AttemptState } from "../challenges/attempt";
import { challenges } from "../challenges/catalog";
import "../challenges/challenges.css";

const nothing = () => {};
const outage = challenges[challenges.length - 1];
const base: AttemptState = {
  ready: true,
  replicas: 6,
  edited: false,
  locked: [],
  watched: false,
  testing: false,
  verdict: null,
  stale: false,
  putBack: [],
  matched: [],
};
const held = [...outage.goals.map((g) => ({ id: g.id, held: true })), { id: "replicas", held: true }];
const failed = held.map((g, i) =>
  i ? g : { ...g, held: false, seed: 1, why: () => outage.goals[0].checks[0].why(4) },
);
const states: Record<string, Partial<AttemptState>> = {
  opened: {},
  testing: { edited: true, testing: true },
  failed: { edited: true, verdict: { kind: "played", solved: false, goals: failed, replicas: 6 } },
  stale: { edited: true, stale: true, replicas: 9, locked: ["Payments"], verdict: { kind: "unfinished" } },
  shortcut: {
    edited: true,
    putBack: ["Payments"],
    matched: ["More payments"],
    verdict: { kind: "rule", problem: { kind: "unasked", from: "Checkout", to: "Payments" } },
  },
  solved: { edited: true, verdict: { kind: "played", solved: true, goals: held, replicas: 6 } },
};
const attempt = (patch: Partial<AttemptState>): Attempt => {
  const state = { ...base, ...patch };
  return {
    getSnapshot: () => state,
    subscribe: () => nothing,
    connect: () => nothing,
    watch: nothing,
    putBack: nothing,
    startOver: nothing,
    test: nothing,
    stop: nothing,
  };
};
const attempts = Object.entries(states).map(([id, patch]) => [id, attempt(patch)] as const);

/** A challenge's panel (src/challenges) in every state it has. */
export function ChallengeLab() {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }} data-testid="lab-challenge">
      {attempts.map(([id, state]) => (
        <div key={id} style={{ display: "flex", height: 620 }} data-testid={`lab-challenge-${id}`}>
          <ChallengePanel
            id={`lab-challenge-panel-${id}`}
            challenge={outage}
            attempt={state}
            hidden={false}
            onWatch={nothing}
            onShare={nothing}
            onCopyLink={nothing}
            onNext={nothing}
          />
        </div>
      ))}
    </div>
  );
}
