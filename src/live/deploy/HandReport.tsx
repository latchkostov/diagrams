import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import "../../styles/deploy.css";
import { useInteraction } from "../../canvas/interaction";
import { t } from "../../i18n";
import { faultTarget, type DeployFault } from "../../model/faults";
import type { DiagramFile } from "../../model/types";
import type { DrillWindow } from "../../sim/drillReport";
import type { VerificationContext, VerificationOrigin } from "../../sim/headless";
import type { LiveState } from "../controller";
import { useLive } from "../context";
import { deployResult } from "../drillWords";
import { NoteCallout } from "../NoteCallout";
import { AFTER_MS, ownNumbers, replayByHand, starts, toldBefore } from "./handRun";
import { playInSlices } from "./replay";
import { deployStory, seconds } from "./words";

/** Messages one replay may play. */
const MESSAGES = 1_000_000;

/** The report somebody closed in each run: slow motion and recording take this away for a while, and it stays closed. */
const closedIn = new WeakMap<VerificationOrigin, string>();

interface Told {
  key: string;
  window: DrillWindow;
  context: VerificationContext;
  /** Free play has gone on for too long to play it again: only the component's own numbers are known. */
  short?: true;
}

/** The deployment that ended last, of those there are. */
function lastEnded({ snapshot }: LiveState) {
  let last: { node: string; startMs: number; endedAt: number } | undefined;
  for (const [node, { rollout }] of Object.entries(snapshot.nodes))
    // One that was undone before it did anything has nothing to tell.
    if (
      rollout?.endedAt !== undefined &&
      rollout.endedAt > rollout.startedAt &&
      rollout.endedAt >= (last?.endedAt ?? 0)
    )
      last = { node, startMs: rollout.startedAt, endedAt: rollout.endedAt };
  return last;
}

function headline(window: DrillWindow, diagram: DiagramFile): string {
  const { deploy, startMs } = window;
  const cost = deployResult([window], 0, diagram);
  if (cost) return cost;
  if (deploy?.undoneMs !== undefined) return t("deploy.headUndone", { seconds: seconds(deploy.undoneMs - startMs) });
  const fault = window.fault as DeployFault;
  return fault.rate || (fault.factor ?? 1) > 1
    ? t("deploy.headStayed")
    : t("deploy.headOut", { seconds: seconds((deploy?.outMs ?? startMs) - startMs) });
}

/** The report of a deployment made by hand in Free play, in the words and the place of a saved simulation's. */
export function HandReport({ state, caption }: { state: LiveState; caption?: Element | null }) {
  const { controller } = useLive();
  const [told, setTold] = useState<Told>();
  const { origin } = controller.verificationContext();
  const [closing, setClosing] = useState<string>();
  const closed = closedIn.get(origin);
  const last = lastEnded(state);
  const key = last && `${last.node}:${last.startMs}:${last.endedAt}`;
  const due = !!last && state.snapshot.time >= last.endedAt + AFTER_MS && !state.needsRestart && !controller.busy;
  const wanted = due && key !== closed && key !== told?.key ? key : undefined;
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    const ended = lastEnded(controller.getState());
    if (!ended) return;
    const { node, startMs, endedAt } = ended;
    const context = controller.verificationContext();
    const fault = context.controls
      .filter((c) => c.time === startMs && starts(c) && c.op.kind === "fault" && faultTarget(c.op.fault) === node)
      .at(-1)?.op;
    if (fault?.kind !== "fault") return;
    const at = { fault: fault.fault, startMs };
    const replay = async (): Promise<Told | undefined> => {
      try {
        const run = replayByHand(context, at, { remaining: MESSAGES });
        if (!(await playInSlices(run, endedAt + AFTER_MS, () => gone))) return;
        const window = run.report();
        if (window && toldBefore(window, endedAt)) return;
        if (window) return { key: wanted, window, context };
      } catch {
        // Too many messages: what the component itself counted has to do.
      }
      const rollout = controller.getState().snapshot.nodes[node]?.rollout;
      return rollout && { key: wanted, context, short: true, window: ownNumbers(at, rollout) };
    };
    void replay().then((report) => {
      if (report && !gone) setTold(report);
    });
    return () => {
      gone = true;
    };
  }, [wanted, controller]);
  // The button that closed it is gone, and the keyboard goes back to the canvas (focus policy row L3).
  const interaction = useInteraction();
  useLayoutEffect(() => {
    if (closing) interaction?.dispatch({ type: "callout.closed", hadFocus: true });
  }, [closing, interaction]);
  if (!last || !told || told.key !== key || key === closed) return null;
  const diagram = controller.currentDiagram;
  const { window, context, short } = told;
  const note = (
    <NoteCallout
      state={{
        ...state,
        run: {
          time: last.endedAt,
          totalMs: 0,
          done: true,
          waiting: false,
          expectations: [],
          markers: [],
          ...(!short && { drills: [window] }),
        },
      }}
      docked={!!caption}
      report={{
        text: [headline(window, diagram), ...(short ? deployStory(window, diagram) : [])].join(" · "),
        context: () => context,
        close: () => {
          closedIn.set(origin, key);
          setClosing(key);
        },
      }}
    />
  );
  return caption ? createPortal(note, caption) : note;
}
