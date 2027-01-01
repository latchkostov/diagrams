import { useState } from "react";
import type { OutageOutcome } from "../checks/outagePlan";
import { ReplayFailure, type PlayReplay } from "../checks/outageReplay";
import { DrillSheetDialog } from "../report/lazyDrillSheetDialog";
import { reportShop } from "./reportFixture";

/** Which outage it is, as the ranking would say it: the sheet plays it again for its numbers. */
const outcomes: Record<string, Pick<OutageOutcome, "node" | "boundary" | "connection">> = {
  component: { node: "db" },
  boundary: { node: "cloud", boundary: { down: ["api", "db"], keeps: [] } },
  connection: { node: "e2", connection: { from: "api", to: "db" } },
};
const play: Record<string, PlayReplay | undefined> = {
  playing: () => new Promise(() => {}),
  failed: () => Promise.reject(new ReplayFailure("Couldn't play the outages.")),
};

interface DrillSheetLabProps {
  state: string;
  kind: string;
  isPrivate: boolean;
  /** Each name is one word of 20 letters: wider than a column on a phone. */
  unbroken: boolean;
}

/** The drill sheet's dialog over a small shop with awkward names, played for real. */
export function DrillSheetLab({ state, kind, isPrivate, unbroken }: DrillSheetLabProps) {
  const [open, setOpen] = useState(true);
  const [diagram] = useState(() => ({
    ...reportShop,
    ...(isPrivate && { private: true as const }),
    ...(unbroken && {
      nodes: reportShop.nodes.map((n, i) => ({ ...n, label: `InventoryAllocation${i + 1}` })),
    }),
  }));
  const outcome: OutageOutcome = {
    missing: 100,
    lost: 0,
    deadLettered: 0,
    refused: 0,
    waiting: 0,
    callers: [],
    fallback: [],
    recoveredMs: 0,
    failed: [],
    ...outcomes[kind],
  };
  return (
    <div className="lab-pad">
      <button type="button" className="btn" data-testid="drill-sheet-lab-open" onClick={() => setOpen(true)}>
        Drill sheet…
      </button>
      {open && (
        <DrillSheetDialog
          {...{ diagram, outcome }}
          traffic={null}
          changed={state === "changed"}
          play={play[state]}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
