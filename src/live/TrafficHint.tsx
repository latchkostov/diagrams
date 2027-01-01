import { useEffect, useMemo, useRef } from "react";
import { useInteraction } from "../canvas/interaction";
import { t } from "../i18n";
import type { DiagramFile } from "../model/types";
import { TrafficOffers } from "./TrafficOfferButtons";
import { sendsAnything } from "./sending";
import { trafficOffers, type TrafficOffer } from "./trafficOffers";

/** After "Nothing is sending traffic yet." in Live: the buttons that change that, or what has to come first. */
export function TrafficHint({ diagram, onSend }: { diagram: DiagramFile; onSend(offer: TrafficOffer): void }) {
  const offers = useMemo(() => trafficOffers(diagram), [diagram]);
  const interaction = useInteraction();
  const focused = useRef(false);
  // Messages move and the hint goes: a focus that was in it goes on to the canvas.
  useEffect(() => {
    return () => interaction?.dispatch({ type: "callout.closed", hadFocus: focused.current });
  }, [interaction]);
  // With none, either nothing could take a message, or the Inputs hold the traffic back for now.
  if (!offers.length) return sendsAnything(diagram) ? null : <span role="status">{t("trafficOffer.addFirst")}</span>;
  return (
    <span
      className="traffic-hint"
      onFocus={() => (focused.current = true)}
      // Only when the person leaves: not when the button that had the focus goes, nor when the window loses it.
      onBlur={(e) => (focused.current = document.activeElement === e.target)}
    >
      {diagram.simulations?.some((s) => s.traffic.length) && <span>{t("trafficOffer.orSimulation")}</span>}
      <TrafficOffers offers={offers} onSend={onSend} />
    </span>
  );
}
