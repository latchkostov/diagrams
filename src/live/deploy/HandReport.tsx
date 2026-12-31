import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import "../../styles/deploy.css";
import { useInteraction } from "../../canvas/interaction";
import { t } from "../../i18n";
import type { DeployFault } from "../../model/faults";
import type { DiagramFile } from "../../model/types";
import type { DrillWindow } from "../../sim/drillReport";
import type { VerificationContext } from "../../sim/headless";
import type { LiveState } from "../controller";
import { useLive } from "../context";
import { deployResult } from "../drillWords";
import { NoteCallout } from "../NoteCallout";
import { AFTER_MS, playInSlices, replayByHand } from "./handRun";
import { deployStory, seconds } from "./words";

/** Messages one replay may play. */
const MESSAGES = 1_000_000;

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
    if (rollout?.endedAt !== undefined && rollout.endedAt >= (last?.endedAt ?? 0))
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
  const [closed, setClosed] = useState<string>();
  const last = lastEnded(state);
  const key = last && `${last.node}:${last.startMs}:${last.endedAt}`;
  const due = !!last && state.snapshot.time >= last.endedAt + AFTER_MS && !state.needsRestart;
  const wanted = due && key !== closed && key !== told?.key ? key : undefined;
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    const { node, startMs, endedAt } = lastEnded(controller.getState())!;
    const context = controller.verificationContext();
    const fault = context.controls
      .filter(
        ({ time, op }) =>
          time === startMs && op.kind === "fault" && op.fault.kind === "deploy" && op.fault.node === node,
      )
      .at(-1)?.op;
    if (fault?.kind !== "fault") return;
    const at = { fault: fault.fault, startMs };
    const replay = async (): Promise<Told | undefined> => {
      try {
        const run = replayByHand(context, at, { remaining: MESSAGES });
        if (!(await playInSlices(run, endedAt + AFTER_MS, () => gone))) return;
        const window = run.report();
        if (window) return { key: wanted, window, context };
      } catch {
        // Too many messages: what the component itself counted has to do.
      }
      const r = controller.getState().snapshot.nodes[node]?.rollout;
      if (!r) return;
      const { served, failed, others, noticedAt, undoneAt } = r;
      return {
        key: wanted,
        context,
        short: true,
        window: {
          ...at,
          lost: failed + others,
          callers: [],
          deploy: {
            served,
            failed,
            failedAll: failed + others,
            ...(noticedAt !== undefined && { noticedMs: noticedAt }),
            ...(undoneAt === undefined ? { outMs: endedAt } : { undoneMs: undoneAt }),
            ...(r.cause && { cause: r.cause }),
            ...(r.slower && { slower: r.slower }),
            ...(r.unjudged && { unjudged: r.unjudged }),
          },
        },
      };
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
    if (closed) interaction?.dispatch({ type: "callout.closed", hadFocus: true });
  }, [closed, interaction]);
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
        close: () => setClosed(key),
      }}
    />
  );
  return caption ? createPortal(note, caption) : note;
}
