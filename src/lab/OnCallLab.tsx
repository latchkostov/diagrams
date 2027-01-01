import { incidents } from "../challenges/incidents";
import { createInvestigation, type Investigation } from "../challenges/investigation";
import { OnCallPanel } from "../challenges/OnCallPanel";
import { ReadingList } from "../challenges/OnCallReadings";
import { t } from "../i18n";
import "../challenges/challenges.css";
import "../challenges/onCall.css";

const nothing = () => {};
const stuck = incidents[incidents.length - 1];
const diagram = stuck.start();

const states: Record<string, (go: Investigation) => void> = {
  start: nothing,
  looking: (go) => go.look("booking"),
  missing: (go) => {
    go.look("booking");
    go.answer();
  },
  wrong: (go) => {
    go.look("booking");
    go.say("slow");
    go.answer();
    go.hint();
  },
  found: (go) => {
    go.look("booking");
    go.look(stuck.cause.at);
    go.say(stuck.cause.trouble);
    go.answer();
  },
};
const panels = Object.entries(states).map(([id, act]) => {
  const investigation = createInvestigation(stuck, diagram, { save: nothing, onFound: nothing });
  act(investigation);
  return [id, investigation] as const;
});

/** The panel of an incident on call (src/challenges) in every state it has, with numbers that stand still. */
export function OnCallLab() {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }} data-testid="lab-on-call">
      {panels.map(([id, investigation]) => (
        <div key={id} style={{ display: "flex", height: 660 }} data-testid={`lab-on-call-${id}`}>
          <OnCallPanel
            id={`lab-on-call-panel-${id}`}
            incident={stuck}
            diagram={diagram}
            investigation={investigation}
            hidden={false}
            readings={() => (
              <ReadingList
                rows={[
                  { key: "rate", label: t("challenge.onCall.handled"), value: "0/s" },
                  { key: "line", label: t("challenge.onCall.line"), value: "337" },
                ]}
              />
            )}
            watching={id === "found"}
            onWatch={nothing}
            onCopyLink={nothing}
            allFound={false}
            onNext={nothing}
          />
        </div>
      ))}
    </div>
  );
}
