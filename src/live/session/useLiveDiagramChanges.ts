import { useStore } from "@xyflow/react";
import { useEffect } from "react";
import { t } from "../../i18n";
import type { JoinRefusal } from "../controller";
import { sendsAnything } from "../sending";
import { writeLiveParams } from "../urlParams";
import { useFollowing } from "../watchBridge";
import type { SessionProps } from "../LiveSession";
import { addedHere } from "./edits";
import type { LiveSessionState } from "./useLiveSessionState";

/** What a person added made the run start again, and why it couldn't join. After a fix in Live, nobody asked. */
const RESTARTED = {
  reader: () => t("liveSession.restartedReader"),
  saved: () => t("liveSession.restartedSaved"),
  shared: () => t("liveSession.restartedShared"),
} satisfies Record<JoinRefusal, () => string>;

export function useLiveDiagramChanges({
  session,
  editor,
  privateDiagram,
  prices,
  planning,
}: Pick<SessionProps, "editor" | "privateDiagram" | "prices" | "planning"> & { session: LiveSessionState }) {
  const { controller, sync, getDiagram, flash, draftRef, setDraft, simulations, state, draft } = session;
  // ---------------------------------------------------------------- diagram edits while live

  const nodes = useStore((s) => s.nodes);
  const edges = useStore((s) => s.edges);
  // The document's changes into the run, through one boundary that waits while this person follows someone's
  // shared run (the host's ops bring them, on their ticks) and reconciles once following ends.
  const following = useFollowing();
  useEffect(() => sync.setFollowing(following), [sync, following]);
  useEffect(() => {
    if (!editor) return;
    // Free play where nothing sends and nothing moves has nothing to lose: for whoever just gave it traffic, it starts.
    let idle = false;
    const read = () => {
      const { simulation, inputs } = controller.getState();
      // The run as it is now: the state's own snapshot is from when it last changed by hand.
      const snapshot = controller.snapshot();
      idle =
        !simulation &&
        !snapshot.inSystem &&
        !snapshot.particles.length &&
        !snapshot.events.length &&
        !sendsAnything(controller.currentDiagram, inputs);
      return getDiagram();
    };
    return sync.diagram(
      read,
      (update) => {
        const fixed = addedHere(getDiagram().nodes);
        if (idle) return;
        if (update === "back") flash(t("liveSession.wentBack"));
        if (update !== "reloaded") return;
        const { joinRefusal: why } = controller;
        flash(why && !fixed ? RESTARTED[why]() : t("liveSession.restarted"));
      },
      200,
    );
    // All of the document that Live reads: the panels take it from the run's diagram.
  }, [nodes, edges, prices, planning, simulations, editor, controller, sync, getDiagram, flash]);

  // A saved simulation edited elsewhere (undo, the panel's Save) replays with the new definition; removed, free play.
  useEffect(() => {
    // A draft that was saved as it is (a CSV's simulation, played as it's added) isn't one any more.
    const saved = JSON.stringify(simulations.find((s) => s.id === draftRef.current?.id));
    if (draftRef.current && saved === JSON.stringify(draftRef.current)) setDraft((draftRef.current = null));
    sync.simulations(simulations, () => draftRef.current?.id);
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simulations, sync]);

  // Mirror the live state into the URL (canvas only) so the address is a shareable live link. A private diagram
  // can't be shared as one, and its simulation ids can carry its words: only `live=1` goes in its address.
  const simId = state.simulation && state.simulation.id !== draft?.id ? state.simulation.id : null;
  useEffect(() => {
    if (editor) writeLiveParams(true, privateDiagram ? null : simId);
  }, [editor, simId, privateDiagram]);
}
