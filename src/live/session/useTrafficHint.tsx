import { useCallback, useMemo, type ReactNode } from "react";
import type { CameraController } from "../../canvas/camera";
import { t, useLocale } from "../../i18n";
import { defineLazySurface } from "../../lib/lazySurface";
import { usePhone } from "../../lib/usePhone";
import type { SessionProps } from "../LiveSession";
import { sendsAnything } from "../sending";
import type { TrafficOffer } from "../trafficOffers";
import { useFollowing } from "../watchBridge";
import { preloadEdits, type AskEdit } from "./edits";
import type { LiveSessionState } from "./useLiveSessionState";

/** What the hint offers downloads when nothing sends traffic, and with it the edit its buttons make. */
const TrafficHint = defineLazySurface({
  id: "live.traffic-hint",
  load: () => {
    preloadEdits();
    return import("../TrafficHint").then((m) => m.TrafficHint);
  },
  placeholder: { render: () => null },
  focus: {},
  export: "skip",
  retryToast: true,
});

/** Free play with nothing that sends: says so and, where the diagram can be edited, offers to send traffic into it. */
export function useTrafficHint({
  session,
  editor,
  presenting,
  camera,
  askEdit,
}: Pick<SessionProps, "editor" | "presenting"> & {
  session: Pick<LiveSessionState, "state" | "controller">;
  camera: CameraController;
  askEdit: AskEdit;
}): ReactNode {
  const locale = useLocale();
  const { state, controller } = session;
  const { inputs } = state;
  const diagram = controller.currentDiagram;
  const silent = useMemo(() => !sendsAnything(diagram, inputs), [diagram, inputs]);
  const shown = silent && !state.simulation && state.traffic;
  const phone = usePhone();
  // Someone else's run, watched here: starting it is theirs.
  const following = useFollowing();
  const send = useCallback(
    (offer: TrafficOffer) =>
      askEdit({ id: `traffic:${offer.id}`, components: [offer.id] }, (m) => {
        const source = editor && m.sendTraffic(editor, offer);
        if (!source) return;
        // All of the diagram on a phone is too small to see a message move: the sender, and the way to its component.
        camera.dispatch({ type: "live.added", panel: false, focus: phone ? [source, offer.id] : undefined });
      }),
    [askEdit, camera, editor, phone],
  );
  return useMemo(() => {
    if (!shown) return null;
    if (!editor || following) return t("trafficOffer.none");
    // A presentation has the component's menu, but nothing in it changes the diagram.
    if (presenting) return t("liveSession.noTrafficSources");
    return (
      <>
        <span>{t("trafficOffer.none")}</span>
        <TrafficHint diagram={diagram} onSend={send} />
      </>
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- its words change with the language
  }, [shown, editor, following, presenting, diagram, send, locale]);
}
